-- 016_storefront_search_suggest.sql — Phase 12: smart search suggestions.
--
-- Adds the storefront autocomplete backend:
--   * search_fold / search_tokens / search_levenshtein / search_tokens_match —
--     pure helpers (Persian folding, token matching, bounded typo tolerance).
--   * storefront_search_suggest(query, limit) — ranked, typo-tolerant product
--     suggestions (name, brand, categories, short description).
--   * storefront_search(...) is redefined to use the same haystack and token
--     matching, so «مشاهدهٔ همهٔ نتایج» returns the same products the dropdown
--     offered.
--
-- Additive and idempotent: safe to run twice. No money or order data is touched.

begin;

-- ---------------------------------------------------------------- normalisation
-- One-to-one fold used by the highlight/token layer: Arabic variants become
-- their Persian/ASCII equivalents (ي→ی, ك→ک, ة→ه, أإآ→ا, ؤ→و, ئ→ی, ى→ی) and
-- Persian/Arabic digits become ASCII. Length is preserved on purpose so the
-- browser can map a match back to the original string.
create or replace function public.search_fold(p_text text)
returns text language sql immutable set search_path = public as $$
  select btrim(regexp_replace(
    regexp_replace(
      regexp_replace(
        translate(
          lower(normalize(coalesce(p_text, ''), NFKC)),
          U&'\064A\0649\0643\0629\0623\0625\0622\0624\0626\06C0\0660\0661\0662\0663\0664\0665\0666\0667\0668\0669\06F0\06F1\06F2\06F3\06F4\06F5\06F6\06F7\06F8\06F9',
          U&'\06CC\06CC\06A9\0647\0627\0627\0627\0648\06CC\0647' || '01234567890123456789'),
        '[' || chr(8204) || chr(8205) || chr(1600) ||
          U&'\064B-\0652\0670\06D6-\06ED' || ']', '', 'g'),
      '[^0-9a-z' || U&'\0621-\064A\066E-\06D3\06FA-\06FF' || ']+', ' ', 'g'),
    '\s+', ' ', 'g'), ' ');
$$;

create or replace function public.search_tokens(p_text text)
returns text[] language sql immutable set search_path = public as $$
  select coalesce(array_agg(t), '{}'::text[])
    from unnest(regexp_split_to_array(public.search_fold(p_text), '\s+')) t
   where t <> '';
$$;

-- Bounded Levenshtein (only called for short tokens; the abs-length guard keeps
-- the DP small). Used for «کرن» → «کرم» style typos.
create or replace function public.search_levenshtein(p_a text, p_b text)
returns integer language plpgsql immutable set search_path = public as $$
declare
  a text := coalesce(p_a, '');
  b text := coalesce(p_b, '');
  la integer := length(a);
  lb integer := length(b);
  prev integer[];
  cur integer[];
  i integer;
  j integer;
  cost integer;
begin
  if a = b then return 0; end if;
  if la = 0 then return lb; end if;
  if lb = 0 then return la; end if;
  if abs(la - lb) > 2 then return greatest(la, lb); end if;
  prev := array(select generate_series(0, lb));
  for i in 1..la loop
    cur := array[i];
    for j in 1..lb loop
      cost := case when substr(a, i, 1) = substr(b, j, 1) then 0 else 1 end;
      cur := cur || least(prev[j + 1] + 1, cur[j] + 1, prev[j] + cost);
    end loop;
    prev := cur;
  end loop;
  return prev[lb + 1];
end $$;

-- Every query token must appear (as a substring) or be within one edit
-- (two for tokens of six or more characters) of a haystack token.
create or replace function public.search_tokens_match(p_query text, p_hay text)
returns boolean language plpgsql immutable set search_path = public as $$
declare
  v_terms text[] := public.search_tokens(p_query);
  v_words text[] := public.search_tokens(p_hay);
  v_hay text := public.search_fold(p_hay);
  t text;
  w text;
  ok boolean;
begin
  if coalesce(array_length(v_terms, 1), 0) = 0 then return false; end if;
  if v_hay = '' then return false; end if;
  foreach t in array v_terms loop
    if t = '' then continue; end if;
    if position(t in v_hay) > 0 then continue; end if;
    ok := false;
    if length(t) >= 3 then
      foreach w in array v_words loop
        if w <> '' and left(w, 1) = left(t, 1) and abs(length(w) - length(t)) <= 1
           and public.search_levenshtein(t, w) <= (case when length(t) >= 6 then 2 else 1 end) then
          ok := true;
          exit;
        end if;
      end loop;
    end if;
    if not ok then return false; end if;
  end loop;
  return true;
end $$;

-- ---------------------------------------------------------------- suggestions
-- Ranked, typo-tolerant suggestions for the header search. Returns
-- { query, total, items } where total counts every match (including
-- unavailable products, for the «مشاهدهٔ همهٔ نتایج» label) and items is the
-- limited, ranked list. Unavailable products are hidden while any available
-- product matches; they are shown (and marked) only when nothing is in stock.
create or replace function public.storefront_search_suggest(
  p_query text default null,
  p_limit integer default 8
) returns jsonb language sql stable security definer set search_path = public as $$
  with q as (
    select public.search_fold(left(coalesce(p_query, ''), 80)) as key,
           public.brand_name_key(left(coalesce(p_query, ''), 80)) as compact
  ),
  base as (
    select v.id, v.slug, v.name, v.brand, v.price, v.compare_at_price, v.available,
           v.image, v.sort_order, v.created_at,
           public.brand_name_key(v.name) as name_key,
           public.brand_name_key(v.brand) as brand_key,
           public.brand_name_key(v.name || ' ' || v.brand || ' ' ||
             coalesce(v.short_description, '') || ' ' || coalesce(ct.text, '')) as hay_key,
           public.search_fold(v.name || ' ' || v.brand || ' ' ||
             coalesce(v.short_description, '') || ' ' || coalesce(ct.text, '')) as hay_fold
      from public.storefront_visible_products v
      left join lateral (
        select string_agg(c->>'name', ' ') as text
          from jsonb_array_elements(v.categories) c
      ) ct on true
  ),
  matched as (
    select b.*,
           (case
              when q.compact <> '' and position(q.compact in b.name_key) > 0 then 120
              when q.compact <> '' and position(q.compact in b.brand_key) > 0 then 100
              when q.compact <> '' and position(q.compact in b.hay_key) > 0 then 80
              else 0
            end)
           + case when public.search_tokens_match(q.key, b.hay_fold) then 40 else 0 end
           as score
      from base b, q
     where length(q.compact) >= 2
       and (position(left(q.compact, 2) in b.hay_key) > 0
            or public.search_tokens_match(q.key, b.hay_fold))
  ),
  hits as (
    select m.* from matched m where m.score > 0
  ),
  available_hits as (
    select count(*)::int as n from hits where available
  ),
  visible as (
    select h.* from hits h, available_hits a
     where h.available or a.n = 0
  ),
  ranked as (
    select v.*,
           row_number() over (
             order by v.score desc, v.available desc, v.sort_order, v.created_at desc, v.id
           ) as rank
      from visible v
  )
  select jsonb_build_object(
    'query', coalesce(p_query, ''),
    'total', (select count(*) from hits),
    'items', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'slug', r.slug, 'name', r.name, 'brand', r.brand,
        'price', r.price, 'compare_at', r.compare_at_price,
        'available', r.available, 'image', r.image,
        'discount_pct', case when r.compare_at_price is not null and r.compare_at_price > r.price
                             then round((r.compare_at_price - r.price)::numeric * 100 / r.compare_at_price)::int
                             else 0 end,
        'matched', case
                     when position((select compact from q) in r.name_key) > 0 then 'name'
                     when position((select compact from q) in r.brand_key) > 0 then 'brand'
                     else 'keyword'
                   end,
        'score', r.score
      ) order by r.rank), '[]'::jsonb)
      from ranked r
      where r.rank <= greatest(1, least(coalesce(p_limit, 8), 12))
    )
  );
$$;

-- ---------------------------------------------------------------- full search
-- Same haystack as the suggestions (name + brand + categories + short
-- description) and the same typo tolerance, so the results page and the
-- dropdown always agree. Filters/sort/pagination are unchanged.
create or replace function public.storefront_search(
  p_query text default null,
  p_brand text default null,
  p_category text default null,
  p_min_price bigint default null,
  p_max_price bigint default null,
  p_available boolean default null,
  p_discounted boolean default null,
  p_sort text default 'newest',
  p_limit integer default 24,
  p_offset integer default 0
) returns jsonb language sql stable security definer set search_path = public as $$
  with base as (
    select v.*,
           (select coalesce(string_agg(c->>'name', ' '), '')
              from jsonb_array_elements(v.categories) c) as cat_text
      from public.storefront_visible_products v
  ), filtered as (
    select b.*,
           (select coalesce(sum((i->>'qty')::int), 0)
              from public.orders o, jsonb_array_elements(o.items) i
             where o.status <> 'cancelled'
               and (i->>'product_id')::uuid = b.id) as sales_qty
      from base b
     where (p_brand is null or p_brand = '' or exists (
              select 1 from public.brands br
              left join public.brand_storefront bs on bs.brand_id = br.id
               where br.id = b.brand_id
                 and lower(public.brand_effective_slug(br.id, br.name, bs.slug)) = lower(btrim(p_brand))))
       and (p_category is null or p_category = '' or exists (
              select 1 from public.product_categories pc
                join public.categories c on c.id = pc.category_id
               where pc.product_id = b.id and lower(c.slug) = lower(p_category)))
       and (p_min_price is null or b.price >= p_min_price)
       and (p_max_price is null or b.price <= p_max_price)
       and (p_available is null or b.available = p_available)
       and (p_discounted is null or p_discounted = false
            or (b.compare_at_price is not null and b.compare_at_price > b.price))
       and (p_query is null or trim(p_query) = ''
            or public.brand_name_key(p_query) = ''
            or position(public.brand_name_key(p_query)
                        in public.brand_name_key(b.name || ' ' || b.brand || ' ' ||
                             coalesce(b.short_description, '') || ' ' || b.cat_text)) > 0
            or public.search_tokens_match(public.search_fold(p_query),
                 public.search_fold(b.name || ' ' || b.brand || ' ' ||
                   coalesce(b.short_description, '') || ' ' || b.cat_text)))
  ), ordered as (
    select f.*,
           row_number() over (order by
             case when p_sort = 'price_asc' then f.price end asc nulls last,
             case when p_sort = 'price_desc' then f.price end desc nulls last,
             case when p_sort = 'best' then f.sales_qty end desc nulls last,
             case when p_sort is null or p_sort in ('newest', '') then f.created_at end desc nulls last,
             f.sort_order, f.name) as ord
      from filtered f
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'items', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', o.id, 'slug', o.slug, 'name', o.name, 'brand', o.brand,
        'price', o.price, 'compare_at', o.compare_at_price,
        'available', o.available, 'image', o.image,
        'short_description', o.short_description, 'categories', o.categories,
        'discount_pct', case when o.compare_at_price is not null and o.compare_at_price > o.price
                             then round((o.compare_at_price - o.price)::numeric * 100 / o.compare_at_price)::int
                             else 0 end)
        order by o.ord), '[]'::jsonb)
      from ordered o
      where o.ord > greatest(0, coalesce(p_offset, 0))
        and o.ord <= greatest(0, coalesce(p_offset, 0)) + greatest(1, least(coalesce(p_limit, 24), 60)))
  );
$$;

-- ---------------------------------------------------------------- grants
revoke all on function public.search_fold(text) from public, anon, authenticated, service_role;
revoke all on function public.search_tokens(text) from public, anon, authenticated, service_role;
revoke all on function public.search_levenshtein(text, text) from public, anon, authenticated, service_role;
revoke all on function public.search_tokens_match(text, text) from public, anon, authenticated, service_role;

revoke all on function public.storefront_search_suggest(text, integer) from public, anon, authenticated, service_role;
grant execute on function public.storefront_search_suggest(text, integer) to anon, authenticated, service_role;

revoke all on function public.storefront_search(text, text, text, bigint, bigint, boolean, boolean, text, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.storefront_search(text, text, text, bigint, bigint, boolean, boolean, text, integer, integer) to anon, authenticated, service_role;

notify pgrst, 'reload schema';

commit;
