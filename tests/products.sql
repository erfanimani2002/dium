-- tests/products.sql — catalog writes, prices, stocktake and customers
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  p uuid;
  p2s uuid;
  v1 uuid;
  v2 uuid;
  o uuid;
  n int;
  r record;
  j jsonb;
begin
  p := public.save_product(
    p_name => 'کرم تست', p_sale => 600000, p_cost => 400000,
    p_initial_stock => 5);
  select stock, available into r from public.products where id = p;
  if r.stock <> 5 or not r.available then
    raise exception 'product create + initial stock failed: % / %', r.stock, r.available;
  end if;
  if not exists (select 1 from public.stock_movements
                  where product_id = p and kind = 'in' and stock_before = 0 and stock_after = 5) then
    raise exception 'initial stock must write a movement with before/after';
  end if;

  v1 := public.save_variant(p_product_id => p, p_name => '۳۰ میلی‌لیتر', p_initial_stock => 2);
  v2 := public.save_variant(p_product_id => p, p_name => '۵۰ میلی‌لیتر',
                            p_sale => 800000, p_cost => 550000, p_initial_stock => 0);
  select stock, available into r from public.products where id = p;
  if r.stock <> 2 or not r.available then
    raise exception 'variant product stock must be the sum of variants: % / %', r.stock, r.available;
  end if;
  select sale_price, purchase_price, available into r from public.product_variants where id = v1;
  if r.sale_price is not null or r.purchase_price is not null then
    raise exception 'blank variant price must stay null (inherit)';
  end if;
  if not r.available then raise exception 'stocked variant must be available'; end if;
  select available into r from public.product_variants where id = v2;
  if r.available then raise exception '0-stock variant must be unavailable'; end if;

  -- prices: blank means null on a variant; products with variants refuse direct price
  n := public.update_prices(jsonb_build_array(
    jsonb_build_object('product_id', p, 'variant_id', v1, 'sale_price', 650000, 'purchase_price', 430000),
    jsonb_build_object('product_id', p, 'variant_id', v2, 'sale_price', null, 'purchase_price', null)));
  if n <> 2 then raise exception 'update_prices count wrong: %', n; end if;
  select sale_price, purchase_price into r from public.product_variants where id = v1;
  if r.sale_price <> 650000 or r.purchase_price <> 430000 then
    raise exception 'variant override not saved: % / %', r.sale_price, r.purchase_price;
  end if;
  select sale_price, purchase_price into r from public.product_variants where id = v2;
  if r.sale_price is not null or r.purchase_price is not null then
    raise exception 'cleared variant override must return to inherit';
  end if;
  begin
    perform public.update_prices(jsonb_build_array(
      jsonb_build_object('product_id', p, 'sale_price', 700000, 'purchase_price', 450000)));
  exception when others then
    raise exception 'product base price edit on a variant product must work: %', sqlerrm;
  end;
  select sale_price, purchase_price into r from public.products where id = p;
  if r.sale_price <> 700000 or r.purchase_price <> 450000 then
    raise exception 'base price not saved: % / %', r.sale_price, r.purchase_price;
  end if;
  -- turn the base back to the numbers the rest of the test expects
  perform public.update_prices(jsonb_build_array(
    jsonb_build_object('product_id', p, 'sale_price', 600000, 'purchase_price', 400000)));

  -- three stock actions
  perform public.adjust_stock(p, v1, 'in', 3, 'ورود');
  select stock into r from public.product_variants where id = v1;
  if r.stock <> 5 then raise exception 'stock in failed: %', r.stock; end if;
  perform public.adjust_stock(p, v1, 'out', 1, 'خروج');
  select stock into r from public.product_variants where id = v1;
  if r.stock <> 4 then raise exception 'stock out failed: %', r.stock; end if;
  perform public.adjust_stock(p, v1, 'adjust', 7, 'اصلاح');
  select stock into r from public.product_variants where id = v1;
  if r.stock <> 7 then raise exception 'stock adjust failed: %', r.stock; end if;
  if (select count(*) from public.stock_movements where product_id = p and variant_id = v1) <> 4 then
    raise exception 'every stock action must be logged exactly once';
  end if;

  -- stocktake: only changed rows, one movement each
  n := public.stocktake_items(jsonb_build_array(
    jsonb_build_object('product_id', p, 'variant_id', v1, 'counted', 5),
    jsonb_build_object('product_id', p, 'variant_id', v2, 'counted', 4),
    jsonb_build_object('product_id', p, 'variant_id', v1, 'counted', 5)));
  if n <> 2 then raise exception 'stocktake changed % rows, expected 2', n; end if;
  select stock into r from public.products where id = p;
  if r.stock <> 9 then raise exception 'product stock after stocktake: %', r.stock; end if;

  -- archiving the last variant makes the product unavailable
  perform public.save_variant(p_id => v1, p_name => '۳۰ میلی‌لیتر', p_sale => 650000,
                              p_cost => 430000, p_archived => true);
  select stock, available into r from public.products where id = p;
  if r.stock <> 4 or not r.available then
    raise exception 'archive variant: stock/available wrong: % / %', r.stock, r.available;
  end if;
  perform public.save_variant(p_id => v2, p_name => '۵۰ میلی‌لیتر', p_archived => true);
  select available into r from public.products where id = p;
  if r.available then raise exception 'all variants archived must hide the product'; end if;

  -- settings validation
  perform public.set_setting('low_stock_threshold', '5');
  if (select value from public.settings where key = 'low_stock_threshold') <> '5' then
    raise exception 'setting not saved';
  end if;
  perform public.set_setting('allow_negative_stock', 'true');
  if (select value from public.settings where key = 'allow_negative_stock') <> '1' then
    raise exception 'boolean setting not normalized';
  end if;
  begin
    perform public.set_setting('unknown_key', '1');
    raise exception 'unknown setting must fail';
  exception when others then
    if sqlerrm like '%unknown setting must fail%' then raise; end if;
  end;
  begin
    perform public.set_setting('expense_categories', 'not-json');
    raise exception 'bad categories must fail';
  exception when others then
    if sqlerrm like '%bad categories must fail%' then raise; end if;
  end;

  -- customers: net of returns, grouped by the last 10 digits
  perform public.save_variant(p_id => v2, p_name => '۵۰ میلی‌لیتر', p_archived => false);
  o := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', v2, 'qty', 2)),
    'مشتری تست', '+98 912 777 8888', 'تهران', '1234567890', 'courier', 'cash');
  perform public.create_return(o, jsonb_build_array(
    jsonb_build_object('item_index', 0, 'qty', 1, 'restock', true)));
  j := public.list_customers();
  if jsonb_array_length(j) <> 1 then
    raise exception 'customer list length: %', jsonb_array_length(j);
  end if;
  if j->0->>'phone' <> '9127778888' or (j->0->>'orders')::int <> 1 then
    raise exception 'customer group wrong: %', j->0;
  end if;
  -- product sale 600000 (v2 inherits), refund 600000 -> spent 600000
  if (j->0->>'spent')::bigint <> 600000 then
    raise exception 'customer spent net of returns wrong: %', j->0->>'spent';
  end if;

  -- customer sort: three phones with a different spend, order count and name
  p2s := public.save_product(p_name => 'محصول مرتب‌سازی', p_sale => 100000,
                             p_cost => 50000, p_initial_stock => 10);
  o := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p2s, 'qty', 1)),
    'پر سفارش', '09120000001', 'تهران', '1234567890', 'courier', 'cash');
  o := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p2s, 'qty', 1)),
    'پر سفارش', '09120000001', 'تهران', '1234567890', 'courier', 'cash');
  o := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p2s, 'qty', 1)),
    'آخرین سفارش', '09120000002', 'تهران', '1234567890', 'courier', 'cash');

  j := public.list_customers('spent');
  if (j->0->>'phone') <> '9127778888' then
    raise exception 'spent sort must put the highest spender first: %', j;
  end if;
  j := public.list_customers('orders');
  if (j->0->>'phone') <> '9120000001' or (j->0->>'orders')::int <> 2 then
    raise exception 'orders sort wrong: %', j;
  end if;
  j := public.list_customers('last');
  if jsonb_array_length(j) <> 3 then
    raise exception 'default sort length wrong: %', j;
  end if;
  j := public.list_customers('name');
  if jsonb_array_length(j) <> 3 or (j->0->>'name') > (j->1->>'name') then
    raise exception 'name sort wrong: %', j;
  end if;
  begin
    perform public.list_customers('bogus');
    raise exception 'bad sort must fail';
  exception when others then
    if sqlerrm like '%bad sort must fail%' then raise; end if;
  end;
end $$;
