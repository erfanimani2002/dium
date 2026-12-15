-- reset.sql — wipe all business data, keep auth users.
-- Users (Authentication → Users) and their profiles/roles are untouched.
-- Legacy v2 helper: prefer soft-reset.sql + setup.sql on the current schema.
--
-- Assumes the v2 schema: run migrations 001, 002 (and 003) first.
-- `order_private` and `product_costs` were dropped in 002.

truncate public.orders, public.products, public.settings,
         public.product_storefront, public.product_media,
         public.product_categories, public.categories, public.brand_storefront
  restart identity cascade;

insert into public.settings (key, value) values
  ('post_fee', '190000'),
  ('snapp_multiplier', '1.15'),
  ('rounding_step', '5000')
on conflict (key) do nothing;
