-- tests/reset_guard.sql — the soft reset refuses to drop business rows
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  v_err text;
begin
  insert into public.products (name, sale_price, purchase_price, stock)
  values ('محصول محافظ', 100000, 60000, 1);

  begin
    perform public.assert_soft_reset_allowed(false);
    raise exception 'the guard must refuse while business rows exist';
  exception when others then
    v_err := sqlerrm;
    if v_err like '%the guard must refuse%' then raise; end if;
    if v_err not like '%soft reset refused%' then
      raise exception 'unexpected guard error: %', v_err;
    end if;
  end;

  -- an explicit confirmation passes
  perform public.assert_soft_reset_allowed(true);
end $$;
