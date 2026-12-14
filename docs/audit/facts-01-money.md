# PART 1 — Money & Accounting (`docs/audit/facts-01-money.md`)

## 1. الجداول مصنّفة حسب الوحدة (`src/main/db/schema.ts`)
- **System / Auth / Settings**: `app_settings`, `roles`, `users`, `backup_log`, `audit_log`, `role_permissions`
- **Accounting (`acc`)**: `accounts`, `journal_entries`, `journal_lines`, `invoices`, `invoice_payments`, `invoice_tax_details`, `account_mapping`, `acc_fiscal_years`, `acc_fiscal_periods`, `acc_recurring_templates`, `acc_cash_boxes`, `acc_vouchers`, `acc_cheques`, `acc_supplier_bills`, `acc_allocations`, `acc_accruals`, `acc_wht_rates`, `acc_fixed_assets`, `acc_bank_reconciliations`, `acc_bank_statement_lines`, `acc_budgets`
- **Expenses**: `expenses`, `expense_payments`, `exp_recurring_rules`
- **HR & Payroll**: `employees`, `payroll_runs`, `hr_shifts`, `hr_loans`, `hr_loan_installments`, `hr_leave_requests`, `hr_bonuses_penalties` (وجدول `hr_attendance_advances`, `hr_daily_attendance` في `client.ts`)
- **Customers / Suppliers (`cus`)**: `customers`, `suppliers`, `parties`, `party_contacts`, `party_addresses`, `party_specs`, `party_price_overrides`, `party_activity_logs`, `party_documents`
- **Inventory (`inv`)**: `items`, `stock_locations`, `stock_balances`, `fabric_rolls`, `stock_movements`, `inv_categories`, `inv_item_units`, `inv_lots`, `inv_receipts`, `inv_receipt_lines`, `inv_supplier_returns`, `inv_reservations`, `inv_purchase_orders`, `inv_bins`, `inv_count_sessions`, `inv_count_lines`, `inv_offcuts`
- **Production Core**: `orders`, `production_orders`, `order_cost_lines`, `order_sequences`, `production_logs`
- **Sewing**: `sewing_order_details`, `styles`, `style_versions`, `style_bom_lines`, `sewing_operations`, `style_routing_steps`, `sewing_order_matrix`, `sewing_order_materials`, `sewing_cutting_logs`, `sewing_cutting_details`, `sewing_defect_reasons`, `sewing_operation_logs`, `sewing_packing_cartons`, `sewing_delivery_notes`
- **Silk Screen**: `silkscreen_order_details`, `silk_ink_types`, `silk_ink_deposits`, `silk_press_rates`, `silk_screens`, `silk_color_recipes`, `silk_color_recipe_items`, `silk_order_matrix`, `silk_order_positions`, `silk_order_colors`, `silk_order_notes`, `silk_stage_logs`, `silk_ink_batches`, `silk_calibration_logs`, `silk_order_payments`
- **DTF**: `dtf_order_details`, `dtf_printers`, `dtf_consumables`, `dtf_consumption_rates`, `dtf_press_profiles`, `dtf_order_designs`, `dtf_order_garments`, `dtf_sheets`, `dtf_sheet_orders`, `dtf_sheet_logs`, `dtf_maintenance_logs`, `dtf_calibration_logs`, `dtf_pricing_tiers`, `dtf_customer_pricing_overrides`, `dtf_quotations`, `dtf_quotation_lines`
- **LC (Laser / Cutter)**: `lc_machines`, `lc_materials`, `lc_compatibility_rules`, `lc_process_params`, `lc_remnants`, `lc_finishing_rates`, `lc_order_details`, `lc_order_lines`, `lc_sheets`, `lc_sheet_shares`, `lc_shopfloor_logs`, `lc_maintenance_logs`, `lc_calibration_runs`, `lc_pricing_tiers`, `lc_customer_pricing_overrides`, `lc_quotations`, `lc_quotation_lines`

## 2. الحسابات العشرية (`Float/Number`) على حقول المال/الكمية خارج `money.ts`
| الملف والسطر | التعبير المرصود |
|---|---|
| `src/main/modules/accounting/accAssetsTax.ts:79` | `Math.floor(acc.totalInt / acc.monthsTotal)` |
| `src/main/modules/accounting/accStatements.ts:337-341` | `fromQtyInt(it.qtyInt).mul(fromMoneyInt(it.avgCostInt)).mul(10000).round().toNumber()` |
| `src/main/modules/customers/master.ts:136,399,653,793` | `Math.round((input.defaultDiscountPct ?? 0) * 100)`, `Number(r.defaultDiscountPctX100) / 100`, `Number(p.balanceInt) / 10000` |
| `src/main/modules/dtf/costEngine.ts:380,384` | `fixedCostInt + Math.round(variableCostInt * ratio)`, `Math.round(totalAtM / m)` |
| `src/main/modules/dtf/orders.ts:589,659` | `Math.round((nextProfit / (order.sellingPriceInt ?? 1)) * 10000)`, `Number(((order.actualCostInt ?? 0) / MONEY_SCALE).toFixed(2))` |
| `src/main/modules/dtf/pricing.ts:264,354` | `Math.round((t.unitPriceInt / MONEY_SCALE) * costRes.grossFilmLengthM * MONEY_SCALE)`, `Math.round(priced.subtotalInt / qty)` |
| `src/main/modules/dtf/master.ts:260` | `Math.round(effInt / r.unitVol)` |
| `src/main/modules/lc/shopfloor.ts` / `dtf/shopfloor.ts:146` | `Math.round(sh.shareFraction * 10000)` |

## 3. أكواد حسابات ثابتة (`Hardcoded`) بدل `account_mapping`
| الوحدة | الملف والأسطر | الأكواد الثابتة |
|---|---|---|
| `accounting` | `src/main/modules/accounting/service.ts:343-346,400,433-436,455` | `'1200'`, `'4100'`, `'2300'` (الفواتير القديمة والتحصيل وعكسها) |
| `customers` | `src/main/modules/customers/master.ts:272,275` | `'3100'` (الرصيد الافتتاحي للعملاء/الموردين) |
| `inventory` | `src/main/modules/inventory/service.ts:684,873-874,911-912,972-973,1004-1009` | `'1300'`, `'1310'`, `'5150'` |
| `inventory` | `src/main/modules/inventory/inv2.ts:737-738` و`inv2PartB.ts:328-333` | `'1300'`, `'2100'`, `'5150'` |
| `silkscreen` | `src/main/modules/silkscreen/postings.ts:19-20,36-39,65-66,87-88,100-101` | `'1310'`, `'1300'`, `'2200'`, `'5260'`, `'5150'`, `'5100'`, `'4900'`, `'1320'` |
| `dtf` | `src/main/modules/dtf/postings.ts:19-20,36-39,65-66,86-87,108-109,121-122` | `'1310'`, `'1300'`, `'2200'`, `'5260'`, `'5150'`, `'5100'`, `'4900'`, `'1320'` |
| `lc` | `src/main/modules/lc/postings.ts:24-25,41-44,70-71,93-94,106-107` | `'1310'`, `'1300'`, `'2200'`, `'5260'`, `'5150'`, `'5100'`, `'4900'`, `'1320'` |
| `expenses` | `src/main/modules/expenses/service.ts:65,113` | `DEFAULT_CATEGORY_ACCOUNTS` في `service.ts` للنسخة V1؛ بينما V2 (`service.ts:273`) تستخدم `getMappedAccountCode` |

## 4. جدول أحداث الترحيل (`Posting Events`)
| الحدث (`event`) | الوحدة | الملف والسطر | يرحّل قيد؟ | يوجد اختبار؟ | يثبت `debit = credit`؟ |
|---|---|---|---|---|---|
| Purchase receipt (مخزون مملوك) | `inventory` | `inv2.ts:731` / `service.ts:678` | نعم (`postBalancedJournalEntry`) | نعم (`inv2-part-a.test.ts`) | نعم (`acc-part-a.test.ts:75` / `inv2`) |
| Stock issue to order (`own`) | `inventory` | `service.ts:867` (و`postings.ts`) | نعم | نعم (`inv-ownership.test.ts`) | نعم |
| Return from order / supplier | `inventory` | `service.ts:905` | نعم | نعم (`inv-ownership.test.ts`) | نعم |
| Waste | `inventory` / `dtf`/`lc`/`ss` | `service.ts:966`, `postings.ts` | نعم | نعم (`dtf/lc/silkscreen-part-b.test.ts`) | نعم |
| Count adjustment | `inventory` | `inv2PartB.ts:320`, `service.ts:996` | نعم | نعم (`inv2-part-b.test.ts`) | نعم |
| Production labor & overhead applied | `dtf`/`lc`/`ss` | `postings.ts` (كل قسم) | نعم | نعم (`*-part-b.test.ts`) | نعم |
| Finished goods (`completion`) | `dtf`/`lc`/`ss` | `postings.ts` | نعم | نعم (`*-part-b.test.ts`) | نعم |
| Delivery / COGS (Sewing) | `sewing` | `shopfloor.ts:530` (`recordSewingDelivery`) | **لا** (يسجّل إذن تسليم وحركة أمانة فقط) | نعم (`sewing-sew2.test.ts`) | لا ينطبق (لا يوجد قيد) |
| Sales invoice | `accounting` | `accounting/service.ts:347` | نعم | نعم (`professional-accounting.test.ts`) | نعم |
| Credit note (`إشعار دائن`) | `accounting` | لم أجد (`accounting/service.ts:414` به `reverseInvoice` فقط) | **لا** | لا | لا |
| Customer receipt | `accounting` | `accTreasury.ts:145`, `service.ts:393`, `silkscreen/postings.ts` | نعم | نعم (`acc-part-a.test.ts`, `sewing-pipeline-silk-settlement.test.ts`) | نعم |
| Cheque: `received` (`under_collection`) | `accounting` | `accTreasury.ts:296` | نعم | نعم (`acc-part-a.test.ts`) | نعم |
| Cheque: `deposited` | `accounting` | `accTreasury.ts:334-373` | **لا** (تحديث حالة فقط) | نعم (`acc-part-a.test.ts`) | لا ينطبق |
| Cheque: `collected` | `accounting` | `accTreasury.ts:375` | نعم | نعم (`acc-part-a.test.ts`) | نعم |
| Cheque: `bounced` | `accounting` | `accTreasury.ts:395` | نعم | نعم (`acc-part-a.test.ts`) | نعم |
| Cheque: `endorsed` | `accounting` | `accTreasury.ts:412` | نعم | نعم (`acc-part-a.test.ts`) | نعم |
| Cheque: `issued` / `cleared` / `returned` | `accounting` | `accTreasury.ts:312,424,436` | نعم | نعم (`acc-part-a.test.ts`) | نعم |
| Expense (V2 + Accrual) | `expenses` / `accounting` | `expenses/service.ts:273`, `accAssetsTax.ts:82` | نعم | نعم (`expenses-reports.test.ts`, `acc-part-a.test.ts`) | نعم |
| Payroll (استحقاق + صرف + عكس) | `hr` | `hr/service.ts:581`, `hrV2.ts:597` | نعم | نعم (`hr-v2.test.ts`) | نعم |
| Loan (سلفة موظف) | `hr` | `hrV2.ts:222` | نعم (عند اختيار خزينة) | نعم (`hr-v2.test.ts`) | نعم |
| Depreciation & disposal | `accounting` | `accAssetsTax.ts:241,306` | نعم | نعم (`acc-part-a.test.ts`) | نعم |
| Internal service transfer + elimination | `dtf`/`lc`/`ss`/`acc` | `postings.ts` (`4900` vs `5100`), `accStatements.ts` | نعم | نعم (`acc-part-b.test.ts`, `lc-part-c.test.ts`) | نعم |

## 5. ثبات القيود (`Immutability`)، قفل الفترات، والترقيم المتسلسل
- **ثبات القيود (`Immutability`)**:
  - على مستوى **قاعدة البيانات (`DB level`)**: **لم أجد** أي `CREATE TRIGGER` في `src/main/db/client.ts` يمنع `UPDATE` أو `DELETE` على `journal_entries` / `journal_lines`.
  - على مستوى **الخدمة (`Service level`)**: القيود المرحّلة تُنشأ بـ `posted = 1` (`accounting/service.ts:116`)، ولا توجد دالة تعديل أو حذف؛ التصحيح يتم عبر `reverseJournalEntryHardened` (`accCore.ts:285-330`).
- **قفل الفترات (`Period Lock`)**: مُطبّق في `assertPeriodOpenForDate` (`accCore.ts:198-217`) داخل `postHardenedJournalEntry` (`accCore.ts:246`). **ملاحظة**: الاستدعاءات المباشرة لـ `postBalancedJournalEntry` (المذكورة في البند 3) تتجاوز `assertPeriodOpenForDate`.
- **الترقيم المتسلسل بدون فجوات**: `nextFiscalJournalNumber` (`accCore.ts:219-228`) يولّد `JE-YYYY-NNNN` للقيود الممررة عبر `postHardenedJournalEntry`؛ أما `postBalancedJournalEntry` فيقبل أي `entryNumber` نصي (مثل `JE-ISS-...-${Date.now()}`).

## 6. المطابقة (`Reconciliation`) بين الأستاذ الفرعي والأستاذ العام
- **الدالة والشاشة**: `reconcileSubledgersToControlAccounts` في `accTreasury.ts:557` (تقارن ذمم العملاء `AR` وذمم الموردين `AP` بحسابات الرقابة)، و`runAccountingIntegrityCheck` في `accStatements.ts:258-355` (تفحص توازن القيود + مطابقة أرصدة الحسابات + مطابقة `AR`/`AP` + مطابقة تقييم المخزون المملوك مع حساب المخزون `1300`).
- **الاختبارات**: `acc-part-a.test.ts:275,326-329` (AR/AP)، `acc-part-b.test.ts:52` (سلامة الأستاذ والمحاكاة الفاسدة)، `cus-part-b.test.ts` (تسوية أمانة العملاء)، `inv2-part-b.test.ts` / `lc-part-c.test.ts` (تقييم المخزون وأمانة العملاء).

## 7. مقتطفات الكود المرجعية (حد أقصى 40 سطراً لكل مقتطف)

### أ) `src/shared/money.ts:1-30`
```ts
import Decimal from 'decimal.js'

Decimal.set({ rounding: Decimal.ROUND_HALF_UP, precision: 28 })

export const MONEY_SCALE = 10000
export const QTY_SCALE = 1000

export function toMoneyInt(value: Decimal.Value): number {
  return new Decimal(value)
    .times(MONEY_SCALE)
    .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
    .toNumber()
}

export function fromMoneyInt(scaled: number): Decimal {
  return new Decimal(scaled).div(MONEY_SCALE)
}

export function formatMoney(scaled: number, decimals = 2): string {
  return fromMoneyInt(scaled).toFixed(decimals, Decimal.ROUND_HALF_UP)
}
```

### ب) نقطة دخول الترحيل `postHardenedJournalEntry` (`src/main/modules/accounting/accCore.ts:230-269`)
```ts
export function postHardenedJournalEntry(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  input: {
    journalType: 'manual' | 'system' | 'opening' | 'closing' | 'reversal' | 'adjustment'
    entryDate: string
    description: string
    referenceType: string
    referenceId: string
    attachmentPath?: string
    reversedEntryId?: number | null
    lines: Array<{ accountCode: string; debitInt: number; creditInt: number; department?: string | null }>
  }
): { entryId: number; entryNumber: string } {
  requireAccountingRole(actorRole)
  const { fiscalYear, periodId } = assertPeriodOpenForDate(sqlite, input.entryDate)
  const entryNumber = nextFiscalJournalNumber(sqlite, fiscalYear)

  const entryId = postBalancedJournalEntry(sqlite, {
    entryNumber,
    description: input.description,
    referenceType: input.referenceType,
    referenceId: input.referenceId,
    lines: input.lines,
    createdAt: input.entryDate
  })
```

### ج) معالج صرف المخزون (`src/main/modules/inventory/service.ts:864-878`)
```ts
      if (ownerType === 'own') {
        const totalValInt = multiplyQtyByMoney(qtyInt, item.avgCostInt)
        if (totalValInt > 0) {
          postBalancedJournalEntry(sqlite, {
            entryNumber: `JE-ISS-${item.id}-${Date.now()}`,
            description: `صرف خامات لأمر إنتاج: ${item.name} (${issueLoc.nameAr})`,
            referenceType: 'stock_movement',
            referenceId: String(input.productionOrderId ?? item.id),
            lines: [
              { accountCode: '1310', debitInt: totalValInt, creditInt: 0, department: issueLoc.department },
              { accountCode: '1300', debitInt: 0, creditInt: totalValInt, department: issueLoc.department }
            ]
          })
        }
      }
```
