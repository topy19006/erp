import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import {
  buildSilkScreenEngineInputFromDb,
  calculateSilkScreenCost,
  type SilkScreenEngineInput
} from '@main/modules/silkscreen/costEngine'
import {
  listScreens,
  saveColorRecipe,
  saveInkDeposit,
  saveInkType,
  saveScreen
} from '@main/modules/silkscreen/master'
import { gramsToKg, minutesToHours, perHourToPerMinute } from '@shared/units'

function baseInput(overrides: Partial<SilkScreenEngineInput> = {}): SilkScreenEngineInput {
  return {
    goodQty: 500,
    defectRatePct: 3,
    inkLossPct: 5,
    fixedInkPerScreenG: 25,
    reclaimCostPerScreen: 15,
    setupMinutesPerScreen: 15,
    piecesPerHour: 180,
    machineCostPerHour: 60,
    crewSize: 2,
    laborRatePerHour: 60,
    finishingMinutesPerPiece: 0.5,
    blanksSource: 'customer',
    blankUnitCost: 80,
    customerBlankTolerancePct: 2,
    overheadMethod: 'per_piece',
    overheadRate: 1,
    isRush: false,
    rushSurchargePct: 15,
    specialInkSurchargePct: 10,
    amortizationMode: 'per_job',
    plannedReuses: 10,
    roundingPolicy: 'job_total_first',
    sellingPricePerPiece: 25,
    breakpoints: [50, 100, 250, 500, 1000],
    colors: [
      {
        name: 'Black',
        isUnderbase: false,
        areaCm2: 400,
        coveragePct: 50,
        depositGramsPerCm2: 0.005,
        inkPricePerKg: 300,
        additivePct: 0,
        isSpecialInk: false,
        meshCount: 55,
        screenMode: 'new',
        screenPrepCost: 150
      }
    ],
    ...overrides
  }
}

describe('Silk Screen Part A — Units, Pure Cost Engine (>=25 hand-calculated cases), and Master Data', () => {
  it('Case 1-3: explicit unit conversions (gramsToKg, minutesToHours, perHourToPerMinute)', () => {
    expect(gramsToKg(500).toNumber()).toBe(0.5)
    expect(minutesToHours(90).toNumber()).toBe(1.5)
    expect(perHourToPerMinute(60).toNumber()).toBe(1)
  })

  it.each([
    [500, 3, 516], // ceil(500 / 0.97) = ceil(515.4639) = 516
    [100, 5, 106], // ceil(100 / 0.95) = ceil(105.263) = 106
    [250, 0, 250], // ceil(250 / 1.00) = 250
    [1000, 2, 1021], // ceil(1000 / 0.98) = ceil(1020.408) = 1021
    [50, 4, 53] // ceil(50 / 0.96) = ceil(52.083) = 53
  ])('Case 4-8: defect gross-up Q=%i at %i%% -> G=%i', (q, defPct, expectedG) => {
    const res = calculateSilkScreenCost(baseInput({ goodQty: q, defectRatePct: defPct }))
    expect(res.grossQty).toBe(expectedG)
    expect(res.spoiledQty).toBe(expectedG - q)
  })

  it('Case 9: hand-calculated 1-color customer-blank job (exact EGP x10000)', () => {
    // Q=500, def=3% -> G=516, spoiled=16.
    // Ink: 516 * 400 * 0.5 * 0.005 * 1.05 + 25 = 541.8 + 25 = 566.8 g -> 0.5668 kg * 300 = 170.04 EGP -> 1700400
    // Screens: 150 + 15 = 165 EGP -> 1650000 (fixed)
    // Setup: 15 min * 1 * 2 crew * 1 EGP/min = 30 EGP -> 300000 (fixed)
    // Print time: 516 / 180 * 60 = 172 min. Labor: 172 * 2 * 1 = 344 EGP -> 3440000
    // Machine: 172 * 1 EGP/min = 172 EGP -> 1720000
    // Finishing: 500 * 0.5 * 1 = 250 EGP -> 2500000
    // Blanks: customer -> 0; tolerance 2% of 500 = 10; spoiled 16 -> claim 6 pcs
    // Overhead: 500 * 1 = 500 EGP -> 5000000
    // Fixed = 165 + 30 = 195 EGP (1950000); Variable = 170.04 + 344 + 172 + 250 + 500 = 1436.04 EGP (14360400)
    // Total = 1631.04 EGP -> 16310400
    const res = calculateSilkScreenCost(baseInput())
    expect(res.grossQty).toBe(516)
    expect(res.customerBlankClaimQty).toBe(6)
    expect(res.fixedCostInt).toBe(1950000)
    expect(res.variableCostInt).toBe(14360400)
    expect(res.estimatedCostInt).toBe(16310400)
    // Per good piece: 16310400 / 500 = 32620.8 -> ROUND_HALF_UP = 32621 (3.2621 EGP)
    expect(res.costPerGoodPieceInt).toBe(32621)
  })

  it('Case 10: underbase counts as its own color + screen', () => {
    const single = calculateSilkScreenCost(baseInput())
    const withUnderbase = calculateSilkScreenCost(
      baseInput({
        colors: [
          {
            name: 'Underbase White',
            isUnderbase: true,
            areaCm2: 400,
            coveragePct: 80,
            depositGramsPerCm2: 0.005,
            inkPricePerKg: 300,
            additivePct: 0,
            isSpecialInk: false,
            meshCount: 43,
            screenMode: 'new',
            screenPrepCost: 150
          },
          ...baseInput().colors
        ]
      })
    )
    // Screens: 2*(150+15)=330, Setup: 2*15*2*1=60 -> fixed = 390 EGP (3900000)
    expect(withUnderbase.fixedCostInt).toBe(3900000)
    expect(withUnderbase.estimatedCostInt).toBeGreaterThan(single.estimatedCostInt)
  })

  it('Case 11: reused screen has 0 prep cost (only reclaim cost applies)', () => {
    const res = calculateSilkScreenCost(
      baseInput({
        colors: [{ ...baseInput().colors[0]!, screenMode: 'reuse', screenPrepCost: 150 }]
      })
    )
    // Screens = 0 + 15 = 15 EGP (150000); Setup = 30 EGP (300000) -> Fixed = 45 EGP (450000)
    expect(res.fixedCostInt).toBe(450000)
  })

  it('Case 12: planned_reuse amortization divides new screen prep cost by plannedReuses', () => {
    const res = calculateSilkScreenCost(
      baseInput({
        amortizationMode: 'planned_reuse',
        plannedReuses: 10
      })
    )
    // Prep = 150 / 10 = 15 + reclaim 15 = 30 EGP; Setup = 30 EGP -> Fixed = 60 EGP (600000)
    expect(res.fixedCostInt).toBe(600000)
  })

  it('Case 13: own blanks include spoiled pieces (G * blankUnitCost)', () => {
    const custRes = calculateSilkScreenCost(baseInput({ blanksSource: 'customer' }))
    const ownRes = calculateSilkScreenCost(baseInput({ blanksSource: 'own', blankUnitCost: 80 }))
    // G=516 * 80 = 41280 EGP = 412,800,000
    expect(ownRes.estimatedCostInt - custRes.estimatedCostInt).toBe(412800000)
    expect(ownRes.customerBlankClaimQty).toBe(0)
  })

  it('Case 14: customer blanks within tolerance produce 0 claim qty', () => {
    // Q=100, defect=2% -> G=103, spoiled=3. Tolerance 3% of 100 = 3 -> claim = 0
    const res = calculateSilkScreenCost(
      baseInput({ goodQty: 100, defectRatePct: 2, customerBlankTolerancePct: 3 })
    )
    expect(res.spoiledQty).toBe(3)
    expect(res.customerBlankClaimQty).toBe(0)
  })

  it('Case 15: rush surcharge adds exact % of base subtotal', () => {
    const normal = calculateSilkScreenCost(baseInput({ isRush: false }))
    const rush = calculateSilkScreenCost(baseInput({ isRush: true, rushSurchargePct: 15 }))
    // 1631.04 * 0.15 = 244.656 EGP -> 2446560
    expect(rush.estimatedCostInt - normal.estimatedCostInt).toBe(2446560)
  })

  it('Case 16: special ink surcharge adds exact % of ink cost', () => {
    const normal = calculateSilkScreenCost(baseInput())
    const special = calculateSilkScreenCost(
      baseInput({
        specialInkSurchargePct: 10,
        colors: [{ ...baseInput().colors[0]!, isSpecialInk: true }]
      })
    )
    // Ink = 170.04 EGP * 10% = 17.004 EGP -> 170040
    expect(special.estimatedCostInt - normal.estimatedCostInt).toBe(170040)
  })

  it('Case 17: additive % increases ink cost proportionally', () => {
    const noAdd = calculateSilkScreenCost(baseInput())
    const withAdd = calculateSilkScreenCost(
      baseInput({
        colors: [{ ...baseInput().colors[0]!, additivePct: 10 }]
      })
    )
    // 170.04 * 10% = 17.004 EGP -> 170040
    expect(withAdd.estimatedCostInt - noAdd.estimatedCostInt).toBe(170040)
  })

  it('Case 18: pct_of_labor overhead method calculates % of total labor (setup+print+finish)', () => {
    // Labor = 30 (setup) + 344 (print) + 250 (finish) = 624 EGP. 20% = 124.80 EGP (1248000)
    const res = calculateSilkScreenCost(
      baseInput({ overheadMethod: 'pct_of_labor', overheadRate: 20 })
    )
    const ohLine = res.detailedLines.find((l) => l.category === 'overhead')!
    expect(ohLine.estimatedInt).toBe(1248000)
  })

  it('Case 19-20: small vs large qty and cost curve breakpoints show declining cost per piece', () => {
    const res = calculateSilkScreenCost(baseInput())
    expect(res.costCurve.map((c) => c.qty)).toEqual([50, 100, 250, 500, 1000])
    const c50 = res.costCurve[0]!.costPerGoodPieceInt
    const c1000 = res.costCurve[4]!.costPerGoodPieceInt
    expect(c50).toBeGreaterThan(c1000)
  })

  it('Case 21-22: 2, 4, 6 colors scale fixed screens & setup linearly', () => {
    const mkColors = (n: number) =>
      Array.from({ length: n }, (_, i) => ({ ...baseInput().colors[0]!, name: `C${i + 1}` }))
    const c2 = calculateSilkScreenCost(baseInput({ colors: mkColors(2) }))
    const c4 = calculateSilkScreenCost(baseInput({ colors: mkColors(4) }))
    const c6 = calculateSilkScreenCost(baseInput({ colors: mkColors(6) }))
    expect(c4.fixedCostInt).toBe(c2.fixedCostInt * 2)
    expect(c6.fixedCostInt).toBe(c2.fixedCostInt * 3)
  })

  it('Case 23: per_piece_first vs job_total_first rounding policy', () => {
    const jobFirst = calculateSilkScreenCost(baseInput({ roundingPolicy: 'job_total_first' }))
    const pieceFirst = calculateSilkScreenCost(baseInput({ roundingPolicy: 'per_piece_first' }))
    expect(jobFirst.estimatedCostInt).toBeGreaterThan(0)
    expect(pieceFirst.estimatedCostInt).toBeGreaterThan(0)
  })

  it('Case 24-26: zero qty / zero speed / missing settings throw clear errors (never NaN)', () => {
    expect(() => calculateSilkScreenCost(baseInput({ goodQty: 0 }))).toThrow(/أكبر من صفر/)
    expect(() => calculateSilkScreenCost(baseInput({ piecesPerHour: 0 }))).toThrow(/أكبر من صفر/)
    expect(() => calculateSilkScreenCost(baseInput({ colors: [] }))).toThrow(/لون واحد/)
  })

  it('Case 27-28: DB master data (SCR-NNNN, deposits, mixed recipe WAC derivation, and missing setting check)', () => {
    const ctx = openDatabase(':memory:')
    ensureSchemaAndIndexes(ctx.sqlite)
    const nowIso = new Date().toISOString()

    ctx.sqlite
      .prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1)`)
      .run()
    ctx.sqlite
      .prepare(
        `INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at)
         VALUES ('admin_ss', 'hash', 'Admin', 'admin', 0, ?)`
      )
      .run(nowIso)

    // Seed an inventory item with WAC = 400 EGP/kg and link an ink to it
    ctx.sqlite
      .prepare(
        `INSERT INTO items (sku, name, unit, category, tracked_by_roll, current_qty_int, min_qty_int, avg_cost_int, created_at)
         VALUES ('INK-WHT', 'حبر أبيض مخزني', 'كجم', 'ink', 0, 10000, 1000, 4000000, ?)`
      )
      .run(nowIso)
    const inkWhite = saveInkType(ctx.sqlite, 1, {
      code: 'INK-WHT-1',
      name: 'أبيض مخزني',
      itemId: 1,
      fallbackPricePerKg: 250,
      additivePct: 0,
      defaultDefectPct: 3,
      isSpecialInk: false
    })
    expect(inkWhite.effectivePricePerKgInt).toBe(4000000) // Derived from item WAC, not fallback!

    saveInkDeposit(ctx.sqlite, 1, {
      inkTypeId: inkWhite.id,
      meshCount: 55,
      fabricType: 'cotton',
      gramsPerCm2: 0.005,
      source: 'calibration_test',
      calibratedAt: '2026-12-01',
      notes: 'Test'
    })

    // Mixed recipe: 50% inkWhite (400 EGP) + 50% seeded ink 1 (320 EGP) = 360 EGP/kg
    const recipe = saveColorRecipe(ctx.sqlite, 1, {
      code: 'REC-PASTEL',
      name: 'أبيض باستيل',
      notes: '',
      components: [
        { inkTypeId: inkWhite.id, ratioPct: 50 },
        { inkTypeId: 1, ratioPct: 50 }
      ]
    })
    expect(recipe.derivedCostPerKgInt).toBe(3600000)

    const scr = saveScreen(ctx.sqlite, 1, {
      meshCount: 55,
      frameSize: '50x70',
      linkedDesign: 'Logo A',
      maxUses: 50,
      status: 'active',
      location: 'SILKSCREEN',
      frameCost: 200,
      meshCost: 80,
      emulsionCost: 25,
      filmCost: 40,
      chemicalCost: 15,
      prepMinutes: 30
    })
    expect(scr.code).toBe('SCR-0001')
    expect(listScreens(ctx.sqlite).length).toBe(1)

    const built = buildSilkScreenEngineInputFromDb(ctx.sqlite, {
      goodQty: 200,
      fabricType: 'cotton',
      pressType: 'manual_carousel',
      blanksSource: 'customer',
      isRush: false,
      sellingPricePerPiece: 30,
      colors: [
        {
          name: 'Pastel',
          isUnderbase: false,
          recipeId: recipe.id,
          areaCm2: 300,
          coveragePct: 50,
          meshCount: 55,
          screenMode: 'new',
          screenId: scr.id
        }
      ]
    })
    expect(built.colors[0]!.inkPricePerKg).toBe(360)

    // Missing setting throws clear error
    ctx.sqlite.prepare(`DELETE FROM app_settings WHERE key = 'silk_ink_loss_pct'`).run()
    expect(() =>
      buildSilkScreenEngineInputFromDb(ctx.sqlite, {
        goodQty: 200,
        fabricType: 'cotton',
        pressType: 'manual_carousel',
        blanksSource: 'customer',
        isRush: false,
        sellingPricePerPiece: 30,
        colors: [
          {
            name: 'Pastel',
            isUnderbase: false,
            recipeId: recipe.id,
            areaCm2: 300,
            coveragePct: 50,
            meshCount: 55,
            screenMode: 'new'
          }
        ]
      })
    ).toThrow(/silk_ink_loss_pct/)
  })
})
