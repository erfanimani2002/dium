-- ==========================================================================
--  015_storefront_hero_slides.sql — Phase 11: storefront hero slider
--
--  * public.storefront_hero_slides: ordered slides with desktop/mobile image
--    paths, a per-slide CTA label + href, and an enabled flag.
--  * settings: storefront_hero_interval (seconds, 0 = no autoplay, default 5).
--  * storefront_home(): exposes enabled slides (ordered) + hero_interval.
--  * Admin RPCs: admin_hero_slides(), save_hero_slide(), delete_hero_slide(),
--    set_hero_slide_enabled(), reorder_hero_slides().
--  * Carries an existing legacy single hero (storefront_hero_desktop /
--    storefront_hero_mobile) into a first slide so production keeps working.
--
--  Additive, idempotent, one transaction. Rollback: 015_..._down.sql.
--  Mirror the final DDL into setup.sql (section 19).
-- ==========================================================================

begin;

create table if not exists public.storefront_hero_slides (
  id           uuid primary key default gen_random_uuid(),
  desktop_path text not null default '',
  mobile_path  text not null default '',
  cta_label    text not null default '',
  cta_href     text not null default '/shop',
  enabled      boolean not null default true,
  sort_order   integer not null default 0,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now()
);

alter table public.storefront_hero_slides enable row level security;

drop policy if exists hero_slides_select on public.storefront_hero_slides;
create policy hero_slides_select on public.storefront_hero_slides
  for select to authenticated using (public.is_member());

revoke all on public.storefront_hero_slides from public, anon, authenticated, service_role;
grant select on public.storefront_hero_slides to authenticated;
grant all on public.storefront_hero_slides to service_role;

-- Seed the interval setting once (0 = off, default 5 seconds).
insert into public.settings (key, value) values ('storefront_hero_interval', '5')
on conflict (key) do nothing;

-- Carry a pre-slider hero image setting into a first slide (once, only when
-- the table is still empty and legacy paths exist).
insert into public.storefront_hero_slides
  (desktop_path, mobile_path, cta_label, cta_href, enabled, sort_order)
select
  coalesce((select value from public.settings where key = 'storefront_hero_desktop'), ''),
  coalesce((select value from public.settings where key = 'storefront_hero_mobile'), ''),
  'شروع خرید',
  '/shop',
  true,
  0
where (
    coalesce((select value from public.settings where key = 'storefront_hero_desktop'), '') <> ''
    or coalesce((select value from public.settings where key = 'storefront_hero_mobile'), '') <> ''
  )
  and not exists (select 1 from public.storefront_hero_slides);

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
  elsif p_key = 'storefront_hero_interval' then
    if v !~ '^[0-9]{1,2}$' or v::int > 60 then
      raise exception 'فاصله چرخش باید بین ۰ تا ۶۰ ثانیه باشد';
    end if;
    v := v::int::text;
  else
    raise exception 'کلید تنظیم ناشناخته است';
  end if;

  insert into public.settings (key, value) values (p_key, v)
  on conflict (key) do update set value = excluded.value;
end;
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
    'products', public.storefront_catalog(12, 0),
    'hero_interval', public.setting_int('storefront_hero_interval', 5),
    'hero_slides', (select coalesce(jsonb_agg(jsonb_build_object(
                        'id', s.id,
                        'desktop', s.desktop_path,
                        'mobile', s.mobile_path,
                        'cta_label', s.cta_label,
                        'cta_href', s.cta_href)
                        order by s.sort_order, s.created_at), '[]'::jsonb)
                     from public.storefront_hero_slides s
                     where s.enabled
                       and (s.desktop_path <> '' or s.mobile_path <> ''))
  );
$$;
revoke all on function public.storefront_home() from public, anon, authenticated, service_role;
grant execute on function public.storefront_home() to anon, authenticated, service_role;

create or replace function public.admin_hero_slides()
returns jsonb language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  return coalesce((
    select jsonb_agg(jsonb_build_object(
      'id', s.id,
      'desktop', s.desktop_path,
      'mobile', s.mobile_path,
      'cta_label', s.cta_label,
      'cta_href', s.cta_href,
      'enabled', s.enabled,
      'sort_order', s.sort_order,
      'created_at', s.created_at) order by s.sort_order, s.created_at)
    from public.storefront_hero_slides s), '[]'::jsonb);
end;
$$;

create or replace function public.save_hero_slide(
  p_id uuid default null,
  p_desktop text default '',
  p_mobile text default '',
  p_cta_label text default '',
  p_cta_href text default '/shop',
  p_enabled boolean default true
) returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_id uuid := p_id;
  v_desktop text := trim(coalesce(p_desktop, ''));
  v_mobile text := trim(coalesce(p_mobile, ''));
  v_label text := trim(coalesce(p_cta_label, ''));
  v_href text := trim(coalesce(p_cta_href, ''));
  v_enabled boolean := coalesce(p_enabled, true);
  v_before jsonb;
  v_sort integer;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if char_length(v_desktop) > 300 or (v_desktop <> '' and (v_desktop !~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$' or v_desktop like '%..%')) then
    raise exception 'نشانی تصویر نامعتبر است';
  end if;
  if char_length(v_mobile) > 300 or (v_mobile <> '' and (v_mobile !~ '^[A-Za-z0-9][A-Za-z0-9._/-]*$' or v_mobile like '%..%')) then
    raise exception 'نشانی تصویر نامعتبر است';
  end if;
  if v_desktop = '' and v_mobile = '' then raise exception 'حداقل یک تصویر برای اسلاید لازم است'; end if;
  if char_length(v_label) > 40 then raise exception 'متن دکمه حداکثر ۴۰ کاراکتر است'; end if;
  if v_href = '' then v_href := '/shop'; end if;
  if char_length(v_href) > 500 or (v_href !~ '^/' and v_href !~* '^https?://') or v_href like '//%' or v_href ~ '\s' then
    raise exception 'نشانی دکمه نامعتبر است';
  end if;

  if v_id is null then
    select coalesce(max(sort_order) + 1, 0) into v_sort from public.storefront_hero_slides;
    insert into public.storefront_hero_slides
      (desktop_path, mobile_path, cta_label, cta_href, enabled, sort_order)
    values (v_desktop, v_mobile, v_label, v_href, v_enabled, v_sort)
    returning id into v_id;
    perform public.audit_write('storefront_hero_slides', v_id::text, 'create', null,
      jsonb_build_object('desktop', v_desktop, 'mobile', v_mobile,
        'cta_label', v_label, 'cta_href', v_href, 'enabled', v_enabled));
  else
    select to_jsonb(s) into v_before from public.storefront_hero_slides s where s.id = v_id for update;
    if not found then raise exception 'اسلاید پیدا نشد'; end if;
    update public.storefront_hero_slides
       set desktop_path = v_desktop, mobile_path = v_mobile, cta_label = v_label,
           cta_href = v_href, enabled = v_enabled, updated_at = now()
     where id = v_id;
    perform public.audit_write('storefront_hero_slides', v_id::text, 'update', v_before,
      jsonb_build_object('desktop', v_desktop, 'mobile', v_mobile,
        'cta_label', v_label, 'cta_href', v_href, 'enabled', v_enabled));
  end if;
  return v_id;
end;
$$;

create or replace function public.delete_hero_slide(p_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare v_before jsonb;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  select to_jsonb(s) into v_before from public.storefront_hero_slides s where s.id = p_id for update;
  if v_before is null then raise exception 'اسلاید پیدا نشد'; end if;
  delete from public.storefront_hero_slides where id = p_id;
  perform public.audit_write('storefront_hero_slides', p_id::text, 'delete', v_before, null);
end;
$$;

create or replace function public.set_hero_slide_enabled(p_id uuid, p_enabled boolean)
returns void language plpgsql security definer set search_path = public as $$
declare v_before boolean;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  select enabled into v_before from public.storefront_hero_slides where id = p_id for update;
  if not found then raise exception 'اسلاید پیدا نشد'; end if;
  update public.storefront_hero_slides
     set enabled = coalesce(p_enabled, false), updated_at = now()
   where id = p_id;
  perform public.audit_write('storefront_hero_slides', p_id::text, 'toggle',
    jsonb_build_object('enabled', v_before),
    jsonb_build_object('enabled', coalesce(p_enabled, false)));
end;
$$;

create or replace function public.reorder_hero_slides(p_ids uuid[])
returns void language plpgsql security definer set search_path = public as $$
declare
  v_ids uuid[] := coalesce(p_ids, array[]::uuid[]);
  v_i integer;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if exists (
    select 1 from unnest(v_ids) x
     where not exists (select 1 from public.storefront_hero_slides s where s.id = x)
  ) then
    raise exception 'اسلاید پیدا نشد';
  end if;
  for v_i in 1 .. coalesce(array_length(v_ids, 1), 0) loop
    update public.storefront_hero_slides
       set sort_order = v_i - 1, updated_at = now()
     where id = v_ids[v_i];
  end loop;
  with rest as (
    select id, row_number() over (order by sort_order, created_at) as rn
      from public.storefront_hero_slides
     where id <> all(v_ids)
  )
  update public.storefront_hero_slides s
     set sort_order = coalesce(array_length(v_ids, 1), 0) + rest.rn - 1,
         updated_at = now()
    from rest
   where rest.id = s.id;
  perform public.audit_write('storefront_hero_slides', 'order', 'reorder', null, to_jsonb(v_ids));
end;
$$;

revoke all on function public.admin_hero_slides() from public, anon, authenticated, service_role;
revoke all on function public.save_hero_slide(uuid, text, text, text, text, boolean) from public, anon, authenticated, service_role;
revoke all on function public.delete_hero_slide(uuid) from public, anon, authenticated, service_role;
revoke all on function public.set_hero_slide_enabled(uuid, boolean) from public, anon, authenticated, service_role;
revoke all on function public.reorder_hero_slides(uuid[]) from public, anon, authenticated, service_role;

grant execute on function public.admin_hero_slides() to authenticated;
grant execute on function public.save_hero_slide(uuid, text, text, text, text, boolean) to authenticated;
grant execute on function public.delete_hero_slide(uuid) to authenticated;
grant execute on function public.set_hero_slide_enabled(uuid, boolean) to authenticated;
grant execute on function public.reorder_hero_slides(uuid[]) to authenticated;

notify pgrst, 'reload schema';

commit;
