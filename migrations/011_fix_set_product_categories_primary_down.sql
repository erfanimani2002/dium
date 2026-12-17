-- 011_fix_set_product_categories_primary_down.sql — restores the previous
-- (buggy) body that failed when `p_primary` was null. Emergency rollback only;
-- it is not a normal state.
begin;

create or replace function public.set_product_categories(
  p_product_id uuid, p_category_ids uuid[], p_primary uuid default null
) returns void language plpgsql security definer set search_path = public as $$
declare v_ids uuid[];
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  if not exists (select 1 from public.products where id = p_product_id) then raise exception 'محصول پیدا نشد'; end if;
  v_ids := coalesce((select array_agg(distinct x) from unnest(coalesce(p_category_ids, '{}'::uuid[])) as x), '{}'::uuid[]);
  if p_primary is not null and not (p_primary = any(v_ids)) then
    raise exception 'دسته اصلی باید یکی از دسته‌های انتخاب‌شده باشد';
  end if;
  if exists (select 1 from unnest(v_ids) as x
              where not exists (select 1 from public.categories c where c.id = x)) then
    raise exception 'یکی از دسته‌ها پیدا نشد';
  end if;
  delete from public.product_categories where product_id = p_product_id;
  if coalesce(array_length(v_ids, 1), 0) > 0 then
    insert into public.product_categories (product_id, category_id, is_primary)
    select p_product_id, x, (x = p_primary) from unnest(v_ids) as x;
  end if;
  perform public.audit_write('product_categories', p_product_id::text, 'set', null,
    jsonb_build_object('ids', to_jsonb(v_ids), 'primary', p_primary));
end;
$$;

revoke all on function public.set_product_categories(uuid, uuid[], uuid) from public, anon, authenticated, service_role;
grant execute on function public.set_product_categories(uuid, uuid[], uuid) to authenticated;

notify pgrst, 'reload schema';

commit;
