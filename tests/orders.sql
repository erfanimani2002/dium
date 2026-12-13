-- tests/orders.sql — money, variants, snapshots, mixed payment, returns, admin edit
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  p uuid;
  pv uuid;
  v uuid;
  v2 uuid;
  o record;
  v_err text;
  v_stock integer;
  v_order uuid;
  v_return uuid;
begin
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('کرم پایه', 500000, 300000, 10) returning id into p;
  insert into public.product_variants (product_id, name, stock) values (p, '۵۰ میلی‌لیتر', 10) returning id into pv;

  -- variant inherits both prices when the overrides are blank ----------
  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', pv, 'qty', 1)),
    'وراثت', '09121234567', 'تهران', '1234567890', 'post', 'cash');
  select * into o from public.orders where id = v_order;
  if (o.items->0->>'sale')::bigint <> 500000 or (o.items->0->>'cost')::bigint <> 300000 then
    raise exception 'variant must inherit blank overrides (got % / %)', o.items->0->>'sale', o.items->0->>'cost';
  end if;
  if o.sub <> 500000 or o.cogs <> 300000 or o.profit <> 200000 then
    raise exception 'cash money: sub/cogs/profit wrong: % / % / %', o.sub, o.cogs, o.profit;
  end if;
  if o.total <> 690000 or o.payout <> 690000 then
    raise exception 'cash+post must be 690000 / 690000, got % / %', o.total, o.payout;
  end if;

  -- cash, no shipping: total = net
  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', pv, 'qty', 1)),
    'پیک', '09121234567', 'تهران', '1234567890', 'courier', 'cash');
  select * into o from public.orders where id = v_order;
  if o.total <> 500000 or o.shipping_fee <> 0 then
    raise exception 'cash+courier must be 500000, got %', o.total;
  end if;

  -- snapp 1.15 step 5000: 575000 + 190000 = 765000, payout 690000
  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', pv, 'qty', 1)),
    'اسنپ', '09121234567', 'تهران', '1234567890', 'post', 'snapp',
    p_snapp_multiplier => 1.15);
  select * into o from public.orders where id = v_order;
  if o.total <> 765000 or o.payout <> 690000 or o.snapp_deposit <> 690000
     or o.snapp_fee <> 75000 then
    raise exception 'snapp money wrong: total %, payout %, deposit %, fee %',
      o.total, o.payout, o.snapp_deposit, o.snapp_fee;
  end if;
  if o.status <> 'awaiting_snapp' then raise exception 'snapp order must await settlement'; end if;

  -- discount reduces revenue and profit, never the shop price snapshot
  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', pv, 'qty', 1)),
    'تخفیف', '09121234567', 'تهران', '1234567890', 'courier', 'cash',
    p_discount => 50000);
  select * into o from public.orders where id = v_order;
  if o.net <> 450000 or o.profit <> 150000 or o.total <> 450000 then
    raise exception 'discount money wrong: net %, profit %, total %', o.net, o.profit, o.total;
  end if;

  -- mixed: cash part 400k, remaining 600k, P = 690k, fee = 90k
  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', pv, 'qty', 2)),
    'ترکیبی', '09121234567', 'تهران', '1234567890', 'courier', 'mixed',
    p_snapp_part => 690000, p_cash_part => 400000, p_snapp_multiplier => 1.15);
  select * into o from public.orders where id = v_order;
  if o.sub <> 1000000 or o.snapp_charge <> 690000 or o.cash_charge <> 400000
     or o.total <> 1090000 or o.payout <> 1000000 or o.snapp_deposit <> 600000
     or o.snapp_fee <> 90000 then
    raise exception 'mixed money wrong: total %, payout %, deposit %, fee %',
      o.total, o.payout, o.snapp_deposit, o.snapp_fee;
  end if;
  if not (o.snapp_charge + o.cash_charge = o.total
          and o.snapp_deposit + o.cash_charge = o.payout
          and o.profit + o.cogs = o.net) then
    raise exception 'mixed invariants fail';
  end if;

  -- mixed inputs that do not add up are rejected
  begin
    perform public.create_order(
      jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', pv, 'qty', 1)),
      'غلط', '09121234567', 'تهران', '1234567890', 'courier', 'mixed',
      p_snapp_part => 500000, p_cash_part => 300000, p_snapp_multiplier => 1.15);
    raise exception 'a mismatched mixed input must be rejected';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%mismatched%' then raise; end if;
  end;

  -- snapshot immutability: a later price edit never touches old orders
  update public.products set sale_price = 900000, purchase_price = 700000 where id = p;
  update public.product_variants set sale_price = 950000 where id = pv;
  select * into o from public.orders where id = v_order;
  if (o.items->0->>'sale')::bigint <> 500000 or (o.items->0->>'cost')::bigint <> 300000 then
    raise exception 'old order snapshot changed after a price edit';
  end if;

  -- variant override wins over the product price
  update public.product_variants set sale_price = 700000, purchase_price = 400000 where id = pv;
  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', pv, 'qty', 1)),
    'اوورراید', '09121234567', 'تهران', '1234567890', 'courier', 'cash');
  select * into o from public.orders where id = v_order;
  if o.sub <> 700000 or o.cogs <> 400000 then
    raise exception 'variant override not used: % / %', o.sub, o.cogs;
  end if;

  -- returns -------------------------------------------------------------
  update public.product_variants set stock = 10, archived = false where id = pv;
  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', pv, 'qty', 2)),
    'مرجوعی', '09121234567', 'تهران', '1234567890', 'courier', 'cash',
    p_discount => 100000);
  select * into o from public.orders where id = v_order;
  select stock into v_stock from public.product_variants where id = pv;
  v_return := public.create_return(v_order,
    jsonb_build_array(jsonb_build_object('item_index', 0, 'qty', 1, 'restock', true)));
  if (select stock from public.product_variants where id = pv) <> v_stock + 1 then
    raise exception 'a restocked return must add the quantity back';
  end if;
  if (select refund_amount from public.order_returns where id = v_return) <> 650000 then
    raise exception 'default refund must be sale minus its discount share (650000), got %',
      (select refund_amount from public.order_returns where id = v_return);
  end if;
  begin
    perform public.create_return(v_order,
      jsonb_build_array(jsonb_build_object('item_index', 0, 'qty', 2, 'restock', true)));
    raise exception 'a return above the sold quantity must be rejected';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%above the sold%' then raise; end if;
  end;
  perform public.void_return(v_return);
  if (select stock from public.product_variants where id = pv) <> v_stock then
    raise exception 'voiding a restocked return must take the quantity back';
  end if;

  -- admin edit / delete / restore --------------------------------------
  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', pv, 'qty', 2)),
    'ویرایش', '09121234567', 'تهران', '1234567890', 'courier', 'cash');
  select stock into v_stock from public.product_variants where id = pv;
  perform public.admin_update_order(v_order, jsonb_build_object(
    'items', jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', pv, 'qty', 1)),
    'discount', 0));
  if (select stock from public.product_variants where id = pv) <> v_stock + 1 then
    raise exception 'admin edit must apply only the quantity difference';
  end if;
  if (select sub from public.orders where id = v_order) <> 700000 then
    raise exception 'admin edit did not recompute the money';
  end if;

  select stock into v_stock from public.product_variants where id = pv;
  perform public.admin_delete_order(v_order);
  if exists (select 1 from public.orders where id = v_order) then
    raise exception 'admin delete must remove the order';
  end if;
  if (select stock from public.product_variants where id = pv) <> v_stock + 1 then
    raise exception 'admin delete must restore the stock';
  end if;
  v2 := public.admin_restore_order((
    select id from public.audit_log where entity = 'order' and action = 'delete' order by id desc limit 1));
  if not exists (select 1 from public.orders where id = v2) then
    raise exception 'restore from the audit log must re-insert the order';
  end if;
  if (select stock from public.product_variants where id = pv) <> v_stock then
    raise exception 'restore must re-apply the stock';
  end if;

  -- archived / unavailable products are rejected ----------------------
  update public.products set archived = true where id = p;
  begin
    perform public.create_order(
      jsonb_build_array(jsonb_build_object('product_id', p, 'variant_id', pv, 'qty', 1)),
      'بایگانی', '09121234567', 'تهران', '1234567890', 'courier', 'cash');
    raise exception 'an archived product must be rejected';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%archived product must%' then raise; end if;
  end;
  update public.products set archived = false where id = p;
end $$;
