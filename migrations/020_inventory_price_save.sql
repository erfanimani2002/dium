-- ==========================================================================
--  020_inventory_price_save.sql — inventory price persistence fix
--
--  * update_prices now patches only the price keys present on each item.
--  * On a variant, an explicit JSON null clears that override (the variant
--    inherits the product price again); a missing key leaves the column
--    untouched. Before this migration the variant branch overwrote BOTH
--    sale_price and purchase_price on every call, so a one-field edit from a
--    client that sends only the edited field wiped the other override.
--  * On a simple product the base prices are never null: a null value keeps
--    the current price (same as before), a present number replaces it.
--  * Validation: non-negative integers, no item without any price key.
--  * No money or history row is recalculated; only product/variant price
--    columns are touched and audited.
--
--  Additive, idempotent, one transaction. Rollback: 020_..._down.sql.
--  Apply on staging first, then production after a backup.
-- ==========================================================================

begin;

create or replace function public.update_prices(p_items jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  e record;
  n integer := 0;
  v_product uuid;
  v_variant uuid;
  v_sale bigint;
  v_cost bigint;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0
     or jsonb_array_length(p_items) > 300 then
    raise exception 'فهرست قیمت‌ها نامعتبر است';
  end if;

  for e in select value as v from jsonb_array_elements(p_items) loop
    if jsonb_typeof(e.v) <> 'object'
       or coalesce(e.v->>'product_id', '') = ''
       or (not (e.v ? 'sale_price') and not (e.v ? 'purchase_price')) then
      raise exception 'فهرست قیمت‌ها نامعتبر است';
    end if;
    v_product := (e.v->>'product_id')::uuid;
    v_variant := nullif(e.v->>'variant_id', '')::uuid;
    /* Only keys present on the item are written. On a variant an explicit
       JSON null clears the override (inherit the product price); an absent
       key leaves that column untouched. The base price of a simple product
       is never null, so a null value there keeps the current price. */
    v_sale := null;
    v_cost := null;
    if e.v ? 'sale_price' then
      begin
        v_sale := (e.v->>'sale_price')::bigint;
      exception when others then
        raise exception 'قیمت نامعتبر است';
      end;
      if v_sale is not null and v_sale < 0 then raise exception 'قیمت نباید منفی باشد'; end if;
    end if;
    if e.v ? 'purchase_price' then
      begin
        v_cost := (e.v->>'purchase_price')::bigint;
      exception when others then
        raise exception 'قیمت نامعتبر است';
      end;
      if v_cost is not null and v_cost < 0 then raise exception 'قیمت نباید منفی باشد'; end if;
    end if;

    if v_variant is null then
      update public.products
         set sale_price = case when (e.v ? 'sale_price') then coalesce(v_sale, sale_price) else sale_price end,
             purchase_price = case when (e.v ? 'purchase_price') then coalesce(v_cost, purchase_price) else purchase_price end,
             updated_at = now()
       where id = v_product;
      if not found then raise exception 'محصول پیدا نشد'; end if;
    else
      update public.product_variants pv
         set sale_price = case when (e.v ? 'sale_price') then v_sale else pv.sale_price end,
             purchase_price = case when (e.v ? 'purchase_price') then v_cost else pv.purchase_price end
       where pv.id = v_variant
         and pv.product_id = v_product;
      if not found then raise exception 'نوع محصول پیدا نشد'; end if;
      update public.products set updated_at = now() where id = v_product;
    end if;
    n := n + 1;
  end loop;
  perform public.audit_write('price', 'bulk', 'update', null, p_items);
  return n;
end;
$$;

revoke all on function public.update_prices(jsonb) from public, anon, authenticated, service_role;
grant execute on function public.update_prices(jsonb) to authenticated;

notify pgrst, 'reload schema';

select '020_inventory_price_save applied' as migration;

commit;
