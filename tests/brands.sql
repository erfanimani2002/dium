-- tests/brands.sql — brand as a first-class entity:
--   A. name_key normalization collisions (Arabic/Persian, ZWNJ, digits, case)
--   B. save_brand / rename / duplicate / archive / merge / delete guard
--   C. save_product brand handling: partial update keeps, explicit clear removes
--   D. bulk assign with strip (end, start, would-be-empty) + audit + undo
--   E. order snapshots carry brand_id + brand text
--   F. report_brands hand-calculated numbers (returns, brandless, no expenses)
--   G. renaming a brand never rewrites old sales; legacy labels stay as-is
--   H. RLS: anon reads nothing, a member cannot write the table directly
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  b1 uuid; b2 uuid; b3 uuid;
  p1 uuid; p2 uuid; p3 uuid; p4 uuid; p5 uuid; p6 uuid;
  o1 uuid; o2 uuid; o3 uuid; o4 uuid; o5 uuid;
  r jsonb; rows jsonb; v_row jsonb;
  v_err text; v_n integer; v_text text; v_brand uuid; v_audit bigint;
  v_today date := (now() at time zone 'Asia/Tehran')::date;
begin
  -- ===================================================================
  -- A. name_key: one normalization, collisions proven
  -- ===================================================================
  if public.brand_name_key('شارلوت') <> public.brand_name_key(E'شار\u200Cلوت') then
    raise exception 'ZWNJ must collide';
  end if;
  if public.brand_name_key('شارلوت') <> public.brand_name_key('  شارلوت ') then
    raise exception 'spaces must be ignored';
  end if;
  if public.brand_name_key('شارلوت') <> public.brand_name_key(E'شـارلوت') then
    raise exception 'tatweel must be ignored';
  end if;
  if public.brand_name_key('شارلوت') <> public.brand_name_key(E'شَارلوت') then
    raise exception 'harakat must be ignored';
  end if;
  if public.brand_name_key('كرم') <> public.brand_name_key('کرم') then
    raise exception 'Arabic kaf must fold to Persian';
  end if;
  if public.brand_name_key('۱۲۳') <> '123' or public.brand_name_key('١٢٣') <> '123' then
    raise exception 'Persian and Arabic digits must fold to ASCII';
  end if;
  if public.brand_name_key('Charlotte') <> 'charlotte' then
    raise exception 'Latin case must fold';
  end if;
  if public.brand_name_key('   ') <> '' then
    raise exception 'blank names must normalize to the empty key';
  end if;
  if public.brand_name_key('لورآل پاریس') <> 'لورآلپاریس' then
    raise exception 'all whitespace must be dropped: %', public.brand_name_key('لورآل پاریس');
  end if;

  -- ===================================================================
  -- B. brand CRUD, duplicates, archive, merge, delete guard
  -- ===================================================================
  b1 := public.save_brand(p_name => 'شارلوت');
  b2 := public.save_brand(p_name => 'لورآل');
  if b1 is null or b2 is null or b1 = b2 then raise exception 'save_brand create failed'; end if;

  begin
    perform public.save_brand(p_name => E'شـارلوت');
    raise exception 'duplicate brand was allowed';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%duplicate brand was allowed%' then raise; end if;
    if v_err not like '%از قبل وجود دارد%' then
      raise exception 'unexpected duplicate error: %', v_err;
    end if;
  end;

  begin
    perform public.save_brand(p_name => '   ');
    raise exception 'empty brand was allowed';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%empty brand was allowed%' then raise; end if;
    if v_err not like '%الزامی%' then raise exception 'unexpected empty error: %', v_err; end if;
  end;

  perform public.save_brand(p_id => b2, p_name => 'لورآل پاریس');
  select name into v_text from public.brands where id = b2;
  if v_text <> 'لورآل پاریس' then raise exception 'rename failed'; end if;

  b3 := public.save_brand(p_name => 'شارلوت تی');

  -- ===================================================================
  -- C. products + save_product brand handling
  -- ===================================================================
  p1 := public.save_product(p_name => 'کانسیلر', p_sale => 650000, p_cost => 500000,
                            p_initial_stock => 10, p_brand_id => b1);
  p2 := public.save_product(p_name => 'سرم', p_sale => 400000, p_cost => 300000,
                            p_initial_stock => 4, p_brand_id => b2);
  p3 := public.save_product(p_name => 'کرم مرطوب', p_sale => 200000, p_cost => 100000,
                            p_initial_stock => 5);
  p4 := public.save_product(p_name => 'محصول ادغام', p_sale => 100000, p_cost => 50000,
                            p_initial_stock => 1, p_brand_id => b3);
  p5 := public.save_product(p_name => 'کانسیلر شارلوت', p_sale => 100000, p_cost => 50000,
                            p_initial_stock => 1);

  select brand_id into v_brand from public.products where id = p1;
  if v_brand is distinct from b1 then raise exception 'save_product insert did not keep the brand'; end if;

  -- a partial update (the availability/archive toggles) must not wipe the brand
  perform public.save_product(p_id => p1, p_name => 'کانسیلر', p_sale => null,
                              p_cost => null);
  select brand_id into v_brand from public.products where id = p1;
  if v_brand is distinct from b1 then raise exception 'a partial update wiped the brand'; end if;

  -- removing it is explicit
  perform public.save_product(p_id => p1, p_name => 'کانسیلر', p_sale => null, p_cost => null, p_clear_brand => true);
  select brand_id into v_brand from public.products where id = p1;
  if v_brand is not null then raise exception 'p_clear_brand did not remove the brand'; end if;
  perform public.save_product(p_id => p1, p_name => 'کانسیلر', p_sale => null, p_cost => null, p_brand_id => b1);
  select brand_id into v_brand from public.products where id = p1;
  if v_brand is distinct from b1 then raise exception 'brand was not restored'; end if;

  -- assigning an archived brand is refused
  perform public.archive_brand(b3, true);
  begin
    perform public.set_products_brand(array[p5], b3, false);
    raise exception 'archived brand was assignable';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%archived brand was assignable%' then raise; end if;
    if v_err not like '%بایگانی%' then raise exception 'unexpected archived error: %', v_err; end if;
  end;
  perform public.archive_brand(b3, false);

  -- merge moves products and archives the source
  v_n := public.merge_brands(b3, b1);
  if v_n <> 1 then raise exception 'merge moved % products, expected 1', v_n; end if;
  select brand_id into v_brand from public.products where id = p4;
  if v_brand is distinct from b1 then raise exception 'merge did not move the product'; end if;
  if not (select archived from public.brands where id = b3) then
    raise exception 'merge must archive the source';
  end if;
  begin
    perform public.merge_brands(b1, b1);
    raise exception 'self-merge was allowed';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%self-merge was allowed%' then raise; end if;
  end;

  -- delete guard
  begin
    perform public.delete_brand(b1);
    raise exception 'delete of a used brand was allowed';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%delete of a used brand was allowed%' then raise; end if;
    if v_err not like '%قابل حذف نیست%' then raise exception 'unexpected delete guard: %', v_err; end if;
  end;
  perform public.delete_brand(b3); -- archived and unused

  -- ===================================================================
  -- D. bulk assign with strip + undo
  -- ===================================================================
  -- trailing brand removed
  perform public.set_products_brand(array[p5], b1, true);
  select name into v_text from public.products where id = p5;
  if v_text <> 'کانسیلر' then raise exception 'trailing strip failed: %', v_text; end if;

  -- leading brand removed
  p6 := public.save_product(p_name => 'شارلوت کرم شب', p_sale => 100000, p_cost => 50000,
                            p_initial_stock => 1);
  perform public.set_products_brand(array[p6], b1, true);
  select name into v_text from public.products where id = p6;
  if v_text <> 'کرم شب' then raise exception 'leading strip failed: %', v_text; end if;

  -- a name that is only the brand must never become empty
  perform public.set_products_brand(array[p6], b1, false);
  update public.products set name = 'شارلوت' where id = p6;
  perform public.set_products_brand(array[p6], b1, true);
  select name into v_text from public.products where id = p6;
  if v_text <> 'شارلوت' then raise exception 'strip emptied the name (got %)', v_text; end if;

  -- strip compares through name_key (ZWNJ inside the brand word)
  update public.products set name = E'کانسیلر شار\u200Cلوت' where id = p5;
  perform public.set_products_brand(array[p5], b1, true);
  select name into v_text from public.products where id = p5;
  if v_text <> 'کانسیلر' then raise exception 'normalized strip failed: %', v_text; end if;

  -- one undo restores names and brands for a whole batch, from the audit log
  update public.products set name = 'کانسیلر شارلوت', brand_id = null where id = p5;
  update public.products set name = 'شارلوت کرم', brand_id = null where id = p6;
  v_n := public.set_products_brand(array[p5, p6], b1, true);
  if v_n <> 2 then raise exception 'bulk assign touched % products, expected 2', v_n; end if;
  v_audit := (select max(id) from public.audit_log where entity = 'product_batch' and action = 'brand_assign');
  v_n := public.undo_brand_batch(v_audit);
  if v_n <> 2 then raise exception 'undo restored % products, expected 2', v_n; end if;
  select name, brand_id into v_text, v_brand from public.products where id = p5;
  if v_text <> 'کانسیلر شارلوت' or v_brand is not null then
    raise exception 'undo did not restore p5: % / %', v_text, v_brand;
  end if;
  select name, brand_id into v_text, v_brand from public.products where id = p6;
  if v_text <> 'شارلوت کرم' or v_brand is not null then
    raise exception 'undo did not restore p6: % / %', v_text, v_brand;
  end if;

  -- helper products are not part of the report numbers
  delete from public.products where id in (p4, p5, p6);

  -- ===================================================================
  -- E. order snapshots
  -- ===================================================================
  o1 := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p1, 'qty', 2)),
    'مشتری الف', '09121000001', 'تهران', '1234567890', 'post', 'cash');
  o2 := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p2, 'qty', 1)),
    'مشتری ب', '09121000002', 'تهران', '1234567890', 'post', 'cash');
  o3 := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p3, 'qty', 3)),
    'مشتری ج', '09121000003', 'تهران', '1234567890', 'post', 'cash');
  o4 := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p1, 'qty', 1)),
    'مشتری د', '09121000004', 'تهران', '1234567890', 'post', 'cash');
  perform public.cancel_order(o4);
  -- an order outside the report window
  o5 := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p1, 'qty', 1)),
    'مشتری ه', '09121000005', 'تهران', '1234567890', 'post', 'cash');
  update public.orders set created_at = now() - interval '60 days' where id = o5;

  -- a return that restocks one unit of o1
  perform public.create_return(o1, jsonb_build_array(
    jsonb_build_object('item_index', 0, 'qty', 1, 'restock', true)));

  select items->0 into v_row from public.orders where id = o1;
  if v_row->>'brand' is distinct from 'شارلوت' or (v_row->>'brand_id') is distinct from b1::text then
    raise exception 'order item did not snapshot the brand: %', v_row;
  end if;
  if (v_row->>'legacy_name')::boolean is distinct from false then
    raise exception 'new order items must not be legacy: %', v_row;
  end if;
  select items->0 into v_row from public.orders where id = o3;
  if v_row ? 'brand' and v_row->>'brand' is not null then
    raise exception 'brandless product got a brand snapshot: %', v_row;
  end if;

  -- ===================================================================
  -- F. report_brands hand-calculated numbers
  -- ===================================================================
  -- an expense must not move gross profit
  perform public.add_expense(v_today, 123456, 'تبلیغات', 'برند');

  r := public.report_brands(v_today - 7, v_today);
  rows := r->'rows';

  -- brandless: 3 units, 600k sales, 300k cogs, 300k gross, 54.5% share,
  --            2 in stock (2*100k cost, 2*200k sale), 1 low
  select x into v_row from jsonb_array_elements(rows) x where x->>'brand' = '' limit 1;
  if v_row is null then raise exception 'no brandless group in the report'; end if;
  if (v_row->>'units')::bigint <> 3 or (v_row->>'sales')::bigint <> 600000
     or (v_row->>'cogs')::bigint <> 300000 or (v_row->>'gross_profit')::bigint <> 300000 then
    raise exception 'brandless numbers wrong: %', v_row;
  end if;
  if (v_row->>'margin')::numeric <> 50 or (v_row->>'share')::numeric <> 54.5 then
    raise exception 'brandless margin/share wrong: %', v_row;
  end if;
  if (v_row->>'stock_units')::bigint <> 2 or (v_row->>'stock_cost')::bigint <> 200000
     or (v_row->>'stock_sale')::bigint <> 400000 or (v_row->>'low_stock')::int <> 1 then
    raise exception 'brandless stock numbers wrong: %', v_row;
  end if;

  -- شارلوت: 1 unit after the return, 650k sales, 500k cogs, 150k gross (27.3%),
  --          9 in stock (9*500k, 9*650k)
  select x into v_row from jsonb_array_elements(rows) x where x->>'brand' = 'شارلوت' limit 1;
  if v_row is null then raise exception 'no شارلوت v_row'; end if;
  if (v_row->>'units')::bigint <> 1 or (v_row->>'sales')::bigint <> 650000
     or (v_row->>'cogs')::bigint <> 500000 or (v_row->>'gross_profit')::bigint <> 150000 then
    raise exception 'شارلوت numbers wrong: %', v_row;
  end if;
  if (v_row->>'margin')::numeric <> 23.1 or (v_row->>'share')::numeric <> 27.3 then
    raise exception 'شارلوت margin/share wrong: %', v_row;
  end if;
  if (v_row->>'stock_units')::bigint <> 8 or (v_row->>'stock_cost')::bigint <> 4000000
     or (v_row->>'stock_sale')::bigint <> 5200000 or (v_row->>'low_stock')::int <> 0 then
    raise exception 'شارلوت stock numbers wrong: %', v_row;
  end if;

  -- لورآل پاریس: 1 unit, 400k sales, 300k cogs, 100k gross (18.2%), 3 in stock
  select x into v_row from jsonb_array_elements(rows) x where x->>'brand' = 'لورآل پاریس' limit 1;
  if v_row is null then raise exception 'no لورآل پاریس v_row'; end if;
  if (v_row->>'gross_profit')::bigint <> 100000 or (v_row->>'share')::numeric <> 18.2
     or (v_row->>'stock_units')::bigint <> 3 or (v_row->>'low_stock')::int <> 1 then
    raise exception 'لورآل numbers wrong: %', v_row;
  end if;

  if (r->>'total_profit')::bigint <> 550000 then
    raise exception 'total gross profit must ignore expenses: %', r->>'total_profit';
  end if;
  if (r->>'total_sales')::bigint <> 1650000 then
    raise exception 'total sales wrong: %', r->>'total_sales';
  end if;

  -- ===================================================================
  -- G. rename never rewrites history; legacy labels stay as-is
  -- ===================================================================
  perform public.save_brand(p_id => b1, p_name => 'شارلوت اصلی');
  r := public.report_brands(v_today - 7, v_today);
  rows := r->'rows';
  if not exists (
    select 1 from jsonb_array_elements(rows) x
     where x->>'brand' = 'شارلوت' and (x->>'gross_profit')::bigint = 150000) then
    raise exception 'renaming a brand rewrote the old sales snapshot';
  end if;
  if exists (
    select 1 from jsonb_array_elements(rows) x
     where x->>'brand' = 'شارلوت اصلی' and (x->>'gross_profit')::bigint <> 0) then
    raise exception 'new brand name must have no sales of its own';
  end if;
  perform public.save_brand(p_id => b1, p_name => 'شارلوت');

  -- a legacy item (name already contains the brand) must not be doubled
  insert into public.orders (customer, phone, items, method, shipping_method, status, sub, net, cogs, profit, total, payout, cash_charge)
  values ('مشتری قدیمی', '09121000009', jsonb_build_array(jsonb_build_object(
            'product_id', p1, 'name', 'کانسیلر شارلوت', 'variant_name', null,
            'brand_id', b1, 'brand', 'شارلوت', 'legacy_name', true,
            'qty', 1, 'sale', 650000, 'cost', 500000)),
          'cash', 'post', 'delivered', 650000, 650000, 500000, 150000, 650000, 650000, 650000);
  r := public.report_products(v_today - 7, v_today);
  if not exists (
    select 1 from jsonb_array_elements(r->'top_qty') x
     where x->>'label' = 'کانسیلر شارلوت' and x->>'brand' = 'شارلوت') then
    raise exception 'legacy item label must stay identical: %', r->'top_qty';
  end if;

  -- ===================================================================
  -- H. RLS: anon reads nothing; a member cannot write the table directly
  -- ===================================================================
  set local role anon;
  begin
    perform 1 from public.brands limit 1;
    raise exception 'anon was able to read brands';
  exception when insufficient_privilege then null;
  end;
  reset role;

  perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
  set local role authenticated;
  select count(*) into v_n from public.brands;
  if v_n < 2 then raise exception 'a member must read brands (saw %)', v_n; end if;
  begin
    insert into public.brands (name, name_key) values ('x', 'x');
    raise exception 'a member wrote the brands table directly';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.brands set name = 'y' where id = b1;
    raise exception 'a member updated the brands table directly';
  exception when insufficient_privilege then null;
  end;
  reset role;
end $$;