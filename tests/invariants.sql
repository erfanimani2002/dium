-- tests/invariants.sql — 5,000+ combination sweep of public.order_amounts
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  i integer;
  sub bigint;
  cogs bigint;
  disc bigint;
  net bigint;
  method text;
  ship bigint;
  ship_pay text;
  mult numeric;
  step bigint;
  cash_part bigint;
  snapp_part bigint;
  a record;
  n integer := 0;
  bad integer := 0;
begin
  for i in 1..6000 loop
    sub := 1000 + ((i::bigint * 7919) % 3000000);
    cogs := (i::bigint * 3571) % 2000000;
    disc := (i::bigint * 13) % least(200000::bigint, sub);
    net := sub - disc;
    method := (array['cash','snapp','mixed'])[1 + (i % 3)];
    ship := case when i % 2 = 1 then 190000 else 0 end;
    ship_pay := case when (i / 2) % 2 = 1 then 'snapp' else 'cash' end;
    mult := (array[1.05, 1.1, 1.125, 1.15, 1.2, 1.25])[1 + (i % 6)];
    step := case when i % 4 = 0 then 1000 else 5000 end;
    cash_part := null;
    snapp_part := null;

    if method = 'mixed' then
      if net < 2 then continue; end if;
      cash_part := 1 + (((i::bigint * 1237) % (net - 1)));
      if cash_part >= net then continue; end if;
      snapp_part := public.round_to_step((net - cash_part) * mult, 1000);
      if snapp_part < (net - cash_part) then
        snapp_part := (((net - cash_part) + 999) / 1000) * 1000;
      end if;
    end if;

    select * into a from public.order_amounts(
      net, cogs, 0, ship, method, snapp_part, cash_part, mult, step, ship_pay);
    n := n + 1;

    if a.o_net <> net
       or a.o_snapp_charge + a.o_cash_charge <> a.o_total
       or a.o_snapp_deposit + a.o_cash_charge <> a.o_payout
       or a.o_profit + cogs <> a.o_net
       or a.o_payout <> net + ship
       or a.o_total <> a.o_payout + a.o_snapp_fee
       or a.o_total < a.o_payout
       or a.o_snapp_fee < 0
       or a.o_snapp_charge <> a.o_snapp_deposit + a.o_snapp_fee
       or (method = 'cash' and a.o_snapp_fee <> 0)
       or (method = 'cash' and a.o_snapp_charge <>
             (case when ship_pay = 'snapp' then ship else 0 end))
       or (method = 'snapp' and a.o_snapp_fee <>
             a.o_snapp_charge - (case when ship_pay = 'snapp' then ship else 0 end) - net)
       or a.o_total < 0
       or a.o_snapp_deposit < 0 then
      bad := bad + 1;
    end if;
  end loop;

  if n < 5000 then
    raise exception 'sweep produced only % valid cases (need 5000)', n;
  end if;
  if bad > 0 then
    raise exception 'sweep: % invariant violations over % cases', bad, n;
  end if;
  raise notice 'order_amounts invariants: % cases, 0 violations', n;
end $$;
