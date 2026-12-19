-- tests/storefront_admin.sql — Phase 2 admin writes + filtered search.
-- Runs inside BEGIN/ROLLBACK from tools/run-sql-tests.mjs.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  b uuid; p uuid; p2 uuid; v uuid; c uuid; o jsonb; n int; v_err text;
begin
  insert into public.brands (name, name_key) values ('برند ادمین', 'برندادمین') returning id into b;
  perform public.save_brand_storefront(b, jsonb_build_object(
    'slug', 'brand-admin', 'description', 'توضیح برند'));

  insert into public.products (name, brand_id, sale_price, purchase_price, stock, available)
    values ('کرم ادمین', b, 500000, 300000, 10, true) returning id into p;
  insert into public.product_variants (product_id, name, stock, available)
    values (p, '۵۰', 10, true) returning id into v;
  insert into public.products (name, sale_price, stock, available)
    values ('محصول دوم', 100000, 5, true) returning id into p2;

  perform public.save_product_storefront(p, jsonb_build_object(
    'slug', 'cream-admin', 'storefront_visible', true,
    'short_description', 'کوتاه', 'description', 'کامل',
    'compare_at_price', 600000, 'detail_volume', '۵۰'));

  perform public.add_product_media(p, 'x/1.webp', 'image', 'عکس', 0);
  perform public.add_product_media(p, 'x/2.webp', 'image', 'عکس ۲', 1);

  c := public.save_category(null, 'مراقبت', 'skin-admin', '', '', 1, true, '', '');
  -- updating without p_image_path (null) keeps the stored category image;
  -- an explicit '' clears it.
  perform public.save_category(c, 'مراقبت', 'skin-admin', 'cat/image.webp');
  perform public.save_category(c, 'مراقبت', 'skin-admin', null);
  if (select image_path from public.categories where id = c) <> 'cat/image.webp' then
    raise exception 'save_category cleared image_path on null update';
  end if;
  perform public.save_category(c, 'مراقبت', 'skin-admin', '');
  if (select image_path from public.categories where id = c) <> '' then
    raise exception 'save_category did not clear image_path on empty string';
  end if;
  perform public.set_product_categories(p, array[c], c);
  if (select count(*) from public.product_categories where product_id = p and is_primary) <> 1 then
    raise exception 'primary category flag not set';
  end if;

  -- regression: saving with NO primary (p_primary is null) must not raise
  -- 'null value in column "is_primary" ... violates not-null constraint'
  perform public.set_product_categories(p, array[c], null);
  if exists (select 1 from public.product_categories where product_id = p and is_primary) then
    raise exception 'a null primary left an is_primary row';
  end if;
  if (select count(*) from public.product_categories where product_id = p) <> 1 then
    raise exception 'category assignment lost with a null primary';
  end if;
  perform public.set_product_categories(p, array[c], c);

  -- the public detail now carries the admin data
  o := public.storefront_product('cream-admin');
  if o is null then raise exception 'product detail missing after admin save'; end if;
  if (o->>'compare_at')::bigint <> 600000 then raise exception 'compare_at not saved'; end if;
  if jsonb_array_length(o->'images') <> 2 then raise exception 'media not saved'; end if;
  if (o->'details'->>'volume') <> '۵۰' then raise exception 'details not saved'; end if;

  -- filtered search
  o := public.storefront_search('کرم', null, null, null, null, null, null, 'newest', 24, 0);
  if (o->>'total')::int <> 1 then raise exception 'search total wrong: %', o->>'total'; end if;
  if (o->'items'->0->>'slug') <> 'cream-admin' then raise exception 'search item wrong'; end if;
  if (o->'items'->0->>'discount_pct')::int <> 17 then raise exception 'discount_pct wrong: %', o->'items'->0->>'discount_pct'; end if;

  o := public.storefront_search(null, 'brand-admin', null, null, null, null, null, 'newest', 24, 0);
  if (o->>'total')::int <> 1 then raise exception 'brand filter wrong'; end if;
  o := public.storefront_search(null, null, 'skin-admin', null, null, null, null, 'newest', 24, 0);
  if (o->>'total')::int <> 1 then raise exception 'category filter wrong'; end if;
  o := public.storefront_search(null, null, null, 600000, null, null, null, 'newest', 24, 0);
  if (o->>'total')::int <> 0 then raise exception 'min price filter wrong'; end if;
  o := public.storefront_search(null, null, null, null, 600000, null, null, 'newest', 24, 0);
  if (o->>'total')::int <> 1 then raise exception 'max price filter wrong'; end if;
  o := public.storefront_search(null, null, null, null, null, true, true, 'price_asc', 24, 0);
  if (o->>'total')::int <> 1 then raise exception 'available/discounted filter wrong'; end if;

  -- visibility toggle
  perform public.set_product_visibility(p, false);
  o := public.storefront_search(null, null, null, null, null, null, null, 'newest', 24, 0);
  if (o->>'total')::int <> 0 then raise exception 'unpublished product still in search'; end if;
  perform public.set_product_visibility(p, true);

  -- slug conflicts
  begin
    perform public.save_product_storefront(p2, jsonb_build_object('slug', 'cream-admin'));
    raise exception 'duplicate slug was accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%duplicate slug%' then raise; end if;
    if v_err not like '%قبلاً%' then raise exception 'unexpected duplicate-slug error: %', v_err; end if;
  end;
  begin
    perform public.save_category(null, 'دسته دوم', 'skin-admin');
    raise exception 'duplicate category slug was accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%duplicate category%' then raise; end if;
    if v_err not like '%قبلاً%' then raise exception 'unexpected duplicate-category error: %', v_err; end if;
  end;

  -- non-member is refused by every admin write
  perform set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);
  set local role authenticated;
  begin
    perform public.save_product_storefront(p, '{}'::jsonb);
    raise exception 'non-member saved storefront';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%non-member saved%' then raise; end if;
    if v_err not like '%دسترسی غیرمجاز%' then raise exception 'unexpected non-member error: %', v_err; end if;
  end;
  reset role;
  perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
end $$;