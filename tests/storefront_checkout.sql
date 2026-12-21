-- tests/storefront_checkout.sql — Phase 4a/4b guest checkout, receipt, review,
-- expiry and discount codes. Runs inside BEGIN/ROLLBACK from tools/run-sql-tests.mjs.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  b uuid; p uuid; v uuid; o jsonb; s jsonb;
  oid uuid; code text; oid2 uuid; code2 text; oid3 uuid; code3 text;
  stock_before int; stock_after int; n int; v_err text;
  dc uuid; oid4 uuid; code4 text; used int;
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
       'public.storefront_place_order(jsonb,text,text,text,text,text,text,text,text,boolean,text,text)', 'execute') then
    raise exception 'anon must be able to place an order';
  end if;
  if has_function_privilege('anon', 'public.admin_review_receipt(uuid,boolean,text)', 'execute') then
    raise exception 'anon must not review receipts';
  end if;
  if has_function_privilege('anon', 'public.admin_discount_codes()', 'execute') then
    raise exception 'anon must not read discount codes';
  end if;

  -- 10) discount codes (phase 4b)
  -- a) create a percent code (normalized to upper case)
  dc := public.save_discount_code(null, 'percent10', 'percent', 10, 0, 2, 1, null, null, true, '');
  if (select d.code from public.discount_codes d where d.id = dc) <> 'PERCENT10' then raise exception 'code not normalized'; end if;

  -- b) public check
  s := public.storefront_check_discount('percent10', '09121110000', 1000000);
  if not (s->>'ok')::boolean or (s->>'amount')::bigint <> 100000 then raise exception 'check_discount percent wrong: %', s; end if;
  if public.storefront_check_discount('', '09121110000', 1000000)->>'reason' <> 'empty' then raise exception 'empty code should fail'; end if;
  if public.storefront_check_discount('NOPE000', '09121110000', 1000000)->>'reason' <> 'not_found' then raise exception 'unknown code should fail'; end if;

  -- c) place an order with the code (qty 2 x 500000 = 1000000 -> 10% = 100000)
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 2)),
    'خریدار تخفیف', '09121110000', 'خیابان ت', '1234567890', 'تهران', 'تهران', '', 'idem-d1', true, 'percent10');
  if not (o->>'ok')::boolean then raise exception 'discount order failed: %', o; end if;
  oid4 := (o->>'order_id')::uuid; code4 := o->>'public_code';
  if (o->>'discount')::bigint <> 100000 then raise exception 'order discount wrong: %', o; end if;
  if (o->>'total')::bigint <> (1000000 - 100000) + 190000 then raise exception 'discounted total wrong: %', o->>'total'; end if;
  if (select discount from public.orders where id = oid4) <> 100000 then raise exception 'stored discount wrong'; end if;
  if (select used_count from public.discount_codes where id = dc) <> 1 then raise exception 'used_count should be 1'; end if;
  if not exists (select 1 from public.order_discounts where order_id = oid4 and code_id = dc) then raise exception 'order_discounts row missing'; end if;

  -- d) the summary carries the discount + code
  s := public.storefront_order_summary(code4, '09121110000');
  if (s->>'discount')::bigint <> 100000 or (s->>'discount_code') <> 'PERCENT10' then raise exception 'summary discount wrong: %', s; end if;

  -- e) per-customer limit (same phone)
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار تخفیف', '09121110000', 'خیابان ت', '1234567890', 'تهران', 'تهران', '', 'idem-d2', true, 'percent10');
  if (o->>'reason') <> 'per_customer' then raise exception 'per-customer limit not enforced: %', o; end if;

  -- f) a different phone uses the last use
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار دو', '09122220000', 'خیابان ت', '1234567890', 'تهران', 'تهران', '', 'idem-d3', true, 'PERCENT10');
  if not (o->>'ok')::boolean or (o->>'discount')::bigint <> 50000 then raise exception 'second customer discount wrong: %', o; end if;
  oid := (o->>'order_id')::uuid;
  if (select used_count from public.discount_codes where id = dc) <> 2 then raise exception 'used_count should be 2'; end if;

  -- g) the code is now exhausted
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار سه', '09123330000', 'خیابان ت', '1234567890', 'تهران', 'تهران', '', 'idem-d4', true, 'percent10');
  if (o->>'reason') <> 'exhausted' then raise exception 'exhausted limit not enforced: %', o; end if;

  -- h) cancelling releases the reservation (and the stock)
  select stock into stock_before from public.products where id = p;
  perform public.cancel_order(oid);
  if (select used_count from public.discount_codes where id = dc) <> 1 then raise exception 'cancel did not release the use'; end if;
  if exists (select 1 from public.order_discounts where order_id = oid) then raise exception 'cancel did not delete the usage row'; end if;
  select stock into stock_after from public.products where id = p;
  if stock_after <> stock_before + 1 then raise exception 'cancel did not restore stock: % -> %', stock_before, stock_after; end if;

  -- i) minimum subtotal
  perform public.save_discount_code(null, 'MIN500', 'amount', 20000, 600000, null, 1, null, null, true, '');
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار چهار', '09124440000', 'خیابان ت', '1234567890', 'تهران', 'تهران', '', 'idem-d5', true, 'MIN500');
  if (o->>'reason') <> 'min_subtotal' then raise exception 'min_subtotal not enforced: %', o; end if;

  -- j) an amount code is capped at the subtotal
  perform public.save_discount_code(null, 'FLAT999', 'amount', 999999, 0, null, 1, null, null, true, '');
  s := public.storefront_check_discount('FLAT999', '09125550000', 100000);
  if (s->>'amount')::bigint <> 100000 then raise exception 'amount should cap at the subtotal: %', s; end if;
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار پنج', '09125550000', 'خیابان ت', '1234567890', 'تهران', 'تهران', '', 'idem-d6', true, 'FLAT999');
  if not (o->>'ok')::boolean or (o->>'total')::bigint <> 190000 then raise exception 'flat discount wrong: %', o; end if;

  -- k) expiry releases the reservation
  v := public.save_discount_code(null, 'EXP1', 'amount', 1000, 0, null, 5, null, null, true, '');
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار شش', '09126660000', 'خیابان ت', '1234567890', 'تهران', 'تهران', '', 'idem-d7', true, 'EXP1');
  if not (o->>'ok')::boolean then raise exception 'expiry code order failed: %', o; end if;
  oid := (o->>'order_id')::uuid;
  used := (select used_count from public.discount_codes where id = v);
  update public.order_storefront set expires_at = now() - interval '1 minute' where order_id = oid;
  perform public.expire_storefront_orders();
  if (select used_count from public.discount_codes where id = v) <> greatest(0, used - 1) then raise exception 'expiry did not release the use'; end if;

  -- l) save validation
  begin
    perform public.save_discount_code(null, 'ab', 'percent', 10);
    raise exception 'short code accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%short code accepted%' then raise; end if;
  end;
  begin
    perform public.save_discount_code(null, 'BADPCT', 'percent', 200);
    raise exception 'percent > 100 accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%percent > 100 accepted%' then raise; end if;
  end;
  begin
    perform public.save_discount_code(null, 'PERCENT10', 'percent', 5);
    raise exception 'duplicate code accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%duplicate code accepted%' then raise; end if;
  end;

  -- m) list + archive
  s := public.admin_discount_codes();
  if jsonb_array_length(s) < 4 then raise exception 'discount list too short: %', jsonb_array_length(s); end if;
  perform public.archive_discount_code(dc, true);
  if not (select archived from public.discount_codes where id = dc) then raise exception 'archive failed'; end if;
  if public.storefront_check_discount('percent10', '09121110000', 1000000)->>'reason' <> 'not_found' then raise exception 'archived code still resolves'; end if;

  -- 11) the bot review path (the service-role internal RPC) records the actor
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار بات', '09129990000', 'خیابان ب', '1234567890', 'تهران', 'تهران', '', 'idem-bot', true);
  if not (o->>'ok')::boolean then raise exception 'bot order failed: %', o; end if;
  oid4 := (o->>'order_id')::uuid; code4 := o->>'public_code';
  perform public.storefront_submit_receipt(code4, '09129990000', 'text', 'رسید بات', '');
  perform public.review_receipt_internal(oid4, true, '', '11111111-1111-1111-1111-111111111111'::uuid);
  if (select status from public.orders where id = oid4) <> 'paid' then
    raise exception 'bot approval did not pay the order';
  end if;
  if (select reviewed_by from public.order_receipts where order_id = oid4)
       is distinct from '11111111-1111-1111-1111-111111111111'::uuid then
    raise exception 'bot approval did not record the reviewer';
  end if;
  if (select actor from public.audit_log where entity_id = oid4::text and action = 'payment_approved')
       is distinct from '11111111-1111-1111-1111-111111111111'::uuid then
    raise exception 'bot approval did not audit the actor';
  end if;

  -- 12) the public name+phone lookup (like track_orders)
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'زهرا محمدی', '09121230000', 'خیابان ل', '1234567890', 'تهران', 'تهران', '', 'idem-l1', true);
  if not (o->>'ok')::boolean then raise exception 'lookup order failed: %', o; end if;
  code4 := o->>'public_code';
  s := public.storefront_order_lookup('زهرا', '09121230000');
  if not (s->>'ok')::boolean or (s->>'public_code') <> code4 then raise exception 'lookup by name failed: %', s; end if;
  if (s->>'payment_status') <> 'unpaid' then raise exception 'lookup payment status wrong: %', s; end if;
  if (public.storefront_order_lookup('زهرا محمدی', '09121230000')->>'public_code') <> code4 then
    raise exception 'lookup by full name failed';
  end if;
  if public.storefront_order_lookup('ناشناس', '09121230000')->>'status' <> 'not_found' then
    raise exception 'a wrong name must be not_found';
  end if;
  if public.storefront_order_lookup('ز', '09121230000')->>'status' <> 'invalid' then
    raise exception 'a one-letter name must be invalid';
  end if;
  if public.storefront_order_lookup('زهرا', '09120000000')->>'status' <> 'not_found' then
    raise exception 'a wrong phone must be not_found';
  end if;
end $$;