-- tests/storefront_hero.sql — Phase 11 hero slider table, admin RPCs and the
-- public storefront_home() payload. Runs inside BEGIN/ROLLBACK.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  s1 uuid; s2 uuid; s3 uuid;
  o jsonb;
  v_err text;
begin
  -- clean slate inside the rolled-back transaction (setup may have carried a
  -- legacy slide on an upgraded database)
  delete from public.storefront_hero_slides;

  -- anon surface: no table grant, only the public home RPC
  if has_table_privilege('anon', 'public.storefront_hero_slides', 'select') then
    raise exception 'anon must not read storefront_hero_slides';
  end if;
  if has_function_privilege('anon', 'public.admin_hero_slides()', 'execute') then
    raise exception 'anon must not execute admin_hero_slides';
  end if;
  if has_function_privilege('anon', 'public.save_hero_slide(uuid,text,text,text,text,boolean)', 'execute') then
    raise exception 'anon must not execute save_hero_slide';
  end if;

  -- defaults
  o := public.storefront_home();
  if jsonb_typeof(o->'hero_slides') <> 'array' then
    raise exception 'hero_slides must be an array: %', o;
  end if;
  if (o->>'hero_interval')::int <> 5 then
    raise exception 'default hero_interval wrong: %', o->>'hero_interval';
  end if;

  -- create two slides; sort_order increments
  s1 := public.save_hero_slide(null, 'u/hero-1-d.webp', 'u/hero-1-m.webp', 'شروع خرید', '/shop', true);
  s2 := public.save_hero_slide(null, 'u/hero-2-d.webp', '', 'برندها', 'https://example.com/x', true);
  if s1 is null or s2 is null or s1 = s2 then raise exception 'slide ids wrong'; end if;

  o := public.admin_hero_slides();
  if jsonb_array_length(o) <> 2 then raise exception 'admin_hero_slides count wrong: %', o; end if;
  if (o->0->>'id')::uuid <> s1 or (o->1->>'id')::uuid <> s2 then
    raise exception 'admin_hero_slides order wrong: %', o;
  end if;
  if (o->0->>'desktop') <> 'u/hero-1-d.webp' or (o->0->>'mobile') <> 'u/hero-1-m.webp' then
    raise exception 'admin slide paths wrong: %', o->0;
  end if;

  o := public.storefront_home();
  if jsonb_array_length(o->'hero_slides') <> 2 then raise exception 'home slides count wrong: %', o; end if;
  if (o->'hero_slides'->0->>'cta_label') <> 'شروع خرید' or (o->'hero_slides'->0->>'cta_href') <> '/shop' then
    raise exception 'home slide cta wrong: %', o->'hero_slides'->0;
  end if;
  -- admin fields not leaked to the public payload
  if (o->'hero_slides'->0 ? 'enabled') or (o->'hero_slides'->0 ? 'sort_order') then
    raise exception 'public slide leaks admin fields: %', o->'hero_slides'->0;
  end if;
  -- slide 2 has no mobile path; empty defaults remain sane
  if (o->'hero_slides'->1->>'cta_href') <> 'https://example.com/x' then
    raise exception 'external cta href wrong: %', o->'hero_slides'->1;
  end if;

  -- update: blank href falls back to /shop, blank label allowed
  perform public.save_hero_slide(s2, 'u/hero-2-d.webp', 'u/hero-2-m.webp', '', '', true);
  o := public.admin_hero_slides();
  if (o->1->>'cta_href') <> '/shop' or (o->1->>'cta_label') <> '' or (o->1->>'mobile') <> 'u/hero-2-m.webp' then
    raise exception 'slide update defaults wrong: %', o->1;
  end if;

  -- validation: bad paths, no image, long label, bad href
  begin
    perform public.save_hero_slide(null, '../escape.webp', '', 'x', '/shop', true);
    raise exception 'bad slide path accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%bad slide path%' then raise; end if;
    if v_err not like '%نامعتبر%' then raise exception 'unexpected slide path error: %', v_err; end if;
  end;
  begin
    perform public.save_hero_slide(null, '', '', 'x', '/shop', true);
    raise exception 'empty slide accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%empty slide accepted%' then raise; end if;
  end;
  begin
    perform public.save_hero_slide(null, 'u/a.webp', '', repeat('x', 41), '/shop', true);
    raise exception 'long label accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%long label accepted%' then raise; end if;
  end;
  begin
    perform public.save_hero_slide(null, 'u/a.webp', '', 'x', 'javascript:alert(1)', true);
    raise exception 'bad href accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%bad href accepted%' then raise; end if;
  end;

  -- enable/disable hides from public home but stays in admin list
  perform public.set_hero_slide_enabled(s1, false);
  o := public.storefront_home();
  if jsonb_array_length(o->'hero_slides') <> 1 or (o->'hero_slides'->0->>'id')::uuid <> s2 then
    raise exception 'disabled slide still public: %', o->'hero_slides';
  end if;
  if jsonb_array_length(public.admin_hero_slides()) <> 2 then
    raise exception 'disabled slide missing from admin list';
  end if;
  perform public.set_hero_slide_enabled(s1, true);

  -- reorder: reverse the two, then partial list keeps omitted slides after
  perform public.reorder_hero_slides(array[s2, s1]);
  o := public.storefront_home();
  if (o->'hero_slides'->0->>'id')::uuid <> s2 or (o->'hero_slides'->1->>'id')::uuid <> s1 then
    raise exception 'reorder wrong: %', o->'hero_slides';
  end if;
  s3 := public.save_hero_slide(null, 'u/hero-3.webp', '', 'سوم', '/shop', true);
  perform public.reorder_hero_slides(array[s3]);
  o := public.admin_hero_slides();
  if (o->0->>'id')::uuid <> s3 or (o->1->>'id')::uuid <> s2 or (o->2->>'id')::uuid <> s1 then
    raise exception 'partial reorder wrong: %', o;
  end if;
  begin
    perform public.reorder_hero_slides(array[gen_random_uuid()]);
    raise exception 'unknown reorder id accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%unknown reorder id%' then raise; end if;
  end;

  -- delete
  perform public.delete_hero_slide(s2);
  if jsonb_array_length(public.admin_hero_slides()) <> 2 then
    raise exception 'delete did not remove slide';
  end if;
  begin
    perform public.delete_hero_slide(gen_random_uuid());
    raise exception 'delete unknown id accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%delete unknown id%' then raise; end if;
  end;

  -- interval setting: valid, zero (off), clamped range, invalid rejected
  perform public.set_setting('storefront_hero_interval', '12');
  if (public.storefront_home()->>'hero_interval')::int <> 12 then
    raise exception 'hero_interval not applied';
  end if;
  perform public.set_setting('storefront_hero_interval', '0');
  if (public.storefront_home()->>'hero_interval')::int <> 0 then
    raise exception 'hero_interval zero not applied';
  end if;
  begin
    perform public.set_setting('storefront_hero_interval', '61');
    raise exception 'hero_interval 61 accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%hero_interval 61 accepted%' then raise; end if;
  end;
  begin
    perform public.set_setting('storefront_hero_interval', 'abc');
    raise exception 'hero_interval text accepted';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%hero_interval text accepted%' then raise; end if;
  end;

  -- signed-in non-member is refused by every slider RPC
  perform set_config('request.jwt.claim.sub', '22222222-2222-2222-2222-222222222222', true);
  set local role authenticated;
  begin
    perform public.admin_hero_slides();
    raise exception 'non-member listed slides';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%non-member listed slides%' then raise; end if;
    if v_err not like '%دسترسی غیرمجاز%' then raise exception 'unexpected non-member error: %', v_err; end if;
  end;
  begin
    perform public.save_hero_slide(null, 'u/x.webp', '', 'x', '/shop', true);
    raise exception 'non-member saved slide';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%non-member saved slide%' then raise; end if;
  end;
  reset role;
  perform set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', true);
end $$;
