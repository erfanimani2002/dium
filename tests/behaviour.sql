-- tests/behaviour.sql — real RPC behaviour, with hand-calculated amounts:
--   A. shipping_payment_method puts the post fee on the chosen channel
--   B. returns: partial, restock vs refund-only, over-return, void, cancelled order
--   C. admin edit applies only the quantity delta and recomputes money
--   D. cancelling twice restores the stock once
--   E. delete then restore from the audit log, including insufficient stock
--   F. two sequential orders competing for the last unit: exactly one wins
--   G. track_orders exact field whitelist and per-phone rate limit
--   H. returns reduce report net sales / cogs by exactly the stored values
--   I. expenses add / edit / void change net profit by exactly their amount
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  p1 uuid;
  p2 uuid;
  p3 uuid;
  p4 uuid;
  p5 uuid;
  p6 uuid;
  p7 uuid;
  p8 uuid;
  p9 uuid;
  o record;
  v_order uuid;
  v_order2 uuid;
  v_return uuid;
  v_return2 uuid;
  v_audit bigint;
  v_audit2 bigint;
  v_update_audit bigint;
  v_restored uuid;
  v_before jsonb;
  v_b jsonb;
  v_a jsonb;
  v_stock integer;
  v_err text;
  v_ok boolean;
  v_today date := (now() at time zone 'Asia/Tehran')::date;
  s0 jsonb;
  s1 jsonb;
  s2 jsonb;
  s3 jsonb;
  v_net bigint;
  v_cogs bigint;
  v_ref bigint;
  v_restock bigint;
  r jsonb;
  v_keys text[];
  v_items jsonb;
  i integer;
begin
  -- =====================================================================
  -- A. shipping channel: the post fee lives on the selected channel only
  -- =====================================================================
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('محصول کانال ارسال', 650000, 500000, 20) returning id into p1;

  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p1, 'qty', 1)),
    'اسنپ ارسال نقدی', '09120000001', 'تهران', '1234567890', 'post', 'snapp',
    p_shipping_payment_method => 'cash');
  select * into o from public.orders where id = v_order;
  if o.shipping_payment_method <> 'cash'
     or o.shipping_fee <> 190000
     or o.snapp_charge <> 750000
     or o.cash_charge <> 190000
     or o.snapp_deposit <> 650000
     or o.snapp_fee <> 100000
     or o.total <> 940000
     or o.payout <> 840000 then
    raise exception 'snapp + cash shipping: ship=% fee=% charge=% cash=% deposit=% snapp_fee=% total=% payout=%',
      o.shipping_payment_method, o.shipping_fee, o.snapp_charge, o.cash_charge,
      o.snapp_deposit, o.snapp_fee, o.total, o.payout;
  end if;
  if o.status <> 'awaiting_snapp' then
    raise exception 'snapp order must start awaiting_snapp, got %', o.status;
  end if;

  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p1, 'qty', 1)),
    'ترکیبی ارسال نقدی', '09120000002', 'تهران', '1234567890', 'post', 'mixed',
    p_cash_part => 325000, p_snapp_part => 374000,
    p_shipping_payment_method => 'cash');
  select * into o from public.orders where id = v_order;
  if o.snapp_part <> 374000
     or o.snapp_charge <> 374000
     or o.cash_charge <> 515000
     or o.snapp_deposit <> 325000
     or o.snapp_fee <> 49000
     or o.total <> 889000
     or o.payout <> 840000 then
    raise exception 'mixed + cash shipping: part=% charge=% cash=% deposit=% fee=% total=% payout=%',
      o.snapp_part, o.snapp_charge, o.cash_charge, o.snapp_deposit,
      o.snapp_fee, o.total, o.payout;
  end if;

  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p1, 'qty', 1)),
    'اسنپ ارسال اسنپ', '09120000003', 'تهران', '1234567890', 'post', 'snapp',
    p_shipping_payment_method => 'snapp');
  select * into o from public.orders where id = v_order;
  if o.snapp_charge <> 940000 or o.cash_charge <> 0
     or o.snapp_deposit <> 840000 or o.snapp_fee <> 100000 then
    raise exception 'snapp + snapp shipping: charge=% cash=% deposit=% fee=%',
      o.snapp_charge, o.cash_charge, o.snapp_deposit, o.snapp_fee;
  end if;

  -- =====================================================================
  -- B. returns
  -- =====================================================================
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('محصول مرجوعی', 500000, 300000, 10) returning id into p2;

  -- qty 3, discount 60,000: sub 1,500,000, net 1,440,000, cogs 900,000
  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p2, 'qty', 3)),
    'مرجوعی چندتایی', '09120000010', 'تهران', '1234567890', 'courier', 'cash',
    p_discount => 60000);
  select stock into v_stock from public.products where id = p2;
  if v_stock <> 7 then raise exception 'return order stock: expected 7, got %', v_stock; end if;

  -- one of three restocked: refund = 500,000 - 20,000 discount share = 480,000
  v_return := public.create_return(v_order,
    jsonb_build_array(jsonb_build_object('item_index', 0, 'qty', 1, 'restock', true)));
  select * into o from public.order_returns where id = v_return;
  if o.refund_amount <> 480000 or o.restock_cogs <> 300000 or o.voided then
    raise exception 'first return: refund=% restock_cogs=% voided=%',
      o.refund_amount, o.restock_cogs, o.voided;
  end if;
  select stock into v_stock from public.products where id = p2;
  if v_stock <> 8 then raise exception 'restocked return stock: expected 8, got %', v_stock; end if;

  -- the remaining two are refund-only: refund = 1,000,000 - 40,000 = 960,000
  v_return2 := public.create_return(v_order,
    jsonb_build_array(jsonb_build_object('item_index', 0, 'qty', 2, 'restock', false)));
  select * into o from public.order_returns where id = v_return2;
  if o.refund_amount <> 960000 or o.restock_cogs <> 0 or o.voided then
    raise exception 'refund-only return: refund=% restock_cogs=% voided=%',
      o.refund_amount, o.restock_cogs, o.voided;
  end if;
  select stock into v_stock from public.products where id = p2;
  if v_stock <> 8 then raise exception 'refund-only return must not touch stock: %', v_stock; end if;

  -- a fourth unit was never sold
  v_ok := false;
  begin
    perform public.create_return(v_order,
      jsonb_build_array(jsonb_build_object('item_index', 0, 'qty', 1, 'restock', true)));
  exception when others then
    v_err := sqlerrm;
    if position('بیشتر است' in v_err) > 0 then v_ok := true; end if;
  end;
  if not v_ok then raise exception 'over-return was not rejected: %', v_err; end if;

  -- voiding a refund-only return changes no stock and is idempotent
  perform public.void_return(v_return2);
  perform public.void_return(v_return2);
  select stock into v_stock from public.products where id = p2;
  if v_stock <> 8 then raise exception 'voiding a refund-only return changed stock: %', v_stock; end if;
  if not (select voided from public.order_returns where id = v_return2) then
    raise exception 'void_return did not mark the return voided';
  end if;

  -- zero quantity and an out-of-range line are rejected
  v_ok := false;
  begin
    perform public.create_return(v_order,
      jsonb_build_array(jsonb_build_object('item_index', 0, 'qty', 0, 'restock', true)));
  exception when others then
    v_err := sqlerrm;
    if position('تعداد مرجوعی' in v_err) > 0 then v_ok := true; end if;
  end;
  if not v_ok then raise exception 'zero-quantity return was not rejected: %', v_err; end if;

  v_ok := false;
  begin
    perform public.create_return(v_order,
      jsonb_build_array(jsonb_build_object('item_index', 9, 'qty', 1, 'restock', true)));
  exception when others then
    v_err := sqlerrm;
    if position('قلم مرجوعی' in v_err) > 0 then v_ok := true; end if;
  end;
  if not v_ok then raise exception 'bad item index was not rejected: %', v_err; end if;

  -- a cancelled order cannot take a return
  v_order2 := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p2, 'qty', 1)),
    'مرجوعی لغوشده', '09120000011', 'تهران', '1234567890', 'courier', 'cash');
  perform public.cancel_order(v_order2);
  v_ok := false;
  begin
    perform public.create_return(v_order2,
      jsonb_build_array(jsonb_build_object('item_index', 0, 'qty', 1, 'restock', true)));
  exception when others then
    v_err := sqlerrm;
    if position('لغو شده' in v_err) > 0 then v_ok := true; end if;
  end;
  if not v_ok then raise exception 'return on a cancelled order was not rejected: %', v_err; end if;

  -- =====================================================================
  -- C. admin edit applies only the delta and recomputes money
  -- =====================================================================
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('محصول ویرایش', 100000, 60000, 10) returning id into p3;

  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p3, 'qty', 1)),
    'ویرایش اداری', '09120000020', 'تهران', '1234567890', 'courier', 'cash');
  select stock into v_stock from public.products where id = p3;
  if v_stock <> 9 then raise exception 'edit order stock: expected 9, got %', v_stock; end if;

  perform public.admin_update_order(v_order, jsonb_build_object(
    'items', jsonb_build_array(jsonb_build_object('product_id', p3, 'qty', 3)),
    'discount', 0));
  select * into o from public.orders where id = v_order;
  select stock into v_stock from public.products where id = p3;
  if v_stock <> 7 then
    raise exception 'qty 1 -> 3: restore +1 then apply -3 must leave 7, got %', v_stock;
  end if;
  if o.sub <> 300000 or o.net <> 300000 or o.cogs <> 180000 or o.profit <> 120000 then
    raise exception 'edit qty 3 money: sub=% net=% cogs=% profit=%',
      o.sub, o.net, o.cogs, o.profit;
  end if;
  select id into v_update_audit from public.audit_log
   where entity = 'order' and action = 'update' and entity_id = v_order::text
   order by id desc limit 1;
  select before, after into v_b, v_a from public.audit_log where id = v_update_audit;
  if (v_b->>'sub')::bigint <> 100000 or (v_a->>'sub')::bigint <> 300000
     or (v_b->'items'->0->>'qty')::int <> 1 or (v_a->'items'->0->>'qty')::int <> 3 then
    raise exception 'edit audit before/after wrong: before=% after=%', v_b, v_a;
  end if;

  -- qty 3 -> 2 with a 20,000 discount: restore +3, apply -2, sub 200,000, net 180,000
  perform public.admin_update_order(v_order, jsonb_build_object(
    'items', jsonb_build_array(jsonb_build_object('product_id', p3, 'qty', 2)),
    'discount', 20000));
  select * into o from public.orders where id = v_order;
  select stock into v_stock from public.products where id = p3;
  if v_stock <> 8 then
    raise exception 'qty 3 -> 2: restore +3 then apply -2 must leave 8, got %', v_stock;
  end if;
  if o.sub <> 200000 or o.net <> 180000 or o.cogs <> 120000 or o.profit <> 60000 then
    raise exception 'edit qty 2 money: sub=% net=% cogs=% profit=%',
      o.sub, o.net, o.cogs, o.profit;
  end if;
  select id into v_update_audit from public.audit_log
   where entity = 'order' and action = 'update' and entity_id = v_order::text
   order by id desc limit 1;
  select before, after into v_b, v_a from public.audit_log where id = v_update_audit;
  if (v_b->>'sub')::bigint <> 300000 or (v_a->>'sub')::bigint <> 200000 then
    raise exception 'second edit audit wrong: before=% after=%', v_b, v_a;
  end if;

  -- =====================================================================
  -- D. cancel twice restores once (both entry points)
  -- =====================================================================
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('محصول لغو', 100000, 60000, 5) returning id into p4;

  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p4, 'qty', 2)),
    'لغو دوباره', '09120000030', 'تهران', '1234567890', 'courier', 'cash');
  select stock into v_stock from public.products where id = p4;
  if v_stock <> 3 then raise exception 'cancel order stock: expected 3, got %', v_stock; end if;
  perform public.cancel_order(v_order);
  perform public.cancel_order(v_order);
  select * into o from public.orders where id = v_order;
  select stock into v_stock from public.products where id = p4;
  if v_stock <> 5 then raise exception 'double cancel must restore 2 once: stock %', v_stock; end if;
  if o.status <> 'cancelled' or not o.stock_restored then
    raise exception 'double cancel state: status=% restored=%', o.status, o.stock_restored;
  end if;
  if (select count(*) from public.stock_movements
       where order_id = v_order and kind = 'cancel_restore') <> 1 then
    raise exception 'double cancel must write one cancel_restore movement';
  end if;
  if (select count(*) from public.orders x, jsonb_array_elements(x.status_history) h
       where x.id = v_order and h->>'status' = 'cancelled') <> 1 then
    raise exception 'double cancel must append one cancelled history entry';
  end if;

  -- set_order_status('cancelled') delegates to the same once-only path
  v_order2 := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p4, 'qty', 1)),
    'لغو از وضعیت', '09120000031', 'تهران', '1234567890', 'courier', 'cash');
  perform public.set_order_status(v_order2, 'cancelled');
  perform public.cancel_order(v_order2);
  select stock into v_stock from public.products where id = p4;
  if v_stock <> 5 then raise exception 'status-cancel double restore: stock %', v_stock; end if;
  if (select count(*) from public.stock_movements
       where order_id = v_order2 and kind = 'cancel_restore') <> 1 then
    raise exception 'status-cancel must write one cancel_restore movement';
  end if;

  -- =====================================================================
  -- E. delete / restore from the audit log
  -- =====================================================================
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('محصول بازیابی', 250000, 150000, 10) returning id into p5;

  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p5, 'qty', 2)),
    'بازیابی اداری', '09120000040', 'تهران', '1234567890', 'post', 'cash');
  select to_jsonb(x) into v_before from public.orders x where x.id = v_order;
  select stock into v_stock from public.products where id = p5;
  if v_stock <> 8 then raise exception 'restore order stock: expected 8, got %', v_stock; end if;

  perform public.admin_delete_order(v_order);
  if exists (select 1 from public.orders where id = v_order) then
    raise exception 'admin delete left the order row';
  end if;
  select stock into v_stock from public.products where id = p5;
  if v_stock <> 10 then raise exception 'admin delete must restore stock to 10, got %', v_stock; end if;
  select id into v_audit from public.audit_log
   where entity = 'order' and action = 'delete' and entity_id = v_order::text
   order by id desc limit 1;

  v_restored := public.admin_restore_order(v_audit);
  if v_restored <> v_order then
    raise exception 'restore returned %, expected %', v_restored, v_order;
  end if;
  select * into o from public.orders where id = v_order;
  select stock into v_stock from public.products where id = p5;
  if v_stock <> 8 then raise exception 'restore must re-apply stock to 8, got %', v_stock; end if;
  if o.customer <> v_before->>'customer'
     or o.phone <> v_before->>'phone'
     or o.address <> v_before->>'address'
     or o.postal_code <> v_before->>'postal_code'
     or o.items <> v_before->'items'
     or o.method <> v_before->>'method'
     or o.shipping_method <> v_before->>'shipping_method'
     or o.shipping_payment_method <> v_before->>'shipping_payment_method'
     or o.shipping_fee <> (v_before->>'shipping_fee')::bigint
     or o.discount <> (v_before->>'discount')::bigint
     or o.sub <> (v_before->>'sub')::bigint
     or o.net <> (v_before->>'net')::bigint
     or o.cogs <> (v_before->>'cogs')::bigint
     or o.profit <> (v_before->>'profit')::bigint
     or o.total <> (v_before->>'total')::bigint
     or o.payout <> (v_before->>'payout')::bigint
     or o.snapp_charge <> (v_before->>'snapp_charge')::bigint
     or o.cash_charge <> (v_before->>'cash_charge')::bigint
     or o.snapp_fee <> (v_before->>'snapp_fee')::bigint
     or o.snapp_deposit <> (v_before->>'snapp_deposit')::bigint
     or o.status <> v_before->>'status'
     or o.tracking <> coalesce(v_before->>'tracking', '')
     or o.note <> coalesce(v_before->>'note', '')
     or o.created_at <> (v_before->>'created_at')::timestamptz then
    raise exception 'restored row differs from the audited snapshot';
  end if;
  if o.stock_restored then raise exception 'restored row must start stock_restored=false'; end if;

  -- the same delete record cannot be restored twice
  v_ok := false;
  begin
    perform public.admin_restore_order(v_audit);
  exception when others then
    v_err := sqlerrm;
    if position('بازیابی شده' in v_err) > 0 then v_ok := true; end if;
  end;
  if not v_ok then raise exception 'double restore was not rejected: %', v_err; end if;

  -- delete again, then make the stock too small for the restore to succeed
  perform public.admin_delete_order(v_order);
  select id into v_audit2 from public.audit_log
   where entity = 'order' and action = 'delete' and entity_id = v_order::text
   order by id desc limit 1;
  perform public.adjust_stock(p5, null, 'out', 9, 'کم کردن برای بازیابی');
  select stock into v_stock from public.products where id = p5;
  if v_stock <> 1 then raise exception 'pre-restore stock: expected 1, got %', v_stock; end if;

  v_ok := false;
  begin
    perform public.admin_restore_order(v_audit2);
  exception when others then
    v_err := sqlerrm;
    if position('کافی نیست' in v_err) > 0 then v_ok := true; end if;
  end;
  if not v_ok then raise exception 'restore without stock was not rejected: %', v_err; end if;
  if exists (select 1 from public.orders where id = v_order) then
    raise exception 'a failed restore must not insert the order';
  end if;
  select stock into v_stock from public.products where id = p5;
  if v_stock <> 1 then raise exception 'a failed restore must not change stock: %', v_stock; end if;
  if (select count(*) from public.audit_log
       where entity = 'order' and action = 'restore' and entity_id = v_order::text) <> 1 then
    raise exception 'a failed restore must not write a restore audit row';
  end if;
  perform public.adjust_stock(p5, null, 'in', 9, 'برگرداندن موجودی تست');

  -- only delete records are restorable
  v_ok := false;
  begin
    perform public.admin_restore_order(v_update_audit);
  exception when others then
    v_err := sqlerrm;
    if position('حذف پیدا نشد' in v_err) > 0 then v_ok := true; end if;
  end;
  if not v_ok then raise exception 'restoring an update audit row was not rejected: %', v_err; end if;

  v_ok := false;
  begin
    perform public.admin_restore_order(999999);
  exception when others then
    v_err := sqlerrm;
    if position('حذف پیدا نشد' in v_err) > 0 then v_ok := true; end if;
  end;
  if not v_ok then raise exception 'restoring a missing audit row was not rejected: %', v_err; end if;

  -- =====================================================================
  -- F. two sequential orders for the last unit: exactly one wins
  -- =====================================================================
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('آخرین عدد', 100000, 60000, 1) returning id into p6;

  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p6, 'qty', 1)),
    'خریدار اول', '09120000050', 'تهران', '1234567890', 'courier', 'cash');
  select stock into v_stock from public.products where id = p6;
  if v_stock <> 0 then raise exception 'first last-unit buyer must empty the stock, got %', v_stock; end if;
  if (select available from public.products where id = p6) then
    raise exception 'a zero-stock product must become unavailable';
  end if;

  v_ok := false;
  begin
    perform public.create_order(
      jsonb_build_array(jsonb_build_object('product_id', p6, 'qty', 1)),
      'خریدار دوم', '09120000051', 'تهران', '1234567890', 'courier', 'cash');
  exception when others then
    v_err := sqlerrm;
    if position('کافی نیست' in v_err) > 0 then v_ok := true; end if;
  end;
  if not v_ok then raise exception 'second last-unit buyer was not rejected: %', v_err; end if;
  if (select count(*) from public.orders where customer = 'خریدار دوم') <> 0 then
    raise exception 'the rejected last-unit order left a row';
  end if;
  if not exists (select 1 from public.stock_movements
                  where product_id = p6 and kind = 'sale' and delta = -1) then
    raise exception 'the winning order must write one -1 sale movement';
  end if;

  -- =====================================================================
  -- G. tracking whitelist and rate limit
  -- =====================================================================
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('محصول رهگیری', 200000, 120000, 5) returning id into p7;

  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p7, 'qty', 2)),
    'سارا تست', '09127770000', 'تهران', '1234567890', 'post', 'cash');
  perform public.set_order_status(v_order, 'paid');
  perform public.set_order_status(v_order, 'settled');
  perform public.set_order_status(v_order, 'shipped', 'TRACK123');

  r := public.track_orders('0912-777-0000', 'سارا تست');
  if r->>'status' <> 'ok' then raise exception 'tracking status: %', r; end if;
  if jsonb_array_length(r->'orders') <> 1 then
    raise exception 'tracking returned % orders, expected 1', jsonb_array_length(r->'orders');
  end if;
  select array_agg(k order by k) into v_keys
    from jsonb_object_keys(r->'orders'->0) as k;
  if v_keys <> array['created_at', 'delivered_at', 'items', 'shipped_at',
                     'shipping_method', 'stage', 'tracking'] then
    raise exception 'tracking order whitelist changed: %', v_keys;
  end if;
  if (r->'orders'->0->>'stage') <> 'shipped'
     or (r->'orders'->0->>'tracking') <> 'TRACK123'
     or (r->'orders'->0->>'shipping_method') <> 'post'
     or (r->'orders'->0->>'shipped_at') is null
     or (r->'orders'->0->>'delivered_at') is not null then
    raise exception 'tracking shipped payload wrong: %', r->'orders'->0;
  end if;
  v_items := r->'orders'->0->'items';
  if jsonb_array_length(v_items) <> 1 then
    raise exception 'tracking item count: %', jsonb_array_length(v_items);
  end if;
  if (v_items->0->>'name') <> 'محصول رهگیری' or (v_items->0->>'qty')::int <> 2 then
    raise exception 'tracking item payload wrong: %', v_items->0;
  end if;
  select array_agg(k order by k) into v_keys
    from jsonb_object_keys(v_items->0) as k;
  if v_keys <> array['name', 'qty'] then
    raise exception 'tracking item whitelist changed: %', v_keys;
  end if;

  perform public.set_order_status(v_order, 'delivered');
  r := public.track_orders('09127770000', 'سارا تست');
  if (r->'orders'->0->>'stage') <> 'delivered'
     or (r->'orders'->0->>'delivered_at') is null then
    raise exception 'tracking delivered payload wrong: %', r->'orders'->0;
  end if;

  v_order2 := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p7, 'qty', 1)),
    'سارا تست', '09127770000', 'تهران', '1234567890', 'courier', 'cash');
  perform public.cancel_order(v_order2);
  r := public.track_orders('09127770000', 'سارا تست');
  if jsonb_array_length(r->'orders') <> 2 then
    raise exception 'tracking must show both orders, got %', jsonb_array_length(r->'orders');
  end if;
  if not exists (
    select 1 from jsonb_array_elements(r->'orders') x where x->>'stage' = 'cancelled'
  ) then
    raise exception 'cancelled stage missing from tracking: %', r->'orders';
  end if;

  r := public.track_orders('09127770000', 'نام کاملا دیگر');
  if r->>'status' <> 'not_found' then
    raise exception 'wrong name must be not_found, got %', r->>'status';
  end if;
  r := public.track_orders('123', 'سارا تست');
  if r->>'status' <> 'invalid' then
    raise exception 'short phone must be invalid, got %', r->>'status';
  end if;

  -- 20 lookups allowed, the 21st is limited (per phone)
  for i in 1..20 loop
    r := public.track_orders('09128880000', 'هیچ کس');
    if r->>'status' = 'rate_limited' then
      raise exception 'rate limit hit too early at attempt %', i;
    end if;
  end loop;
  r := public.track_orders('09128880000', 'هیچ کس');
  if r->>'status' <> 'rate_limited' then
    raise exception 'the 21st lookup must be rate limited, got %', r->>'status';
  end if;

  -- =====================================================================
  -- H. the report uses the stored refund and restock cogs exactly
  -- =====================================================================
  select coalesce(sum(net), 0), coalesce(sum(cogs), 0)
    into v_net, v_cogs
    from public.orders where status <> 'cancelled';
  select coalesce(sum(refund_amount), 0), coalesce(sum(restock_cogs), 0)
    into v_ref, v_restock
    from public.order_returns where not voided;
  if v_ref <> 480000 or v_restock <> 300000 then
    raise exception 'active returns must be 480,000 / 300,000, got % / %',
      v_ref, v_restock;
  end if;
  s0 := public.report_summary(v_today, v_today);
  if (s0->>'net_sales')::bigint <> v_net - v_ref then
    raise exception 'report net_sales: expected %, got %', v_net - v_ref, s0->>'net_sales';
  end if;
  if (s0->>'cogs')::bigint <> v_cogs - v_restock then
    raise exception 'report cogs: expected %, got %', v_cogs - v_restock, s0->>'cogs';
  end if;
  if (s0->>'gross_profit')::bigint <> (v_net - v_ref) - (v_cogs - v_restock) then
    raise exception 'report gross_profit: expected %, got %',
      (v_net - v_ref) - (v_cogs - v_restock), s0->>'gross_profit';
  end if;
  if (s0->>'returns_total')::bigint <> v_ref then
    raise exception 'report returns_total: expected %, got %', v_ref, s0->>'returns_total';
  end if;

  -- =====================================================================
  -- I. expenses: add / edit / void move net profit by the exact amount
  -- =====================================================================
  s0 := public.report_summary(v_today, v_today);
  v_order2 := public.add_expense(v_today, 100000, 'تبلیغات', 'تست رفتار');
  s1 := public.report_summary(v_today, v_today);
  if (s1->>'expenses')::bigint <> (s0->>'expenses')::bigint + 100000 then
    raise exception 'add_expense: expenses % -> %', s0->>'expenses', s1->>'expenses';
  end if;
  if (s1->>'net_profit')::bigint <> (s0->>'net_profit')::bigint - 100000 then
    raise exception 'add_expense: net_profit % -> %', s0->>'net_profit', s1->>'net_profit';
  end if;

  perform public.update_expense(v_order2, v_today, 120000, 'تبلیغات', 'ویرایش');
  s2 := public.report_summary(v_today, v_today);
  if (s2->>'expenses')::bigint <> (s0->>'expenses')::bigint + 120000 then
    raise exception 'update_expense: expenses % -> %', s0->>'expenses', s2->>'expenses';
  end if;
  if (s2->>'net_profit')::bigint <> (s0->>'net_profit')::bigint - 120000 then
    raise exception 'update_expense: net_profit % -> %', s0->>'net_profit', s2->>'net_profit';
  end if;

  perform public.delete_expense(v_order2);
  if not exists (select 1 from public.expenses where id = v_order2 and voided) then
    raise exception 'delete_expense must soft-void the row, not delete it';
  end if;
  s3 := public.report_summary(v_today, v_today);
  if (s3->>'expenses')::bigint <> (s0->>'expenses')::bigint
     or (s3->>'net_profit')::bigint <> (s0->>'net_profit')::bigint then
    raise exception 'voided expense still affects the report: expenses % -> %, profit % -> %',
      s0->>'expenses', s3->>'expenses', s0->>'net_profit', s3->>'net_profit';
  end if;

  v_ok := false;
  begin
    perform public.add_expense(v_today, 0, 'تبلیغات');
  exception when others then
    v_err := sqlerrm;
    if position('مبلغ هزینه' in v_err) > 0 then v_ok := true; end if;
  end;
  if not v_ok then raise exception 'non-positive expense was not rejected: %', v_err; end if;

  v_ok := false;
  begin
    perform public.add_expense(v_today, 1000, '   ');
  exception when others then
    v_err := sqlerrm;
    if position('دسته هزینه' in v_err) > 0 then v_ok := true; end if;
  end;
  if not v_ok then raise exception 'blank expense category was not rejected: %', v_err; end if;

  v_ok := false;
  begin
    perform public.update_expense(v_order2, v_today, 1000, 'تبلیغات');
  exception when others then
    v_err := sqlerrm;
    if position('هزینه پیدا نشد' in v_err) > 0 then v_ok := true; end if;
  end;
  if not v_ok then raise exception 'editing a voided expense was not rejected: %', v_err; end if;

  v_ok := false;
  begin
    perform public.delete_expense(v_order2);
  exception when others then
    v_err := sqlerrm;
    if position('هزینه پیدا نشد' in v_err) > 0 then v_ok := true; end if;
  end;
  if not v_ok then raise exception 'deleting a voided expense was not rejected: %', v_err; end if;

  -- =====================================================================
  -- J. admin edit can add and remove lines and switch mixed on/off
  -- =====================================================================
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('ویرایش خط اول', 100000, 60000, 10) returning id into p8;
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('ویرایش خط دوم', 200000, 150000, 5) returning id into p9;

  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p8, 'qty', 1)),
    'افزودن و حذف خط', '09120000060', 'تهران', '1234567890', 'courier', 'cash');

  -- add a second product: p8 is restored then re-applied (unchanged), p9 -2
  perform public.admin_update_order(v_order, jsonb_build_object(
    'items', jsonb_build_array(
      jsonb_build_object('product_id', p8, 'qty', 1),
      jsonb_build_object('product_id', p9, 'qty', 2)),
    'method', 'cash', 'discount', 0));
  select * into o from public.orders where id = v_order;
  -- line order is not part of the contract: look each product up by id
  if jsonb_array_length(o.items) <> 2 then
    raise exception 'edit add-line count wrong: %', o.items;
  end if;
  -- submitted order is preserved (not re-sorted by uuid)
  if (o.items->0->>'product_id')::uuid <> p8
     or (o.items->1->>'product_id')::uuid <> p9 then
    raise exception 'edited line order not preserved: %', o.items;
  end if;
  if (select (it.item->>'qty')::int from jsonb_array_elements(o.items) as it(item)
       where (it.item->>'product_id')::uuid = p9) <> 2 then
    raise exception 'edit added p9 with the wrong quantity: %', o.items;
  end if;
  if (select (it.item->>'qty')::int from jsonb_array_elements(o.items) as it(item)
       where (it.item->>'product_id')::uuid = p8) <> 1 then
    raise exception 'edit changed p8 quantity: %', o.items;
  end if;
  if o.sub <> 500000 or o.cogs <> 360000 or o.profit <> 140000 then
    raise exception 'edit add-line money: sub=% cogs=% profit=%', o.sub, o.cogs, o.profit;
  end if;
  if (select stock from public.products where id = p8) <> 9
     or (select stock from public.products where id = p9) <> 3 then
    raise exception 'edit add-line stock: p8=% p9=%',
      (select stock from public.products where id = p8),
      (select stock from public.products where id = p9);
  end if;

  -- remove p9: its quantity returns to stock, p8 stays unchanged
  perform public.admin_update_order(v_order, jsonb_build_object(
    'items', jsonb_build_array(jsonb_build_object('product_id', p8, 'qty', 1)),
    'method', 'cash', 'discount', 0));
  select * into o from public.orders where id = v_order;
  if jsonb_array_length(o.items) <> 1 or (o.items->0->>'product_id')::uuid <> p8 then
    raise exception 'edit remove-line snapshot wrong: %', o.items;
  end if;
  if o.sub <> 100000 or o.cogs <> 60000 or o.profit <> 40000 then
    raise exception 'edit remove-line money: sub=% cogs=% profit=%', o.sub, o.cogs, o.profit;
  end if;
  if (select stock from public.products where id = p9) <> 5 then
    raise exception 'removed line must restore p9 stock, got %',
      (select stock from public.products where id = p9);
  end if;

  -- cash -> mixed: cash 40,000 + Snapp 69,000, fee 9,000
  perform public.admin_update_order(v_order, jsonb_build_object(
    'items', jsonb_build_array(jsonb_build_object('product_id', p8, 'qty', 1)),
    'method', 'mixed', 'cash_part', 40000, 'snapp_part', 69000,
    'snapp_multiplier', 1.15, 'discount', 0));
  select * into o from public.orders where id = v_order;
  if o.method <> 'mixed' or o.snapp_part <> 69000 or o.snapp_charge <> 69000
     or o.cash_charge <> 40000 or o.snapp_deposit <> 60000
     or o.snapp_fee <> 9000 or o.total <> 109000 or o.payout <> 100000
     or o.profit <> 40000 then
    raise exception 'cash -> mixed money: method=% part=% charge=% cash=% deposit=% fee=% total=% payout=% profit=%',
      o.method, o.snapp_part, o.snapp_charge, o.cash_charge, o.snapp_deposit,
      o.snapp_fee, o.total, o.payout, o.profit;
  end if;

  -- mixed -> cash: the Snapp columns must collapse to zero
  perform public.admin_update_order(v_order, jsonb_build_object(
    'items', jsonb_build_array(jsonb_build_object('product_id', p8, 'qty', 1)),
    'method', 'cash', 'discount', 0));
  select * into o from public.orders where id = v_order;
  if o.method <> 'cash' or o.snapp_part <> 0 or o.snapp_charge <> 0
     or o.cash_charge <> 100000 or o.snapp_deposit <> 0
     or o.snapp_fee <> 0 or o.total <> 100000 or o.payout <> 100000 then
    raise exception 'mixed -> cash money: method=% part=% charge=% cash=% deposit=% fee=% total=% payout=%',
      o.method, o.snapp_part, o.snapp_charge, o.cash_charge, o.snapp_deposit,
      o.snapp_fee, o.total, o.payout;
  end if;
  if (select stock from public.products where id = p8) <> 9 then
    raise exception 'mixed switch changed p8 stock: %',
      (select stock from public.products where id = p8);
  end if;
end $$;
