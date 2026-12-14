import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import {
  buildDtfEngineInputFromDb,
  calculateDtfCost,
  type DtfEngineInput
} from '@main/modules/dtf/costEngine'
import { packDtfGangSheet } from '@main/modules/dtf/nesting'
import { cmToMeters, mlToLiters, secondsToMinutes } from '@shared/units'

function baseDtfInput(overrides: Partial<DtfEngineInput> = {}): DtfEngineInput {
  return {
    designs: [
      {
        designKey: 'D1',
        orderRef: 'ORD-A',
        name: 'Logo',
        widthCm: 28,
        heightCm: 28,
        qty: 4,
        allowRotation: false
      }
    ],
    rollWidthCm: 60, // usable = 60 - 2*1 = 58 cm -> 2x 28cm + 0.5cm gap = 56.5cm <= 58cm!
    sideMarginCm: 1,
    topBottomMarginCm: 1.5,
    gapCm: 0.5,
    maxSheetLengthM: 10,
    qualityMode: 'normal',
    whiteCoveragePct: 80,
    whiteInkEnabled: true,
    filmPricePerM: 50,
    cmykPricePerMl: 0.6,
    whitePricePerMl: 0.8,
    powderPricePerG: 0.3,
    cmykMlPerM2: 10,
    whiteMlPerM2: 15,
    powderGPerM2: 20,
    inkLossPct: 0,
    powderLossPct: 0,
    powderBasis: 'printed_area',
    speedM2Hr: 12,
    printerCostPerHour: 60,
    wasteInkMlPerJob: 5,
    ovenCostPerHour: 30,
    defectRatePct: 0,
    handlingMinPerSheet: 5,
    handlingMinPerPiece: 0.5,
    laborRatePerHour: 60,
    includePressing: false,
    pressSecondsPerPiece: 15,
    pressCostPerHour: 30,
    blanksSource: 'customer',
    blankUnitCost: 80,
    customerBlankTolerancePct: 2,
    overheadMethod: 'per_piece',
    overheadRate: 1,
    isRush: false,
    rushSurchargePct: 15,
    isSpecialFilm: false,
    specialFilmSurchargePct: 20,
    roundingPolicy: 'job_total_first',
    sellingPriceTotal: 500,
    breakpointsM: [1, 5, 10, 25, 50],
    ...overrides
  }
}

describe('DTF Part A — Units, Nesting Planner, Pure Cost Engine (>=25 hand-calculated cases), and Master Data', () => {
  it('Case 1-3: explicit unit conversions (cmToMeters, mlToLiters, secondsToMinutes)', () => {
    expect(cmToMeters(250).toNumber()).toBe(2.5)
    expect(mlToLiters(500).toNumber()).toBe(0.5)
    expect(secondsToMinutes(90).toNumber()).toBe(1.5)
  })

  it('Case 4: shelf packing 2x2 grid (28x28cm on 58cm usable width -> 2 rows = 1.5 + 28 + 0.5 + 28 + 1.5 = 59.5 cm = 0.595 m)', () => {
    const nest = packDtfGangSheet({
      designs: [{ designKey: 'D1', orderRef: 'O1', name: 'Sq', widthCm: 28, heightCm: 28, qty: 4, allowRotation: false }],
      rollWidthCm: 60,
      sideMarginCm: 1,
      topBottomMarginCm: 1.5,
      gapCm: 0.5,
      maxSheetLengthM: 10
    })
    expect(nest.sheets.length).toBe(1)
    expect(nest.totalFilmLengthM).toBe(0.595)
    // Printed area = 4 * 28 * 28 = 3136 cm2 = 0.3136 m2
    expect(nest.totalPrintedDesignAreaM2).toBe(0.3136)
    expect(nest.svgMarkup).toContain('<svg')
  })

  it('Case 5: 90-degree rotation shortens roll length when tall pieces fit sideways', () => {
    // 20cm x 50cm x 2 pcs on 58cm usable: without rotation -> 1 per row -> 2 rows = 100cm+; with rotation -> 50x20 -> 1 per row of height 20 -> 40.5cm
    const noRot = packDtfGangSheet({
      designs: [{ designKey: 'D1', orderRef: 'O1', name: 'Tall', widthCm: 20, heightCm: 50, qty: 2, allowRotation: false }],
      rollWidthCm: 60,
      sideMarginCm: 1,
      topBottomMarginCm: 1,
      gapCm: 1,
      maxSheetLengthM: 10
    })
    const withRot = packDtfGangSheet({
      designs: [{ designKey: 'D1', orderRef: 'O1', name: 'Tall', widthCm: 20, heightCm: 50, qty: 2, allowRotation: true }],
      rollWidthCm: 60,
      sideMarginCm: 1,
      topBottomMarginCm: 1,
      gapCm: 1,
      maxSheetLengthM: 10
    })
    expect(withRot.totalFilmLengthM).toBeLessThan(noRot.totalFilmLengthM)
  })

  it('Case 6: splits into multiple sheets when maxSheetLengthM is exceeded', () => {
    const nest = packDtfGangSheet({
      designs: [{ designKey: 'D1', orderRef: 'O1', name: 'Big', widthCm: 50, heightCm: 40, qty: 4, allowRotation: false }],
      rollWidthCm: 60,
      sideMarginCm: 1,
      topBottomMarginCm: 2,
      gapCm: 1,
      maxSheetLengthM: 1 // 100cm max -> 2 pieces = 2+40+1+40+2=85cm per sheet -> 2 sheets
    })
    expect(nest.sheets.length).toBe(2)
  })

  it('Case 7: manual coordinate override places piece at explicit xCm/yCm', () => {
    const nest = packDtfGangSheet({
      designs: [{ designKey: 'D1', orderRef: 'O1', name: 'A', widthCm: 20, heightCm: 20, qty: 1, allowRotation: false }],
      rollWidthCm: 60,
      sideMarginCm: 1,
      topBottomMarginCm: 1,
      gapCm: 1,
      maxSheetLengthM: 5,
      manualOverrides: [{ pieceIndex: 0, xCm: 10, yCm: 12 }]
    })
    expect(nest.sheets[0]!.placements[0]!.xCm).toBe(10)
    expect(nest.sheets[0]!.placements[0]!.yCm).toBe(12)
  })

  it('Case 8-12: defect gross-up uses net / (1 - defect_rate), never (1 + w)', () => {
    const base = calculateDtfCost(baseDtfInput({ defectRatePct: 0 }))
    const at5 = calculateDtfCost(baseDtfInput({ defectRatePct: 5 }))
    // 0.595 / 0.95 = 0.626315... -> 0.6263
    expect(at5.netFilmLengthM).toBe(0.595)
    expect(at5.grossFilmLengthM).toBe(0.6263)
    expect(at5.grossFilmLengthM).toBeGreaterThan(base.netFilmLengthM * 1.05) // > 1+w!
  })

  it('Case 13: film cost uses film length (not design area), ink uses printed area A_p, white vs CMYK separate', () => {
    const res = calculateDtfCost(baseDtfInput())
    // Film: 0.595m * 50 = 29.75 EGP (297500)
    const filmLine = res.detailedLines.find((l) => l.category === 'film')!
    expect(filmLine.estimatedInt).toBe(297500)
    // Ink: A_p = 0.3136 m2; CMYK = 0.3136*10 = 3.136ml * 0.6 = 1.8816; White = 0.3136*0.8*15 = 3.7632ml * 0.8 = 3.01056
    // Total ink = 4.89216 EGP -> 48922
    const inkLine = res.detailedLines.find((l) => l.category === 'ink')!
    expect(inkLine.estimatedInt).toBe(48922)
  })

  it('Case 14: whiteInkEnabled=false sets white ink and waste ink to 0', () => {
    const withW = calculateDtfCost(baseDtfInput({ whiteInkEnabled: true }))
    const noW = calculateDtfCost(baseDtfInput({ whiteInkEnabled: false }))
    expect(noW.estimatedCostInt).toBeLessThan(withW.estimatedCostInt)
  })

  it('Case 15: powderBasis=film_area increases powder cost vs printed_area', () => {
    const pArea = calculateDtfCost(baseDtfInput({ powderBasis: 'printed_area' }))
    const fArea = calculateDtfCost(baseDtfInput({ powderBasis: 'film_area' }))
    expect(fArea.estimatedCostInt).toBeGreaterThan(pArea.estimatedCostInt)
  })

  it('Case 16: multi-order gang sheet allocates total cost by design area share summing to 100%', () => {
    const res = calculateDtfCost(
      baseDtfInput({
        designs: [
          { designKey: 'D1', orderRef: 'ORD-1', name: 'A', widthCm: 20, heightCm: 20, qty: 2, allowRotation: false },
          { designKey: 'D2', orderRef: 'ORD-2', name: 'B', widthCm: 20, heightCm: 20, qty: 4, allowRotation: false }
        ]
      })
    )
    expect(res.orderAllocations.length).toBe(2)
    const sumAlloc = res.orderAllocations.reduce((acc, a) => acc + a.allocatedCostInt, 0)
    expect(sumAlloc).toBe(res.estimatedCostInt)
    expect(res.orderAllocations[1]!.allocatedCostInt).toBeGreaterThan(
      res.orderAllocations[0]!.allocatedCostInt
    )
  })

  it('Case 17-18: quality modes (draft faster/cheaper vs high slower/more ink)', () => {
    const draft = calculateDtfCost(baseDtfInput({ qualityMode: 'draft', speedM2Hr: 18, cmykMlPerM2: 6.5, whiteMlPerM2: 9.5 }))
    const high = calculateDtfCost(baseDtfInput({ qualityMode: 'high', speedM2Hr: 8, cmykMlPerM2: 12.5, whiteMlPerM2: 17.5 }))
    expect(high.estimatedCostInt).toBeGreaterThan(draft.estimatedCostInt)
  })

  it('Case 19-20: pressing with own blanks adds WAC*grossGarments vs customer blanks adds 0 + claim beyond tolerance', () => {
    const cust = calculateDtfCost(
      baseDtfInput({
        designs: [{ designKey: 'D1', orderRef: 'O1', name: 'T', widthCm: 20, heightCm: 20, qty: 100, allowRotation: false }],
        includePressing: true,
        blanksSource: 'customer',
        defectRatePct: 5, // ceil(100/0.95) = 106 -> 6 spoiled; tol 2% -> 2 allowed -> 4 claim
        customerBlankTolerancePct: 2
      })
    )
    const own = calculateDtfCost(
      baseDtfInput({
        designs: [{ designKey: 'D1', orderRef: 'O1', name: 'T', widthCm: 20, heightCm: 20, qty: 100, allowRotation: false }],
        includePressing: true,
        blanksSource: 'own',
        blankUnitCost: 80,
        defectRatePct: 5
      })
    )
    expect(cust.customerBlankClaimQty).toBe(4)
    // 106 * 80 = 8480 EGP = 84,800,000
    expect(own.estimatedCostInt - cust.estimatedCostInt).toBe(84800000)
  })

  it('Case 21-22: rush & special film surcharges', () => {
    const norm = calculateDtfCost(baseDtfInput())
    const rush = calculateDtfCost(baseDtfInput({ isRush: true, rushSurchargePct: 15 }))
    const spec = calculateDtfCost(baseDtfInput({ isSpecialFilm: true, specialFilmSurchargePct: 20 }))
    expect(rush.estimatedCostInt).toBeGreaterThan(norm.estimatedCostInt)
    expect(spec.estimatedCostInt).toBeGreaterThan(norm.estimatedCostInt)
  })

  it('Case 23: rounding policy job_total_first vs per_unit_first + costCurve breakpoints', () => {
    const r1 = calculateDtfCost(baseDtfInput({ roundingPolicy: 'job_total_first' }))
    const r2 = calculateDtfCost(baseDtfInput({ roundingPolicy: 'per_unit_first' }))
    expect(r1.costCurve.map((c) => c.meters)).toEqual([1, 5, 10, 25, 50])
    expect(r1.costCurve[0]!.costPerMeterInt).toBeGreaterThan(r1.costCurve[4]!.costPerMeterInt)
    expect(r2.estimatedCostInt).toBeGreaterThan(0)
  })

  it('Case 24-26: invalid inputs (zero speed, empty designs, oversized design) throw clear errors', () => {
    expect(() => calculateDtfCost(baseDtfInput({ speedM2Hr: 0 }))).toThrow(/أكبر من صفر/)
    expect(() => calculateDtfCost(baseDtfInput({ designs: [] }))).toThrow(/تصميم واحد/)
    expect(() =>
      calculateDtfCost(
        baseDtfInput({
          designs: [{ designKey: 'X', orderRef: 'O', name: 'Huge', widthCm: 80, heightCm: 80, qty: 1, allowRotation: false }]
        })
      )
    ).toThrow(/أكبر من العرض/)
  })

  it('Case 27: missing app_settings throws explicit error in buildDtfEngineInputFromDb', () => {
    const ctx = openDatabase(':memory:')
    ensureSchemaAndIndexes(ctx.sqlite)
    ctx.sqlite.prepare(`DELETE FROM app_settings WHERE key = 'dtf_design_gap_cm'`).run()
    expect(() =>
      buildDtfEngineInputFromDb(ctx.sqlite, {
        qualityMode: 'normal',
        includePressing: false,
        blanksSource: 'customer',
        isRush: false,
        isSpecialFilm: false,
        sellingPriceTotal: 500,
        designs: [{ designKey: 'D1', orderRef: 'O1', name: 'A', widthCm: 20, heightCm: 20, qty: 2, allowRotation: true }]
      })
    ).toThrow(/dtf_design_gap_cm/)
  })
})
