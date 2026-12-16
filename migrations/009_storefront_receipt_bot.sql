-- ==========================================================================
--  009_storefront_receipt_bot.sql — Phase 4b: review a receipt from Telegram,
--  plus live manager updates.
--
--  1. audit_write gains an explicit-actor form so the bot (service role, no
--     auth.uid()) can log who approved/rejected a receipt.
--  2. review_receipt_internal(...) is the review body, callable by service_role;
--     admin_review_receipt keeps its is_member() gate and delegates to it.
--  3. the manager's tables join the `supabase_realtime` publication so the app
--     updates live instead of only on a manual refresh / tab visibility.
-- ==========================================================================

begin;

-- ---------------------------------------------------- 1. audit with an actor
create or replace function public.audit_write_as(
  p_actor uuid, p_entity text, p_entity_id text, p_action text, p_before jsonb, p_after jsonb
) returns void language plpgsql security definer set search_path = public as $$
begin
  insert into public.audit_log (actor, entity, entity_id, action, before, after)
  values (p_actor, p_entity, p_entity_id, p_action, p_before, p_after);
end;
$$;

create or replace function public.audit_write(
  p_entity text, p_entity_id text, p_action text, p_before jsonb, p_after jsonb
) returns void language plpgsql security definer set search_path = public as $$
begin
  perform public.audit_write_as(auth.uid(), p_entity, p_entity_id, p_action, p_before, p_after);
end;
$$;

-- ------------------------------------------- 2. the review body (service role)
create or replace function public.review_receipt_internal(
  p_order_id uuid, p_approve boolean, p_reason text default '', p_actor uuid default null
) returns void language plpgsql security definer set search_path = public as $$
declare
  o record; p record; r record;
  v_reason text := left(trim(coalesce(p_reason, '')), 300);
begin
  select * into o from public.orders where id = p_order_id for update;
  if not found then raise exception 'سفارش پیدا نشد'; end if;
  if o.status = 'cancelled' then raise exception 'این سفارش لغو یا منقضی شده است'; end if;
  select * into p from public.order_payments where order_id = p_order_id for update;
  if not found then raise exception 'پرداخت پیدا نشد'; end if;
  if p.status <> 'awaiting_review' then raise exception 'این پرداخت در انتظار بررسی نیست'; end if;
  select * into r from public.order_receipts
   where order_id = p_order_id and status = 'pending'
   order by created_at desc limit 1 for update;
  if not found then raise exception 'رسیدی در انتظار بررسی نیست'; end if;

  if coalesce(p_approve, false) then
    update public.order_receipts set status = 'approved', reviewed_by = p_actor, reviewed_at = now() where id = r.id;
    update public.order_payments
       set status = 'confirmed', confirmed_at = now(), review_deadline = null, updated_at = now()
     where order_id = p_order_id;
    update public.orders
       set status = 'paid', last_actor = p_actor,
           status_history = status_history || public.order_history_entry('paid', 'تأیید رسید فروشگاه')
     where id = p_order_id;
    perform public.audit_write_as(p_actor, 'order', p_order_id::text, 'payment_approved', null,
      jsonb_build_object('receipt_id', r.id));
  else
    if v_reason = '' then raise exception 'دلیل رد رسید را وارد کنید'; end if;
    update public.order_receipts set status = 'rejected', reason = v_reason,
      reviewed_by = p_actor, reviewed_at = now() where id = r.id;
    update public.order_payments
       set status = 'rejected', rejected_reason = v_reason, review_deadline = null, updated_at = now()
     where order_id = p_order_id;
    update public.order_storefront set expires_at = now() + interval '30 minutes' where order_id = p_order_id;
    perform public.audit_write_as(p_actor, 'order', p_order_id::text, 'payment_rejected', null,
      jsonb_build_object('receipt_id', r.id, 'reason', v_reason));
  end if;
end;
$$;

-- ------------------------------------------------ 3. the owner RPC delegates
create or replace function public.admin_review_receipt(
  p_order_id uuid, p_approve boolean, p_reason text default ''
) returns void language plpgsql security definer set search_path = public as $$
begin
  if not public.is_member() then raise exception 'دسترسی غیرمجاز'; end if;
  perform public.review_receipt_internal(p_order_id, p_approve, p_reason, auth.uid());
end;
$$;

-- ------------------------------------------------- 4. live manager updates
do $$
declare t text;
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime') then
    foreach t in array array[
      'orders', 'order_returns', 'order_payments', 'order_receipts',
      'products', 'product_variants', 'stock_movements', 'expenses', 'settings'
    ] loop
      begin
        execute format('alter publication supabase_realtime add table public.%I', t);
      exception when duplicate_object then null;   -- already a member
      end;
    end loop;
  end if;
end $$;

-- ------------------------------------------------------------ 5. grants
revoke all on function public.audit_write_as(uuid, text, text, text, jsonb, jsonb) from public, anon, authenticated, service_role;
revoke all on function public.review_receipt_internal(uuid, boolean, text, uuid) from public, anon, authenticated, service_role;
revoke all on function public.admin_review_receipt(uuid, boolean, text) from public, anon, authenticated, service_role;

grant execute on function public.admin_review_receipt(uuid, boolean, text) to authenticated;
grant execute on function public.review_receipt_internal(uuid, boolean, text, uuid) to service_role;

notify pgrst, 'reload schema';

commit;
