-- tests/storefront_checkout.sql — Phase 4a guest checkout, receipt, review, expiry.
-- Runs inside BEGIN/ROLLBACK from tools/run-sql-tests.mjs.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  b uuid; p uuid; v uuid; o jsonb; s jsonb;
  oid uuid; code text; oid2 uuid; code2 text; oid3 uuid; code3 text;
  stock_before int; stock_after int; n int; v_err text;
begin
  insert into public.brands (name, name_key) values ('برند تست', 'برندتست') returning id into b;
  insert into public.products (name, brand_id, sale_price, purchase_price, stock, available)
    values ('کرم تست', b, 500000, 300000, 10, true) returning id into p;
  insert into public.product_storefront (product_id, slug, storefront_visible)
    values (p, 'checkout-test', true);

  -- 1) place an order (server prices, stock held, unpaid)
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 2)),
    'خریدار تست', '09121234567', 'خیابان ۱', '1234567890', 'تهران', 'تهران', '', 'idem-1', true);
  if not (o->>'ok')::boolean then raise exception 'place_order failed: %', o; end if;
  oid := (o->>'order_id')::uuid; code := o->>'public_code';
  if (o->>'total')::bigint <> 1190000 then raise exception 'total wrong: %', o->>'total'; end if;
  if char_length(code) <> 12 then raise exception 'public code length wrong: %', code; end if;
  select stock into stock_after from public.products where id = p;
  if stock_after <> 8 then raise exception 'stock not held (expected 8): %', stock_after; end if;
  if (select status from public.orders where id = oid) <> 'new' then raise exception 'order status should be new'; end if;
  if (select status from public.order_payments where order_id = oid) <> 'unpaid' then raise exception 'payment should be unpaid'; end if;

  -- 2) idempotency: same key returns the same order, no second decrement
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 2)),
    'خریدار تست', '09121234567', 'خیابان ۱', '1234567890', 'تهران', 'تهران', '', 'idem-1', true);
  if (o->>'public_code') <> code or not (o->>'idempotent')::boolean then raise exception 'idempotency failed: %', o; end if;
  select stock into stock_after from public.products where id = p;
  if stock_after <> 8 then raise exception 'idempotent call changed stock: %', stock_after; end if;

  -- 3) summary (code + phone)
  s := public.storefront_order_summary(code, '09121234567');
  if not (s->>'ok')::boolean or (s->>'payment_status') <> 'unpaid' then raise exception 'summary wrong: %', s; end if;
  if jsonb_array_length(s->'items') <> 1 then raise exception 'summary items wrong'; end if;
  if public.storefront_order_summary(code, '09120000000')->>'status' <> 'not_found' then raise exception 'wrong phone must be not_found'; end if;

  -- 4) submit a text receipt
  s := public.storefront_submit_receipt(code, '09121234567', 'text', '1234567890123456', '');
  if not (s->>'ok')::boolean or (s->>'status') <> 'awaiting_review' then raise exception 'receipt submit failed: %', s; end if;
  if (select status from public.order_payments where order_id = oid) <> 'awaiting_review' then raise exception 'payment should await review'; end if;
  if not exists (select 1 from public.outbox where order_id = oid and kind = 'receipt_submitted') then raise exception 'receipt_submitted outbox missing'; end if;

  -- 5) owner approves -> order paid, payment confirmed
  perform public.admin_review_receipt(oid, true, '');
  if (select status from public.orders where id = oid) <> 'paid' then raise exception 'order should be paid after approval'; end if;
  if (select status from public.order_payments where order_id = oid) <> 'confirmed' then raise exception 'payment should be confirmed'; end if;
  if not exists (select 1 from public.order_receipts where order_id = oid and status = 'approved') then raise exception 'receipt should be approved'; end if;

  -- 6) reject then resubmit
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار دوم', '09129999999', 'خیابان ۲', '1234567890', 'تهران', 'تهران', '', 'idem-2', true);
  oid2 := (o->>'order_id')::uuid; code2 := o->>'public_code';
  perform public.storefront_submit_receipt(code2, '09129999999', 'text', 'رسید دوم', '');
  perform public.admin_review_receipt(oid2, false, 'مبلغ اشتباه');
  if (select status from public.order_payments where order_id = oid2) <> 'rejected' then raise exception 'payment should be rejected'; end if;
  if (select status from public.orders where id = oid2) <> 'new' then raise exception 'rejected order stays new'; end if;
  s := public.storefront_submit_receipt(code2, '09129999999', 'text', 'رسید اصلاح‌شده', '');
  if (s->>'status') <> 'awaiting_review' then raise exception 'resubmit after rejection failed: %', s; end if;

  -- 7) expiry releases the hold exactly once
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 3)),
    'خریدار سوم', '09128888888', 'خیابان ۳', '1234567890', 'تهران', 'تهران', '', 'idem-3', true);
  oid3 := (o->>'order_id')::uuid;
  select stock into stock_after from public.products where id = p;
  stock_before := stock_after;
  update public.order_storefront set expires_at = now() - interval '1 minute' where order_id = oid3;
  n := public.expire_storefront_orders();
  if n < 1 then raise exception 'expiry should cancel at least one order'; end if;
  if (select status from public.orders where id = oid3) <> 'cancelled' then raise exception 'expired order should be cancelled'; end if;
  if (select status from public.order_payments where order_id = oid3) <> 'expired' then raise exception 'expired payment status wrong'; end if;
  select stock into stock_after from public.products where id = p;
  if stock_after <> stock_before + 3 then raise exception 'expiry did not restore stock once: % -> %', stock_before, stock_after; end if;

  -- 8) card settings
  perform public.set_setting('storefront_card_number', '6037 1234 5678 9012');
  perform public.set_setting('storefront_card_holder', 'دیوم');
  perform public.set_setting('storefront_bank_name', 'بانک تست');
  if (public.storefront_settings()->>'card_number') <> '6037 1234 5678 9012' then raise exception 'card number setting wrong'; end if;
  begin
    perform public.set_setting('storefront_card_number', 'abc');
    raise exception 'bad card number accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%bad card number%' then raise; end if;
    if v_err not like '%نامعتبر%' then raise exception 'unexpected card error: %', v_err; end if;
  end;

  -- 9) the anon surface
  if has_table_privilege('anon', 'public.order_payments', 'select') then raise exception 'anon must not read order_payments'; end if;
  if has_table_privilege('anon', 'public.order_storefront', 'select') then raise exception 'anon must not read order_storefront'; end if;
  if not has_function_privilege('anon',
       'public.storefront_place_order(jsonb,text,text,text,text,text,text,text,text,boolean)', 'execute') then
    raise exception 'anon must be able to place an order';
  end if;
  if has_function_privilege('anon', 'public.admin_review_receipt(uuid,boolean,text)', 'execute') then
    raise exception 'anon must not review receipts';
  end if;
end $$;