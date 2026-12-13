-- tests/reports.sql â€” seeded dataset vs hand-calculated reports
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  p uuid;
  b uuid;
  bv uuid;
  o1 uuid;
  o3 uuid;
  r record;
  s jsonb;
  v_today date := (now() at time zone 'Asia/Tehran')::date;
  v_from date := v_today - 1;
  v_to date := v_today + 1;
begin
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('Ú©Ø±Ù… Ú¯Ø²Ø§Ø±Ø´', 500000, 300000, 10) returning id into p;
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('Ø±ÙˆØºÙ† Ú¯Ø²Ø§Ø±Ø´', 250000, 150000, 0) returning id into b;
  insert into public.product_variants (product_id, name, sale_price, purchase_price, stock)
  values (b, 'Û±Û° Ù…ÛŒÙ„ÛŒâ€ŒÙ„ÛŒØªØ±', 300000, 180000, 2) returning id into bv;

  -- order 1: cash, no discount -> net 500000 / cogs 300000
  o1 := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'Ú¯Ø²Ø§Ø±Ø´ ÛŒÚ©', '09121110001', 'ØªÙ‡Ø±Ø§Ù†', '1234567890', 'courier', 'cash');
  -- order 2: cash with 50k discount -> net 450000 / cogs 300000
  perform public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'Ú¯Ø²Ø§Ø±Ø´ Ø¯Ùˆ', '09121110002', 'ØªÙ‡Ø±Ø§Ù†', '1234567890', 'courier', 'cash', 50000);
  -- order 3: snapp -> net 500000 / cogs 300000, awaiting settlement
  o3 := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'Ú¯Ø²Ø§Ø±Ø´ Ø³Ù‡', '09121110003', 'ØªÙ‡Ø±Ø§Ù†', '1234567890', 'courier', 'snapp');

  -- a full return of order 1 (restocked)
  perform public.create_return(o1,
    jsonb_build_array(jsonb_build_object('item_index', 0, 'qty', 1, 'restock', true)));

  -- one expense in the period
  perform public.add_expense(v_today, 100000, 'ØªØ¨Ù„ÛŒØºØ§Øª', 'ØªØ³Øª Ú¯Ø²Ø§Ø±Ø´');

  s := public.report_summary(v_from, v_to);
  if (s->>'net_sales')::bigint <> 950000 then
    raise exception 'report net_sales: expected 950000, got %', s->>'net_sales';
  end if;
  if (s->>'cogs')::bigint <> 600000 then
    raise exception 'report cogs: expected 600000, got %', s->>'cogs';
  end if;
  if (s->>'gross_profit')::bigint <> 350000 then
    raise exception 'report gross: expected 350000, got %', s->>'gross_profit';
  end if;
  if (s->>'expenses')::bigint <> 100000 then
    raise exception 'report expenses: expected 100000, got %', s->>'expenses';
  end if;
  if (s->>'net_profit')::bigint <> 250000 then
    raise exception 'report net profit: expected 250000, got %', s->>'net_profit';
  end if;
  if (s->>'order_count')::int <> 3 then
    raise exception 'report order_count: expected 3, got %', s->>'order_count';
  end if;
  if (s->>'avg_order')::bigint <> 316667 then
    raise exception 'report avg_order: expected 316667, got %', s->>'avg_order';
  end if;
  if (s->>'returns_total')::bigint <> 500000 then
    raise exception 'report returns_total: expected 500000, got %', s->>'returns_total';
  end if;
  if (s->>'snapp_receivable')::bigint <> 500000 or (s->>'receivable_count')::int <> 1 then
    raise exception 'report snapp receivable: expected 500000/1, got %/%',
      s->>'snapp_receivable', s->>'receivable_count';
  end if;
  if (s->>'inventory_cost')::bigint <> 2760000 then
    raise exception 'report inventory cost: expected 2760000, got %', s->>'inventory_cost';
  end if;
  if (s->>'inventory_sale')::bigint <> 4600000 then
    raise exception 'report inventory sale: expected 4600000, got %', s->>'inventory_sale';
  end if;
  if (s->>'margin')::numeric <> 36.8 then
    raise exception 'report margin: expected 36.8, got %', s->>'margin';
  end if;

  -- series buckets add up to the same net sales and order count
  s := public.report_series(v_from, v_to, 'day');
  if jsonb_array_length(s) < 3 then
    raise exception 'daily series must include empty days too';
  end if;
  if (select sum((bk->>'net_sales')::bigint) from jsonb_array_elements(s) bk) <> 950000 then
    raise exception 'series net sales do not add up';
  end if;
  if (select sum((bk->>'orders')::int) from jsonb_array_elements(s) bk) <> 3 then
    raise exception 'series order count does not add up';
  end if;
  s := public.report_series(v_from, v_to, 'month');
  if jsonb_array_length(s) = 0 then raise exception 'monthly series is empty'; end if;

  -- product report: sold 3, returned 1 -> 2 units, 1,000,000 sales, 400,000 profit
  s := public.report_products(v_from, v_to);
  if jsonb_array_length(s->'top') = 0 then raise exception 'top products is empty'; end if;
  if (s->'top'->0->>'name') not like 'Ú©Ø±Ù… Ú¯Ø²Ø§Ø±Ø´%' then
    raise exception 'top product name wrong: %', s->'top'->0->>'name';
  end if;
  if (s->'top'->0->>'qty')::int <> 2
     or (s->'top'->0->>'sales')::bigint <> 1000000
     or (s->'top'->0->>'profit')::bigint <> 400000 then
    raise exception 'top product numbers wrong: % / % / %',
      s->'top'->0->>'qty', s->'top'->0->>'sales', s->'top'->0->>'profit';
  end if;
  if jsonb_array_length(s->'low_stock') <> 1 then
    raise exception 'low stock must contain the 2-unit variant product';
  end if;
  if jsonb_array_length(s->'out_of_stock') <> 0 then
    raise exception 'out of stock must be empty';
  end if;
  if not exists (
    select 1 from jsonb_array_elements(s->'slow') x where (x->>'id') = b::text
  ) then
    raise exception 'slow movers should list the never-sold product';
  end if;

  -- receivables buckets
  s := public.report_receivables();
  if (s->'not_arrived'->>'count')::int <> 2
     or (s->'not_arrived'->>'amount')::bigint <> 950000 then
    raise exception 'not_arrived bucket wrong: % / %',
      s->'not_arrived'->>'count', s->'not_arrived'->>'amount';
  end if;
  if (s->'awaiting_snapp'->>'amount')::bigint <> 500000 then
    raise exception 'awaiting_snapp bucket wrong: %', s->'awaiting_snapp'->>'amount';
  end if;
  if (s->'ready_to_ship'->>'count')::int <> 0 then
    raise exception 'ready bucket must be empty';
  end if;

  -- inventory report uses the variant override, not the product price
  s := public.report_inventory();
  if (s->>'units')::int <> 10 then
    raise exception 'inventory units: expected 10, got %', s->>'units';
  end if;
  if (s->>'value_cost')::bigint <> 2760000 then
    raise exception 'inventory value_cost: expected 2760000, got %', s->>'value_cost';
  end if;
  if exists (
    select 1 from jsonb_array_elements(s->'rows') rw
     where (rw->>'variant_id') is not null and (rw->>'cost')::bigint <> 180000
  ) then
    raise exception 'inventory must inherit/override variant prices';
  end if;

  -- a cancelled order leaves every report
  perform public.cancel_order(o3);
  s := public.report_summary(v_from, v_to);
  if (s->>'net_sales')::bigint <> 450000 then
    raise exception 'cancel must drop its net sales; got %', s->>'net_sales';
  end if;
  if (s->>'snapp_receivable')::bigint <> 0 then
    raise exception 'cancel must clear the Snapp receivable';
  end if;
end $$;

