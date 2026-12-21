-- ==========================================================================
--  020_inventory_price_save_down.sql — rollback of the price-save patch
--
--  Restores the pre-020 update_prices body (coalesce base price; variants
--  write both price columns unconditionally). Safe: no schema change.
-- ==========================================================================

begin;

create or replace function public.update_prices(p_items jsonb)
returns integer
language plpgsql security definer set search_path = public as $$
declare
  e record;
  n integer := 0;
  v_product uuid;
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0
     or jsonb_array_length(p_items) > 300 then
    raise exception 'فهرست قیمت‌ها نامعتبر است';
  end if;

  for e in select value as v from jsonb_array_elements(p_items) loop
    v_product := (e.v->>'product_id')::uuid;
    if (e.v->>'variant_id') is null or (e.v->>'variant_id') = '' then
      update public.products
         set sale_price = coalesce((e.v->>'sale_price')::bigint, sale_price),
             purchase_price = coalesce((e.v->>'purchase_price')::bigint, purchase_price),
             updated_at = now()
       where id = v_product;
      if not found then raise exception 'محصول پیدا نشد'; end if;
    else
      update public.product_variants v
         set sale_price = (e.v->>'sale_price')::bigint,
             purchase_price = (e.v->>'purchase_price')::bigint
       where v.id = (e.v->>'variant_id')::uuid
         and v.product_id = v_product;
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

select '020_inventory_price_save rolled back' as migration;

commit;
