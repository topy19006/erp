# Accounting Gap Analysis (TASK ACC)

## Existing in Phase 2B & Modules (Reused & Evolved)
- `accounts`: flat `code`, `name`, `account_type`, `balance_int`.
- `journal_entries` & `journal_lines`: balanced posting via `postBalancedJournalEntry`, `account_id`, `debit_int`, `credit_int`, `department`.
- `invoices`, `invoice_payments`, `expenses`, `expense_payments`, payroll & inventory & department postings (`4900` elimination account).

## Gaps to Close in TASK ACC
### Part A — Ledger, Treasury, Cheques, AR/AP, Tax, Fixed Assets
1. **Chart of Accounts & Account Mapping**: Missing hierarchical `parent_id`, `normal_side`, `is_header`, `is_active` (no deletion if posted), `account_mapping` table (to eliminate hardcoded account codes), and full workshop chart (`notes receivable/payable`, `accumulated depreciation`, `VAT input/output`, `withholding tax`, `overhead variance`, etc., marked as a suggestion for accountant review).
2. **Journal Engine Hardening & Fiscal Periods**: Missing `journal_type` (`manual | system | opening | closing | reversal | adjustment`), gapless fiscal-year sequential numbering (`JE-YYYY-NNNN`), `is_locked`/immutable posted entries, linked reversal counter-entry, recurring templates, and `acc_fiscal_years` / `acc_fiscal_periods` (`open | closed | locked`) with manager-only reopen + audit reason.
3. **Treasury & Banks**: Missing `acc_cash_boxes` / `acc_bank_accounts`, receipt/payment vouchers (`acc_vouchers`), internal transfers, petty cash custodians & settlement (`acc_petty_cash`), and daily cash book closing + counted difference posting.
4. **Cheques**: Missing `acc_cheques` (`received` & `issued` lifecycles: `under_collection -> deposited -> collected | bounced`, `endorsed`, `issued -> cleared | returned`), bounce reinstatement + fee posting, and due-cheque reminders.
5. **AR / AP**: Missing credit notes, receipt/payment allocations (`acc_allocations`), supplier bills (`acc_supplier_bills`), debit notes, aging buckets (`0-30/31-60/61-90/90+`), write-offs with approval, and sub-ledger vs control account (`1200` / `2100`) reconciliation.
6. **Expenses & Accruals/Prepayments**: Missing recurring expenses and monthly amortization schedule (`acc_accruals`).
7. **Taxes (Settings-Driven, Offline)**: Missing VAT input/output treatment (`taxable | exempt | zero_rated | non_deductible`), withholding tax (`acc_wht_rates`, certificates), and period tax summary report (Excel/PDF).
8. **Fixed Assets**: Missing `acc_fixed_assets` register, monthly straight-line depreciation run (posting to accumulated depreciation & department overhead pools), disposal gain/loss, and asset card PDF.

### Part B — Cost Centers, Financial Statements, Closing, Budgets, Bank Reconciliation & Cashflow
- Full financial statements (Trial Balance, Income Statement by department, Balance Sheet, Cash Flow), period/year-end closing, department budgets vs actual, and bank statement reconciliation.
