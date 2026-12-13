-- tests/rounding.sql — tiny orders, the Snapp surcharge and the fee equation
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  a record;
  p uuid;
  o public.orders;
  v_order uuid;
  v_err text;
  v_ok boolean;
begin
  -- pure Snapp: net 1,976 × 1.15 rounds to 0; the smallest step >= net is 5,000
  -- shipping 190,000 stays on the cash channel and is never multiplied
  select * into a from public.order_amounts(
    1976, 1000, 0, 190000, 'snapp', null, null, 1.15, 5000, 'cash');
  if a.o_total <> 195000 or a.o_payout <> 191976 or a.o_snapp_fee <> 3024
     or a.o_snapp_charge <> 5000 or a.o_cash_charge <> 190000
     or a.o_snapp_deposit <> 1976 or a.o_net <> 1976 or a.o_profit <> 976 then
    raise exception 'tiny snapp (cash shipping): total %, payout %, fee %, charge %, cash %, deposit %, profit %',
      a.o_total, a.o_payout, a.o_snapp_fee, a.o_snapp_charge, a.o_cash_charge,
      a.o_snapp_deposit, a.o_profit;
  end if;
  if a.o_total <> a.o_payout + a.o_snapp_fee or a.o_snapp_fee < 0 then
    raise exception 'tiny snapp (cash shipping): fee equation fails';
  end if;

  -- same order, shipping paid through Snapp: only the channel split changes
  select * into a from public.order_amounts(
    1976, 1000, 0, 190000, 'snapp', null, null, 1.15, 5000, 'snapp');
  if a.o_total <> 195000 or a.o_payout <> 191976 or a.o_snapp_fee <> 3024
     or a.o_snapp_charge <> 195000 or a.o_cash_charge <> 0
     or a.o_snapp_deposit <> 191976 then
    raise exception 'tiny snapp (snapp shipping): total %, payout %, fee %, charge %, cash %, deposit %',
      a.o_total, a.o_payout, a.o_snapp_fee, a.o_snapp_charge, a.o_cash_charge,
      a.o_snapp_deposit;
  end if;

  -- normal pure Snapp still keeps the surcharge in snapp_fee
  select * into a from public.order_amounts(
    650000, 500000, 0, 190000, 'snapp', null, null, 1.15, 5000, 'cash');
  if a.o_total <> 940000 or a.o_payout <> 840000 or a.o_snapp_fee <> 100000
     or a.o_snapp_charge <> 750000 or a.o_snapp_deposit <> 650000
     or a.o_cash_charge <> 190000 or a.o_profit <> 150000 then
    raise exception 'normal snapp: total %, payout %, fee %, charge %, deposit %',
      a.o_total, a.o_payout, a.o_snapp_fee, a.o_snapp_charge, a.o_snapp_deposit;
  end if;

  -- the same tiny order through create_order: stored columns and status
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('تست ریز اسنپ', 1976, 1000, 10) returning id into p;
  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'ریز اسنپ', '09121234567', 'تهران', '1234567890', 'post', 'snapp');
  select * into o from public.orders where id = v_order;
  if o.total <> 195000 or o.payout <> 191976 or o.snapp_fee <> 3024
     or o.profit <> 976 or o.snapp_deposit <> 191976
     or o.snapp_charge <> 195000 or o.status <> 'awaiting_snapp' then
    raise exception 'stored tiny snapp: total %, payout %, fee %, profit %, deposit %, charge %, status %',
      o.total, o.payout, o.snapp_fee, o.profit, o.snapp_deposit, o.snapp_charge, o.status;
  end if;

  -- the database check rejects a saved row whose fee breaks the equation
  v_ok := false;
  begin
    update public.orders set snapp_fee = 0 where id = v_order;
  exception when check_violation then
    v_ok := true;
  end;
  if not v_ok then
    raise exception 'the orders check constraint accepted total <> payout + snapp_fee';
  end if;

  -- mixed tiny: S = 400, normal round1000(460) = 0 < S, expected = 1,000
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('تست ریز ترکیبی', 400, 100, 10) returning id into p;
  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'ریز ترکیبی', '09121234567', 'تهران', '1234567890', 'courier', 'mixed',
    p_cash_part => 0, p_snapp_part => 1000, p_snapp_multiplier => 1.15);
  select * into o from public.orders where id = v_order;
  if o.sub <> 400 or o.total <> 1000 or o.payout <> 400 or o.snapp_fee <> 600
     or o.snapp_deposit <> 400 or o.snapp_charge <> 1000
     or o.cash_charge <> 0 or o.profit <> 300 then
    raise exception 'tiny mixed: sub %, total %, payout %, fee %, deposit %, charge %, cash %, profit %',
      o.sub, o.total, o.payout, o.snapp_fee, o.snapp_deposit,
      o.snapp_charge, o.cash_charge, o.profit;
  end if;

  -- an entered part below S is rejected even inside the ±5,000 tolerance
  v_ok := false;
  begin
    perform public.create_order(
      jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
      'ریز غلط', '09121234567', 'تهران', '1234567890', 'courier', 'mixed',
      p_cash_part => 0, p_snapp_part => 300, p_snapp_multiplier => 1.15);
  exception when others then
    v_err := sqlerrm;
    if position('کمتر است' in v_err) > 0 then v_ok := true; end if;
  end;
  if not v_ok then
    raise exception 'a Snapp part below S was not rejected with the expected message (got %)', v_err;
  end if;
end $$;
