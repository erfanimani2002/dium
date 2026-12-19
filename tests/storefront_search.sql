-- tests/storefront_search.sql — Phase 12: smart search suggestions.
-- Runs inside BEGIN/ROLLBACK from tools/run-sql-tests.mjs.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  b1 uuid; b2 uuid; p1 uuid; p2 uuid; p3 uuid; p4 uuid; p5 uuid; c uuid;
  o jsonb; n int; first_slug text;
begin
  ---------------------------------------------------------------- fixtures
  insert into public.brands (name, name_key) values ('دیور', 'دیور') returning id into b1;
  insert into public.brands (name, name_key) values ('لورآل', 'لورآل') returning id into b2;
  perform public.save_brand_storefront(b1, jsonb_build_object('slug', 'dior-test'));
  perform public.save_brand_storefront(b2, jsonb_build_object('slug', 'loreal-test'));

  -- p1: available, discounted, brand + category + description keywords
  insert into public.products (name, brand_id, sale_price, purchase_price, stock, available)
    values ('کرم پودر مخملی', b1, 500000, 300000, 5, true) returning id into p1;
  perform public.save_product_storefront(p1, jsonb_build_object(
    'slug', 'p-cream', 'storefront_visible', true,
    'short_description', 'پوشش طبیعی و ماندگار', 'compare_at_price', 600000));
  c := public.save_category(null, 'آرایش صورت', 'face-test');
  perform public.set_product_categories(p1, array[c], c);

  -- p2: available, brand-only match for «لورآل», category «لب»
  insert into public.products (name, brand_id, sale_price, purchase_price, stock, available)
    values ('رژ لب مات', b2, 300000, 200000, 8, true) returning id into p2;
  perform public.save_product_storefront(p2, jsonb_build_object('slug', 'p-lip', 'storefront_visible', true));

  -- p3: unavailable serum (description keyword «روشن‌کننده»)
  insert into public.products (name, sale_price, purchase_price, stock, available)
    values ('سرم ویتامین سی', 400000, 250000, 0, false) returning id into p3;
  perform public.save_product_storefront(p3, jsonb_build_object(
    'slug', 'p-serum', 'storefront_visible', true, 'short_description', 'روشن‌کننده'));

  -- p4: hidden (not storefront visible) decoy
  insert into public.products (name, sale_price, purchase_price, stock, available)
    values ('کرم پودر پنهان', 100000, 50000, 5, true) returning id into p4;
  perform public.save_product_storefront(p4, jsonb_build_object('slug', 'p-hidden', 'storefront_visible', false));

  -- p5: available serum so «سرم» has an available match
  insert into public.products (name, sale_price, purchase_price, stock, available)
    values ('سرم روز', 450000, 250000, 4, true) returning id into p5;
  perform public.save_product_storefront(p5, jsonb_build_object('slug', 'p-serum-day', 'storefront_visible', true));

  ---------------------------------------------------------------- folding
  if public.search_fold('كرم') <> 'کرم' then raise exception 'Arabic kaf did not fold: %', public.search_fold('كرم'); end if;
  if public.search_fold('كريم') <> 'کریم' then raise exception 'Arabic yeh did not fold: %', public.search_fold('كريم'); end if;
  if public.search_fold('كتابۀ') <> 'کتابه' then raise exception 'ta marbuta / heh not folded: %', public.search_fold('كتابۀ'); end if;
  if public.search_fold('أحمد') <> 'احمد' then raise exception 'alef hamza not folded: %', public.search_fold('أحمد'); end if;
  if public.search_fold('۱۲۳ ٤٥') <> '123 45' then raise exception 'digits not folded: %', public.search_fold('۱۲۳ ٤٥'); end if;
  if public.search_fold('کــرم!') <> 'کرم' then raise exception 'tatweel/punct not stripped: %', public.search_fold('کــرم!'); end if;
  if public.search_levenshtein('کرن', 'کرم') <> 1 then raise exception 'levenshtein 1 wrong'; end if;
  if public.search_levenshtein('سرم', 'کرم') <> 1 then raise exception 'levenshtein substitution wrong'; end if;
  if public.search_levenshtein('کرن', 'کرن') <> 0 then raise exception 'levenshtein 0 wrong'; end if;

  ---------------------------------------------------------------- name match
  o := public.storefront_search_suggest('کرم', 8);
  if (o->>'total')::int <> 1 then raise exception 'cream total wrong: %', o->>'total'; end if;
  first_slug := o->'items'->0->>'slug';
  if first_slug <> 'p-cream' then raise exception 'cream first slug wrong: %', first_slug; end if;
  if (o->'items'->0->>'discount_pct')::int <> 17 then raise exception 'discount_pct wrong: %', o->'items'->0->>'discount_pct'; end if;
  if o->'items'->0->>'matched' <> 'name' then raise exception 'matched should be name: %', o->'items'->0->>'matched'; end if;
  if o->'items'->0->>'brand' <> 'دیور' then raise exception 'brand missing'; end if;
  if (o->'items'->0->>'price')::bigint <> 500000 or (o->'items'->0->>'compare_at')::bigint <> 600000 then
    raise exception 'price fields wrong';
  end if;

  -- partial match + normalisation of Arabic characters in the query
  o := public.storefront_search_suggest('مخمل', 8);
  if o->'items'->0->>'slug' <> 'p-cream' then raise exception 'partial name match failed'; end if;
  o := public.storefront_search_suggest('كرم', 8);
  if (o->>'total')::int <> 1 then raise exception 'folded query did not match'; end if;

  -- typo tolerance: «کرن» finds «کرم»
  o := public.storefront_search_suggest('کرن', 8);
  if (o->>'total')::int <> 1 or o->'items'->0->>'slug' <> 'p-cream' then
    raise exception 'typo query did not match: %', o;
  end if;

  ---------------------------------------------------------------- brand match
  o := public.storefront_search_suggest('لورآل', 8);
  if (o->>'total')::int <> 1 or o->'items'->0->>'slug' <> 'p-lip' then
    raise exception 'brand-only match failed: %', o;
  end if;
  if o->'items'->0->>'matched' <> 'brand' then raise exception 'matched should be brand: %', o->'items'->0->>'matched'; end if;
  o := public.storefront_search_suggest('دیور', 8);
  if (o->>'total')::int <> 1 or o->'items'->0->>'slug' <> 'p-cream' then
    raise exception 'brand match (shared with name) failed: %', o;
  end if;

  ---------------------------------------------------------------- keyword match
  o := public.storefront_search_suggest('آرایش', 8);
  if (o->>'total')::int < 1 or o->'items'->0->>'slug' <> 'p-cream' then
    raise exception 'category keyword match failed: %', o;
  end if;
  if o->'items'->0->>'matched' <> 'keyword' then raise exception 'matched should be keyword: %', o->'items'->0->>'matched'; end if;
  o := public.storefront_search_suggest('ماندگار', 8);
  if o->'items'->0->>'slug' <> 'p-cream' then raise exception 'description keyword match failed'; end if;
  o := public.storefront_search_suggest('لب', 8);
  if (o->>'total')::int <> 1 or o->'items'->0->>'slug' <> 'p-lip' then raise exception 'name partial «لب» failed'; end if;

  ---------------------------------------------------------------- visibility / availability
  o := public.storefront_search_suggest('پنهان', 8);
  if (o->>'total')::int <> 0 or jsonb_array_length(o->'items') <> 0 then
    raise exception 'hidden product leaked into suggestions: %', o;
  end if;

  -- only an unavailable product matches -> it is shown, marked unavailable
  o := public.storefront_search_suggest('روشن', 8);
  if (o->>'total')::int <> 1 then raise exception 'unavailable-only total wrong: %', o->>'total'; end if;
  if (o->'items'->0->>'slug') <> 'p-serum' or (o->'items'->0->>'available')::boolean then
    raise exception 'unavailable fallback wrong: %', o;
  end if;

  -- an available match exists -> unavailable p3 is excluded but counted in total
  o := public.storefront_search_suggest('سرم', 8);
  if (o->>'total')::int <> 2 then raise exception 'serum total should count both: %', o->>'total'; end if;
  if jsonb_array_length(o->'items') <> 1 or o->'items'->0->>'slug' <> 'p-serum-day' then
    raise exception 'available serum should hide unavailable one: %', o;
  end if;

  ---------------------------------------------------------------- limits / empty
  o := public.storefront_search_suggest('ک', 8);
  if (o->>'total')::int <> 0 or jsonb_array_length(o->'items') <> 0 then
    raise exception 'single-character query must return nothing';
  end if;
  o := public.storefront_search_suggest(null, 8);
  if (o->>'total')::int <> 0 then raise exception 'null query must return nothing'; end if;
  o := public.storefront_search_suggest('', 8);
  if (o->>'total')::int <> 0 then raise exception 'empty query must return nothing'; end if;
  o := public.storefront_search_suggest('zzzz', 8);
  if (o->>'total')::int <> 0 then raise exception 'unknown query must return nothing'; end if;
  o := public.storefront_search_suggest('سرم', 1);
  if jsonb_array_length(o->'items') <> 1 then raise exception 'limit 1 not applied'; end if;
  if (o->>'total')::int <> 2 then raise exception 'total must ignore limit: %', o->>'total'; end if;

  ---------------------------------------------------------------- full search parity
  o := public.storefront_search('آرایش', null, null, null, null, null, null, 'newest', 24, 0);
  if (o->>'total')::int <> 1 or o->'items'->0->>'slug' <> 'p-cream' then
    raise exception 'full search category keyword failed: %', o;
  end if;
  o := public.storefront_search('کرن', null, null, null, null, null, null, 'newest', 24, 0);
  if (o->>'total')::int <> 1 or o->'items'->0->>'slug' <> 'p-cream' then
    raise exception 'full search typo failed: %', o;
  end if;
  o := public.storefront_search('روشن', null, null, null, null, null, null, 'newest', 24, 0);
  if (o->>'total')::int <> 1 or o->'items'->0->>'slug' <> 'p-serum' then
    raise exception 'full search description keyword failed: %', o;
  end if;
  o := public.storefront_search('پنهان', null, null, null, null, null, null, 'newest', 24, 0);
  if (o->>'total')::int <> 0 then raise exception 'hidden product in full search'; end if;
  o := public.storefront_search('سرم', null, null, null, null, true, null, 'newest', 24, 0);
  if (o->>'total')::int <> 1 or o->'items'->0->>'slug' <> 'p-serum-day' then
    raise exception 'full search available filter regressed: %', o;
  end if;
  -- brand filter still resolves via brand_effective_slug (migration 013)
  o := public.storefront_search(null, 'dior-test', null, null, null, null, null, 'newest', 24, 0);
  if (o->>'total')::int <> 1 or o->'items'->0->>'slug' <> 'p-cream' then
    raise exception 'brand filter regressed: %', o;
  end if;

  ---------------------------------------------------------------- privileges
  if not has_function_privilege('anon', 'public.storefront_search_suggest(text,integer)', 'execute') then
    raise exception 'anon must execute storefront_search_suggest';
  end if;
  if not has_function_privilege('authenticated', 'public.storefront_search_suggest(text,integer)', 'execute') then
    raise exception 'authenticated must execute storefront_search_suggest';
  end if;
  if has_function_privilege('anon', 'public.search_fold(text)', 'execute')
     or has_function_privilege('authenticated', 'public.search_fold(text)', 'execute')
     or has_function_privilege('anon', 'public.search_tokens_match(text,text)', 'execute')
     or has_function_privilege('authenticated', 'public.search_levenshtein(text,text)', 'execute') then
    raise exception 'search helpers must not be executable by clients';
  end if;
  if has_table_privilege('anon', 'public.storefront_hero_slides', 'select') then
    raise exception 'anon must not read storefront_hero_slides';
  end if;
end $$;

-- the public surface: anon may call the suggestion RPC
set local role anon;
do $$
declare o jsonb;
begin
  o := public.storefront_search_suggest('کرم', 8);
  if o is null or (o->>'total')::int < 1 then raise exception 'anon suggestion call failed'; end if;
  if o->>'query' <> 'کرم' then raise exception 'query echo wrong'; end if;
end $$;
reset role;
