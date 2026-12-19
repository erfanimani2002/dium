-- ==========================================================================
--  014_storefront_hero_category_media.sql — storefront hero + category images
--
--  * settings: storefront_hero_desktop / storefront_hero_mobile image paths
--    (stored in the product-media bucket, validated by set_setting).
--  * storefront_settings(): exposes hero_desktop / hero_mobile.
--  * storefront_home() / storefront_category(): a category without its own
--    image_path falls back to the first visible product photo in that
--    category (image_kind = 'product'; uploaded category images are 'media').
--
--  Additive, idempotent, one transaction. Rollback: 014_..._down.sql.
--  Mirror the final DDL into setup.sql (sections 11 and 15).
-- ==========================================================================

begin;

create or replace function public.set_setting(p_key text, p_value text)
returns void language plpgsql security definer set search_path = public as $$
declare v text := trim(coalesce(p_value, ''));
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if p_key is null then raise exception 'کلید تنظیم نامعتبر است'; end if;

  if p_key in ('post_fee', 'rounding_step', 'low_stock_threshold') then
    if v !~ '^[0-9]{1,15}$' then raise exception 'مقدار تنظیم باید عدد صحیح باشد'; end if;
  elsif p_key = 'snapp_multiplier' then
    if v !~ '^[0-9]+(\.[0-9]+)?$' or v::numeric <= 0 or v::numeric > 10 then
      raise exception 'ضریب اسنپ‌پی نامعتبر است';
    end if;
  elsif p_key in ('telegram_paused', 'allow_negative_stock') then
    if v not in ('0', '1', 'true', 'false') then raise exception 'مقدار تنظیم نامعتبر است'; end if;
    v := case when v in ('1', 'true') then '1' else '0' end;
  elsif p_key = 'expense_categories' then
    if jsonb_typeof(v::jsonb) <> 'array' then raise exception 'دسته‌های هزینه نامعتبر است'; end if;
  elsif p_key in ('storefront_bank_name', 'storefront_card_holder') then
    if char_length(v) > 80 then raise exception 'حداکثر ۸۰ کاراکتر است'; end if;
  elsif p_key = 'storefront_card_number' then
    if v <> '' and v !~ '^[0-9 \-]{8,40}$' then raise exception 'شماره کارت نامعتبر است'; end if;
  elsif p_key in ('storefront_hero_desktop', 'storefront_hero_mobile') then
    if char_length(v) > 300 or (v <> '' and (v !~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$' or v like '%..%')) then
      raise exception 'نشانی تصویر نامعتبر است';
    end if;
  else
    raise exception 'کلید تنظیم ناشناخته است';
  end if;

  insert into public.settings (key, value) values (p_key, v)
  on conflict (key) do update set value = excluded.value;
end;
$$;

create or replace function public.storefront_settings()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'post_fee', public.setting_int('post_fee', 190000),
    'bank_name', coalesce((select value from public.settings where key = 'storefront_bank_name'), ''),
    'card_number', coalesce((select value from public.settings where key = 'storefront_card_number'), ''),
    'card_holder', coalesce((select value from public.settings where key = 'storefront_card_holder'), ''),
    'hero_desktop', coalesce((select value from public.settings where key = 'storefront_hero_desktop'), ''),
    'hero_mobile', coalesce((select value from public.settings where key = 'storefront_hero_mobile'), '')
  );
$$;
revoke all on function public.storefront_settings() from public, anon, authenticated, service_role;
grant execute on function public.storefront_settings() to anon, authenticated, service_role;

create or replace function public.storefront_category(p_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'id', c.id, 'name', c.name, 'slug', c.slug,
    'image', coalesce(nullif(c.image_path, ''), fb.image, ''),
    'image_kind', case
      when nullif(c.image_path, '') is not null then 'media'
      when fb.image is not null then 'product'
      else ''
    end,
    'seo_title', c.seo_title, 'seo_description', c.seo_description,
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
    left join lateral (
      select v.image
        from public.storefront_visible_products v
        join public.product_categories pc on pc.product_id = v.id
       where pc.category_id = c.id and coalesce(v.image, '') <> ''
       order by v.sort_order, v.created_at desc
       limit 1
    ) fb on true
   where lower(c.slug) = lower(trim(coalesce(p_slug, '')))
     and c.active
   limit 1;
$$;

create or replace function public.storefront_home()
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'categories', (select coalesce(jsonb_agg(jsonb_build_object(
                        'id', c.id, 'name', c.name, 'slug', c.slug,
                        'image', coalesce(nullif(c.image_path, ''), fb.image, ''),
                        'image_kind', case
                          when nullif(c.image_path, '') is not null then 'media'
                          when fb.image is not null then 'product'
                          else ''
                        end,
                        'icon', c.icon)
                        order by c.sort_order, c.name), '[]'::jsonb)
                     from public.categories c
                     left join lateral (
                       select v.image
                         from public.storefront_visible_products v
                         join public.product_categories pc on pc.product_id = v.id
                        where pc.category_id = c.id and coalesce(v.image, '') <> ''
                        order by v.sort_order, v.created_at desc
                        limit 1
                     ) fb on true
                     where c.active),
    'brands', public.storefront_brands(),
    'products', public.storefront_catalog(12, 0)
  );
$$;
revoke all on function public.storefront_category(text) from public, anon, authenticated, service_role;
revoke all on function public.storefront_home() from public, anon, authenticated, service_role;
grant execute on function public.storefront_category(text) to anon, authenticated, service_role;
grant execute on function public.storefront_home() to anon, authenticated, service_role;

notify pgrst, 'reload schema';

commit;
