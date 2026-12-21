-- tests/storefront_phantom_stock.sql — Phase 3 phantom stock / backorder.
-- Runs inside BEGIN/ROLLBACK from tools/run-sql-tests.mjs.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  b uuid; p uuid; p2 uuid; pv uuid; v uuid; o jsonb; s jsonb;
  oid uuid; code text; dc uuid;
  r record; it jsonb; n int; audit_id bigint; v_err text;
  stock_before int; phantom_before int; stock_after int; phantom_after int;
begin
  if to_regprocedure('public.storefront_check_backorder(jsonb)') is null then
    raise exception 'storefront_check_backorder is missing';
  end if;
  if not has_function_privilege('anon', 'public.storefront_check_backorder(jsonb)', 'execute') then
    raise exception 'anon must be able to call storefront_check_backorder';
  end if;
  if has_function_privilege('anon', 'public.save_product(uuid,text,text,bigint,bigint,boolean,boolean,integer,integer,uuid,boolean,integer)', 'execute') then
    raise exception 'anon must not execute save_product';
  end if;
  if has_function_privilege('anon', 'public.save_variant(uuid,uuid,text,bigint,bigint,integer,boolean,integer,integer)', 'execute') then
    raise exception 'anon must not execute save_variant';
  end if;
  if to_regprocedure('public.save_product(uuid,text,text,bigint,bigint,boolean,boolean,integer,integer,uuid,boolean)') is not null then
    raise exception 'old 11-argument save_product overload must be dropped';
  end if;
  if to_regprocedure('public.save_variant(uuid,uuid,text,bigint,bigint,integer,boolean,integer)') is not null then
    raise exception 'old 8-argument save_variant overload must be dropped';
  end if;

  -- 0) columns + manager write path + availability
  p := public.save_product(
    p_name => 'کرم پیش‌فروش', p_sale => 500000, p_cost => 300000,
    p_initial_stock => 0, p_phantom_stock => 5);
  select stock, phantom_stock, available into r from public.products where id = p;
  if r.stock <> 0 or r.phantom_stock <> 5 or not r.available then
    raise exception 'save_product phantom/available wrong: % / % / %', r.stock, r.phantom_stock, r.available;
  end if;
  if (select available from public.product_variants where product_id = p limit 1) is not null then
    raise exception 'simple product unexpectedly has variants';
  end if;
  -- omitted phantom on update preserves the stored value (backward compatible)
  perform public.save_product(p_id => p, p_name => 'کرم پیش‌فروش', p_sale => 500000,
    p_cost => 300000, p_initial_stock => 0);
  if (select phantom_stock from public.products where id = p) <> 5 then
    raise exception 'save_product omitted phantom must preserve it';
  end if;
  begin
    perform public.save_product(p_id => p, p_name => 'کرم پیش‌فروش', p_phantom_stock => -1);
    raise exception 'negative phantom accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%negative phantom accepted%' then raise; end if;
    if v_err not like '%موجودی کاذب%' then raise exception 'unexpected negative phantom error: %', v_err; end if;
  end;

  insert into public.brands (name, name_key) values ('برند فانتوم', 'برندفانتوم') returning id into b;
  insert into public.product_storefront (product_id, slug, storefront_visible)
    values (p, 'phantom-cream', true);

  -- public payload exposes only booleans, never a stock quantity or split
  o := public.storefront_product('phantom-cream');
  if o ? 'stock' or o ? 'phantom_stock' or o::text like '%phantom_stock%' then
    raise exception 'public product payload leaks stock/phantom data: %', o;
  end if;
  if not coalesce((o->>'available')::boolean, false)
     or not coalesce((o->>'in_stock')::boolean, false) then
    raise exception 'phantom product must be available/in_stock: %', o;
  end if;
  o := public.storefront_catalog(24, 0);
  if not exists (select 1 from jsonb_array_elements(o) e
                  where e->>'id' = p::text and (e->>'available')::boolean) then
    raise exception 'catalog must list a phantom-only product as available';
  end if;
  o := public.storefront_search(null, null, null, null, null, true, null, 'newest', 24, 0);
  if not exists (select 1 from jsonb_array_elements(o->'items') e
                  where e->>'id' = p::text and (e->>'available')::boolean) then
    raise exception 'search must list a phantom-only product as available';
  end if;

  -- 1) stock 0 + phantom 5; check_backorder returns only a boolean flag
  s := public.storefront_check_backorder(jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 3)));
  if jsonb_array_length(s) <> 1 or (s->0->>'backorder')::boolean is not true then
    raise exception 'check_backorder stock0 phantom5 qty3 wrong: %', s;
  end if;
  if s->0 ? 'stock' or s->0 ? 'phantom_stock' or s->0 ? 'backorder_qty'
     or ((s->0)::text ~* '(stock|backorder_qty)') then
    raise exception 'check_backorder leaks quantity/split: %', s;
  end if;
  if (s->0->>'product_id') <> p::text or (s->0->>'variant_id') is not null then
    raise exception 'check_backorder ids wrong: %', s;
  end if;
  -- duplicates aggregate
  s := public.storefront_check_backorder(jsonb_build_array(
    jsonb_build_object('product_id', p, 'qty', 2),
    jsonb_build_object('product_id', p, 'qty', 2)));
  if jsonb_array_length(s) <> 1 or (s->0->>'backorder')::boolean is not true then
    raise exception 'check_backorder duplicate aggregation wrong: %', s;
  end if;
  if public.storefront_check_backorder('[]'::jsonb) <> '[]'::jsonb then
    raise exception 'empty check_backorder must be empty';
  end if;

  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 5)),
    'خریدار فانتوم', '09123000001', 'خیابان فانتوم', '1234567890', 'تهران', 'تهران', '', 'ph-zero-5', true);
  if not coalesce((o->>'ok')::boolean, false) then raise exception 'stock0+phantom5 qty5 failed: %', o; end if;
  oid := (o->>'order_id')::uuid;
  if (o->>'total')::bigint <> 2690000 then raise exception 'phantom order total wrong: %', o->>'total'; end if;
  select stock, phantom_stock into stock_after, phantom_after from public.products where id = p;
  if stock_after <> 0 or phantom_after <> 0 then
    raise exception 'stock0+phantom5 qty5 left stock/phantom: % / %', stock_after, phantom_after;
  end if;
  it := (select items->0 from public.orders where id = oid);
  if (it->>'backorder_qty')::int <> 5 or (it->>'qty')::int <> 5 then
    raise exception 'order line backorder_qty wrong: %', it;
  end if;
  if (select profit from public.orders where id = oid) <> 1000000
     or (select cogs from public.orders where id = oid) <> 1500000
     or (select net from public.orders where id = oid) <> 2500000
     or (select total from public.orders where id = oid) <> 2690000 then
    raise exception 'phantom order money wrong';
  end if;
  s := public.storefront_order_summary(o->>'public_code', '09123000001');
  if (s->'items'->0->>'backorder')::boolean is not true then
    raise exception 'summary did not carry boolean backorder: %', s;
  end if;
  if s->'items'->0 ? 'backorder_qty' or s->'items'->0 ? 'stock' then
    raise exception 'summary item leaks quantity: %', s;
  end if;

  -- 2) stock 3 + phantom 5 => sellable 8; exact stock, stock+1, over limit
  insert into public.products (name, sale_price, purchase_price, stock, phantom_stock)
    values ('رژ لب فانتوم', 400000, 250000, 3, 5) returning id into p2;
  insert into public.product_storefront (product_id, slug, storefront_visible)
    values (p2, 'phantom-lip', true);
  if (select available from public.products where id = p2) is not true then
    raise exception '3+5 product must be available';
  end if;
  s := public.storefront_check_backorder(jsonb_build_array(jsonb_build_object('product_id', p2, 'qty', 3)));
  if s <> '[]'::jsonb then raise exception 'qty exactly stock must not need sourcing: %', s; end if;
  s := public.storefront_check_backorder(jsonb_build_array(jsonb_build_object('product_id', p2, 'qty', 4)));
  if (s->0->>'backorder')::boolean is not true then raise exception 'stock3 phantom5 qty4 backorder wrong: %', s; end if;

  -- exactly stock -> only real stock moves
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p2, 'qty', 3)),
    'خریدار دقیق', '09123000002', 'خیابان', '1234567890', 'تهران', 'تهران', '', 'ph-exact', true);
  if not coalesce((o->>'ok')::boolean, false) then raise exception 'qty exactly stock failed: %', o; end if;
  oid := (o->>'order_id')::uuid;
  if (select items->0->>'backorder_qty' from public.orders where id = oid)::int <> 0 then
    raise exception 'exact-stock order must have backorder_qty 0';
  end if;
  select stock, phantom_stock into stock_after, phantom_after from public.products where id = p2;
  if stock_after <> 0 or phantom_after <> 5 then
    raise exception 'exact-stock order moved phantom: % / %', stock_after, phantom_after;
  end if;

  -- stock+1 => one backorder; then over limit rejected leaving state untouched
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p2, 'qty', 1)),
    'خریدار اضافه', '09123000003', 'خیابان', '1234567890', 'تهران', 'تهران', '', 'ph-plus1', true);
  if not coalesce((o->>'ok')::boolean, false) then raise exception 'qty stock+1 failed: %', o; end if;
  oid := (o->>'order_id')::uuid;
  if (select items->0->>'backorder_qty' from public.orders where id = oid)::int <> 1 then
    raise exception 'stock+1 order must have backorder_qty 1';
  end if;
  select stock, phantom_stock into stock_before, phantom_before from public.products where id = p2;
  if stock_before <> 0 or phantom_before <> 4 then
    raise exception 'stock+1 state wrong: % / %', stock_before, phantom_before;
  end if;
  select count(*) into n from public.orders;
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p2, 'qty', 5)),
    'خریدار زیاد', '09123000004', 'خیابان', '1234567890', 'تهران', 'تهران', '', 'ph-too-many', true);
  if coalesce((o->>'ok')::boolean, true) or o->>'reason' <> 'stock'
     or o->>'message' <> 'این تعداد از «رژ لب فانتوم» در حال حاضر قابل سفارش نیست.'
     or o->>'message' ~ '[0-9۰-۹]' then
    raise exception 'qty > stock+phantom was not rejected clearly: %', o;
  end if;
  if (select count(*) from public.orders) <> n then raise exception 'over-limit order was created'; end if;
  select stock, phantom_stock into stock_after, phantom_after from public.products where id = p2;
  if stock_after <> stock_before or phantom_after <> phantom_before then
    raise exception 'over-limit request changed stock/phantom: % / % -> % / %',
      stock_before, phantom_before, stock_after, phantom_after;
  end if;

  -- 2b) the last phantom unit can only be sold once (sequential race outcome)
  insert into public.products (name, sale_price, purchase_price, stock, phantom_stock)
    values ('آخرین واحد کاذب', 100000, 50000, 0, 1) returning id into p;
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار آخرین واحد', '09123000012', 'خیابان', '1234567890', 'تهران', 'تهران', '', 'ph-last-1', true);
  if not coalesce((o->>'ok')::boolean, false) then raise exception 'last phantom order failed: %', o; end if;
  if (select phantom_stock from public.products where id = p) <> 0 then
    raise exception 'last phantom unit was not consumed';
  end if;
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار دوم آخرین واحد', '09123000013', 'خیابان', '1234567890', 'تهران', 'تهران', '', 'ph-last-2', true);
  if coalesce((o->>'ok')::boolean, true) or o->>'reason' <> 'stock' then
    raise exception 'second buyer got the last phantom unit: %', o;
  end if;
  if (select stock from public.products where id = p) <> 0
     or (select phantom_stock from public.products where id = p) <> 0 then
    raise exception 'last phantom race changed stock/phantom';
  end if;

  -- 3) allow_negative_stock is NOT used by the storefront path
  perform public.set_setting('allow_negative_stock', 'true');
  insert into public.products (name, sale_price, purchase_price, stock, phantom_stock)
    values ('محصول بی‌موجودی', 100000, 50000, 0, 0) returning id into p;
  insert into public.product_storefront (product_id, slug, storefront_visible)
    values (p, 'phantom-empty', true);
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار منفی', '09123000005', 'خیابان', '1234567890', 'تهران', 'تهران', '', 'ph-negative', true);
  if coalesce((o->>'ok')::boolean, true) or o->>'reason' <> 'stock' then
    raise exception 'allow_negative_stock leaked into storefront: %', o;
  end if;
  if (select stock from public.products where id = p) <> 0 then
    raise exception 'storefront path made real stock negative';
  end if;
  perform public.set_setting('allow_negative_stock', 'false');

  -- 4) manual unavailable / archived rules unchanged
  insert into public.products (name, sale_price, purchase_price, stock, phantom_stock, manual_unavailable)
    values ('محصول ناموجود دستی', 100000, 50000, 0, 9, true) returning id into p;
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'خریدار دستی', '09123000006', 'خیابان', '1234567890', 'تهران', 'تهران', '', 'ph-manual', true);
  if coalesce((o->>'ok')::boolean, true) or (select phantom_stock from public.products where id = p) <> 9 then
    raise exception 'manual_unavailable phantom product was allowed: %', o;
  end if;

  -- 5) variants: phantom lives on the variant and mirrors on the product
  insert into public.products (name, sale_price, purchase_price, stock)
    values ('سرم نوع‌دار', 600000, 400000, 0) returning id into p;
  insert into public.product_storefront (product_id, slug, storefront_visible)
    values (p, 'phantom-serum', true);
  v := public.save_variant(p_product_id => p, p_name => '۳۰ میلی‌لیتر',
    p_sale => null, p_cost => null, p_initial_stock => 2, p_phantom_stock => 3);
  select stock, phantom_stock, available into r from public.products where id = p;
  if r.stock <> 2 or r.phantom_stock <> 3 or not r.available then
    raise exception 'variant product aggregate wrong: % / % / %', r.stock, r.phantom_stock, r.available;
  end if;
  select stock, phantom_stock, available into r from public.product_variants where id = v;
  if r.stock <> 2 or r.phantom_stock <> 3 or not r.available then
    raise exception 'variant row phantom wrong: % / % / %', r.stock, r.phantom_stock, r.available;
  end if;
  -- updating the product-level phantom must not bypass the variant aggregate
  perform public.save_product(p_id => p, p_name => 'سرم نوع‌دار', p_sale => 600000,
    p_cost => 400000, p_phantom_stock => 99);
  if (select phantom_stock from public.products where id = p) <> 3 then
    raise exception 'product-level phantom overrode variant aggregate';
  end if;
  begin
    perform public.save_variant(p_id => v, p_name => '۳۰ میلی‌لیتر', p_phantom_stock => -2);
    raise exception 'negative variant phantom accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%negative variant phantom accepted%' then raise; end if;
    if v_err not like '%موجودی کاذب%' then raise exception 'unexpected negative variant phantom error: %', v_err; end if;
  end;
  o := public.storefront_product('phantom-serum');
  if o ? 'stock' or o->'variants'->0 ? 'stock'
     or not coalesce((o->>'in_stock')::boolean, false)
     or not coalesce((o->'variants'->0->>'in_stock')::boolean, false)
     or not coalesce((o->'variants'->0->>'available')::boolean, false) then
    raise exception 'variant public payload wrong: %', o;
  end if;
  if o::text like '%phantom_stock%' then raise exception 'variant payload leaks phantom'; end if;

  s := public.storefront_check_backorder(jsonb_build_array(
    jsonb_build_object('product_id', p, 'variant_id', v, 'qty', 4)));
  if jsonb_array_length(s) <> 1 or (s->0->>'backorder')::boolean is not true
     or (s->0->>'variant_id') <> v::text
     or s->0 ? 'backorder_qty' then
    raise exception 'variant check_backorder wrong: %', s;
  end if;
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', v, 'qty', 4)),
    'خریدار نوع‌دار', '09123000007', 'خیابان', '1234567890', 'تهران', 'تهران', '', 'ph-variant', true);
  if not coalesce((o->>'ok')::boolean, false) then raise exception 'variant backorder order failed: %', o; end if;
  oid := (o->>'order_id')::uuid;
  if (select items->0->>'backorder_qty' from public.orders where id = oid)::int <> 2 then
    raise exception 'variant order backorder_qty wrong';
  end if;
  select stock, phantom_stock into r from public.product_variants where id = v;
  if r.stock <> 0 or r.phantom_stock <> 1 then
    raise exception 'variant stock/phantom after order wrong: % / %', r.stock, r.phantom_stock;
  end if;
  select stock, phantom_stock into r from public.products where id = p;
  if r.stock <> 0 or r.phantom_stock <> 1 then
    raise exception 'product aggregate after variant order wrong: % / %', r.stock, r.phantom_stock;
  end if;
  -- variant over limit rejected
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', v, 'qty', 2)),
    'خریدار نوع‌دار دو', '09123000008', 'خیابان', '1234567890', 'تهران', 'تهران', '', 'ph-variant-over', true);
  if coalesce((o->>'ok')::boolean, true) or o->>'reason' <> 'stock'
     or o->>'message' <> 'این تعداد از «سرم نوع‌دار» در حال حاضر قابل سفارش نیست.' then
    raise exception 'variant over-limit not rejected: %', o;
  end if;

  -- 6) manual cancel restores real and phantom symmetrically, once
  select stock, phantom_stock into stock_before, phantom_before from public.product_variants where id = v;
  perform public.cancel_order(oid);
  select stock, phantom_stock into stock_after, phantom_after from public.product_variants where id = v;
  if stock_after <> stock_before + 2 or phantom_after <> phantom_before + 2 then
    raise exception 'cancel restore wrong: % / % -> % / %', stock_before, phantom_before, stock_after, phantom_after;
  end if;
  perform public.cancel_order(oid);
  if (select stock from public.product_variants where id = v) <> stock_after
     or (select phantom_stock from public.product_variants where id = v) <> phantom_after then
    raise exception 'double cancel restored twice';
  end if;

  -- 7) expiry restores both parts and releases discount usage
  dc := public.save_discount_code(null, 'PHANTOM10', 'percent', 10, 0, 5, 1, null, null, true, '');
  select stock, phantom_stock into stock_before, phantom_before from public.product_variants where id = v;
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', v, 'qty', 4)),
    'خریدار انقضا', '09123000009', 'خیابان', '1234567890', 'تهران', 'تهران', '', 'ph-expire', true, 'phantom10');
  if not coalesce((o->>'ok')::boolean, false) then raise exception 'discount backorder order failed: %', o; end if;
  oid := (o->>'order_id')::uuid;
  if (o->>'discount')::bigint <> 240000 or (o->>'total')::bigint <> 2350000 then
    raise exception 'discount backorder totals wrong: %', o;
  end if;
  if (select used_count from public.discount_codes where id = dc) <> 1 then
    raise exception 'discount reservation missing';
  end if;
  update public.order_storefront set expires_at = now() - interval '1 minute' where order_id = oid;
  n := public.expire_storefront_orders();
  if (select status from public.orders where id = oid) <> 'cancelled' then
    raise exception 'backorder order did not expire';
  end if;
  select stock, phantom_stock into stock_after, phantom_after from public.product_variants where id = v;
  if stock_after <> stock_before or phantom_after <> phantom_before then
    raise exception 'expiry restore wrong: % / % -> % / %', stock_before, phantom_before, stock_after, phantom_after;
  end if;
  if (select used_count from public.discount_codes where id = dc) <> 0 then
    raise exception 'expiry did not release discount use';
  end if;

  -- 8) Alopeyk + backorder: courier fee 0, backorder recorded
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', v, 'qty', 4)),
    'خریدار الوپیک فانتوم', '09123000010', 'خیابان', '1234567890', 'تهران', 'تهران', '', 'ph-alo', true, '', 'alopeyk');
  if not coalesce((o->>'ok')::boolean, false) then raise exception 'alopeyk backorder failed: %', o; end if;
  oid := (o->>'order_id')::uuid;
  if (select shipping_method from public.orders where id = oid) <> 'courier'
     or (select shipping_fee from public.orders where id = oid) <> 0
     or (o->>'total')::bigint <> 2400000
     or (select items->0->>'backorder_qty' from public.orders where id = oid)::int <> 2 then
    raise exception 'alopeyk backorder shape wrong: %', o;
  end if;

  -- 9) admin delete + restore keeps real/phantom split
  select stock, phantom_stock into stock_before, phantom_before from public.product_variants where id = v;
  perform public.admin_delete_order(oid);
  select stock, phantom_stock into stock_after, phantom_after from public.product_variants where id = v;
  if stock_after <> stock_before + 2 or phantom_after <> phantom_before + 2 then
    raise exception 'admin delete restore split wrong';
  end if;
  select id into audit_id from public.audit_log
   where entity = 'order' and action = 'delete' and entity_id = oid::text
   order by id desc limit 1;
  perform public.admin_restore_order(audit_id);
  select stock, phantom_stock into stock_after, phantom_after from public.product_variants where id = v;
  if stock_after <> stock_before or phantom_after <> phantom_before then
    raise exception 'admin restore split wrong: % / %', stock_after, phantom_after;
  end if;

  -- 10) archived variant with phantom cannot be ordered
  perform public.save_variant(p_id => v, p_name => '۳۰ میلی‌لیتر', p_archived => true);
  o := public.storefront_place_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', v, 'qty', 1)),
    'خریدار آرشیو', '09123000011', 'خیابان', '1234567890', 'تهران', 'تهران', '', 'ph-arch', true);
  if coalesce((o->>'ok')::boolean, true) or o->>'reason' <> 'variant' then
    raise exception 'archived variant with phantom was allowed: %', o;
  end if;
end $$;
