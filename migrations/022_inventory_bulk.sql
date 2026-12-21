-- ==========================================================================
--  022_inventory_bulk.sql — Phase 4: fast inventory batch writes
--
--  * adjust_stock_batch(jsonb): apply many in/out/adjust stock changes in one
--    transaction (row-locked, atomic). Every changed row writes a
--    stock_movements row via apply_stock_delta and one audit_log entry records
--    before → after for the whole batch. Phantom stock is never touched;
--    availability is refreshed from real stock. Simple products with active
--    variants are rejected (pick a variant) just like stocktake.
--  * add_variants_batch(uuid, jsonb): create many variants for one product in
--    one transaction, with an existing-stock guard for simple products (a
--    product that still has real or phantom stock cannot silently lose it),
--    optional initial stock movements and one audit_log entry.
--  * Per-field price updates remain in update_prices(jsonb) (migration 020);
--    the bulk price tool previews and undoes by calling update_prices with
--    only the changed keys / the previous values.
--
--  Additive, idempotent, one transaction. Rollback: 022_inventory_bulk_down.sql.
--  Apply on staging first, then production after a backup.
-- ==========================================================================

begin;

create or replace function public.adjust_stock_batch(p_items jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  e record;
  n integer := 0;
  v_product uuid;
  v_variant uuid;
  v_mode text;
  v_value integer;
  v_note text;
  v_before integer;
  v_delta integer;
  v_after integer;
  v_name text;
  v_active integer;
  v_audit jsonb := '[]'::jsonb;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 500 then
    raise exception 'فهرست تغییر موجودی نامعتبر است';
  end if;

  for e in select value as v from jsonb_array_elements(p_items) loop
    if jsonb_typeof(e.v) <> 'object'
       or coalesce(e.v->>'product_id', '')
          !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'فهرست تغییر موجودی نامعتبر است';
    end if;
    v_product := (e.v->>'product_id')::uuid;
    v_variant := nullif(e.v->>'variant_id', '')::uuid;
    v_mode := coalesce(nullif(lower(trim(coalesce(e.v->>'mode', ''))), ''), 'adjust');
    if v_mode not in ('in', 'out', 'adjust') then
      raise exception 'نوع تغییر موجودی نامعتبر است';
    end if;
    if e.v->>'value' is null
       or public.normalize_digits(e.v->>'value') !~ '^[0-9]+$' then
      raise exception 'تعداد نباید منفی باشد';
    end if;
    v_value := public.normalize_digits(e.v->>'value')::integer;
    if v_value < 0 then raise exception 'تعداد نباید منفی باشد'; end if;
    v_note := trim(coalesce(e.v->>'note', ''));

    if v_variant is null then
      select stock, name into v_before, v_name
        from public.products where id = v_product for update;
      if not found then raise exception 'محصول پیدا نشد'; end if;
      select count(*) into v_active from public.product_variants
       where product_id = v_product and not archived;
      if v_active > 0 then
        raise exception 'برای محصول نوع‌دار، نوع را انتخاب کنید';
      end if;
    else
      select pv.stock, pv.name into v_before, v_name
        from public.product_variants pv
       where pv.id = v_variant and pv.product_id = v_product for update;
      if not found then raise exception 'نوع محصول پیدا نشد'; end if;
    end if;

    if v_mode = 'in' then v_delta := v_value;
    elsif v_mode = 'out' then v_delta := -v_value;
    else v_delta := v_value - v_before;
    end if;
    if v_delta = 0 then continue; end if;

    v_after := v_before + v_delta;
    if v_after < 0 and not public.setting_bool('allow_negative_stock', false) then
      raise exception 'موجودی «%» کافی نیست (موجودی: %)', v_name, v_before;
    end if;
    perform public.apply_stock_delta(v_product, v_variant, v_delta, v_mode,
      null, null, v_note);
    v_audit := v_audit || jsonb_build_array(jsonb_build_object(
      'product_id', v_product, 'variant_id', v_variant, 'mode', v_mode,
      'value', v_value, 'before', v_before, 'after', v_after,
      'delta', v_delta, 'note', v_note));
    n := n + 1;
  end loop;

  if n > 0 then
    perform public.audit_write('stock', 'batch', 'adjust', null, v_audit);
  end if;
  return n;
end;
$$;

create or replace function public.add_variants_batch(p_product_id uuid, p_items jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  e record;
  n integer := 0;
  v_name text;
  v_sale bigint;
  v_cost bigint;
  v_stock integer;
  v_phantom integer;
  v_sort integer;
  v_id uuid;
  v_ids jsonb := '[]'::jsonb;
  v_existing integer;
  v_prod record;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if p_product_id is null then raise exception 'محصول پیدا نشد'; end if;
  select id, stock, phantom_stock into v_prod
    from public.products where id = p_product_id for update;
  if not found then raise exception 'محصول پیدا نشد'; end if;
  if p_items is null or jsonb_typeof(p_items) <> 'array'
     or jsonb_array_length(p_items) = 0 or jsonb_array_length(p_items) > 200 then
    raise exception 'فهرست انواع نامعتبر است';
  end if;

  select count(*) into v_existing from public.product_variants
   where product_id = p_product_id;
  if v_existing = 0
     and (coalesce(v_prod.stock, 0) > 0 or coalesce(v_prod.phantom_stock, 0) > 0) then
    raise exception 'این محصول موجودی دارد؛ ابتدا موجودی آن را صفر کنید';
  end if;

  for e in select value as v, ordinality as ord
             from jsonb_array_elements(p_items) with ordinality loop
    if jsonb_typeof(e.v) <> 'object' then
      raise exception 'فهرست انواع نامعتبر است';
    end if;
    v_name := trim(coalesce(e.v->>'name', ''));
    if char_length(v_name) = 0 then raise exception 'نام نوع الزامی است'; end if;
    if char_length(v_name) > 120 then raise exception 'نام نوع خیلی بلند است'; end if;

    v_sale := null;
    if e.v ? 'sale_price' and nullif(trim(e.v->>'sale_price'), '') is not null then
      begin
        v_sale := public.normalize_digits(e.v->>'sale_price')::bigint;
      exception when others then
        raise exception 'قیمت نامعتبر است';
      end;
      if v_sale < 0 then raise exception 'قیمت نباید منفی باشد'; end if;
    end if;
    v_cost := null;
    if e.v ? 'purchase_price' and nullif(trim(e.v->>'purchase_price'), '') is not null then
      begin
        v_cost := public.normalize_digits(e.v->>'purchase_price')::bigint;
      exception when others then
        raise exception 'قیمت نامعتبر است';
      end;
      if v_cost < 0 then raise exception 'قیمت نباید منفی باشد'; end if;
    end if;
    v_stock := 0;
    if e.v ? 'initial_stock' and nullif(trim(e.v->>'initial_stock'), '') is not null then
      begin
        v_stock := public.normalize_digits(e.v->>'initial_stock')::integer;
      exception when others then
        raise exception 'موجودی اولیه نامعتبر است';
      end;
      if v_stock < 0 then raise exception 'موجودی اولیه نباید منفی باشد'; end if;
    end if;
    v_phantom := 0;
    if e.v ? 'phantom_stock' and nullif(trim(e.v->>'phantom_stock'), '') is not null then
      begin
        v_phantom := public.normalize_digits(e.v->>'phantom_stock')::integer;
      exception when others then
        raise exception 'موجودی کاذب نامعتبر است';
      end;
      if v_phantom < 0 then raise exception 'موجودی کاذب نباید منفی باشد'; end if;
    end if;
    begin
      v_sort := coalesce(nullif(trim(e.v->>'sort_order'), '')::integer, e.ord::integer);
    exception when others then
      raise exception 'ترتیب نوع نامعتبر است';
    end;

    begin
      insert into public.product_variants
        (product_id, name, sale_price, purchase_price, stock, archived, sort_order, phantom_stock)
      values
        (p_product_id, v_name, v_sale, v_cost, 0, false, v_sort, v_phantom)
      returning id into v_id;
    exception when unique_violation then
      raise exception 'نوعی با این نام برای این محصول وجود دارد: %', v_name;
    end;

    if v_stock > 0 then
      perform public.apply_stock_delta(p_product_id, v_id, v_stock, 'in',
        null, null, 'موجودی اولیه');
    end if;
    v_ids := v_ids || jsonb_build_array(v_id);
    n := n + 1;
  end loop;

  perform public.refresh_product_availability(p_product_id);
  perform public.audit_write('variant', p_product_id::text, 'bulk_create', null,
    jsonb_build_object('product_id', p_product_id, 'count', n,
      'variant_ids', v_ids, 'items', p_items));
  return n;
end;
$$;

revoke all on function public.adjust_stock_batch(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.adjust_stock_batch(jsonb) to authenticated;
revoke all on function public.add_variants_batch(uuid, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.add_variants_batch(uuid, jsonb) to authenticated;

notify pgrst, 'reload schema';

select '022_inventory_bulk applied' as migration;

commit;
