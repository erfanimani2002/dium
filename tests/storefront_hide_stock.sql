-- tests/storefront_hide_stock.sql — Phase 1.4: no stock quantities to customers.
-- Public RPC payloads expose booleans only; max_qty_per_line caps every line
-- with one number-free message; race-time stock failures roll back the order
-- and return the same generic message.
-- Runs inside BEGIN/ROLLBACK from tools/run-sql-tests.mjs.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

create or replace function public.test_hide_stock_race()
returns trigger language plpgsql as $$
begin
  if TG_ARGV[1] = 'phantom' then
    update public.products set phantom_stock = 0 where id = TG_ARGV[0]::uuid;
  else
    update public.products set stock = 0 where id = TG_ARGV[0]::uuid;
  end if;
  return NEW;
end;
$$;

do $$
declare
  b uuid; p uuid; pv_parent uuid; pv uuid; pv_out uuid;
  p_race uuid; p_ph uuid; dc uuid;
  o jsonb; s jsonb; oid uuid; n int; v_err text;
  stock_before int; stock_after int;
  phantom_before int; phantom_after int;
  used_before int; used_after int;
  generic text;
begin
  generic := 'این تعداد از «%s» در حال حاضر قابل سفارش نیست.';

  -- 1) setting default + validation
  if public.storefront_settings()->>'max_qty_per_line' <> '10' then
    raise exception 'max_qty_per_line default must be 10: %', public.storefront_settings()->'max_qty_per_line';
  end if;
  if (select value from public.settings where key = 'max_qty_per_line') <> '10' then
    raise exception 'max_qty_per_line not seeded';
  end if;
  begin
    perform public.set_setting('max_qty_per_line', '0');
    raise exception 'zero accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err = 'zero accepted' then raise; end if;
    if v_err not like '%۱ تا ۹۹۹%' then raise exception 'unexpected zero error: %', v_err; end if;
  end;
  begin
    perform public.set_setting('max_qty_per_line', '1000');
    raise exception '1000 accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err = '1000 accepted' then raise; end if;
    if v_err not like '%۱ تا ۹۹۹%' then raise exception 'unexpected 1000 error: %', v_err; end if;
  end;
  begin
    perform public.set_setting('max_qty_per_line', 'abc');
    raise exception 'abc accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err = 'abc accepted' then raise; end if;
    if v_err not like '%۱ تا ۹۹۹%' then raise exception 'unexpected abc error: %', v_err; end if;
  end;
  begin
    perform public.set_setting('max_qty_per_line', '1.5');
    raise exception '1.5 accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err = '1.5 accepted' then raise; end if;
  end;
  perform public.set_setting('max_qty_per_line', '03');
  if public.storefront_settings()->>'max_qty_per_line' <> '3' then
    raise exception 'leading zero not normalised: %', public.storefront_settings()->'max_qty_per_line';
  end if;
  perform public.set_setting('max_qty_per_line', '10');
  if public.storefront_settings()->>'max_qty_per_line' <> '10' then
    raise exception 'valid setting not stored';
  end if;

  -- 2) catalog fixture: simple (real 3 + phantom 2) and variant (phantom 4 + sold out)
  insert into public.brands (name, name_key) values ('برند مخفی', 'برندمخفی') returning id into b;
  insert into public.products (name, brand_id, sale_price, purchase_price, stock, available)
    values ('کرم مخفی', b, 500000, 300000, 3, true) returning id into p;
  update public.products set phantom_stock = 2 where id = p;
  perform public.refresh_product_availability(p);
  insert into public.product_storefront (product_id, slug, storefront_visible)
    values (p, 'hide-stock-cream', true);

  insert into public.products (name, brand_id, sale_price, purchase_price, stock, available)
    values ('سرم مخفی', b, 400000, 250000, 0, true) returning id into pv_parent;
  insert into public.product_variants (product_id, name, sale_price, purchase_price, stock, available)
    values (pv_parent, '۳۰ میلی‌لیتر', 400000, 250000, 0, true) returning id into pv;
  update public.product_variants set phantom_stock = 4 where id = pv;
  insert into public.product_variants (product_id, name, sale_price, purchase_price, stock, available)
    values (pv_parent, '۵۰ میلی‌لیتر', 450000, 280000, 0, true) returning id into pv_out;
  perform public.refresh_product_availability(pv_parent);
  insert into public.product_storefront (product_id, slug, storefront_visible)
    values (pv_parent, 'hide-stock-serum', true);

  -- 3) storefront_product: booleans only, no numeric inventory keys anywhere
  o := public.storefront_product('hide-stock-cream');
  if o is null then raise exception 'simple detail missing'; end if;
  if o ? 'stock' or o ? 'phantom_stock' or o ? 'backorder_qty'
     or (o::text ~* '"(stock|phantom_stock|backorder_qty)"') then
    raise exception 'simple detail leaks stock quantity: %', o;
  end if;
  if not coalesce((o->>'available')::boolean, false)
     or not coalesce((o->>'in_stock')::boolean, false) then
    raise exception 'simple detail booleans wrong: %', o;
  end if;

  o := public.storefront_product('hide-stock-serum');
  if o is null then raise exception 'variant detail missing'; end if;
  if o ? 'stock' or o ? 'phantom_stock' or o ? 'backorder_qty'
     or (o::text ~* '"(stock|phantom_stock|backorder_qty)"') then
    raise exception 'variant detail leaks stock quantity: %', o;
  end if;
  if not coalesce((o->>'available')::boolean, false)
     or not coalesce((o->>'in_stock')::boolean, false) then
    raise exception 'variant product booleans wrong: %', o;
  end if;
  if jsonb_array_length(o->'variants') <> 2 then
    raise exception 'variant detail variant count wrong: %', o->'variants';
  end if;
  if not exists (select 1 from jsonb_array_elements(o->'variants') e
                  where e->>'id' = pv::text and (e->>'available')::boolean
                    and (e->>'in_stock')::boolean) then
    raise exception 'phantom-only variant must be available/in_stock: %', o->'variants';
  end if;
  if not exists (select 1 from jsonb_array_elements(o->'variants') e
                  where e->>'id' = pv_out::text and not (e->>'available')::boolean
                    and not (e->>'in_stock')::boolean) then
    raise exception 'sold-out variant must be unavailable: %', o->'variants';
  end if;

  -- 4) check_backorder: boolean flag only
  s := public.storefront_check_backorder(jsonb_build_array(
    jsonb_build_object('product_id', p, 'qty', 3)));
  if jsonb_array_length(s) <> 0 then
    raise exception 'real stock covers qty 3, expected no backorder: %', s;
  end if;
  s := public.storefront_check_backorder(jsonb_build_array(
    jsonb_build_object('product_id', p, 'qty', 4)));
  if jsonb_array_length(s) <> 1 or (s->0->>'backorder')::boolean is not true
     or s->0 ? 'stock' or s->0 ? 'phantom_stock' or s->0 ? 'backorder_qty'
     or ((s->0)::text ~* '"(stock|phantom_stock|backorder_qty)"') then
    raise exception 'check_backorder simple payload wrong: %', s;
  end if;
  s := public.storefront_check_backorder(jsonb_build_array(
    jsonb_build_object('product_id', pv_parent, 'variant_id', pv, 'qty', 2)));
  if jsonb_array_length(s) <> 1 or (s->0->>'backorder')::boolean is not true
     or (s->0->>'variant_id') <> pv::text or s->0 ? 'backorder_qty' then
    raise exception 'check_backorder variant payload wrong: %', s;
  end if;

  -- 5) per-line cap: default cap rejects nothing at 10; lowering it rejects with
  --    one generic number-free message and leaves state untouched
  perform public.set_setting('max_qty_per_line', '2');
  select count(*) into n from public.orders;
  select stock, phantom_stock into stock_before, phantom_before from public.products where id = p;
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 3)),
    'خریدار سقف', '09123100001', 'خیابان سقف', '1234567890', 'تهران', 'تهران', '', 'hide-cap-1', true);
  if coalesce((o->>'ok')::boolean, true) or o->>'reason' <> 'quantity'
     or o->>'message' <> 'این تعداد از «کرم مخفی» در حال حاضر قابل سفارش نیست.'
     or o->>'message' ~ '[0-9۰-۹]' then
    raise exception 'simple cap rejection wrong: %', o;
  end if;
  if (select count(*) from public.orders) <> n then raise exception 'cap rejection created an order'; end if;
  select stock, phantom_stock into stock_after, phantom_after from public.products where id = p;
  if stock_after <> stock_before or phantom_after <> phantom_before then
    raise exception 'cap rejection changed stock/phantom';
  end if;
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', pv_parent, 'variant_id', pv, 'qty', 3)),
    'خریدار سقف', '09123100002', 'خیابان سقف', '1234567890', 'تهران', 'تهران', '', 'hide-cap-2', true);
  if coalesce((o->>'ok')::boolean, true) or o->>'reason' <> 'quantity'
     or o->>'message' <> 'این تعداد از «سرم مخفی» در حال حاضر قابل سفارش نیست.' then
    raise exception 'variant cap rejection wrong: %', o;
  end if;
  -- at the cap succeeds
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 2)),
    'خریدار سقف', '09123100003', 'خیابان سقف', '1234567890', 'تهران', 'تهران', '', 'hide-cap-3', true);
  if not coalesce((o->>'ok')::boolean, false) then
    raise exception 'order at the cap failed: %', o;
  end if;
  oid := (o->>'order_id')::uuid;
  s := public.storefront_order_summary(o->>'public_code', '09123100003');
  if coalesce((s->'items'->0->>'backorder')::boolean, true) then
    raise exception 'summary item must carry boolean backorder false: %', s->'items';
  end if;
  if s->'items'->0 ? 'backorder_qty' or s->'items'->0 ? 'stock'
     or ((s->'items'->0)::text ~* '"(stock|phantom_stock|backorder_qty)"') then
    raise exception 'summary item leaks quantity: %', s->'items';
  end if;
  perform public.set_setting('max_qty_per_line', '10');

  -- 6) race-time real stock failure: order insert trigger empties real stock
  --    after the pre-check; apply_stock_delta raises a count-bearing error that
  --    must map to the generic message and roll back the order + discount use
  insert into public.products (name, brand_id, sale_price, purchase_price, stock, available)
    values ('کرم مسابقه', b, 500000, 300000, 5, true) returning id into p_race;
  insert into public.product_storefront (product_id, slug, storefront_visible)
    values (p_race, 'hide-stock-race', true);
  dc := public.save_discount_code(null, 'HIDE10', 'percent', 10, 0, 5, 1, null, null, true, '');
  select used_count into used_before from public.discount_codes where id = dc;
  select count(*) into n from public.orders;
  execute format('create trigger test_hide_stock_race_trg before insert on public.orders '
                 'for each row execute function public.test_hide_stock_race(%L, %L)', p_race::text, 'stock');
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p_race, 'qty', 2)),
    'خریدار مسابقه', '09123100004', 'خیابان مسابقه', '1234567890', 'تهران', 'تهران', '', 'hide-race-1', true, 'HIDE10');
  drop trigger if exists test_hide_stock_race_trg on public.orders;
  if coalesce((o->>'ok')::boolean, true) or o->>'reason' <> 'stock'
     or o->>'message' <> 'این تعداد از «کرم مسابقه» در حال حاضر قابل سفارش نیست.'
     or o->>'message' ~ '[0-9۰-۹]' then
    raise exception 'race stock error not mapped: %', o;
  end if;
  if (select count(*) from public.orders) <> n then raise exception 'race stock failure left an order'; end if;
  if (select stock from public.products where id = p_race) <> 5 then
    raise exception 'race stock failure was not rolled back: %', (select stock from public.products where id = p_race);
  end if;
  select used_count into used_after from public.discount_codes where id = dc;
  if used_after <> used_before then
    raise exception 'race stock failure consumed discount use: % -> %', used_before, used_after;
  end if;
  -- the same idempotency key + discount still works once stock is available
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p_race, 'qty', 2)),
    'خریدار مسابقه', '09123100004', 'خیابان مسابقه', '1234567890', 'تهران', 'تهران', '', 'hide-race-1', true, 'HIDE10');
  if not coalesce((o->>'ok')::boolean, false) then
    raise exception 'retry after rolled-back race failed: %', o;
  end if;
  if (select used_count from public.discount_codes where id = dc) <> used_before + 1 then
    raise exception 'successful retry did not consume one discount use';
  end if;

  -- 7) race-time phantom failure: trigger empties phantom_stock after pre-check
  insert into public.products (name, brand_id, sale_price, purchase_price, stock, available)
    values ('سرم مسابقه', b, 400000, 250000, 0, true) returning id into p_ph;
  update public.products set phantom_stock = 5 where id = p_ph;
  perform public.refresh_product_availability(p_ph);
  insert into public.product_storefront (product_id, slug, storefront_visible)
    values (p_ph, 'hide-stock-phantom', true);
  select count(*) into n from public.orders;
  execute format('create trigger test_hide_stock_race_trg before insert on public.orders '
                 'for each row execute function public.test_hide_stock_race(%L, %L)', p_ph::text, 'phantom');
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p_ph, 'qty', 2)),
    'خریدار مسابقه', '09123100005', 'خیابان مسابقه', '1234567890', 'تهران', 'تهران', '', 'hide-race-2', true);
  drop trigger if exists test_hide_stock_race_trg on public.orders;
  if coalesce((o->>'ok')::boolean, true) or o->>'reason' <> 'stock'
     or o->>'message' <> 'این تعداد از «سرم مسابقه» در حال حاضر قابل سفارش نیست.'
     or o->>'message' ~ '[0-9۰-۹]' then
    raise exception 'race phantom error not mapped: %', o;
  end if;
  if (select count(*) from public.orders) <> n then raise exception 'race phantom failure left an order'; end if;
  select stock, phantom_stock into stock_after, phantom_after from public.products where id = p_ph;
  if stock_after <> 0 or phantom_after <> 5 then
    raise exception 'race phantom failure was not rolled back: % / %', stock_after, phantom_after;
  end if;
end;
$$;
