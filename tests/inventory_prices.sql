-- tests/inventory_prices.sql — regression suite for update_prices patches:
-- simple edit, variant edit, one field edited (other preserved), explicit
-- null = inherit on a variant, null keeps base price, validation, audit.
select set_config('request.jwt.claim.sub', '11111111-1111-1111-1111-111111111111', false);

do $$
declare
  p uuid;
  v1 uuid;
  v2 uuid;
  n int;
  r record;
  failed boolean;
begin
  /* simple product: one field at a time */
  p := public.save_product(p_name => 'کرم ساده', p_sale => 600000, p_cost => 400000, p_initial_stock => 3);

  n := public.update_prices(jsonb_build_array(
    jsonb_build_object('product_id', p, 'sale_price', 710000)));
  if n <> 1 then raise exception 'count mismatch: %', n; end if;
  select sale_price, purchase_price into r from public.products where id = p;
  if r.sale_price <> 710000 or r.purchase_price <> 400000 then
    raise exception 'simple one-field sale edit clobbered cost: % / %', r.sale_price, r.purchase_price;
  end if;

  perform public.update_prices(jsonb_build_array(
    jsonb_build_object('product_id', p, 'purchase_price', 450000)));
  select sale_price, purchase_price into r from public.products where id = p;
  if r.sale_price <> 710000 or r.purchase_price <> 450000 then
    raise exception 'simple one-field cost edit clobbered sale: % / %', r.sale_price, r.purchase_price;
  end if;

  /* explicit null on a base price keeps the current price */
  perform public.update_prices(jsonb_build_array(
    jsonb_build_object('product_id', p, 'sale_price', null, 'purchase_price', 460000)));
  select sale_price, purchase_price into r from public.products where id = p;
  if r.sale_price <> 710000 or r.purchase_price <> 460000 then
    raise exception 'null base sale must keep current price: % / %', r.sale_price, r.purchase_price;
  end if;

  /* numeric text is accepted the same as a number */
  perform public.update_prices(jsonb_build_array(
    jsonb_build_object('product_id', p, 'sale_price', '720000')));
  select sale_price into r from public.products where id = p;
  if r.sale_price <> 720000 then raise exception 'numeric string sale not applied: %', r.sale_price; end if;

  /* validation: negative / non-numeric / empty item */
  failed := false;
  begin
    perform public.update_prices(jsonb_build_array(
      jsonb_build_object('product_id', p, 'sale_price', -1)));
  exception when others then failed := true; end;
  if not failed then raise exception 'negative price must be rejected'; end if;

  failed := false;
  begin
    perform public.update_prices(jsonb_build_array(
      jsonb_build_object('product_id', p, 'sale_price', 'abc')));
  exception when others then failed := true; end;
  if not failed then raise exception 'non-numeric price must be rejected'; end if;

  failed := false;
  begin
    perform public.update_prices(jsonb_build_array(
      jsonb_build_object('product_id', p, 'variant_id', null)));
  exception when others then failed := true; end;
  if not failed then raise exception 'item without a price key must be rejected'; end if;

  select sale_price, purchase_price into r from public.products where id = p;
  if r.sale_price <> 720000 or r.purchase_price <> 460000 then
    raise exception 'failed updates must not change prices: % / %', r.sale_price, r.purchase_price;
  end if;

  /* variant product: overrides, one-field edits, inherit-null */
  v1 := public.save_variant(p_product_id => p, p_name => 'کوچک', p_sale => 800000, p_cost => 520000);
  v2 := public.save_variant(p_product_id => p, p_name => 'بزرگ', p_sale => 900000, p_cost => 600000);

  /* edit only the sale of v1: its cost override must survive */
  perform public.update_prices(jsonb_build_array(
    jsonb_build_object('product_id', p, 'variant_id', v1, 'sale_price', 810000)));
  select sale_price, purchase_price into r from public.product_variants where id = v1;
  if r.sale_price <> 810000 or r.purchase_price <> 520000 then
    raise exception 'variant sale-only edit clobbered cost: % / %', r.sale_price, r.purchase_price;
  end if;

  /* edit only the cost of v1: its sale override must survive */
  perform public.update_prices(jsonb_build_array(
    jsonb_build_object('product_id', p, 'variant_id', v1, 'purchase_price', 530000)));
  select sale_price, purchase_price into r from public.product_variants where id = v1;
  if r.sale_price <> 810000 or r.purchase_price <> 530000 then
    raise exception 'variant cost-only edit clobbered sale: % / %', r.sale_price, r.purchase_price;
  end if;

  /* explicit null clears only the named override (inherit), leaving the other field */
  perform public.update_prices(jsonb_build_array(
    jsonb_build_object('product_id', p, 'variant_id', v1, 'sale_price', null)));
  select sale_price, purchase_price into r from public.product_variants where id = v1;
  if r.sale_price is not null or r.purchase_price <> 530000 then
    raise exception 'variant null sale must inherit and keep cost: % / %', r.sale_price, r.purchase_price;
  end if;

  /* variant with inherited sale and overridden cost: editing the inherited sale works */
  perform public.update_prices(jsonb_build_array(
    jsonb_build_object('product_id', p, 'variant_id', v1, 'sale_price', 820000)));
  select sale_price, purchase_price into r from public.product_variants where id = v1;
  if r.sale_price <> 820000 or r.purchase_price <> 530000 then
    raise exception 'variant sale set from inherit failed: % / %', r.sale_price, r.purchase_price;
  end if;

  /* untouched sibling variant is unchanged */
  select sale_price, purchase_price into r from public.product_variants where id = v2;
  if r.sale_price <> 900000 or r.purchase_price <> 600000 then
    raise exception 'sibling variant changed unexpectedly: % / %', r.sale_price, r.purchase_price;
  end if;

  /* wrong product for the variant id is rejected and changes nothing */
  failed := false;
  begin
    perform public.update_prices(jsonb_build_array(
      jsonb_build_object('product_id', gen_random_uuid(), 'variant_id', v2, 'sale_price', 1)));
  exception when others then failed := true; end;
  if not failed then raise exception 'variant/product mismatch must be rejected'; end if;
  select sale_price, purchase_price into r from public.product_variants where id = v2;
  if r.sale_price <> 900000 or r.purchase_price <> 600000 then
    raise exception 'rejected item must not change the variant: % / %', r.sale_price, r.purchase_price;
  end if;

  /* base price edit (no variant_id) still works on a variant product */
  perform public.update_prices(jsonb_build_array(
    jsonb_build_object('product_id', p, 'variant_id', null, 'sale_price', 730000)));
  select sale_price, purchase_price into r from public.products where id = p;
  if r.sale_price <> 730000 or r.purchase_price <> 460000 then
    raise exception 'base sale edit on variant product failed: % / %', r.sale_price, r.purchase_price;
  end if;

  /* audit row records the exact patch payload */
  if not exists (select 1 from public.audit_log
                  where entity = 'price' and entity_id = 'bulk' and action = 'update'
                    and after->0 ? 'sale_price') then
    raise exception 'price patch must be written to audit_log';
  end if;
end $$;
