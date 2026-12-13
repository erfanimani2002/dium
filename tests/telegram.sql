-- tests/telegram.sql — outbox events, claim, reminders, bot link, push rows
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  p uuid;
  o uuid;
  n int;
  v record;
  j jsonb;
  tok text;
  old_id uuid;
begin
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('محصول نوتیف', 200000, 120000, 5) returning id into p;

  o := public.create_order(
    jsonb_build_array(jsonb_build_object('product_id', p, 'qty', 1)),
    'نوتیف', '09123334444', 'تهران', '1234567890', 'post', 'cash');

  select count(*) into n from public.outbox where order_id = o and kind = 'order_created';
  if n <> 1 then raise exception 'create must queue exactly one order_created'; end if;

  perform public.set_order_status(o, 'paid');
  select payload into j from public.outbox
   where order_id = o and kind = 'status_changed' order by id desc limit 1;
  if j->>'from' <> 'new' or j->>'to' <> 'paid' then
    raise exception 'status payload wrong: %', j;
  end if;

  perform public.set_tracking(o, '123456789012345678901234');
  select payload into j from public.outbox
   where order_id = o and kind = 'tracking_changed' order by id desc limit 1;
  if j->>'to' <> '123456789012345678901234' then
    raise exception 'tracking payload wrong: %', j;
  end if;

  perform public.set_pin(o, true, 'منتظر کد');
  select payload into j from public.outbox
   where order_id = o and kind = 'pin_changed' order by id desc limit 1;
  if (j->>'pinned')::boolean is not true or j->>'note' <> 'منتظر کد' then
    raise exception 'pin payload wrong: %', j;
  end if;

  -- claiming marks an attempt but does not delete or process
  select attempts into n from public.outbox where kind = 'order_created' and order_id = o;
  if n <> 0 then raise exception 'attempts must start at 0'; end if;
  select * into v from public.claim_outbox(20) limit 1;
  if v.id is null then raise exception 'claim_outbox returned nothing'; end if;
  select attempts into n from public.outbox where id = v.id;
  if n <> 1 then raise exception 'claim must increment attempts'; end if;
  if v.processed_at is not null then raise exception 'claim must not process'; end if;

  -- the daily reminder fires once for an old un-tracked shipped order
  insert into public.orders (
    customer, phone, items, method, shipping_method, status, status_history, created_at
  ) values (
    'منتظر رهگیری', '09125556666', '[]'::jsonb, 'cash', 'post', 'shipped',
    jsonb_build_array(jsonb_build_object(
      'status', 'shipped', 'at', now() - interval '4 days')),
    now() - interval '5 days'
  ) returning id into old_id;

  if public.queue_tracking_missing() <> 1 then
    raise exception 'the reminder job must queue the old order once';
  end if;
  if public.queue_tracking_missing() <> 0 then
    raise exception 'the reminder must not repeat within 2 days';
  end if;
  if not exists (select 1 from public.outbox
                  where kind = 'tracking_missing'
                    and payload->'order_ids' @> jsonb_build_array(old_id)) then
    raise exception 'tracking_missing outbox payload is missing the order';
  end if;

  -- bot link + push registration --------------------------------------
  tok := public.create_telegram_link();
  if char_length(tok) < 32 then raise exception 'telegram link token too short'; end if;
  if not exists (select 1 from public.telegram_links where token = tok and not used) then
    raise exception 'telegram link row missing';
  end if;
  insert into public.telegram_chats (user_id, chat_id)
  values ('11111111-1111-1111-1111-111111111111', 424242)
  on conflict (user_id) do update set active = true, chat_id = 424242;

  perform public.save_push_subscription('https://push.example/1', 'p256', 'auth', 'test');
  perform public.save_push_subscription('https://push.example/1', 'p256b', 'authb', 'test2');
  select public.my_notification_status() into j;
  if (j->>'telegram_connected')::boolean is not true then
    raise exception 'telegram connection not reported: %', j;
  end if;
  if (j->>'push_devices')::int <> 1 then
    raise exception 'push subscription upsert must keep one device, got %', j->>'push_devices';
  end if;
  perform public.disconnect_telegram();
  select public.my_notification_status() into j;
  if (j->>'telegram_connected')::boolean is true then
    raise exception 'disconnect did not clear the chat';
  end if;
  perform public.remove_push_subscription('https://push.example/1');
  select public.my_notification_status() into j;
  if (j->>'push_devices')::int <> 0 then raise exception 'push removal failed'; end if;
end $$;
