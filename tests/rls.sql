-- tests/rls.sql — anonymous access, member-only reads, tracking whitelist
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);
select set_config('request.headers', '{"x-forwarded-for":"203.0.113.9"}', false);

do $$
declare
  v_count int;
  v_id uuid;
  e record;
  r jsonb;
  i int;
  v_err text;
begin
  -- anon has no table or RPC access -------------------------------------
  if has_table_privilege('anon', 'public.orders', 'select') then
    raise exception 'anon must not have table grants';
  end if;
  if has_function_privilege('anon',
       'public.create_order(jsonb,text,text,text,text,text,text,bigint,text,text,bigint,text,bigint,numeric)',
       'execute') then
    raise exception 'anon must not execute create_order';
  end if;
  if not has_function_privilege('anon', 'public.track_orders(text,text)', 'execute') then
    raise exception 'anon must be able to call track_orders';
  end if;

  insert into public.orders (customer, phone, items, method, shipping_method, status)
  values ('علی رضایی', '+98 912 000 1111',
          jsonb_build_array(jsonb_build_object('name', 'کرم راز', 'qty', 1)),
          'cash', 'post', 'shipped')
  returning id into v_id;

  -- an authenticated stranger sees no rows and cannot create orders -----
  perform set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);
  set local role authenticated;
  select count(*) into v_count from public.orders;
  if v_count <> 0 then
    raise exception 'an authenticated user without a profile must see 0 orders (saw %)', v_count;
  end if;
  select count(*) into v_count from public.products;
  if v_count <> 0 then
    raise exception 'outsider must see 0 products';
  end if;
  begin
    perform public.create_order(
      jsonb_build_array(jsonb_build_object('product_id', gen_random_uuid(), 'qty', 1)),
      'ناشناس', '09120000000', 'تهران', '1234567890', 'courier', 'cash');
    raise exception 'outsider create_order must fail';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%outsider create_order%' then raise; end if;
  end;
  reset role;
  perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);

  -- the owner sees rows ------------------------------------------------
  select count(*) into v_count from public.orders;
  if v_count = 0 then raise exception 'the owner must see their orders'; end if;

  -- public tracking: whitelist only, name/phone tolerant -----------------
  r := public.track_orders('0912-000-1111', 'علي رضايي');
  if r->>'status' = 'not_found' or r->>'status' = 'invalid' then
    raise exception 'tracking must find the order with formatted phone and Arabic letters';
  end if;
  if (r->'orders'->0) ? 'id' or (r->'orders'->0) ? 'phone'
     or (r->'orders'->0) ? 'address' or (r->'orders'->0) ? 'total'
     or (r->'orders'->0) ? 'profit' then
    raise exception 'tracking leaks a private field';
  end if;
  if (r->'orders'->0->'items'->0) ? 'cost' or (r->'orders'->0->'items'->0) ? 'sale' then
    raise exception 'tracking leaks item cost/sale';
  end if;
  if (r->'orders'->0->>'stage') <> 'shipped' then
    raise exception 'tracking stage mapping wrong: %', r->'orders'->0->'stage';
  end if;

  -- wrong name is not found, wrong phone format is invalid -------------
  r := public.track_orders('09120001111', 'یک نام دیگر');
  if r->>'status' <> 'not_found' then
    raise exception 'wrong name must be not_found, got %', r->>'status';
  end if;
  r := public.track_orders('123', 'علی');
  if r->>'status' <> 'invalid' then
    raise exception 'short phone must be invalid, got %', r->>'status';
  end if;

  -- rate limit: 20 lookups per phone per 30 minutes --------------------
  for i in 1..20 loop
    r := public.track_orders('09190002222', 'هیچ‌کس');
    if r->>'status' = 'rate_limited' then
      raise exception 'rate limit hit too early at attempt %', i;
    end if;
  end loop;
  r := public.track_orders('09190002222', 'هیچ‌کس');
  if r->>'status' <> 'rate_limited' then
    raise exception 'the 21st lookup must be rate limited, got %', r->>'status';
  end if;
end $$;
