-- tests/privileges.sql — no role may execute more than the intended RPCs,
-- and a signed-in non-member is refused by every write/report RPC.
--
-- The test bootstrap simulates Supabase's default privileges
-- (grant execute on functions to anon/authenticated/service_role), so the
-- allowlist below is the only executable surface setup.sql may leave behind.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  v_extra text;
  v_missing text;
begin
  ---------------------------------------------------------------- allowlist
  with expected(role, sig) as (
    values
      -- public tracking + public storefront reads (anon + signed in + backend)
      ('anon',          'storefront_brand(text)'),
      ('anon',          'storefront_brands()'),
      ('anon',          'storefront_catalog(integer,integer)'),
      ('anon',          'storefront_category(text)'),
      ('anon',          'storefront_home()'),
      ('anon',          'storefront_product(text)'),
      ('anon',          'storefront_search(text,text,text,bigint,bigint,boolean,boolean,text,integer,integer)'),
      ('anon',          'storefront_search_suggest(text,integer)'),
      ('anon',          'storefront_settings()'),
      ('anon',          'storefront_check_discount(text,text,bigint)'),
      ('anon',          'storefront_order_lookup(text,text)'),
      ('anon',          'storefront_order_summary(text,text)'),
      ('anon',          'storefront_place_order(jsonb,text,text,text,text,text,text,text,text,boolean,text,text)'),
      ('anon',          'storefront_check_backorder(jsonb)'),
      ('anon',          'storefront_submit_receipt(text,text,text,text,text)'),
      ('anon',          'track_orders(text,text)'),

      -- RLS helpers + every application RPC
      ('authenticated', 'is_member()'),
      ('authenticated', 'is_admin()'),
      ('authenticated', 'my_role()'),
      ('authenticated', 'add_expense(date,bigint,text,text)'),
      ('authenticated', 'adjust_stock(uuid,uuid,text,integer,text)'),
      ('authenticated', 'adjust_stock_batch(jsonb)'),
      ('authenticated', 'add_variants_batch(uuid,jsonb)'),
      ('authenticated', 'admin_delete_order(uuid)'),
      ('authenticated', 'admin_list_audit(integer)'),
      ('authenticated', 'admin_restore_order(bigint)'),
      ('authenticated', 'admin_update_order(uuid,jsonb)'),
      ('authenticated', 'archive_brand(uuid,boolean)'),
      ('authenticated', 'bulk_set_status(uuid[],text)'),
      ('authenticated', 'bulk_set_tracking(jsonb,boolean,boolean)'),
      ('authenticated', 'cancel_order(uuid)'),
      ('authenticated', 'create_order(jsonb,text,text,text,text,text,text,bigint,text,text,bigint,text,bigint,numeric)'),
      ('authenticated', 'create_return(uuid,jsonb,bigint,text,text)'),
      ('authenticated', 'create_telegram_link()'),
      ('authenticated', 'delete_brand(uuid)'),
      ('authenticated', 'delete_expense(uuid)'),
      ('authenticated', 'disconnect_telegram()'),
      ('authenticated', 'list_customers(text)'),
      ('authenticated', 'merge_brands(uuid,uuid)'),
      ('authenticated', 'my_notification_status()'),
      ('authenticated', 'remove_push_subscription(text)'),
      ('authenticated', 'report_brands(date,date)'),
      ('authenticated', 'report_expenses(date,date)'),
      ('authenticated', 'report_inventory()'),
      ('authenticated', 'report_payment_split(date,date)'),
      ('authenticated', 'report_products(date,date)'),
      ('authenticated', 'report_receivables()'),
      ('authenticated', 'report_series(date,date,text)'),
      ('authenticated', 'report_summary(date,date)'),
      ('authenticated', 'save_brand(uuid,text)'),
      ('authenticated', 'save_product(uuid,text,text,bigint,bigint,boolean,boolean,integer,integer,uuid,boolean,integer)'),
      ('authenticated', 'save_push_subscription(text,text,text,text)'),
      ('authenticated', 'save_variant(uuid,uuid,text,bigint,bigint,integer,boolean,integer,integer)'),
      ('authenticated', 'set_order_status(uuid,text,text,text)'),
      ('authenticated', 'set_pin(uuid,boolean,text)'),
      ('authenticated', 'set_products_brand(uuid[],uuid,boolean)'),
      ('authenticated', 'set_setting(text,text)'),
      ('authenticated', 'set_tracking(uuid,text)'),
      ('authenticated', 'stocktake_items(jsonb)'),
      ('authenticated', 'storefront_brand(text)'),
      ('authenticated', 'storefront_brands()'),
      ('authenticated', 'storefront_catalog(integer,integer)'),
      ('authenticated', 'storefront_category(text)'),
      ('authenticated', 'storefront_home()'),
      ('authenticated', 'storefront_product(text)'),
      ('authenticated', 'storefront_search(text,text,text,bigint,bigint,boolean,boolean,text,integer,integer)'),
      ('authenticated', 'storefront_search_suggest(text,integer)'),
      ('authenticated', 'storefront_settings()'),
      ('authenticated', 'storefront_check_discount(text,text,bigint)'),
      ('authenticated', 'storefront_order_lookup(text,text)'),
      ('authenticated', 'storefront_order_summary(text,text)'),
      ('authenticated', 'storefront_place_order(jsonb,text,text,text,text,text,text,text,text,boolean,text,text)'),
      ('authenticated', 'storefront_check_backorder(jsonb)'),
      ('authenticated', 'storefront_submit_receipt(text,text,text,text,text)'),
      ('authenticated', 'admin_hero_slides()'),
      ('authenticated', 'save_hero_slide(uuid,text,text,text,text,boolean)'),
      ('authenticated', 'delete_hero_slide(uuid)'),
      ('authenticated', 'set_hero_slide_enabled(uuid,boolean)'),
      ('authenticated', 'reorder_hero_slides(uuid[])'),
      ('authenticated', 'admin_pending_payments()'),
      ('authenticated', 'admin_review_receipt(uuid,boolean,text)'),
      ('authenticated', 'admin_discount_codes()'),
      ('authenticated', 'save_discount_code(uuid,text,text,bigint,bigint,integer,integer,timestamp with time zone,timestamp with time zone,boolean,text)'),
      ('authenticated', 'archive_discount_code(uuid,boolean)'),
      ('authenticated', 'add_product_media(uuid,text,text,text,integer)'),
      ('authenticated', 'archive_category(uuid,boolean)'),
      ('authenticated', 'delete_category(uuid)'),
      ('authenticated', 'remove_product_media(uuid)'),
      ('authenticated', 'reorder_product_media(uuid,uuid[])'),
      ('authenticated', 'save_brand_storefront(uuid,jsonb)'),
      ('authenticated', 'save_category(uuid,text,text,text,text,integer,boolean,text,text)'),
      ('authenticated', 'save_product_storefront(uuid,jsonb)'),
      ('authenticated', 'set_product_categories(uuid,uuid[],uuid)'),
      ('authenticated', 'set_product_visibility(uuid,boolean)'),
      ('authenticated', 'track_orders(text,text)'),
      ('authenticated', 'undo_brand_batch(bigint)'),
      ('authenticated', 'update_expense(uuid,date,bigint,text,text)'),
      ('authenticated', 'update_order_info(uuid,text,text,text,text,text)'),
      ('authenticated', 'update_prices(jsonb)'),
      ('authenticated', 'void_return(uuid)'),

      -- backend only
      ('service_role',  'is_member()'),
      ('service_role',  'is_admin()'),
      ('service_role',  'my_role()'),
      ('service_role',  'claim_outbox(integer)'),
      ('service_role',  'wake_notifier()'),
      ('service_role',  'queue_tracking_missing()'),
      ('service_role',  'storefront_brand(text)'),
      ('service_role',  'storefront_brands()'),
      ('service_role',  'storefront_catalog(integer,integer)'),
      ('service_role',  'storefront_category(text)'),
      ('service_role',  'storefront_home()'),
      ('service_role',  'storefront_product(text)'),
      ('service_role',  'storefront_search(text,text,text,bigint,bigint,boolean,boolean,text,integer,integer)'),
      ('service_role',  'storefront_search_suggest(text,integer)'),
      ('service_role',  'storefront_settings()'),
      ('service_role',  'storefront_check_discount(text,text,bigint)'),
      ('service_role',  'storefront_order_lookup(text,text)'),
      ('service_role',  'storefront_order_summary(text,text)'),
      ('service_role',  'storefront_place_order(jsonb,text,text,text,text,text,text,text,text,boolean,text,text)'),
      ('service_role',  'storefront_check_backorder(jsonb)'),
      ('service_role',  'storefront_submit_receipt(text,text,text,text,text)'),
      ('service_role',  'expire_storefront_orders()'),
      ('service_role',  'review_receipt_internal(uuid,boolean,text,uuid)'),
      ('service_role',  'track_orders(text,text)')
  ),
  actual as (
    select r.role, p.oid::regprocedure::text as sig
      from pg_proc p
      join pg_namespace n on n.oid = p.pronamespace
      cross join (values ('anon'), ('authenticated'), ('service_role')) as r(role)
     where n.nspname = 'public'
       and has_function_privilege(r.role, p.oid, 'EXECUTE')
  ),
  extra as (select role, sig from actual except select role, sig from expected),
  missing as (select role, sig from expected except select role, sig from actual)
  select
    coalesce((select string_agg('extra: ' || role || ' -> ' || sig, E'\n' order by role, sig)
                from extra), ''),
    coalesce((select string_agg('missing: ' || role || ' -> ' || sig, E'\n' order by role, sig)
                from missing), '')
    into v_extra, v_missing;

  if v_extra <> '' or v_missing <> '' then
    raise exception 'function privilege allowlist mismatch:%',
      E'\n' || v_extra || case when v_missing <> '' then E'\n' || v_missing else '' end;
  end if;

  -- the three internal functions named in the security finding, explicitly
  if has_function_privilege('anon',
       'public.apply_stock_delta(uuid,uuid,integer,text,uuid,uuid,text)', 'execute')
     or has_function_privilege('authenticated',
       'public.apply_stock_delta(uuid,uuid,integer,text,uuid,uuid,text)', 'execute') then
    raise exception 'apply_stock_delta must not be executable by anon/authenticated';
  end if;
  if has_function_privilege('anon', 'public.claim_outbox(integer)', 'execute')
     or has_function_privilege('authenticated', 'public.claim_outbox(integer)', 'execute') then
    raise exception 'claim_outbox must not be executable by anon/authenticated';
  end if;
  if has_function_privilege('anon', 'public.queue_tracking_missing()', 'execute')
     or has_function_privilege('authenticated', 'public.queue_tracking_missing()', 'execute') then
    raise exception 'queue_tracking_missing must not be executable by anon/authenticated';
  end if;
  if has_function_privilege('anon', 'public.assert_soft_reset_allowed(boolean)', 'execute')
     or has_function_privilege('authenticated', 'public.assert_soft_reset_allowed(boolean)', 'execute') then
    raise exception 'assert_soft_reset_allowed must not be executable by anon/authenticated';
  end if;

  ------------------------------------------------- non-member behaviour gate
  -- the outsider has EXECUTE on the RPCs, but every body must refuse them
  perform set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);
  set local role authenticated;

  declare
    calls text[] := array[
      $q$public.add_expense('2026-01-01'::date, 1000, 'x', 'n')$q$,
      $q$public.adjust_stock(null::uuid, null::uuid, 'in', 1, 'n')$q$,
      $q$public.adjust_stock_batch('[]'::jsonb)$q$,
      $q$public.add_variants_batch(null::uuid, '[]'::jsonb)$q$,
      $q$public.admin_delete_order('00000000-0000-0000-0000-000000000001'::uuid)$q$,
      $q$public.admin_list_audit(10)$q$,
      $q$public.admin_restore_order(1)$q$,
      $q$public.admin_update_order('00000000-0000-0000-0000-000000000001'::uuid, '{}'::jsonb)$q$,
      $q$public.archive_brand('00000000-0000-0000-0000-000000000001'::uuid, true)$q$,
      $q$public.bulk_set_status(array['00000000-0000-0000-0000-000000000001'::uuid], 'paid')$q$,
      $q$public.bulk_set_tracking('[]'::jsonb, false, false)$q$,
      $q$public.cancel_order('00000000-0000-0000-0000-000000000001'::uuid)$q$,
      $q$public.create_order('[]'::jsonb, 'x', '09120000000', 'a', '1234567890', 'courier', 'cash')$q$,
      $q$public.create_return('00000000-0000-0000-0000-000000000001'::uuid, '[]'::jsonb)$q$,
      $q$public.create_telegram_link()$q$,
      $q$public.delete_brand('00000000-0000-0000-0000-000000000001'::uuid)$q$,
      $q$public.delete_expense('00000000-0000-0000-0000-000000000001'::uuid)$q$,
      $q$public.disconnect_telegram()$q$,
      $q$public.list_customers('last')$q$,
      $q$public.merge_brands('00000000-0000-0000-0000-000000000001'::uuid, '00000000-0000-0000-0000-000000000002'::uuid)$q$,
      $q$public.my_notification_status()$q$,
      $q$public.remove_push_subscription('e')$q$,
      $q$public.report_brands('2026-01-01'::date, '2026-12-31'::date)$q$,
      $q$public.report_expenses('2026-01-01'::date, '2026-12-31'::date)$q$,
      $q$public.report_inventory()$q$,
      $q$public.report_payment_split('2026-01-01'::date, '2026-12-31'::date)$q$,
      $q$public.report_products('2026-01-01'::date, '2026-12-31'::date)$q$,
      $q$public.report_receivables()$q$,
      $q$public.report_series('2026-01-01'::date, '2026-12-31'::date, 'day')$q$,
      $q$public.report_summary('2026-01-01'::date, '2026-12-31'::date)$q$,
      $q$public.save_product(null::uuid, 'n', '', 1000, 500, false, false, 0, 0)$q$,
      $q$public.save_brand(null::uuid, 'x')$q$,
      $q$public.save_push_subscription('e', 'p', 'a', 'ua')$q$,
      $q$public.save_variant(null::uuid, null::uuid, 'n', null::bigint, null::bigint, 0, false, 0)$q$,
      $q$public.set_products_brand(array['00000000-0000-0000-0000-000000000001'::uuid], null, false)$q$,
      $q$public.set_order_status('00000000-0000-0000-0000-000000000001'::uuid, 'paid')$q$,
      $q$public.set_pin('00000000-0000-0000-0000-000000000001'::uuid, true, 'n')$q$,
      $q$public.set_setting('post_fee', '190000')$q$,
      $q$public.set_tracking('00000000-0000-0000-0000-000000000001'::uuid, '123')$q$,
      $q$public.stocktake_items('[]'::jsonb)$q$,
      $q$public.undo_brand_batch(null::bigint)$q$,
      $q$public.update_expense('00000000-0000-0000-0000-000000000001'::uuid, '2026-01-01'::date, 1000, 'x', 'n')$q$,
      $q$public.update_order_info('00000000-0000-0000-0000-000000000001'::uuid, 'n', '09120000000', 'a', '1234567890', 'n')$q$,
      $q$public.update_prices('[]'::jsonb)$q$,
      $q$public.void_return('00000000-0000-0000-0000-000000000001'::uuid)$q$,
      $q$public.save_product_storefront('00000000-0000-0000-0000-000000000001'::uuid, '{}'::jsonb)$q$,
      $q$public.set_product_visibility('00000000-0000-0000-0000-000000000001'::uuid, true)$q$,
      $q$public.add_product_media('00000000-0000-0000-0000-000000000001'::uuid, 'x')$q$,
      $q$public.remove_product_media('00000000-0000-0000-0000-000000000001'::uuid)$q$,
      $q$public.reorder_product_media('00000000-0000-0000-0000-000000000001'::uuid, '{}'::uuid[])$q$,
      $q$public.save_category(null::uuid, 'x', 'x')$q$,
      $q$public.archive_category('00000000-0000-0000-0000-000000000001'::uuid, false)$q$,
      $q$public.delete_category('00000000-0000-0000-0000-000000000001'::uuid)$q$,
      $q$public.set_product_categories('00000000-0000-0000-0000-000000000001'::uuid, '{}'::uuid[], null)$q$,
      $q$public.save_brand_storefront('00000000-0000-0000-0000-000000000001'::uuid, '{}'::jsonb)$q$,
      $q$public.admin_hero_slides()$q$,
      $q$public.save_hero_slide(null::uuid, 'u/x.webp', '', 'x', '/shop', true)$q$,
      $q$public.delete_hero_slide('00000000-0000-0000-0000-000000000001'::uuid)$q$,
      $q$public.set_hero_slide_enabled('00000000-0000-0000-0000-000000000001'::uuid, true)$q$,
      $q$public.reorder_hero_slides('{}'::uuid[])$q$,
      $q$public.admin_pending_payments()$q$,
      $q$public.admin_review_receipt('00000000-0000-0000-0000-000000000001'::uuid, true, 'x')$q$,
      $q$public.admin_discount_codes()$q$,
      $q$public.save_discount_code(null::uuid, 'OFF10', 'percent', 10)$q$,
      $q$public.archive_discount_code('00000000-0000-0000-0000-000000000001'::uuid, true)$q$
    ];
    c text;
    v_err text;
  begin
    foreach c in array calls loop
      begin
        execute 'select ' || c;
        raise exception 'non-member was allowed to call %', c;
      exception when others then
        v_err := sqlerrm;
        if v_err like 'non-member was allowed%' then raise; end if;
        if v_err not like '%دسترسی غیرمجاز%' and v_err not like '%پروفایل شما یافت نشد%' then
          raise exception 'unexpected error for %: %', c, v_err;
        end if;
      end;
    end loop;
  end;

  reset role;
end $$;
