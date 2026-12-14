# INV-2 Gap Analysis (against INV-1 & Phase 2)

## Existing in INV-1 & Phase 2 (Reused & Evolved)
- `items`: basic `sku`, `name`, `unit`, `category`, `tracked_by_roll`, `current_qty_int`, `min_qty_int`, `avg_cost_int` (WAC), `deleted_at`.
- `stock_locations`: `MAIN`, `SEWING`, `SILKSCREEN`, `DTF`, `LC` locations.
- `stock_balances`: `(item_id, location_id, owner_type, owner_customer_id, qty_int)` supporting `own` vs `customer` custody.
- `stock_movements`: immutable movement log (`purchase_receipt`, `customer_receipt`, `transfer`, `issue_to_order`, `return_from_order`, `customer_return`, `waste`, `adjustment`) with `unit_cost_int` and atomic `PostingService` journal entries.
- `fabric_rolls`: roll tracking (`roll_no`, `dye_lot`, `initial_qty_int`, `qty_int`, `status`).
- `stock_counts` / `stock_count_lines`: basic stock count.

## Gaps to Close in INV-2
### Part A — Item Master, Units, Variants, Receiving, Reservation, Reorder
1. **Item Master & Categories**: Missing auto gapless `code` (`ITM-NNNN`), editable category tree (`inv_categories`), item `item_type`, `tracking_mode` (`none | roll | lot`), `max_qty_int`, `reorder_qty_int`, `lead_time_days`, `default_location_id`, `default_supplier_id`, `shelf_life_days`, `photo_path`, `notes`, `is_active` (archive instead of delete).
2. **Unit Conversions**: Missing per-item `purchase_unit`, `issue_unit`, and conversion factors (`inv_item_units`) via shared `units.ts` with explicit `ROUND_HALF_UP` rounding policy.
3. **Variants**: Missing parent/variant hierarchy (`parent_item_id`, `variant_attrs_json`, `barcode`) and bulk variant generator (colors x sizes) with per-variant WAC & reorder level.
4. **Lots / Batches & Dye-Lot Enforcement**: Missing `inv_lots` (`lot_no`, `supplier_lot`, `received_date`, `expiry_date`, `qty_int`), FEFO lot issue, and fabric dye-lot mismatch `warn | block` setting (`inv_dye_lot_mode`).
5. **Goods Receipt + Inspection + Landed Cost**: Missing structured `inv_receipts` & `inv_receipt_lines` with inspection (`accepted_qty`, `rejected_qty`, `reject_reason`, quarantine location, fabric width/length/defects/shrinkage %/shade check), return-to-supplier document (`inv_supplier_returns`), and landed cost allocation (by `value | weight | qty`) included in WAC.
6. **Reservations & Reorder**: Missing `inv_reservations` per approved order/owner/location (`available = on_hand - reserved`, release on issue or order cancel), shortage lists, and supplier-grouped reorder suggestions (`max - available - open_po`) with Excel export.

### Part B — Transfers, Stock Count, Adjustments, Cycle Count, Reports & Barcodes
- Multi-location transfer workflow, full cycle count & variance posting, adjustment approvals, ABC/aging/valuation/dead-stock reports, and barcode label printing.
