-- tests/inventory_bulk.sql — Phase 4 batch inventory writes.
-- adjust_stock_batch: atomic in/out/adjust, movements, audit, validation,
-- phantom isolation. add_variants_batch: existing-stock guard, atomic
-- duplicate rejection, initial-stock movements, audit. update_prices keeps
-- per-field behaviour (migration 020).
-- Runs inside BEGIN/ROLLBACK from tools/run-sql-tests.mjs.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  p uuid; pv uuid; p2 uuid; p3 uuid;
  v1 uuid; v2 uuid; v3 uuid;
  n int; mv int; au int;
  stock_before int; phantom_before int;
  stock_after int; phantom_after int;
  failed boolean;
  r record;
  a jsonb;
begin
  /* ------------------------------------------------------------ fixtures */
  insert into public.products (name, sale_price, purchase_price, stock, available)
    values ('کرم دسته‌ای', 1000, 600, 5, true) returning id into p;
  update public.products set phantom_stock = 3 where id = p;
  perform public.refresh_product_availability(p);

  insert into public.products (name, sale_price, purchase_price, stock, available)
    values ('سرم دسته‌ای', 1200, 700, 0, true) returning id into pv;
  insert into public.product_variants (product_id, name, sale_price, purchase_price, stock, available)
    values (pv, 'کوچک', 1200, 700, 2, true) returning id into v1;
  update public.product_variants set phantom_stock = 1 where id = v1;
  insert into public.product_variants (product_id, name, sale_price, purchase_price, stock, available)
    values (pv, 'بزرگ', 1300, 800, 0, true) returning id into v2;
  perform public.refresh_product_availability(pv);

  /* ------------------------------------------------ batch in + adjust */
  select count(*) into mv from public.stock_movements;
  select count(*) into au from public.audit_log;

  n := public.adjust_stock_batch(jsonb_build_array(
    jsonb_build_object('product_id', p, 'mode', 'in', 'value', 2, 'note', 'ورود دسته‌ای'),
    jsonb_build_object('product_id', pv, 'variant_id', v1, 'mode', 'out', 'value', 1),
    jsonb_build_object('product_id', pv, 'variant_id', v2, 'mode', 'adjust', 'value', 5)));
  if n <> 3 then raise exception 'batch changed count wrong: %', n; end if;

  select stock, phantom_stock into stock_after, phantom_after from public.products where id = p;
  if stock_after <> 7 or phantom_after <> 3 then
    raise exception 'batch real/phantom wrong: % / %', stock_after, phantom_after;
  end if;
  select stock into stock_after from public.product_variants where id = v1;
  if stock_after <> 1 then raise exception 'variant out wrong: %', stock_after; end if;
  select stock into stock_after from public.product_variants where id = v2;
  if stock_after <> 5 then raise exception 'variant adjust wrong: %', stock_after; end if;
  if (select phantom_stock from public.product_variants where id = v1) <> 1 then
    raise exception 'batch touched phantom stock';
  end if;
  if (select count(*) from public.stock_movements) <> mv + 3 then
    raise exception 'batch did not write exactly 3 movements: %', (select count(*) from public.stock_movements) - mv;
  end if;
  if not exists (select 1 from public.stock_movements m
                  where m.product_id = p and m.kind = 'in' and m.delta = 2
                    and m.stock_before = 5 and m.stock_after = 7 and m.note = 'ورود دسته‌ای') then
    raise exception 'batch in movement wrong';
  end if;
  if not exists (select 1 from public.stock_movements m
                  where m.product_id = pv and m.variant_id = v2 and m.kind = 'adjust'
                    and m.delta = 5 and m.stock_before = 0 and m.stock_after = 5) then
    raise exception 'batch adjust movement wrong';
  end if;
  if (select count(*) from public.audit_log) <> au + 1 then
    raise exception 'batch must write exactly one audit row';
  end if;
  select after into a from public.audit_log
   where entity = 'stock' and entity_id = 'batch' and action = 'adjust'
   order by id desc limit 1;
  if a is null or jsonb_array_length(a) <> 3 then
    raise exception 'batch audit payload wrong: %', a;
  end if;
  if (a->0->>'before')::int <> 5 or (a->0->>'after')::int <> 7 then
    raise exception 'batch audit before/after wrong: %', a->0;
  end if;
  if (a->0->>'mode') <> 'in' or (a->0->>'note') <> 'ورود دسته‌ای' then
    raise exception 'batch audit mode/note wrong: %', a->0;
  end if;

  /* ------------------------------------------------------- atomic rollback */
  select count(*) into mv from public.stock_movements;
  select count(*) into au from public.audit_log;
  select stock, phantom_stock into stock_before, phantom_before from public.products where id = p;
  failed := false;
  begin
    perform public.adjust_stock_batch(jsonb_build_array(
      jsonb_build_object('product_id', p, 'mode', 'in', 'value', 1),
      jsonb_build_object('product_id', pv, 'variant_id', v1, 'mode', 'out', 'value', 99)));
  exception when others then failed := true; end;
  if not failed then raise exception 'impossible out should fail'; end if;
  select stock, phantom_stock into stock_after, phantom_after from public.products where id = p;
  if stock_after <> stock_before or phantom_after <> phantom_before then
    raise exception 'failed batch changed simple stock: %/% -> %/%', stock_before, phantom_before, stock_after, phantom_after;
  end if;
  if (select stock from public.product_variants where id = v1) <> 1 then
    raise exception 'failed batch changed variant stock';
  end if;
  if (select count(*) from public.stock_movements) <> mv
     or (select count(*) from public.audit_log) <> au then
    raise exception 'failed batch left movements/audit';
  end if;

  /* --------------------------------------------------------- validation */
  failed := false;
  begin
    perform public.adjust_stock_batch('[]'::jsonb);
  exception when others then failed := true; end;
  if not failed then raise exception 'empty batch accepted'; end if;

  failed := false;
  begin
    perform public.adjust_stock_batch(jsonb_build_array(
      jsonb_build_object('product_id', p, 'mode', 'set', 'value', 1)));
  exception when others then failed := true; end;
  if not failed then raise exception 'invalid mode accepted'; end if;

  failed := false;
  begin
    perform public.adjust_stock_batch(jsonb_build_array(
      jsonb_build_object('product_id', p, 'mode', 'in', 'value', -1)));
  exception when others then failed := true; end;
  if not failed then raise exception 'negative value accepted'; end if;

  failed := false;
  begin
    perform public.adjust_stock_batch(jsonb_build_array(
      jsonb_build_object('product_id', pv, 'variant_id', null, 'mode', 'in', 'value', 1)));
  exception when others then failed := true; end;
  if not failed then raise exception 'variant product without variant accepted'; end if;

  /* ---------------------------------------------------------- per-field prices */
  perform public.update_prices(jsonb_build_array(
    jsonb_build_object('product_id', p, 'sale_price', 1100),
    jsonb_build_object('product_id', pv, 'variant_id', v1, 'purchase_price', 720)));
  select sale_price, purchase_price into r from public.products where id = p;
  if r.sale_price <> 1100 or r.purchase_price <> 600 then
    raise exception 'per-field simple sale edit clobbered cost: % / %', r.sale_price, r.purchase_price;
  end if;
  select sale_price, purchase_price into r from public.product_variants where id = v1;
  if r.sale_price <> 1200 or r.purchase_price <> 720 then
    raise exception 'per-field variant cost edit clobbered sale: % / %', r.sale_price, r.purchase_price;
  end if;

  /* ------------------------------------------- add_variants_batch guard */
  select count(*) into mv from public.stock_movements;
  select count(*) into au from public.audit_log;
  failed := false;
  begin
    perform public.add_variants_batch(p, jsonb_build_array(
      jsonb_build_object('name', '۶۰ میلی‌لیتر', 'initial_stock', 1)));
  exception when others then failed := true; end;
  if not failed then raise exception 'product with existing stock must reject bulk variants'; end if;
  if exists (select 1 from public.product_variants where product_id = p) then
    raise exception 'guarded bulk variant was inserted';
  end if;
  if (select stock from public.products where id = p) <> 7 then
    raise exception 'guarded bulk variant changed stock';
  end if;
  if (select count(*) from public.stock_movements) <> mv
     or (select count(*) from public.audit_log) <> au then
    raise exception 'guarded bulk variant left movements/audit';
  end if;

  /* --------------------------------------- add_variants_batch success */
  insert into public.products (name, sale_price, purchase_price, stock, available)
    values ('رژ دسته‌ای', 900, 500, 0, true) returning id into p2;
  n := public.add_variants_batch(p2, jsonb_build_array(
    jsonb_build_object('name', 'قرمز', 'sale_price', 950, 'purchase_price', 550, 'initial_stock', 2),
    jsonb_build_object('name', 'آبی', 'phantom_stock', 4),
    jsonb_build_object('name', 'صورتی', 'initial_stock', 3, 'phantom_stock', 1)));
  if n <> 3 then raise exception 'bulk variant count wrong: %', n; end if;
  if (select count(*) from public.product_variants where product_id = p2) <> 3 then
    raise exception 'bulk variants not inserted';
  end if;
  select stock, phantom_stock into stock_after, phantom_after from public.products where id = p2;
  if stock_after <> 5 or phantom_after <> 5 then
    raise exception 'bulk product aggregate wrong: % / %', stock_after, phantom_after;
  end if;
  select id into v3 from public.product_variants where product_id = p2 and name = 'قرمز';
  if (select sale_price from public.product_variants where id = v3) <> 950
     or (select purchase_price from public.product_variants where id = v3) <> 550 then
    raise exception 'bulk variant prices wrong';
  end if;
  if not exists (select 1 from public.stock_movements m
                  where m.product_id = p2 and m.variant_id = v3 and m.kind = 'in'
                    and m.delta = 2 and m.stock_before = 0 and m.stock_after = 2
                    and m.note = 'موجودی اولیه') then
    raise exception 'bulk variant initial-stock movement missing';
  end if;
  if not exists (select 1 from public.audit_log
                  where entity = 'variant' and entity_id = p2::text
                    and action = 'bulk_create' and (after->>'count')::int = 3) then
    raise exception 'bulk variant audit missing';
  end if;

  /* adding more variants to a product that already has variants is allowed */
  n := public.add_variants_batch(p2, jsonb_build_array(
    jsonb_build_object('name', 'طلایی', 'initial_stock', 1)));
  if n <> 1 then raise exception 'second bulk variant add failed'; end if;

  /* ------------------------------------------- duplicate batch is atomic */
  insert into public.products (name, sale_price, purchase_price, stock, available)
    values ('کرم تکراری', 1000, 600, 0, true) returning id into p3;
  select count(*) into mv from public.stock_movements;
  select count(*) into au from public.audit_log;
  failed := false;
  begin
    perform public.add_variants_batch(p3, jsonb_build_array(
      jsonb_build_object('name', 'یک', 'initial_stock', 2),
      jsonb_build_object('name', 'یک', 'initial_stock', 3)));
  exception when others then failed := true; end;
  if not failed then raise exception 'duplicate variant names accepted'; end if;
  if exists (select 1 from public.product_variants where product_id = p3) then
    raise exception 'duplicate batch left a variant';
  end if;
  if (select stock from public.products where id = p3) <> 0 then
    raise exception 'duplicate batch changed product stock';
  end if;
  if (select count(*) from public.stock_movements) <> mv
     or (select count(*) from public.audit_log) <> au then
    raise exception 'duplicate batch left movements/audit';
  end if;
end;
$$;