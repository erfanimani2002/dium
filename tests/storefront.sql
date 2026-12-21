-- tests/storefront.sql — public catalog reads, visibility and the anon surface.
-- Runs inside BEGIN/ROLLBACK from tools/run-sql-tests.mjs.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  b uuid; p uuid; p_hidden uuid; p_arch uuid; v uuid; c uuid; b2 uuid; p2 uuid;
  o jsonb; n int; v_err text;
begin
  insert into public.brands (name, name_key) values ('برند تست', 'برندتست') returning id into b;
  insert into public.brand_storefront (brand_id, slug, logo_path, description)
    values (b, 'brand-test', '', 'توضیح برند');

  insert into public.products (name, brand_id, photo_path, sale_price, purchase_price, stock, available)
    values ('کرم تست', b, 'x/photo.webp', 500000, 300000, 10, true) returning id into p;
  insert into public.product_variants (product_id, name, stock, available, swatch_color)
    values (p, '۵۰ میلی‌لیتر', 10, true, '#F0C5D4') returning id into v;
  insert into public.product_storefront
    (product_id, slug, storefront_visible, short_description, description, compare_at_price,
     detail_volume)
    values (p, 'cream-test', true, 'کوتاه', 'کامل', 600000, '۵۰ میلی‌لیتر');

  insert into public.categories (name, slug, sort_order, active)
    values ('مراقبت', 'skin', 1, true) returning id into c;
  insert into public.product_categories (product_id, category_id, is_primary)
    values (p, c, true);
  insert into public.product_media (product_id, kind, path, alt, sort_order)
    values (p, 'image', 'x/1.webp', 'عکس', 0),
           (p, 'image', 'x/2.webp', 'عکس ۲', 1);

  -- hidden + archived products must never appear
  insert into public.products (name, sale_price, stock, available)
    values ('مخفی', 100000, 5, true) returning id into p_hidden;
  insert into public.product_storefront (product_id, slug, storefront_visible)
    values (p_hidden, 'hidden', false);
  insert into public.products (name, sale_price, stock, available, archived)
    values ('بایگانی', 100000, 5, false, true) returning id into p_arch;
  insert into public.product_storefront (product_id, slug, storefront_visible)
    values (p_arch, 'archived', true);

  -- catalog: exactly the one visible product, with no private fields ---------
  o := public.storefront_catalog(24, 0);
  if jsonb_array_length(o) <> 1 then
    raise exception 'catalog must return 1 visible product, got %', jsonb_array_length(o);
  end if;
  if (o->0->>'slug') <> 'cream-test' then
    raise exception 'catalog slug wrong: %', o->0->>'slug';
  end if;
  if o->0 ? 'cost' or o->0 ? 'purchase_price' or o->0 ? 'stock'
     or o->0 ? 'profit' or o->0 ? 'cogs' then
    raise exception 'catalog leaks a private field: %', o->0;
  end if;

  -- product detail: safe fields + images + variants -------------------------
  o := public.storefront_product('cream-test');
  if o is null then raise exception 'product detail missing'; end if;
  if (o->>'price')::bigint <> 500000 or (o->>'compare_at')::bigint <> 600000 then
    raise exception 'price/compare wrong: % / %', o->>'price', o->>'compare_at';
  end if;
  if (o->>'image') <> 'x/photo.webp' then
    raise exception 'primary image missing: %', o->>'image';
  end if;
  if jsonb_array_length(o->'images') <> 2 then
    raise exception 'images wrong: %', jsonb_array_length(o->'images');
  end if;
  if jsonb_array_length(o->'variants') <> 1 then
    raise exception 'variants wrong: %', jsonb_array_length(o->'variants');
  end if;
  if o ? 'stock' or o ? 'phantom_stock' or o ? 'backorder_qty'
     or o->'variants'->0 ? 'stock' or o->'variants'->0 ? 'phantom_stock' then
    raise exception 'detail exposes a stock quantity: %', o;
  end if;
  if not coalesce((o->>'available')::boolean, false)
     or not coalesce((o->>'in_stock')::boolean, false)
     or not coalesce((o->'variants'->0->>'available')::boolean, false)
     or not coalesce((o->'variants'->0->>'in_stock')::boolean, false) then
    raise exception 'detail booleans wrong: %', o;
  end if;
  if o ? 'cost' or o ? 'purchase_price' or o ? 'profit' or o ? 'cogs' then
    raise exception 'detail leaks a private field';
  end if;
  if (o->'details'->>'volume') <> '۵۰ میلی‌لیتر' then
    raise exception 'details wrong: %', o->'details'->>'volume';
  end if;

  if public.storefront_product('hidden') is not null then
    raise exception 'a storefront_visible=false product leaked';
  end if;
  if public.storefront_product('archived') is not null then
    raise exception 'an archived product leaked';
  end if;
  if public.storefront_product('nope') is not null then
    raise exception 'an unknown slug must return null';
  end if;

  -- brand / category / home -------------------------------------------------
  o := public.storefront_brand('brand-test');
  if o is null or jsonb_array_length(o->'products') <> 1 then
    raise exception 'brand page wrong: %', o;
  end if;
  o := public.storefront_category('skin');
  if o is null or jsonb_array_length(o->'products') <> 1 then
    raise exception 'category page wrong: %', o;
  end if;
  -- no category image -> fall back to the first visible product photo
  if (o->>'image') <> 'x/photo.webp' or (o->>'image_kind') <> 'product' then
    raise exception 'category fallback image wrong: %', o;
  end if;
  -- an uploaded category image wins and is served from product-media
  update public.categories set image_path = 'cat/upload.webp' where id = c;
  o := public.storefront_category('skin');
  if (o->>'image') <> 'cat/upload.webp' or (o->>'image_kind') <> 'media' then
    raise exception 'category own image wrong: %', o;
  end if;
  update public.categories set image_path = '' where id = c;
  o := public.storefront_home();
  if jsonb_array_length(o->'categories') <> 1 or jsonb_array_length(o->'products') <> 1 then
    raise exception 'home wrong: %', o;
  end if;
  if (o->'categories'->0->>'image') <> 'x/photo.webp'
     or (o->'categories'->0->>'image_kind') <> 'product' then
    raise exception 'home category fallback image wrong: %', o->'categories'->0;
  end if;
  o := public.storefront_settings();
  if o is null or (o->>'post_fee') !~ '^[0-9]+$' then
    raise exception 'storefront_settings post_fee invalid: %', o;
  end if;

  -- hero images: validated paths, exposed publicly and easy to clear
  perform public.set_setting('storefront_hero_desktop', 'u/hero-d.webp');
  perform public.set_setting('storefront_hero_mobile', 'u/hero-m.webp');
  o := public.storefront_settings();
  if (o->>'hero_desktop') <> 'u/hero-d.webp' or (o->>'hero_mobile') <> 'u/hero-m.webp' then
    raise exception 'hero image settings wrong: %', o;
  end if;
  begin
    perform public.set_setting('storefront_hero_desktop', '../escape.webp');
    raise exception 'bad hero path accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%bad hero path%' then raise; end if;
    if v_err not like '%نامعتبر%' then raise exception 'unexpected hero path error: %', v_err; end if;
  end;
  perform public.set_setting('storefront_hero_desktop', '');
  if (public.storefront_settings()->>'hero_desktop') <> '' then
    raise exception 'clearing hero image setting failed';
  end if;

  -- a brand added in the manager (no brand_storefront row) still appears,
  -- with a derived slug and working brand page/search filter ---------------
  insert into public.brands (name, name_key) values ('Auto Brand', 'autobrand') returning id into b2;
  insert into public.products (name, brand_id, sale_price, stock, available)
    values ('محصول خودکار', b2, 200000, 5, true) returning id into p2;
  insert into public.product_storefront (product_id, slug, storefront_visible)
    values (p2, 'auto-product', true);
  o := public.storefront_brands();
  if jsonb_array_length(o) <> 2 then
    raise exception 'brands without a storefront row must be listed: %', o;
  end if;
  if not exists (select 1 from jsonb_array_elements(o) e where e->>'slug' = 'auto-brand') then
    raise exception 'derived brand slug missing: %', o;
  end if;
  o := public.storefront_brand('auto-brand');
  if o is null or (o->>'name') <> 'Auto Brand' then
    raise exception 'derived brand page failed: %', o;
  end if;
  o := public.storefront_search(null, 'auto-brand', null, null, null, null, null, 'newest', 24, 0);
  if (o->>'total')::int <> 1 then
    raise exception 'derived brand filter failed: %', o->>'total';
  end if;

  -- an archived brand hides its products ------------------------------------
  update public.brands set archived = true where id = b;
  if public.storefront_product('cream-test') is not null then
    raise exception 'an archived brand product leaked';
  end if;
  update public.brands set archived = false where id = b;

  -- publication toggle ------------------------------------------------------
  update public.product_storefront set storefront_visible = false where product_id = p;
  if public.storefront_product('cream-test') is not null then
    raise exception 'an unpublished product leaked';
  end if;
  update public.product_storefront set storefront_visible = true where product_id = p;

  -- the anon surface: no table grants, only the intended RPCs ---------------
  if has_table_privilege('anon', 'public.products', 'select') then
    raise exception 'anon must not have SELECT on products';
  end if;
  if has_table_privilege('anon', 'public.product_storefront', 'select') then
    raise exception 'anon must not have SELECT on product_storefront';
  end if;
  if not has_function_privilege('anon', 'public.storefront_product(text)', 'execute') then
    raise exception 'anon must be able to call storefront_product';
  end if;
  if not has_function_privilege('anon', 'public.storefront_catalog(int,int)', 'execute') then
    raise exception 'anon must be able to call storefront_catalog';
  end if;
  if has_function_privilege('anon',
       'public.create_order(jsonb,text,text,text,text,text,text,bigint,text,text,bigint,text,bigint,numeric)',
       'execute') then
    raise exception 'anon must not execute create_order';
  end if;

  perform set_config('request.jwt.claim.sub', '', true);
  set local role anon;
  o := public.storefront_product('cream-test');
  if o is null then raise exception 'anon product detail failed'; end if;
  begin
    perform 1 from public.products limit 1;
    raise exception 'anon was allowed to read public.products';
  exception when insufficient_privilege then
    null;
  end;
  reset role;
end $$;