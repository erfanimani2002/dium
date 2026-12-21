-- tests/storefront_home.sql — Phase 4 home payload (products/discounted/newest).
-- Runs inside BEGIN/ROLLBACK from tools/run-sql-tests.mjs.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  b uuid; p uuid; o jsonb; n int; i int; v text;
begin
  if not has_function_privilege('anon', 'public.storefront_home()', 'execute') then
    raise exception 'anon must be able to call storefront_home';
  end if;
  if has_table_privilege('anon', 'public.products', 'select') then
    raise exception 'anon must not read products';
  end if;

  insert into public.brands (name, name_key) values ('برند خانه', 'برندخانه') returning id into b;
  for i in 1 .. 18 loop
    insert into public.products (name, brand_id, sale_price, purchase_price, stock, available, created_at)
      values ('محصول خانه ' || i, b, 100000 + i * 1000, 50000, 5, true,
              now() - ((18 - i) || ' days')::interval)
      returning id into p;
    insert into public.product_storefront (product_id, slug, storefront_visible, compare_at_price)
      values (p, 'home-' || i, true,
              case when i % 3 = 0 then 100000 + i * 1000 + 50000 else null end);
  end loop;
  -- hidden + archived rows never leak into any home list
  insert into public.products (name, brand_id, sale_price, purchase_price, stock, available)
    values ('مخفی خانه', b, 100000, 50000, 5, true) returning id into p;
  insert into public.product_storefront (product_id, slug, storefront_visible, compare_at_price)
    values (p, 'home-hidden', false, 900000);
  insert into public.products (name, brand_id, sale_price, purchase_price, stock, available, archived)
    values ('بایگانی خانه', b, 100000, 50000, 5, false, true) returning id into p;
  insert into public.product_storefront (product_id, slug, storefront_visible, compare_at_price)
    values (p, 'home-archived', true, 900000);

  o := public.storefront_home();
  if jsonb_typeof(o->'products') <> 'array' or jsonb_typeof(o->'discounted') <> 'array'
     or jsonb_typeof(o->'newest') <> 'array' then
    raise exception 'home arrays missing: %', o;
  end if;
  if jsonb_array_length(o->'products') <> 16 then
    raise exception 'home products must be capped at 16, got %', jsonb_array_length(o->'products');
  end if;
  if jsonb_array_length(o->'discounted') <> 6 then
    raise exception 'home discounted count wrong: %', jsonb_array_length(o->'discounted');
  end if;
  if jsonb_array_length(o->'newest') <> 12 then
    raise exception 'home newest must be capped at 12, got %', jsonb_array_length(o->'newest');
  end if;
  if (o->'newest'->0->>'slug') <> 'home-18' or (o->'newest'->1->>'slug') <> 'home-17' then
    raise exception 'newest order wrong: % / %', o->'newest'->0->>'slug', o->'newest'->1->>'slug';
  end if;
  for i in 0 .. jsonb_array_length(o->'discounted') - 1 loop
    if (o->'discounted'->i->>'compare_at')::bigint <= (o->'discounted'->i->>'price')::bigint then
      raise exception 'discounted item is not discounted: %', o->'discounted'->i;
    end if;
    if o->'discounted'->i ? 'cost' or o->'discounted'->i ? 'purchase_price'
       or o->'discounted'->i ? 'profit' or o->'discounted'->i ? 'cogs' then
      raise exception 'home payload leaks private fields: %', o->'discounted'->i;
    end if;
  end loop;
  if o::text like '%home-hidden%' or o::text like '%home-archived%' then
    raise exception 'hidden/archived product leaked into home: %', o;
  end if;

  -- when nothing is discounted or visible the arrays are empty (sections hide)
  update public.product_storefront set storefront_visible = false;
  o := public.storefront_home();
  if o->'products' <> '[]'::jsonb or o->'discounted' <> '[]'::jsonb or o->'newest' <> '[]'::jsonb then
    raise exception 'empty home must return empty product arrays: %', o;
  end if;
end $$;
