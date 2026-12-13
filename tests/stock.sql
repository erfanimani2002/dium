-- tests/stock.sql — stock movements, availability, cancel-once, last-unit guard
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  p_simple uuid;
  p_var uuid;
  v_a uuid;
  v_b uuid;
  v_before integer;
  v_after integer;
  v_order uuid;
  v_err text;
begin
  -- simple product -------------------------------------------------------
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('کرم ساده', 100000, 60000, 5) returning id into p_simple;
  if not (select available from public.products where id = p_simple) then
    raise exception 'a fresh product with stock 5 must be available';
  end if;

  perform public.apply_stock_delta(p_simple, null, 3, 'in', null, null, 'ورود');
  if (select stock from public.products where id = p_simple) <> 8 then
    raise exception 'in +3: expected 8, got %', (select stock from public.products where id = p_simple);
  end if;
  perform public.apply_stock_delta(p_simple, null, -2, 'out', null, null, 'خروج');
  if (select stock from public.products where id = p_simple) <> 6 then
    raise exception 'out -2: expected 6';
  end if;
  perform public.apply_stock_delta(p_simple, null, -4, 'adjust', null, null, 'اصلاح');
  if (select stock from public.products where id = p_simple) <> 2 then
    raise exception 'adjust to 2 failed';
  end if;
  select stock_before, stock_after into v_before, v_after
    from public.stock_movements
   where product_id = p_simple and kind = 'adjust' order by id desc limit 1;
  if v_before <> 6 or v_after <> 2 then
    raise exception 'adjust movement must record before=6 after=2, got % / %', v_before, v_after;
  end if;

  -- variant product: stock is the sum, availability needs a stocked variant
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('سرم ویتامین', 300000, 180000, 0) returning id into p_var;
  insert into public.product_variants (product_id, name, stock) values (p_var, '۳۰ میلی‌لیتر', 2) returning id into v_a;
  insert into public.product_variants (product_id, name, stock) values (p_var, '۵۰ میلی‌لیتر', 0) returning id into v_b;
  if (select stock from public.products where id = p_var) <> 2 then
    raise exception 'variant product stock must be the sum (2)';
  end if;
  if not (select available from public.products where id = p_var) then
    raise exception 'variant product with one stocked variant must be available';
  end if;
  if (select available from public.product_variants where id = v_b) then
    raise exception 'a 0-stock variant must be unavailable';
  end if;

  perform public.apply_stock_delta(p_var, v_a, -2, 'adjust', null, null, 'اصلاح');
  if (select available from public.products where id = p_var) then
    raise exception 'all variants empty -> product must be unavailable';
  end if;
  if (select stock from public.products where id = p_var) <> 0 then
    raise exception 'variant product stock must follow the variants';
  end if;

  -- manual switch wins
  update public.products set manual_unavailable = true where id = p_simple;
  if (select available from public.products where id = p_simple) then
    raise exception 'manual_unavailable must hide the product';
  end if;
  update public.products set manual_unavailable = false where id = p_simple;

  -- order decrements, cancel restores exactly once ----------------------
  perform public.apply_stock_delta(p_simple, null, 3, 'adjust', null, null, 'اصلاح');
  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p_simple, 'qty', 2)),
    'مشتری تست', '09121234567', 'تهران، خیابان تست', '1234567890',
    'courier', 'cash');
  if (select stock from public.products where id = p_simple) <> 3 then
    raise exception 'order must decrement stock 5 -> 3, got %', (select stock from public.products where id = p_simple);
  end if;
  perform public.cancel_order(v_order);
  if (select stock from public.products where id = p_simple) <> 5 then
    raise exception 'cancel must restore stock to 5';
  end if;
  perform public.cancel_order(v_order);
  if (select stock from public.products where id = p_simple) <> 5 then
    raise exception 'cancel twice must restore once';
  end if;
  if (select count(*) from public.stock_movements
       where order_id = v_order and kind = 'cancel_restore') <> 1 then
    raise exception 'exactly one cancel_restore movement expected';
  end if;

  -- the last unit: first order wins, the second is rejected -------------
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('آخرین عدد', 100000, 50000, 1) returning id into p_simple;
  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p_simple, 'qty', 1)),
    'اول', '09121234567', 'تهران', '1234567890', 'courier', 'cash');
  begin
    perform public.create_order(
      jsonb_build_array(jsonb_build_object('product_id', p_simple, 'qty', 1)),
      'دوم', '09121234567', 'تهران', '1234567890', 'courier', 'cash');
    raise exception 'the second order for the last unit must fail';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%the second order%' then raise; end if;
  end;

  -- allow_negative_stock changes the rule, never the stock maths -------
  update public.settings set value = '1' where key = 'allow_negative_stock';
  v_order := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p_simple, 'qty', 1)),
    'منفی', '09121234567', 'تهران', '1234567890', 'courier', 'cash');
  if (select stock from public.products where id = p_simple) <> -1 then
    raise exception 'negative stock must be recorded when the setting is on';
  end if;
  update public.settings set value = '0' where key = 'allow_negative_stock';
end $$;
