-- tests/report_split.sql — payment split, expense categories and profit ranking
-- Every expected number below is hand-calculated in the comment next to it.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  p_old uuid; p_old_snapp uuid;
  p_qty uuid; p_profit uuid; p_cancel uuid;
  filler uuid;
  o_old uuid; o_old_snapp uuid; o_cancel uuid;
  v_today date := (now() at time zone 'Asia/Tehran')::date;
  v_from date := v_today;
  v_to date := v_today;
  s jsonb;
  split jsonb;
  exps jsonb;
  i integer;
begin
  ---------------------------------------------------------------- products
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('کالای قدیمی', 500000, 300000, 10) returning id into p_old;
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('کالای قدیمی اسنپ', 400000, 250000, 10) returning id into p_old_snapp;
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('کالای تعداد', 100000, 90000, 100) returning id into p_qty;
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('کالای سود', 1000000, 100000, 50) returning id into p_profit;
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('کالای لغوشده', 700000, 500000, 50) returning id into p_cancel;

  ------------------------------------------------- orders outside the period
  -- cash order 5 days before the period: net 1,000,000, cogs 600,000
  select public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p_old, 'qty', 2)),
    'قدیمی نقدی', '09120000001', 'تهران', '1234567890', 'courier', 'cash') into o_old;
  -- snapp order 6 days before the period: net 800,000, cogs 500,000
  select public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p_old_snapp, 'qty', 2)),
    'قدیمی اسنپ', '09120000002', 'تهران', '1234567890', 'courier', 'snapp') into o_old_snapp;
  update public.orders
     set created_at = timezone('Asia/Tehran', (v_from - 5)::timestamp + time '12:00')
   where id = o_old;
  update public.orders
     set created_at = timezone('Asia/Tehran', (v_from - 6)::timestamp + time '12:00')
   where id = o_old_snapp;

  -- returns in the period for those two pre-period orders
  -- default refund = qty × sale; restock_cogs = qty × cost
  perform public.create_return(o_old,
    jsonb_build_array(jsonb_build_object('item_index', 0, 'qty', 1, 'restock', true)));
    -- refund 500,000 (cash) / restock cogs 300,000
  perform public.create_return(o_old_snapp,
    jsonb_build_array(jsonb_build_object('item_index', 0, 'qty', 1, 'restock', true)),
    null, 'cash');
    -- refund 400,000 attributed to the order's method (snapp) / restock cogs 250,000

  ---------------------------------------------------- orders inside the period
  -- quantity leader: 20 × 100,000 = 2,000,000 net, profit 20 × 10,000 = 200,000
  perform public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p_qty, 'qty', 20)),
    'مشتری تعداد', '09120000003', 'تهران', '1234567890', 'courier', 'cash');
  -- profit leader: 1 × 1,000,000 = 1,000,000 net, profit 900,000
  perform public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p_profit, 'qty', 1)),
    'مشتری سود', '09120000004', 'تهران', '1234567890', 'courier', 'snapp');
  -- cancelled order: must leave both the split and the rankings
  select public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p_cancel, 'qty', 2)),
    'مشتری لغو', '09120000005', 'تهران', '1234567890', 'courier', 'mixed',
    0, null, null, 805000, null, 700000) into o_cancel;
  perform public.cancel_order(o_cancel);

  -- ten more products so the ranking has to choose, not just sort the same list
  for i in 1..10 loop
    insert into public.products (name, sale_price, purchase_price, stock)
    values ('پرکننده ' || i, 200000, 150000, 50) returning id into filler;
    -- 3 × 200,000 = 600,000 net, profit 3 × 50,000 = 150,000 each
    perform public.create_order(
      jsonb_build_array(jsonb_build_object('product_id', filler, 'qty', 3)),
      'پرکننده ' || i, '0912000010' || lpad(i::text, 1, '0'),
      'تهران', '1234567890', 'courier', 'cash');
  end loop;

  ----------------------------------------------------------------- expenses
  perform public.add_expense(v_today, 100000, 'تبلیغات', 'تست');
  perform public.add_expense(v_today, 50000, 'تبلیغات', 'تست');
  perform public.add_expense(v_today, 25000, 'بسته‌بندی', 'تست');
  -- one voided and one outside the period must not count
  perform public.delete_expense(public.add_expense(v_today, 999000, 'تبلیغات', 'ابطال'));
  perform public.add_expense(v_from - 3, 777000, 'تبلیغات', 'خارج بازه');

  ------------------------------------------------ orders = 9,000,000, count 12
  -- 2,000,000 (tidad) + 1,000,000 (sood) + 10 × 600,000 (fillers) = 9,000,000
  -- returns = 500,000 + 400,000 = 900,000  =>  net_sales = 8,100,000
  -- cogs orders = 1,800,000 + 100,000 + 10 × 450,000 = 6,400,000
  -- restock cogs = 300,000 + 250,000 = 550,000  =>  cogs = 5,850,000
  -- gross = 2,250,000 ; expenses = 175,000 ; net profit = 2,075,000
  s := public.report_summary(v_from, v_to);
  if (s->>'net_sales')::bigint <> 8100000 then
    raise exception 'summary net_sales: expected 8100000, got %', s->>'net_sales';
  end if;
  if (s->>'cogs')::bigint <> 5850000 then
    raise exception 'summary cogs: expected 5850000, got %', s->>'cogs';
  end if;
  if (s->>'gross_profit')::bigint <> 2250000 then
    raise exception 'summary gross: expected 2250000, got %', s->>'gross_profit';
  end if;
  if (s->>'expenses')::bigint <> 175000 then
    raise exception 'summary expenses: expected 175000, got %', s->>'expenses';
  end if;
  if (s->>'net_profit')::bigint <> 2075000 then
    raise exception 'summary net profit: expected 2075000, got %', s->>'net_profit';
  end if;
  if (s->>'order_count')::int <> 12 then
    raise exception 'summary order_count: expected 12, got %', s->>'order_count';
  end if;
  if (s->>'returns_total')::bigint <> 900000 then
    raise exception 'summary returns_total: expected 900000, got %', s->>'returns_total';
  end if;

  ---------------------------------------------------------- payment split
  -- cash  = 2,000,000 + 6,000,000 − 500,000 = 7,500,000
  -- snapp = 1,000,000 − 400,000           =   600,000
  -- mixed = (cancelled order excluded)    =         0
  split := public.report_payment_split(v_from, v_to);
  if (split->>'cash')::bigint <> 7500000 then
    raise exception 'split cash: expected 7500000, got %', split->>'cash';
  end if;
  if (split->>'snapp')::bigint <> 600000 then
    raise exception 'split snapp: expected 600000, got %', split->>'snapp';
  end if;
  if (split->>'mixed')::bigint <> 0 then
    raise exception 'split mixed: expected 0, got %', split->>'mixed';
  end if;
  if (split->>'total')::bigint <> (s->>'net_sales')::bigint then
    raise exception 'split total % must equal net sales %',
      split->>'total', s->>'net_sales';
  end if;
  if (split->>'cash')::bigint + (split->>'snapp')::bigint
     + (split->>'mixed')::bigint <> (s->>'net_sales')::bigint then
    raise exception 'payment parts do not add up to net sales';
  end if;

  ------------------------------------------------------ expense categories
  -- تبلیغات = 100,000 + 50,000 = 150,000 ; بسته‌بندی = 25,000 ; total 175,000
  exps := public.report_expenses(v_from, v_to);
  if (exps->>'total')::bigint <> 175000 then
    raise exception 'expense total: expected 175000, got %', exps->>'total';
  end if;
  if (exps->>'total')::bigint <> (s->>'expenses')::bigint then
    raise exception 'expense total % must equal the expenses tile %',
      exps->>'total', s->>'expenses';
  end if;
  if (select coalesce(sum((c->>'amount')::bigint), 0)
        from jsonb_array_elements(exps->'categories') c) <> 175000 then
    raise exception 'expense categories do not add up to the tile';
  end if;
  if jsonb_array_length(exps->'categories') <> 2 then
    raise exception 'expense categories: expected 2, got %',
      jsonb_array_length(exps->'categories');
  end if;
  if (exps->'categories'->0->>'category') <> 'تبلیغات'
     or (exps->'categories'->0->>'amount')::bigint <> 150000 then
    raise exception 'first expense category wrong: % / %',
      exps->'categories'->0->>'category', exps->'categories'->0->>'amount';
  end if;
  if (exps->'categories'->1->>'category') <> 'بسته‌بندی'
     or (exps->'categories'->1->>'amount')::bigint <> 25000 then
    raise exception 'second expense category wrong: % / %',
      exps->'categories'->1->>'category', exps->'categories'->1->>'amount';
  end if;

  -------------------------------------------------------- product ranking
  -- 12 products have positive net quantity: top_qty length 10, top_profit
  -- length 10 over all 12, top (legacy) length 12.
  -- top_qty     #1 = کالای تعداد (20) — quantity leader
  -- top_profit  #1 = کالای سود  (900,000) — profit leader, differs from top_qty
  -- next profit ranks: کالای تعداد 200,000 then eight fillers at 150,000
  s := public.report_products(v_from, v_to);
  if jsonb_array_length(s->'top') <> 12 then
    raise exception 'top products: expected all 12, got %', jsonb_array_length(s->'top');
  end if;
  if jsonb_array_length(s->'top_qty') <> 10 then
    raise exception 'top_qty: expected 10, got %', jsonb_array_length(s->'top_qty');
  end if;
  if jsonb_array_length(s->'top_profit') <> 10 then
    raise exception 'top_profit: expected 10, got %', jsonb_array_length(s->'top_profit');
  end if;
  if (s->'top_qty'->0->>'name') <> 'کالای تعداد'
     or (s->'top_qty'->0->>'qty')::int <> 20 then
    raise exception 'top_qty leader wrong: % / %',
      s->'top_qty'->0->>'name', s->'top_qty'->0->>'qty';
  end if;
  if (s->'top_profit'->0->>'name') <> 'کالای سود'
     or (s->'top_profit'->0->>'profit')::bigint <> 900000 then
    raise exception 'top_profit leader wrong: % / %',
      s->'top_profit'->0->>'name', s->'top_profit'->0->>'profit';
  end if;
  if (s->'top_profit'->0->>'name') = (s->'top_qty'->0->>'name') then
    raise exception 'profit and quantity leaders must differ in this fixture';
  end if;
  if (s->'top_profit'->1->>'name') <> 'کالای تعداد'
     or (s->'top_profit'->1->>'profit')::bigint <> 200000 then
    raise exception 'top_profit #2 wrong: % / %',
      s->'top_profit'->1->>'name', s->'top_profit'->1->>'profit';
  end if;
  if (s->'top_profit'->2->>'profit')::bigint <> 150000 then
    raise exception 'top_profit #3 wrong: %', s->'top_profit'->2->>'profit';
  end if;
  -- the cancelled order and the fully-returned old order never rank
  if exists (select 1 from jsonb_array_elements(s->'top') x
              where (x->>'name') = 'کالای لغوشده') then
    raise exception 'cancelled product must not rank';
  end if;
  if exists (select 1 from jsonb_array_elements(s->'top') x
              where (x->>'name') = 'کالای قدیمی') then
    raise exception 'fully returned pre-period product must not rank';
  end if;
end $$;
