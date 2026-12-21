-- ==========================================================================
--  022_inventory_bulk_down.sql — rollback for 022_inventory_bulk
--
--  Drops the two batch RPCs added by 022. update_prices (020) is unchanged.
--  One transaction. Run only to undo 022 on a staging database.
-- ==========================================================================

begin;

drop function if exists public.adjust_stock_batch(jsonb);
drop function if exists public.add_variants_batch(uuid, jsonb);

notify pgrst, 'reload schema';

select '022_inventory_bulk rolled back' as migration;

commit;
