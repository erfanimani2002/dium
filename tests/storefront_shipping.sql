-- tests/storefront_shipping.sql — Phase 2 shipping method selection.
-- Runs inside BEGIN/ROLLBACK from tools/run-sql-tests.mjs.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  b uuid; p uuid; o jsonb; s jsonb;
  oid uuid; code text;
  stock_before int; stock_after int; n int; v_err text;
  expected jsonb; dc uuid;
  v_custom jsonb := '["تهران", "شهریار", "رباط کریم", "رباطكريم", "اسلام‌شهر"]'::jsonb;
  v_clean  jsonb := '["تهران", "شهریار", "رباط کریم", "اسلام‌شهر"]'::jsonb;
  v_big    text;
begin
  if to_regprocedure('public.storefront_place_order(jsonb,text,text,text,text,text,text,text,text,boolean,text,text)') is null then
    raise exception '12-argument storefront_place_order is missing';
  end if;
  if to_regprocedure('public.storefront_place_order(jsonb,text,text,text,text,text,text,text,text,boolean,text)') is not null then
    raise exception 'old 11-argument storefront_place_order overload must be dropped';
  end if;

  -- 1) privileges: helpers private, new RPC callable by anon
  if has_function_privilege('anon', 'public.alopeyk_cities()', 'execute')
     or has_function_privilege('authenticated', 'public.alopeyk_cities()', 'execute')
     or has_function_privilege('service_role', 'public.alopeyk_cities()', 'execute') then
    raise exception 'alopeyk_cities must not be executable by API roles';
  end if;
  if has_function_privilege('anon', 'public.alopeyk_available(text,text)', 'execute')
     or has_function_privilege('authenticated', 'public.alopeyk_available(text,text)', 'execute')
     or has_function_privilege('service_role', 'public.alopeyk_available(text,text)', 'execute') then
    raise exception 'alopeyk_available must not be executable by API roles';
  end if;
  if not has_function_privilege('anon',
       'public.storefront_place_order(jsonb,text,text,text,text,text,text,text,text,boolean,text,text)', 'execute') then
    raise exception 'anon must be able to call the 12-argument storefront_place_order';
  end if;

  insert into public.brands (name, name_key) values ('برند ارسال', 'برندارسال') returning id into b;
  insert into public.products (name, brand_id, sale_price, purchase_price, stock, available)
    values ('کرم ارسال', b, 500000, 300000, 50, true) returning id into p;
  insert into public.product_storefront (product_id, slug, storefront_visible)
    values (p, 'shipping-test', true);

  -- 2) settings default: absent alopeyk_cities -> ["تهران"]
  if exists (select 1 from public.settings where key = 'alopeyk_cities') then
    raise exception 'alopeyk_cities should not be seeded';
  end if;
  if (public.storefront_settings()->'alopeyk_cities') <> '["تهران"]'::jsonb then
    raise exception 'default alopeyk_cities wrong: %', public.storefront_settings()->'alopeyk_cities';
  end if;
  if public.storefront_settings()->>'post_fee' <> '190000' then
    raise exception 'storefront_settings lost post_fee';
  end if;

  -- 3) helpers + normalisation
  if not public.alopeyk_available('تهران', 'تهران') then raise exception 'Tehran/Tehran should be available'; end if;
  if not public.alopeyk_available(' تهران ', ' تهران ') then raise exception 'whitespace should normalise'; end if;
  if public.alopeyk_available('تهران', 'شهریار') then raise exception 'unlisted Tehran-province city must fail'; end if;
  if public.alopeyk_available('البرز', 'کرج') then raise exception 'non-Tehran province must fail'; end if;
  if public.alopeyk_available('استان تهران', 'تهران') then raise exception 'province must match تهران exactly'; end if;
  if public.alopeyk_available('تهران', '') then raise exception 'empty city must fail'; end if;
  if public.alopeyk_available('', 'تهران') then raise exception 'empty province must fail'; end if;
  if public.alopeyk_available('تهران', null) then raise exception 'null city must fail'; end if;

  -- 4) post default (11-argument call, new argument omitted)
  select stock into stock_before from public.products where id = p;
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 2)),
    'خریدار پستی', '09121000001', 'خیابان پست', '1234567890', 'تهران', 'تهران', '', 'ship-post-1', true);
  if not (o->>'ok')::boolean then raise exception 'default post order failed: %', o; end if;
  oid := (o->>'order_id')::uuid; code := o->>'public_code';
  if (o->>'total')::bigint <> 1190000 then raise exception 'default post total wrong: %', o->>'total'; end if;
  if (select shipping_method from public.orders where id = oid) <> 'post' then raise exception 'default method should be post'; end if;
  if (select shipping_fee from public.orders where id = oid) <> 190000 then raise exception 'post fee wrong'; end if;
  if (select net from public.orders where id = oid) <> 1000000 then raise exception 'post net wrong'; end if;
  if (select cogs from public.orders where id = oid) <> 600000 then raise exception 'post cogs wrong'; end if;
  if (select profit from public.orders where id = oid) <> 400000 then raise exception 'post profit wrong'; end if;
  if (select payout from public.orders where id = oid) <> 1190000 then raise exception 'post payout wrong'; end if;
  if (select amount from public.order_payments where order_id = oid) <> 1190000 then raise exception 'post payment amount wrong'; end if;
  if (select status from public.order_payments where order_id = oid) <> 'unpaid' then raise exception 'post payment status wrong'; end if;
  if (select method from public.orders where id = oid) <> 'cash' then raise exception 'post method should stay cash'; end if;
  if (select shipping_payment_method from public.orders where id = oid) <> 'cash' then raise exception 'post shipping payment wrong'; end if;
  select stock into stock_after from public.products where id = p;
  if stock_after <> stock_before - 2 then raise exception 'post stock hold wrong: % -> %', stock_before, stock_after; end if;

  -- 5) explicit post on the 12th argument
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار پست دوم', '09121000002', 'خیابان پست', '1234567890', 'تهران', 'تهران', '', 'ship-post-2', true, '', 'post');
  if not (o->>'ok')::boolean or (o->>'total')::bigint <> 690000 then
    raise exception 'explicit post order wrong: %', o;
  end if;
  if (select shipping_method from public.orders where id = (o->>'order_id')::uuid) <> 'post' then
    raise exception 'explicit post method should be post';
  end if;

  -- 6) Alopeyk in Tehran: pay-on-delivery, zero post fee, stored as courier
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار الوپیک', '09121000003', 'خیابان الوپیک', '1234567890', 'تهران', 'تهران', '', 'ship-alo-1', true, '', 'alopeyk');
  if not (o->>'ok')::boolean then raise exception 'alopeyk order failed: %', o; end if;
  oid := (o->>'order_id')::uuid; code := o->>'public_code';
  if (o->>'total')::bigint <> 500000 then raise exception 'alopeyk total wrong: %', o->>'total'; end if;
  if (o->>'discount')::bigint <> 0 then raise exception 'alopeyk discount should be 0'; end if;
  if (select shipping_method from public.orders where id = oid) <> 'courier' then raise exception 'alopeyk stored method should be courier'; end if;
  if (select shipping_fee from public.orders where id = oid) <> 0 then raise exception 'alopeyk shipping fee must be 0'; end if;
  if (select net from public.orders where id = oid) <> 500000
     or (select cogs from public.orders where id = oid) <> 300000
     or (select profit from public.orders where id = oid) <> 200000
     or (select payout from public.orders where id = oid) <> 500000
     or (select total from public.orders where id = oid) <> 500000 then
    raise exception 'alopeyk amounts wrong: %', (select row_to_json(x) from public.orders x where id = oid);
  end if;
  if (select amount from public.order_payments where order_id = oid) <> 500000 then raise exception 'alopeyk payment amount wrong'; end if;
  if (select status from public.order_payments where order_id = oid) <> 'unpaid' then raise exception 'alopeyk payment should be unpaid'; end if;
  if (select method from public.orders where id = oid) <> 'cash' or (select shipping_payment_method from public.orders where id = oid) <> 'cash' then
    raise exception 'alopeyk should be a cash/card order';
  end if;
  select stock into stock_after from public.products where id = p;
  if stock_after <> stock_before - 4 then raise exception 'alopeyk stock hold wrong: % -> %', stock_before, stock_after; end if;

  -- 7) idempotency with Alopeyk
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار الوپیک', '09121000003', 'خیابان الوپیک', '1234567890', 'تهران', 'تهران', '', 'ship-alo-1', true, '', 'alopeyk');
  if not (o->>'idempotent')::boolean or (o->>'public_code') <> code or (o->>'total')::bigint <> 500000 then
    raise exception 'alopeyk idempotency failed: %', o;
  end if;
  if (select stock from public.products where id = p) <> stock_after then raise exception 'idempotent alopeyk changed stock'; end if;

  -- 8) Alopeyk + discount: discount reduces net; no post fee on top
  dc := public.save_discount_code(null, 'SHIP10', 'percent', 10, 0, 5, 1, null, null, true, '');
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 2)),
    'خریدار تخفیف ارسال', '09121000004', 'خیابان تخفیف', '1234567890', 'تهران', 'تهران', '', 'ship-alo-disc', true, 'ship10', 'alopeyk');
  if not (o->>'ok')::boolean then raise exception 'alopeyk discount order failed: %', o; end if;
  oid := (o->>'order_id')::uuid;
  if (o->>'discount')::bigint <> 100000 or (o->>'total')::bigint <> 900000 then
    raise exception 'alopeyk discounted totals wrong: %', o;
  end if;
  if (select shipping_fee from public.orders where id = oid) <> 0
     or (select net from public.orders where id = oid) <> 900000
     or (select cogs from public.orders where id = oid) <> 600000
     or (select profit from public.orders where id = oid) <> 300000
     or (select total from public.orders where id = oid) <> 900000
     or (select payout from public.orders where id = oid) <> 900000 then
    raise exception 'alopeyk discount stored amounts wrong';
  end if;
  if (select amount from public.order_payments where order_id = oid) <> 900000 then
    raise exception 'alopeyk discount payment amount wrong';
  end if;
  if not exists (select 1 from public.order_discounts od where od.order_id = oid and od.code = 'SHIP10') then
    raise exception 'order_discounts row missing for alopeyk order';
  end if;

  -- 9) rejected methods / locations leave no order and no stock change
  select count(*) into n from public.orders;
  select stock into stock_before from public.products where id = p;

  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار نامعتبر', '09121000005', 'خیابان', '1234567890', 'البرز', 'کرج', '', 'ship-bad-1', true, '', 'alopeyk');
  if coalesce((o->>'ok')::boolean, true) or o->>'reason' <> 'shipping_method'
     or o->>'message' <> 'ارسال با الوپیک فقط برای تهران امکان‌پذیر است' then
    raise exception 'non-Tehran alopeyk was not rejected properly: %', o;
  end if;

  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار نامعتبر', '09121000005', 'خیابان', '1234567890', 'تهران', 'شهریار', '', 'ship-bad-2', true, '', 'alopeyk');
  if coalesce((o->>'ok')::boolean, true) or o->>'reason' <> 'shipping_method'
     or o->>'message' <> 'ارسال با الوپیک فقط برای تهران امکان‌پذیر است' then
    raise exception 'unlisted Tehran city was not rejected properly: %', o;
  end if;

  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار نامعتبر', '09121000005', 'خیابان', '1234567890', 'تهران', 'تهران', '', 'ship-bad-3', true, '', 'courier');
  if coalesce((o->>'ok')::boolean, true) or o->>'reason' <> 'shipping_method'
     or o->>'message' <> 'روش ارسال نامعتبر است' then
    raise exception 'unknown shipping method was not rejected properly: %', o;
  end if;

  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار نامعتبر', '09121000005', 'خیابان', '1234567890', 'تهران', 'تهران', '', 'ship-bad-4', true, '', 'snapp');
  if coalesce((o->>'ok')::boolean, true) or o->>'reason' <> 'shipping_method' then
    raise exception 'snapp shipping method was not rejected: %', o;
  end if;

  if (select count(*) from public.orders) <> n then raise exception 'rejected requests created orders'; end if;
  if (select stock from public.products where id = p) <> stock_before then raise exception 'rejected requests changed stock'; end if;

  -- 10) set_setting validation, normalisation and dedupe
  begin
    perform public.set_setting('alopeyk_cities', 'not-json');
    raise exception 'invalid json accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%accepted%' then raise; end if;
    if v_err not like '%نامعتبر%' then raise exception 'unexpected invalid json error: %', v_err; end if;
  end;
  begin
    perform public.set_setting('alopeyk_cities', '{"a":1}');
    raise exception 'object accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%accepted%' then raise; end if;
    if v_err not like '%آرایه%' then raise exception 'unexpected non-array error: %', v_err; end if;
  end;
  begin
    perform public.set_setting('alopeyk_cities', '["تهران",5]');
    raise exception 'non-string element accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%accepted%' then raise; end if;
    if v_err not like '%متن%' then raise exception 'unexpected element type error: %', v_err; end if;
  end;
  begin
    perform public.set_setting('alopeyk_cities', '["تهران","   "]');
    raise exception 'blank element accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%accepted%' then raise; end if;
    if v_err not like '%نامعتبر%' then raise exception 'unexpected blank city error: %', v_err; end if;
  end;
  begin
    perform public.set_setting('alopeyk_cities', '["' || repeat('a', 81) || '"]');
    raise exception 'overlong element accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%accepted%' then raise; end if;
    if v_err not like '%نامعتبر%' then raise exception 'unexpected long city error: %', v_err; end if;
  end;
  select jsonb_agg('شهر' || g)::text into v_big from generate_series(1, 201) g;
  begin
    perform public.set_setting('alopeyk_cities', v_big);
    raise exception 'too many cities accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%accepted%' then raise; end if;
    if v_err not like '%۲۰۰%' then raise exception 'unexpected too-many error: %', v_err; end if;
  end;

  if (public.storefront_settings()->'alopeyk_cities') <> '["تهران"]'::jsonb then
    raise exception 'rejected settings must not change stored value: %', public.storefront_settings()->'alopeyk_cities';
  end if;

  perform public.set_setting('alopeyk_cities', v_custom::text);
  expected := v_clean;
  if (select value from public.settings where key = 'alopeyk_cities')::jsonb <> expected then
    raise exception 'stored alopeyk_cities should drop duplicates and trim: %', (select value from public.settings where key = 'alopeyk_cities');
  end if;
  if (public.storefront_settings()->'alopeyk_cities') <> expected then
    raise exception 'storefront_settings alopeyk_cities wrong: %', public.storefront_settings()->'alopeyk_cities';
  end if;
  if not public.alopeyk_available('تهران', 'رباطكريم') then raise exception 'Arabic kaf/yeh normalisation failed'; end if;
  if not public.alopeyk_available('تهران', 'اسلام شهر') then raise exception 'ZWNJ/space normalisation failed'; end if;
  if not public.alopeyk_available('تهران', 'شهریار') then raise exception 'custom city should be available'; end if;

  -- 11) custom allowed city works and stores values
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار شهریار', '09121000006', 'خیابان شهریار', '1234567890', 'تهران', 'شهریار', '', 'ship-alo-2', true, '', 'alopeyk');
  if not (o->>'ok')::boolean or (o->>'total')::bigint <> 500000 then
    raise exception 'custom city alopeyk order failed: %', o;
  end if;
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار رباط', '09121000007', 'خیابان رباط', '1234567890', ' تهران ', 'رباطكريم', '', 'ship-alo-3', true, '', 'alopeyk');
  if not (o->>'ok')::boolean or (o->>'total')::bigint <> 500000 then
    raise exception 'normalised city alopeyk order failed: %', o;
  end if;

  -- 12) empty array disables Alopeyk everywhere, post still works
  perform public.set_setting('alopeyk_cities', '[]');
  if (public.storefront_settings()->'alopeyk_cities') <> '[]'::jsonb then raise exception 'empty alopeyk_cities wrong'; end if;
  select count(*) into n from public.orders;
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار بدون الوپیک', '09121000008', 'خیابان', '1234567890', 'تهران', 'تهران', '', 'ship-off-1', true, '', 'alopeyk');
  if coalesce((o->>'ok')::boolean, true) or o->>'reason' <> 'shipping_method' then
    raise exception 'empty alopeyk_cities should reject alopeyk: %', o;
  end if;
  if (select count(*) from public.orders) <> n then raise exception 'disabled alopeyk created order'; end if;
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار پستی باز', '09121000009', 'خیابان', '1234567890', 'تهران', 'تهران', '', 'ship-post-3', true, '', 'post');
  if not (o->>'ok')::boolean or (o->>'total')::bigint <> 690000 then raise exception 'post must still work with empty alopeyk_cities: %', o; end if;

  -- 13) deleting the setting restores the default ["تهران"]
  delete from public.settings where key = 'alopeyk_cities';
  if (public.storefront_settings()->'alopeyk_cities') <> '["تهران"]'::jsonb then
    raise exception 'absent setting should default to Tehran: %', public.storefront_settings()->'alopeyk_cities';
  end if;
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار پیش‌فرض', '09121000010', 'خیابان', '1234567890', 'تهران', 'تهران', '', 'ship-alo-4', true, '', 'alopeyk');
  if not (o->>'ok')::boolean or (o->>'total')::bigint <> 500000 then
    raise exception 'default-settings alopeyk order failed: %', o;
  end if;

  -- 14) malformed stored value falls back defensively to ["تهران"]
  insert into public.settings (key, value) values ('alopeyk_cities', '{bad')
  on conflict (key) do update set value = excluded.value;
  if (public.storefront_settings()->'alopeyk_cities') <> '["تهران"]'::jsonb then
    raise exception 'malformed stored setting should fall back to Tehran: %', public.storefront_settings()->'alopeyk_cities';
  end if;
  update public.settings set value = '{}' where key = 'alopeyk_cities';
  if (public.storefront_settings()->'alopeyk_cities') <> '["تهران"]'::jsonb then
    raise exception 'non-array stored setting should fall back to Tehran: %', public.storefront_settings()->'alopeyk_cities';
  end if;
end;
$$;
