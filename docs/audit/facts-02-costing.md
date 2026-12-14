# PART 2 — Costing & Inventory per Department (`docs/audit/facts-02-costing.md`)

## 1. مقارنة التسعير والتكلفة عبر الأقسام الأربعة
| المحور | `sewing` | `silkscreen` | `dtf` | `lc` (Laser / Cutter) |
|---|---|---|---|---|
| **مصدر سعر المادة** | `inventory WAC` (`items.avg_cost_int`) في `sewing/service.ts:185,397,478` و`shopfloor.ts:288` + إدخال يدوي اختياري في `ProfitBreakEvenCard` | `inventory WAC` (`items.avg_cost_int`) إن كان `> 0` وإلا `fallback_price_per_kg_int` أو `inkPricePerKgOverride` اليدوي (`silkscreen/costEngine.ts:573,601,712`) | `inventory WAC` أو `fallback_unit_cost_int` عبر `effectiveUnitCostInt` (`dtf/costEngine.ts:533,555`) | `inventory WAC` أو `fallback_unit_cost_int` في `lc_materials` (`lc/costEngine.ts:211,611`) + `app_settings` |
| **قيم رقمية معبأة مسبقاً في الواجهة** | في `SewingPage.tsx`: لا توجد (تم تفريغها)؛ في `SewingShopFloorPanel.tsx:66-70,83-88,99-104`: `cutMeters='50'`, `cutWaste='1'`, `cutQty='100'`, `qtyGood='20'`, `minutesWorked='120'`, `packQty='25'`, `packWeight='6'`, `deliveredQty='100'` | في `SilkScreenPage.tsx` و`SilkScreenOrdersTab.tsx`: لا توجد؛ في `SilkScreenMasterTabs.tsx:26-34,188-192,273-280,362-365`: `price='320'`, `addPct='5'`, `defPct='3'`, `depMesh='55'`, `pph='100'`, `setupMin='15'`, `machCost='45'`, `frameCost='200'`؛ وفي `SilkScreenShopFloorTab.tsx:50-58`: `goodQty='50'`, `defectQty='2'`, `inkOutG='300'` | في `DtfPage.tsx` و`DtfOrdersTab.tsx`: لا توجد (لم أجد في `DtfMasterTabs`/`DtfShopFloorTab` عبر البحث المحدد؛ أو لم يُعثر عليها في نافذة التسعير) | في `LcPage.tsx` و`LcOrdersTab.tsx`: لا توجد (تم تفريغها) |
| **سلوك غياب سعر الصنف** | `0` (`avg_cost_int` افتراضياً `0` في `items`)؛ `sewing/service.ts:478` | يسقط إلى `fallback_price_per_kg_int` (`silkscreen/costEngine.ts:573,601`)؛ وإن كان سالباً يرمي خطأ في `validateEngineInput` | يسقط إلى `fallback_unit_cost_int` (`dtf/costEngine.ts:555`) | يسقط إلى `fallback_unit_cost_int`؛ ويرمي خطأ إذا نقصت `app_settings` (`lc/costEngine.ts:630`) |
| **التقديري مقابل الفعلي** | حقول منفصلة (`estimated_cost_int`, `actual_cost_int`). الفعلي يُحدّث من صرف المخزون (`service.ts:945`) والقص (`shopfloor.ts:348-357`)؛ وتظهر `null` قبل حدوث أحداث فعلية (`service.ts:855`) | حقول منفصلة (`estimated_cost_int`, `actual_cost_int`) وتُخفى `actualCostInt` إذا لم توجد بيانات فعلية (`orders.ts:354,477`)؛ وتُحدّث من سجل التشغيل واستهلاك الحبر (`orders.ts:742-750`) | حقول منفصلة (`estimated_cost_int`, `actual_cost_int`) وتُحدّث من التوزيع الفعلي للـ Sheet (`orders.ts:577-593`) | حقول منفصلة (`estimated_cost_int`, `actual_cost_int`) وتُحدّث من `lc_shopfloor_logs` |
| **فصل الثابت عن المتغير والربح/التعادل** | نعم عبر `ProfitBreakEvenCard` + `src/shared/pricingMath.ts` (موحد لجميع الأقسام) | نعم في المحرك (`fixedCostInt` vs `variableCostInt` و`breakEvenPiecesAtPrice` في `costEngine.ts` و`SilkScreenPage.tsx:440-459`) + `ProfitBreakEvenCard` | نعم عبر `ProfitBreakEvenCard` + `pricingMath.ts` | نعم عبر `ProfitBreakEvenCard` + `pricingMath.ts` |
| **مخزن خاص + عزل أمانة العميل** | مخزن `SEWING` (`client.ts:435`). أمانة العميل معزولة بـ `owner_type = 'customer'` ومستبعدة من التقييم (`inv-ownership.test.ts`, `sewing-sew2.test.ts`) | مخزن `SILKSCREEN` (`client.ts:436`). `blanks_source = 'customer'` معزولة (`silkscreen-part-b.test.ts`) | مخزن `DTF` (`client.ts:437`). `blanks_source = 'customer'` معزولة (`dtf-part-b.test.ts`) | مخزن `LC` (`client.ts:438`). `material_source = 'customer'` لا يرحّل قيود مخزون ومستبعد من التقييم (`lc-part-b.test.ts`, `lc-part-c.test.ts`) |
| **معادلة الهالك (`Waste`)** | طريقتان عبر `applyWasteMethod` (`sewing/service.ts:46-52`): `additive` (`×(1+w)`) و`gross_yield` (`1/(1-w)`). أما `SewingCostingStrategy` (`strategy.ts:34`) فتستخدم `×(1+w)` | `1/(1-w)` للكمية الإجمالية: `q.div(1 - defectFrac).ceil()` (`silkscreen/costEngine.ts:135`)، و`×(1+w)` لفقد الحبر (`inkLossFactor`, سطر 139) | `1/(1-w)` للفيلم: `1 / (1 - defectFrac)` (`dtf/costEngine.ts:130`)، و`×(1+w)` لفقد الحبر والبودرة (أسطر 142,155) | `1/(1-w)` للكمية الإجمالية: `1 / (1 - defectFrac)` (`lc/costEngine.ts:160,186`) |
| **المطبوعات وعزل الأسعار** | `buildWorkerOrderCardData` (`shopfloor.ts:634-675`) + `printProductionJobCardPdf` (`core.ts:402`). تستخدم **Whitelist DTO** خالية من الأسعار والتكاليف (`sewing-sew2.test.ts`) | `buildSilkTechnicianSheetData` (`silkscreen/orders.ts`) — **Whitelist DTO** خالية من الأسعار (`silkscreen-part-c.test.ts`) | `buildDtfTechnicianSheetData` (`dtf/printSheet.ts:19-55`) — **Whitelist DTO** خالية من الأسعار (`dtf-part-b.test.ts`) | `buildLcTechnicianSheetData` (`lc/printSheet.ts:68`) — **Whitelist DTO** خالية من الأسعار (`lc-part-b.test.ts`) |

---

## 2. مقتطفات دوال التكلفة الأساسية (حد أقصى 60 سطراً لكل قسم)

### أ) الخياطة (`src/main/modules/sewing/strategy.ts:28-80`)
```ts
  calculate(input: SewingCostingInput): CostingResult {
    const qty = new Decimal(input.qty)
    const lines: CostingResult['lines'] = []

    let fabricTotal = new Decimal(0)
    if (input.mode === 'own') {
      const wasteFactor = new Decimal(1).plus(new Decimal(input.wastePct).div(100))
      fabricTotal = new Decimal(input.fabricMetersPerPiece)
        .times(input.fabricCostPerMeter)
        .times(wasteFactor)
        .times(qty)
      lines.push({
        category: 'fabric',
        description: 'تكلفة القماش شاملة الهالك',
        estimatedInt: fabricTotal
          .times(MONEY_SCALE)
          .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
          .toNumber()
      })
    }

    const accessoriesTotal = new Decimal(input.accessoriesPerPiece).times(qty)
    lines.push({
      category: 'accessories',
      description: input.mode === 'own' ? 'إكسسوارات وخيوط وتغليف' : 'خيوط وتغليف (CMT)',
      estimatedInt: accessoriesTotal
        .times(MONEY_SCALE)
        .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
        .toNumber()
    })

    const laborTotal = new Decimal(input.sewingLaborPerPiece).times(qty)
    lines.push({
      category: 'labor',
      description: 'مصنعية الخياطة والتشطيب',
      estimatedInt: laborTotal
        .times(MONEY_SCALE)
        .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
        .toNumber()
    })

    const overheadTotal = new Decimal(input.overheadPerPiece).times(qty)
    lines.push({
      category: 'overhead',
      description: 'مصاريف تشغيل وكهرباء',
      estimatedInt: overheadTotal
        .times(MONEY_SCALE)
        .toDecimalPlaces(0, Decimal.ROUND_HALF_UP)
        .toNumber()
    })
```

### ب) السلك سكرين (`src/main/modules/silkscreen/costEngine.ts:127-185`)
```ts
export function calculateSingleSilkScreenJob(
  input: SilkScreenEngineInput
): Omit<SilkScreenEngineOutput, 'costCurve'> {
  validateEngineInput(input)

  const q = new Decimal(input.goodQty)
  const defectFrac = new Decimal(input.defectRatePct).div(100)
  const grossQty = q.div(new Decimal(1).minus(defectFrac)).ceil().toNumber()
  const g = new Decimal(grossQty)
  const spoiledQty = grossQty - input.goodQty

  const inkLossFactor = new Decimal(1).plus(new Decimal(input.inkLossPct).div(100))
  const screenCount = input.colors.length

  let inkTotalEgp = new Decimal(0)
  let totalInkGrams = new Decimal(0)
  let hasSpecialInk = false

  for (const color of input.colors) {
    if (color.isSpecialInk) hasSpecialInk = true
    const covFrac = new Decimal(color.coveragePct).div(100)
    const variableGrams = g
      .times(color.areaCm2)
      .times(covFrac)
      .times(color.depositGramsPerCm2)
      .times(inkLossFactor)
    const colorGrams = variableGrams.plus(input.fixedInkPerScreenG)
    totalInkGrams = totalInkGrams.plus(colorGrams)

    const additiveFactor = new Decimal(1).plus(new Decimal(color.additivePct).div(100))
    const colorKg = gramsToKg(colorGrams)
    const colorCost = colorKg.times(color.inkPricePerKg).times(additiveFactor)
    inkTotalEgp = inkTotalEgp.plus(colorCost)
  }
```

### ج) DTF (`src/main/modules/dtf/costEngine.ts:115-173`)
```ts
export function calculateDtfCost(input: DtfEngineInput): DtfEngineOutput {
  validateDtfInput(input)

  const nesting = packDtfGangSheet({
    designs: input.designs,
    rollWidthCm: input.rollWidthCm,
    sideMarginCm: input.sideMarginCm,
    topBottomMarginCm: input.topBottomMarginCm,
    gapCm: input.gapCm,
    maxSheetLengthM: input.maxSheetLengthM
  })

  const totalTransfers = input.designs.reduce((acc, d) => acc + d.qty, 0)
  const netFilmLengthM = nesting.totalFilmLengthM
  const defectFrac = new Decimal(input.defectRatePct).div(100)
  const grossFactor = new Decimal(1).div(new Decimal(1).minus(defectFrac))

  const grossFilmLengthMDec = new Decimal(netFilmLengthM).times(grossFactor)
  const grossFilmLengthM = grossFilmLengthMDec.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber()
  const filmCostEgp = grossFilmLengthMDec.times(input.filmPricePerM)

  const netPrintedAreaM2 = new Decimal(nesting.totalPrintedDesignAreaM2)
  const grossPrintedAreaM2 = netPrintedAreaM2.times(grossFactor)
  const inkLossFactor = new Decimal(1).plus(new Decimal(input.inkLossPct).div(100))

  const cmykMl = grossPrintedAreaM2.times(input.cmykMlPerM2).times(inkLossFactor)
  const whiteCov = input.whiteInkEnabled ? new Decimal(input.whiteCoveragePct).div(100) : new Decimal(0)
  const whiteMl = grossPrintedAreaM2.times(whiteCov).times(input.whiteMlPerM2).times(inkLossFactor)
  const inkCostEgp = cmykMl
    .times(input.cmykPricePerMl)
    .plus(whiteMl.times(input.whitePricePerMl))
```

### د) القص والنقش بالليزر (`src/main/modules/lc/costEngine.ts:156-215`)
```ts
export function calculateLcCost(input: LcEngineInput): LcEngineOutput {
  validateLcInput(input)

  const defectFrac = new Decimal(input.defectRatePct).div(100)
  const grossFactor = new Decimal(1).div(new Decimal(1).minus(defectFrac))
  const laborPerMin = perHourToPerMinute(input.laborRatePerHour)
  ...
  for (const ln of input.lines) {
    if (ln.thicknessMm >= input.thickMaterialThresholdMm) hasThickMaterial = true
    const lineNetQty = ln.designs.reduce((acc, d) => acc + d.qty, 0)
    const lineGrossQty = new Decimal(lineNetQty).times(grossFactor).ceil().toNumber()
    netQty += lineNetQty
    grossQty += lineGrossQty

    const scaleRatio = lineNetQty > 0 ? lineGrossQty / lineNetQty : 1
    const scaledDesigns = ln.designs.map((d) => ({
      ...d,
      qty: Math.max(1, Math.ceil(d.qty * scaleRatio))
    }))
    allDesignsForNest.push(...scaledDesigns)

    const nest = packLcMaterial({
      designs: scaledDesigns,
      formatType: ln.materialFormat,
      stockWidthMm: ln.stockWidthMm,
      stockLengthMm: ln.stockLengthMm,
      kerfMm: ln.kerfMm,
      marginMm: 5,
      minRemnantCm2: input.minRemnantCm2
    })
```

---

## 3. قدرات المخزون (`Inventory`)
| الميزة | الحالة | الدليل (`file:line`) |
|---|---|---|
| تحويل الوحدات (`units conversion`) | `exists` | جدول `inv_item_units` (`schema.ts:1613`)، `inv2.ts:69` |
| المتغيرات (`variants`) | `exists` | `generateItemVariants` (`inv2.ts:227`) |
| اللوتات والرولات (`lots / rolls`) | `exists` | `inv_lots` (`schema.ts:1623`)، `fabric_rolls` (`schema.ts:186`)، `issueFromLotsFefo` (`inv2.ts:319`) |
| الحجز (`reservation`) | `exists` | `inv_reservations` (`schema.ts:1700`)، `reserveOrderMaterials` (`inv2.ts:801`)، `releaseOrderReservations` (`inv2.ts:855`) |
| الفحص والحجر الصحي (`inspection / quarantine`) | `exists` | `createAndInspectReceipt` (`inv2.ts:456`)، `rejected_qty_int` (`inv2.ts:510`)، `quarantine_rejected` (`inv2Reports.ts:131`) |
| التكلفة المحملة (`landed cost`) | `exists` | `allocateLandedCost` (`inv2.ts:395,482`) |
| جلسات الجرد (`count sessions`) | `exists` | `createCountSession`, `recordCountEntry`, `approveCountSession` (`inv2PartB.ts:79,200,227`) |
| الرفوف والمواقع (`bins`) | `exists` | `inv_bins` (`schema.ts:1732`)، `listInvBins`, `saveInvBin`, `transferBetweenBins` (`inv2PartB.ts:15,39,61`) |
| كارت الصنف (`stock card`) | `exists` | `getStockCard` (`inv2Reports.ts:14`) |
| مقترحات إعادة الطلب (`reorder suggestions`) | `exists` | `getReorderSuggestions` (`inv2.ts:902`) |
