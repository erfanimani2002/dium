-- ==========================================================================
--  010_storefront_order_lookup.sql — track a storefront order by NAME + PHONE.
--
--  `/order` no longer asks for the code: the customer types the name and the
--  phone used at checkout. This resolves the newest matching storefront order
--  (same name rule and rate limit as the public `track_orders`) and returns the
--  storefront summary — including the public_code, which the page then uses to
--  submit a receipt. A code alone still reads nothing.
-- ==========================================================================

begin;

create or replace function public.storefront_order_lookup(p_name text, p_phone text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_phone text;
  v_name text;
  v_ip text;
  v_n integer;
  v_code text;
begin
  v_phone := right(regexp_replace(public.normalize_digits(coalesce(p_phone, '')), '[^0-9]', '', 'g'), 10);
  v_name := public.normalize_person_name(coalesce(p_name, ''));
  if char_length(v_phone) <> 10 or char_length(v_name) < 2 then
    return jsonb_build_object('ok', false, 'status', 'invalid');
  end if;

  begin
    v_ip := coalesce((current_setting('request.headers', true))::jsonb->>'x-forwarded-for', '');
  exception when others then
    v_ip := '';
  end;
  v_ip := md5(v_ip || '|' || v_phone);

  -- the same bucket as track_orders, so the two public trackers share one limit
  select count(*) into v_n
    from public.track_attempts
   where at > now() - interval '30 minutes'
     and (ip_hash = md5(v_ip) or phone_hash = md5(v_phone));
  if v_n >= 20 then
    return jsonb_build_object('ok', false, 'status', 'rate_limited');
  end if;
  insert into public.track_attempts (ip_hash, phone_hash) values (md5(v_ip), md5(v_phone));

  select s.public_code into v_code
    from public.order_storefront s
    join public.orders o on o.id = s.order_id
   where right(regexp_replace(public.normalize_digits(o.phone), '[^0-9]', '', 'g'), 10) = v_phone
     and public.normalize_person_name(o.customer) like '%' || v_name || '%'
   order by o.created_at desc
   limit 1;

  if v_code is null then return jsonb_build_object('ok', false, 'status', 'not_found'); end if;
  return public.storefront_order_summary(v_code, v_phone);
end;
$$;

revoke all on function public.storefront_order_lookup(text, text) from public, anon, authenticated, service_role;
grant execute on function public.storefront_order_lookup(text, text) to anon, authenticated, service_role;

notify pgrst, 'reload schema';

commit;
