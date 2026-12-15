-- ==========================================================================
--  002_storefront_foundation.sql — additive public-storefront catalog layer
--
--  Adds the storefront-only data (categories, slug/description/SEO, media,
--  brand presentation, variant swatches) as SIDECAR tables, so the hot
--  Manager tables (products/brands/orders) keep their existing shape.
--
--  Public reads go through narrow SECURITY DEFINER RPCs that return an
--  explicit safe projection (no cost, profit, stock count or customer data).
--  Anon never gets a table grant; the internal view is not granted to anyone.
--
--  Publication default is FALSE: existing products stay private until the
--  owner publishes them. Archived/unpublished products never leak.
--
--  Idempotent, additive, one transaction. Rollback: 002_..._down.sql.
--  Mirror the final DDL into setup.sql (section 11).
-- ==========================================================================

begin;

-- ------------------------------------------------------------- 1. categories
create table if not exists public.categories (
  id              uuid primary key default gen_random_uuid(),
  name            text not null,
  slug            text not null,
  image_path      text not null default '',
  icon            text not null default '',
  sort_order      integer not null default 0,
  active          boolean not null default true,
  seo_title       text not null default '',
  seo_description text not null default '',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create unique index if not exists categories_slug_key on public.categories (lower(slug));
create index if not exists categories_active_idx on public.categories (active, sort_order);
alter table public.categories enable row level security;

-- ------------------------------------- 2. product <-> category (many-to-many)
create table if not exists public.product_categories (
  product_id  uuid not null references public.products(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete cascade,
  is_primary  boolean not null default false,
  primary key (product_id, category_id)
);
create index if not exists product_categories_category_idx on public.product_categories (category_id);
create unique index if not exists product_categories_one_primary_idx
  on public.product_categories (product_id) where is_primary;
alter table public.product_categories enable row level security;

-- ------------------------------- 3. product storefront sidecar (identity/SEO)
create table if not exists public.product_storefront (
  product_id         uuid primary key references public.products(id) on delete cascade,
  slug               text,
  storefront_visible boolean not null default false,
  short_description  text not null default '',
  description        text not null default '',
  seo_title          text not null default '',
  seo_description    text not null default '',
  compare_at_price   bigint check (compare_at_price is null or compare_at_price >= 0),
  detail_shade_code  text not null default '',
  detail_volume      text not null default '',
  detail_weight      text not null default '',
  detail_country     text not null default '',
  detail_skin_type   text not null default '',
  detail_usage       text not null default '',
  detail_ingredients text not null default '',
  detail_how_to_use  text not null default '',
  detail_warnings    text not null default '',
  detail_authenticity text not null default '',
  search_key         text not null default '',
  updated_at         timestamptz not null default now()
);
create unique index if not exists product_storefront_slug_key
  on public.product_storefront (lower(slug)) where slug is not null;
create index if not exists product_storefront_visible_idx
  on public.product_storefront (storefront_visible);
alter table public.product_storefront enable row level security;

-- ------------------------------------ 4. ordered media (gallery + optional video)
create table if not exists public.product_media (
  id         uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  kind       text not null default 'image' check (kind in ('image', 'video')),
  path       text not null,
  alt        text not null default '',
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists product_media_product_idx on public.product_media (product_id, sort_order);
alter table public.product_media enable row level security;

-- ------------------------------------------------ 5. brand storefront sidecar
create table if not exists public.brand_storefront (
  brand_id        uuid primary key references public.brands(id) on delete cascade,
  slug            text,
  logo_path       text not null default '',
  banner_path     text not null default '',
  description     text not null default '',
  seo_title       text not null default '',
  seo_description text not null default '',
  updated_at      timestamptz not null default now()
);
create unique index if not exists brand_storefront_slug_key
  on public.brand_storefront (lower(slug)) where slug is not null;
alter table public.brand_storefront enable row level security;

-- ------------------------------------- 6. variant swatches (nullable columns)
alter table public.product_variants add column if not exists swatch_color text;
alter table public.product_variants add column if not exists swatch_image_path text;

-- ------------------------------------------- 7. RLS: manager reads, no anon
drop policy if exists categories_select on public.categories;
create policy categories_select on public.categories
  for select to authenticated using (public.is_member());

drop policy if exists product_categories_select on public.product_categories;
create policy product_categories_select on public.product_categories
  for select to authenticated using (public.is_member());

drop policy if exists product_storefront_select on public.product_storefront;
create policy product_storefront_select on public.product_storefront
  for select to authenticated using (public.is_member());

drop policy if exists product_media_select on public.product_media;
create policy product_media_select on public.product_media
  for select to authenticated using (public.is_member());

drop policy if exists brand_storefront_select on public.brand_storefront;
create policy brand_storefront_select on public.brand_storefront
  for select to authenticated using (public.is_member());

-- ------------------------- 8. internal safe view (never granted to a client)
-- Definer view: it runs as the migration owner and filters visibility itself.
-- Only the SECURITY DEFINER RPCs below read it.
create or replace view public.storefront_visible_products as
select
  p.id,
  s.slug,
  p.name,
  p.brand_id,
  coalesce(b.name, '') as brand,
  p.sale_price as price,
  s.compare_at_price,
  p.available,
  p.photo_path as image,
  s.short_description,
  p.sort_order,
  p.created_at,
  (select coalesce(jsonb_agg(jsonb_build_object('slug', c.slug, 'name', c.name)
                             order by c.sort_order, c.name), '[]'::jsonb)
     from public.product_categories pc
     join public.categories c on c.id = pc.category_id
    where pc.product_id = p.id and c.active) as categories
from public.products p
join public.product_storefront s on s.product_id = p.id
left join public.brands b on b.id = p.brand_id
where s.storefront_visible
  and s.slug is not null
  and not p.archived
  and (p.brand_id is null or not b.archived);

revoke all on public.storefront_visible_products from public, anon, authenticated, service_role;

-- --------------------------------------------- 9. public read RPCs (anon-safe)
create or replace function public.storefront_catalog(p_limit int default 24, p_offset int default 0)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(
           jsonb_build_object(
             'id', v.id, 'slug', v.slug, 'name', v.name, 'brand', v.brand,
             'price', v.price, 'compare_at', v.compare_at_price,
             'available', v.available, 'image', v.image,
             'short_description', v.short_description, 'categories', v.categories)
           order by v._ord), '[]'::jsonb)
    from (
      select id, slug, name, brand, price, compare_at_price, available, image,
             short_description, categories,
             row_number() over (order by sort_order, created_at desc) as _ord
        from public.storefront_visible_products
       order by sort_order, created_at desc
       limit greatest(1, least(coalesce(p_limit, 24), 60))
      offset greatest(0, coalesce(p_offset, 0))
    ) v;
$$;

create or replace function public.storefront_product(p_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', v.id, 'slug', v.slug, 'name', v.name, 'brand', v.brand,
    'price', v.price, 'compare_at', v.compare_at_price, 'available', v.available,
    'image', v.image,
    'short_description', v.short_description, 'categories', v.categories,
    'description', s.description,
    'seo_title', s.seo_title, 'seo_description', s.seo_description,
    'details', jsonb_build_object(
      'shade_code', s.detail_shade_code, 'volume', s.detail_volume,
      'weight', s.detail_weight, 'country', s.detail_country,
      'skin_type', s.detail_skin_type, 'usage', s.detail_usage,
      'ingredients', s.detail_ingredients, 'how_to_use', s.detail_how_to_use,
      'warnings', s.detail_warnings, 'authenticity', s.detail_authenticity),
    'images', (select coalesce(jsonb_agg(jsonb_build_object(
                        'path', m.path, 'alt', m.alt, 'kind', m.kind)
                        order by m.sort_order, m.created_at), '[]'::jsonb)
                 from public.product_media m where m.product_id = v.id),
    'variants', (select coalesce(jsonb_agg(jsonb_build_object(
                        'id', pv.id, 'name', pv.name,
                        'price', coalesce(pv.sale_price, v.price),
                        'available', pv.available,
                        'swatch_color', pv.swatch_color,
                        'swatch_image', pv.swatch_image_path)
                        order by pv.sort_order, pv.name), '[]'::jsonb)
                  from public.product_variants pv
                 where pv.product_id = v.id and not pv.archived))
  from public.storefront_visible_products v
  join public.product_storefront s on s.product_id = v.id
  where lower(v.slug) = lower(trim(coalesce(p_slug, '')))
  limit 1;
$$;

create or replace function public.storefront_brands()
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
           'id', b.id, 'name', b.name, 'slug', bs.slug,
           'logo', bs.logo_path, 'description', bs.description)
           order by b.name), '[]'::jsonb)
    from public.brands b
    join public.brand_storefront bs on bs.brand_id = b.id
   where not b.archived
     and bs.slug is not null
     and exists (select 1 from public.storefront_visible_products v where v.brand_id = b.id);
$$;

create or replace function public.storefront_brand(p_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', b.id, 'name', b.name, 'slug', bs.slug,
    'logo', bs.logo_path, 'banner', bs.banner_path, 'description', bs.description,
    'products', (select coalesce(jsonb_agg(jsonb_build_object(
                    'id', v.id, 'slug', v.slug, 'name', v.name, 'brand', v.brand,
                    'price', v.price, 'compare_at', v.compare_at_price,
                    'available', v.available, 'image', v.image,
                    'short_description', v.short_description, 'categories', v.categories)
                    order by v.sort_order, v.created_at desc), '[]'::jsonb)
                   from public.storefront_visible_products v where v.brand_id = b.id))
    from public.brands b
    join public.brand_storefront bs on bs.brand_id = b.id
   where lower(bs.slug) = lower(trim(coalesce(p_slug, '')))
     and not b.archived
   limit 1;
$$;

create or replace function public.storefront_category(p_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', c.id, 'name', c.name, 'slug', c.slug,
    'image', c.image_path, 'seo_title', c.seo_title, 'seo_description', c.seo_description,
    'products', (select coalesce(jsonb_agg(jsonb_build_object(
                    'id', v.id, 'slug', v.slug, 'name', v.name, 'brand', v.brand,
                    'price', v.price, 'compare_at', v.compare_at_price,
                    'available', v.available, 'image', v.image,
                    'short_description', v.short_description, 'categories', v.categories)
                    order by v.sort_order, v.created_at desc), '[]'::jsonb)
                   from public.storefront_visible_products v
                   join public.product_categories pc on pc.product_id = v.id
                  where pc.category_id = c.id))
    from public.categories c
   where lower(c.slug) = lower(trim(coalesce(p_slug, '')))
     and c.active
   limit 1;
$$;

create or replace function public.storefront_home()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'categories', (select coalesce(jsonb_agg(jsonb_build_object(
                        'id', c.id, 'name', c.name, 'slug', c.slug,
                        'image', c.image_path, 'icon', c.icon)
                        order by c.sort_order, c.name), '[]'::jsonb)
                     from public.categories c where c.active),
    'brands', public.storefront_brands(),
    'products', public.storefront_catalog(12, 0)
  );
$$;

-- new tables: no anon grants; manager may read; the backend keeps all
revoke all on public.categories, public.product_categories, public.product_storefront,
              public.product_media, public.brand_storefront
  from public, anon, authenticated, service_role;
grant select on public.categories, public.product_categories, public.product_storefront,
                public.product_media, public.brand_storefront to authenticated;
grant all on public.categories, public.product_categories, public.product_storefront,
             public.product_media, public.brand_storefront to service_role;

revoke all on function public.storefront_catalog(int, int)   from public, anon, authenticated, service_role;
revoke all on function public.storefront_product(text)       from public, anon, authenticated, service_role;
revoke all on function public.storefront_brands()            from public, anon, authenticated, service_role;
revoke all on function public.storefront_brand(text)         from public, anon, authenticated, service_role;
revoke all on function public.storefront_category(text)      from public, anon, authenticated, service_role;
revoke all on function public.storefront_home()              from public, anon, authenticated, service_role;

grant execute on function public.storefront_catalog(int, int) to anon, authenticated, service_role;
grant execute on function public.storefront_product(text)     to anon, authenticated, service_role;
grant execute on function public.storefront_brands()          to anon, authenticated, service_role;
grant execute on function public.storefront_brand(text)       to anon, authenticated, service_role;
grant execute on function public.storefront_category(text)    to anon, authenticated, service_role;
grant execute on function public.storefront_home()            to anon, authenticated, service_role;

notify pgrst, 'reload schema';

commit;