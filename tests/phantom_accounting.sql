-- tests/phantom_accounting.sql — Phase 1.3: phantom (pre-order) stock never
-- counts in warehouse / accounting / reporting numbers. Real stock 3 with
-- phantom 5 must count as 3 everywhere; available may use stock + phantom.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  p uuid;
  p2 uuid;
  v uuid;
  base_inv jsonb;
  base_sum jsonb;
  inv jsonb;
  sumj jsonb;
  brands jsonb;
  prods jsonb;
  r record;
  rowj jsonb;
begin
  base_inv := public.report_inventory();
  base_sum := public.report_summary((now() at time zone 'Asia/Tehran')::date - 30,
                                    (now() at time zone 'Asia/Tehran')::date);

  /* simple product: real 3, phantom 5 */
  p := public.save_product(p_name => 'کرم فانتوم‌دار', p_sale => 100000, p_cost => 60000,
                           p_initial_stock => 3, p_phantom_stock => 5);
  select stock, phantom_stock, available into r from public.products where id = p;
  if r.stock <> 3 or r.phantom_stock <> 5 or not r.available then
    raise exception 'product real/phantom/available wrong: % / % / %', r.stock, r.phantom_stock, r.available;
  end if;

  /* editable phantom alone must not move real stock or write a movement */
  perform public.save_product(p_id => p, p_name => 'کرم فانتوم‌دار', p_sale => 100000, p_cost => 60000, p_phantom_stock => 7);
  select stock, phantom_stock into r from public.products where id = p;
  if r.stock <> 3 or r.phantom_stock <> 7 then
    raise exception 'phantom edit moved real stock: % / %', r.stock, r.phantom_stock;
  end if;
  if (select count(*) from public.stock_movements where product_id = p) <> 1 then
    raise exception 'phantom edit wrote a stock movement';
  end if;

  /* inventory report: real stock only */
  inv := public.report_inventory();
  if (inv->>'units')::bigint - (base_inv->>'units')::bigint <> 3 then
    raise exception 'report_inventory units counted phantom: % - %', inv->>'units', base_inv->>'units';
  end if;
  if (inv->>'value_cost')::bigint - (base_inv->>'value_cost')::bigint <> 180000
     or (inv->>'value_sale')::bigint - (base_inv->>'value_sale')::bigint <> 300000 then
    raise exception 'report_inventory value counted phantom: % / %', inv->>'value_cost', inv->>'value_sale';
  end if;
  select value as v from jsonb_array_elements(inv->'rows') where value->>'product_id' = p::text into rowj;
  if rowj is null or (rowj->>'stock')::int <> 3 then
    raise exception 'report_inventory row stock wrong: %', rowj;
  end if;

  /* summary report: inventory cost/sale real stock only */
  sumj := public.report_summary((now() at time zone 'Asia/Tehran')::date - 30,
                                (now() at time zone 'Asia/Tehran')::date);
  if (sumj->>'inventory_cost')::bigint - (base_sum->>'inventory_cost')::bigint <> 180000
     or (sumj->>'inventory_sale')::bigint - (base_sum->>'inventory_sale')::bigint <> 300000 then
    raise exception 'report_summary inventory counted phantom: % / %', sumj->>'inventory_cost', sumj->>'inventory_sale';
  end if;

  /* products report: low/out buckets use real stock only */
  prods := public.report_products((now() at time zone 'Asia/Tehran')::date - 30,
                                  (now() at time zone 'Asia/Tehran')::date);
  if exists (select 1 from jsonb_array_elements(prods->'out_of_stock') x
              where x->>'id' = p::text) then
    raise exception 'real-stock product wrongly listed as out of stock because of phantom';
  end if;
  if not exists (select 1 from jsonb_array_elements(prods->'low_stock') x
                  where x->>'id' = p::text and (x->>'stock')::int = 3) then
    raise exception 'low_stock report wrong for real 3 + phantom 7: %', prods->'low_stock';
  end if;

  /* variant product: phantom lives on the variant; product aggregate splits real/phantom */
  p2 := public.save_product(p_name => 'سرم فانتوم‌دار', p_sale => 200000, p_cost => 120000);
  v := public.save_variant(p_product_id => p2, p_name => '۵۰ میلی‌لیتر',
                           p_initial_stock => 3, p_phantom_stock => 5);
  select stock, phantom_stock, available into r from public.products where id = p2;
  if r.stock <> 3 or r.phantom_stock <> 5 or not r.available then
    raise exception 'variant product split wrong: % / % / %', r.stock, r.phantom_stock, r.available;
  end if;
  inv := public.report_inventory();
  if (inv->>'units')::bigint - (base_inv->>'units')::bigint <> 6 then
    raise exception 'variant product phantom leaked into report_inventory units: %', inv->>'units';
  end if;
  select value as v from jsonb_array_elements(inv->'rows') where value->>'variant_id' = v::text into rowj;
  if rowj is null or (rowj->>'stock')::int <> 3 then
    raise exception 'variant report row stock wrong: %', rowj;
  end if;

  /* brands report: stock_units / stock_cost / stock_sale use real stock only */
  brands := public.report_brands((now() at time zone 'Asia/Tehran')::date - 30,
                                 (now() at time zone 'Asia/Tehran')::date);
  if exists (select 1 from jsonb_array_elements(brands->'rows') b
              where (b->>'stock_units')::bigint < 0) then
    raise exception 'brands stock_units negative';
  end if;
  if coalesce((select sum((b->>'stock_units')::bigint) from jsonb_array_elements(brands->'rows') b), 0) < 6 then
    raise exception 'brands report lost real stock: %', brands;
  end if;

  /* stocktake works on real stock (phantom untouched) */
  perform public.stocktake_items(jsonb_build_array(
    jsonb_build_object('product_id', p, 'counted', 4)));
  select stock, phantom_stock into r from public.products where id = p;
  if r.stock <> 4 or r.phantom_stock <> 7 then
    raise exception 'stocktake touched phantom or wrong real stock: % / %', r.stock, r.phantom_stock;
  end if;

  /* available may use stock + phantom: real 0 + phantom 5 stays sellable */
  perform public.save_product(p_id => p, p_name => 'کرم فانتوم‌دار', p_sale => 100000, p_cost => 60000, p_phantom_stock => 5);
  update public.products set stock = 0 where id = p;
  select available, (stock + phantom_stock) as sellable into r from public.products where id = p;
  if not r.available or r.sellable <> 5 then
    raise exception 'available must follow stock + phantom: % / %', r.available, r.sellable;
  end if;
end $$;
