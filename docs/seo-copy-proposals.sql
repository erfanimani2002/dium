-- docs/seo-copy-proposals.sql
-- PROPOSALS ONLY — DO NOT APPLY without explicit owner approval.
-- Generated from docs/seo-copy-proposals.json (catalog facts captured 2027-01-01).
-- Category fields feed storefront_category() (seo_title + seo_description).
-- Brand copy goes to brand_storefront.description, which storefront_brand()
-- already returns; brand_storefront.seo_title/seo_description exist but are
-- not returned by the current public RPC, so they are intentionally not set here.
-- Empty categories (cat-mxxuq8vr, cat-mxqhyu8q) stay noindex and excluded from
-- the sitemap until they contain visible products.

begin;

-- Categories
update public.categories
   set seo_title = 'برنزر و پودر برنز YSL',
       seo_description = 'دسته‌بندی برنزر در فروشگاه اینترنتی دیوم؛ شامل پودر برنز YSL. قیمت و موجودی را در صفحهٔ محصول ببینید و سفارش خود را آنلاین ثبت کنید.',
       updated_at = now()
 where lower(slug) = lower('cat-mxxupu7e');

update public.categories
   set seo_title = 'پنکک Kiko',
       seo_description = 'دسته‌بندی پنکک در فروشگاه اینترنتی دیوم؛ شامل پنکک Kiko. قیمت و موجودی را در صفحهٔ محصول ببینید و سفارش خود را آنلاین ثبت کنید.',
       updated_at = now()
 where lower(slug) = lower('cat-mxxuq0n1');

update public.categories
   set seo_title = 'پودر فیکس',
       seo_description = 'دسته‌بندی پودر فیکس در فروشگاه اینترنتی دیوم. در حال حاضر محصولی در این دسته برای نمایش ثبت نشده است.',
       updated_at = now()
 where lower(slug) = lower('cat-mxxuq8vr');

update public.categories
   set seo_title = 'رژ لب Charlotte Tilbury',
       seo_description = 'دسته‌بندی رژ لب در فروشگاه اینترنتی دیوم؛ شامل رژلب Charlotte Tilbury. قیمت و موجودی را در صفحهٔ محصول ببینید و سفارش خود را آنلاین ثبت کنید.',
       updated_at = now()
 where lower(slug) = lower('cat-mxqhxc05');

update public.categories
   set seo_title = 'رژگونه Kiko و Charlotte Tilbury',
       seo_description = 'دسته‌بندی رژگونه در فروشگاه اینترنتی دیوم؛ شامل رژگونه Kiko، رژگونه قلبی و پالت رژگونه و هایلایتر Charlotte Tilbury. قیمت و موجودی را در صفحهٔ هر محصول ببینید.',
       updated_at = now()
 where lower(slug) = lower('cat-mxqhy2ye');

update public.categories
   set seo_title = 'سایه و پالت سایه YSL',
       seo_description = 'دسته‌بندی سایه در فروشگاه اینترنتی دیوم؛ شامل پالت سایه YSL. قیمت و موجودی را در صفحهٔ محصول ببینید و سفارش خود را آنلاین ثبت کنید.',
       updated_at = now()
 where lower(slug) = lower('cat-mxqhyaq5');

update public.categories
   set seo_title = 'کانتور',
       seo_description = 'دسته‌بندی کانتور در فروشگاه اینترنتی دیوم. در حال حاضر محصولی در این دسته برای نمایش ثبت نشده است.',
       updated_at = now()
 where lower(slug) = lower('cat-mxqhyu8q');

update public.categories
   set seo_title = 'کانسیلر Charlotte Tilbury',
       seo_description = 'دسته‌بندی کانسیلر در فروشگاه اینترنتی دیوم؛ شامل کانسیلر Charlotte Tilbury. قیمت و موجودی را در صفحهٔ محصول ببینید و سفارش خود را آنلاین ثبت کنید.',
       updated_at = now()
 where lower(slug) = lower('cat-mxqhx4nx');

update public.categories
   set seo_title = 'کرم پودر و کوشن Dior و Charlotte Tilbury',
       seo_description = 'دسته‌بندی کرم پودر در فروشگاه اینترنتی دیوم؛ شامل کوشن Dior و کرم پودر Charlotte Tilbury. قیمت و موجودی را در صفحهٔ هر محصول ببینید.',
       updated_at = now()
 where lower(slug) = lower('cat-mxqhwv36');

update public.categories
   set seo_title = 'لیپ گلاس Gisou و Kiko',
       seo_description = 'دسته‌بندی لیپ گلاس در فروشگاه اینترنتی دیوم؛ شامل لیپ گلاس Gisou و Kiko. قیمت و موجودی را در صفحهٔ هر محصول ببینید.',
       updated_at = now()
 where lower(slug) = lower('cat-mxxupafy');

update public.categories
   set seo_title = 'هایلایتر Rare Beauty، Dior و Charlotte Tilbury',
       seo_description = 'دسته‌بندی هایلایتر در فروشگاه اینترنتی دیوم؛ شامل هایلایتر Rare beauty، هایلایتر مایع Rare beauty، هایلایتر چرمی Dior و پالت رژگونه و هایلایتر Charlotte Tilbury. قیمت و موجودی را در صفحهٔ هر محصول ببینید.',
       updated_at = now()
 where lower(slug) = lower('cat-mxqhwkg7');

-- Brands
update public.brand_storefront
   set description = 'محصولات برند Charlotte Tilbury در فروشگاه اینترنتی دیوم؛ شامل رژلب، کرم پودر، کانسیلر، رژگونه قلبی و پالت رژگونه و هایلایتر. قیمت و موجودی هر محصول در صفحهٔ آن نمایش داده می‌شود.',
       updated_at = now()
 where lower(slug) = lower('charlottetilbury-brand');

update public.brand_storefront
   set description = 'محصولات برند Dior در فروشگاه اینترنتی دیوم؛ شامل کوشن و هایلایتر چرمی. قیمت و موجودی هر محصول در صفحهٔ آن نمایش داده می‌شود.',
       updated_at = now()
 where lower(slug) = lower('dior-brand');

update public.brand_storefront
   set description = 'محصولات برند Gisou در فروشگاه اینترنتی دیوم؛ شامل لیپ گلاس. قیمت و موجودی محصول در صفحهٔ آن نمایش داده می‌شود.',
       updated_at = now()
 where lower(slug) = lower('gisou-brand');

update public.brand_storefront
   set description = 'محصولات برند Kiko در فروشگاه اینترنتی دیوم؛ شامل پنکک، رژگونه و لیپ گلاس. قیمت و موجودی هر محصول در صفحهٔ آن نمایش داده می‌شود.',
       updated_at = now()
 where lower(slug) = lower('kiko-brand');

update public.brand_storefront
   set description = 'محصولات برند Rare beauty در فروشگاه اینترنتی دیوم؛ شامل هایلایتر و هایلایتر مایع. قیمت و موجودی هر محصول در صفحهٔ آن نمایش داده می‌شود.',
       updated_at = now()
 where lower(slug) = lower('rarebeauty-brand');

update public.brand_storefront
   set description = 'محصولات برند Rhode در فروشگاه اینترنتی دیوم؛ شامل آبرسان. قیمت و موجودی محصول در صفحهٔ آن نمایش داده می‌شود.',
       updated_at = now()
 where lower(slug) = lower('rhode-brand');

update public.brand_storefront
   set description = 'محصولات برند YSL در فروشگاه اینترنتی دیوم؛ شامل پالت سایه و پودر برنز. قیمت و موجودی هر محصول در صفحهٔ آن نمایش داده می‌شود.',
       updated_at = now()
 where lower(slug) = lower('ysl-brand');

-- Rollback: restore the previous values from a DB backup/audit before commit;
-- do not run this file in production without owner review.
commit;
