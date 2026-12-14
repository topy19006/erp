import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import {
  buildLcEngineInputFromDb,
  calculateLcCost,
  type LcEngineInput
} from '@main/modules/lc/costEngine'
import { addLcRemnant, checkMaterialMachineCompatibility } from '@main/modules/lc/master'
import { packLcMaterial } from '@main/modules/lc/nesting'
import { mm2ToCm2, mm2ToM2, mmToCm, mmToMeters } from '@shared/units'

function baseLcInput(overrides: Partial<LcEngineInput> = {}): LcEngineInput {
  return {
    lines: [
      {
        lineName: 'Acrylic 3mm',
        orderRef: 'ORD-1',
        processType: 'laser_cut',
        machineType: 'co2_laser',
        materialCategory: 'acrylic',
        materialFormat: 'sheet',
        materialSource: 'own',
        stockWidthMm: 1200,
        stockLengthMm: 800,
        materialUnitCost: 400,
        thicknessMm: 3,
        designs: [
          {
            designKey: 'D1',
            orderRef: 'ORD-1',
            name: 'Tag',
            widthMm: 100,
            heightMm: 100,
            qty: 10,
            cutLengthMm: 400,
            engraveAreaCm2: 0,
            pierceCount: 2,
            allowRotation: true
          }
        ],
        cutSpeedMmS: 20,
        engraveSpeedMmS: 200,
        lineIntervalMm: 0.1,
        passes: 1,
        kerfMm: 0.2,
        pierceTimeSec: 0.5,
        finishingSteps: [],
        includeHtvPress: false,
        pressSecondsPerPiece: 15,
        pressCostPerHour: 30,
        blanksSource: 'customer',
        blankUnitCost: 80
      }
    ],
    defectRatePct: 0,
    setupMinutes: 15,
    laborRatePerHour: 60,
    machineCostPerMin: 2,
    laserWearPerMin: 0.5,
    bladeWearPerMeter: 0.1,
    plotterTravelFactor: 0.15,
    remnantCreditPct: 60,
    minRemnantCm2: 200,
    overheadMethod: 'per_piece',
    overheadRate: 1,
    isRush: false,
    rushSurchargePct: 15,
    thickMaterialThresholdMm: 6,
    thickMaterialSurchargePct: 10,
    customerBlankTolerancePct: 2,
    roundingPolicy: 'job_total_first',
    sellingPriceTotal: 600,
    breakpointsQty: [1, 10, 50, 100, 500],
    compatibilityStatus: 'allowed',
    compatibilityNote: '',
    ...overrides
  }
}

describe('LC Part A — Units, Safety Rules, Nesting + Remnants, Pure Cost Engine (>=30 cases)', () => {
  it('Case 1-4: explicit unit conversions (mmToCm, mmToMeters, mm2ToCm2, mm2ToM2)', () => {
    expect(mmToCm(150).toNumber()).toBe(15)
    expect(mmToMeters(2500).toNumber()).toBe(2.5)
    expect(mm2ToCm2(500).toNumber()).toBe(5)
    expect(mm2ToM2(1000000).toNumber()).toBe(1)
  })

  it('Case 5: laser cut minutes = (cutLength/speed/60)*passes + pierce*pierceTime/60', () => {
    // 10 pcs * 400mm = 4000mm @ 20mm/s = 200s = 3.3333 min + 20 pierces * 0.5s = 10s = 0.1667 min -> 3.50 min!
    const res = calculateLcCost(baseLcInput())
    expect(res.totalCutMeters).toBe(4)
    expect(res.totalMachineMinutes).toBe(3.5)
    expect(res.timeSource).toBe('params')
  })

  it('Case 6: passes=2 doubles laser cut minutes', () => {
    const l1 = baseLcInput().lines[0]!
    const res = calculateLcCost(baseLcInput({ lines: [{ ...l1, passes: 2 }] }))
    // 4000/20/60*2 + 20*0.5/60 = 6.6667 + 0.1667 = 6.83 min
    expect(res.totalMachineMinutes).toBe(6.83)
  })

  it('Case 7: laser engrave minutes = engraveAreaMm2 / (speed * lineInterval) / 60 * passes', () => {
    // 10 pcs * 60 cm2 = 600 cm2 = 60,000 mm2; speed=200 mm/s, interval=0.1mm -> 20 mm2/s -> 3000s = 50 min
    const l1 = baseLcInput().lines[0]!
    const res = calculateLcCost(
      baseLcInput({
        lines: [
          {
            ...l1,
            processType: 'laser_engrave',
            designs: [{ ...l1.designs[0]!, cutLengthMm: 0, engraveAreaCm2: 60, pierceCount: 0 }]
          }
        ]
      })
    )
    expect(res.totalEngraveCm2).toBe(600)
    expect(res.totalMachineMinutes).toBe(50)
  })

  it('Case 8: plotter cut minutes include plotterTravelFactor', () => {
    // 10 * 300mm = 3000mm @ 100mm/s = 30s = 0.5 min * (1 + 0.20) = 0.60 min
    const l1 = baseLcInput().lines[0]!
    const res = calculateLcCost(
      baseLcInput({
        plotterTravelFactor: 0.2,
        lines: [
          {
            ...l1,
            processType: 'plotter_cut',
            machineType: 'cutter_plotter',
            cutSpeedMmS: 100,
            designs: [{ ...l1.designs[0]!, cutLengthMm: 300, pierceCount: 0 }]
          }
        ]
      })
    )
    expect(res.totalMachineMinutes).toBe(0.6)
  })

  it('Case 9: manualMinutesOverride overrides parameter calc and sets timeSource=manual_software', () => {
    const l1 = baseLcInput().lines[0]!
    const res = calculateLcCost(
      baseLcInput({ lines: [{ ...l1, manualMinutesOverride: 12.5 }] })
    )
    expect(res.totalMachineMinutes).toBe(12.5)
    expect(res.timeSource).toBe('manual_software')
  })

  it('Case 10-12: shelf packing with kerf, usable remnant creation, and remnant credit deduction', () => {
    const nest = packLcMaterial({
      designs: [{ designKey: 'D1', orderRef: 'O1', name: 'A', widthMm: 200, heightMm: 200, qty: 5, allowRotation: false }],
      formatType: 'sheet',
      stockWidthMm: 1200,
      stockLengthMm: 800,
      kerfMm: 2,
      marginMm: 5,
      minRemnantCm2: 200
    })
    expect(nest.sheetsCount).toBe(1)
    expect(nest.usableRemnants.length).toBe(1)
    expect(nest.svgMarkup).toContain('<svg')

    const res = calculateLcCost(baseLcInput())
    expect(res.remnantCreditInt).toBeGreaterThan(0)
  })

  it('Case 13-15: defect gross-up uses ceil(net/(1-w)), never (1+w)', () => {
    const res = calculateLcCost(
      baseLcInput({
        defectRatePct: 3,
        lines: [
          {
            ...baseLcInput().lines[0]!,
            designs: [{ ...baseLcInput().lines[0]!.designs[0]!, qty: 100 }]
          }
        ]
      })
    )
    // ceil(100 / 0.97) = 104
    expect(res.totalQty).toBe(100)
    expect(res.grossQty).toBe(104)
  })

  it('Case 16-18: own vs customer vs offcut material (customer=0 cost, offcut < own)', () => {
    const own = calculateLcCost(baseLcInput())
    const cust = calculateLcCost(
      baseLcInput({ lines: [{ ...baseLcInput().lines[0]!, materialSource: 'customer' }] })
    )
    const offcut = calculateLcCost(
      baseLcInput({ lines: [{ ...baseLcInput().lines[0]!, materialSource: 'offcut' }] })
    )
    const custMat = cust.detailedLines.find((l) => l.category === 'material')!
    const offMat = offcut.detailedLines.find((l) => l.category === 'material')!
    const ownMat = own.detailedLines.find((l) => l.category === 'material')!
    expect(custMat.estimatedInt).toBe(0)
    expect(offMat.estimatedInt).toBeLessThan(ownMat.estimatedInt)
  })

  it('Case 19: multi-order allocation sums to exact estimatedCostInt', () => {
    const l1 = baseLcInput().lines[0]!
    const res = calculateLcCost(
      baseLcInput({
        lines: [
          {
            ...l1,
            designs: [
              { ...l1.designs[0]!, orderRef: 'ORD-A', qty: 4 },
              { ...l1.designs[0]!, orderRef: 'ORD-B', qty: 8 }
            ]
          }
        ]
      })
    )
    expect(res.orderAllocations.length).toBe(2)
    const sum = res.orderAllocations.reduce((a, x) => a + x.allocatedCostInt, 0)
    expect(sum).toBe(res.estimatedCostInt)
  })

  it('Case 20-22: forbidden material blocks unless manager override reason is given', () => {
    expect(() =>
      calculateLcCost(
        baseLcInput({
          compatibilityStatus: 'forbidden',
          compatibilityNote: 'PVC toxic fumes on laser'
        })
      )
    ).toThrow(/ممنوع/)

    const overridden = calculateLcCost(
      baseLcInput({
        compatibilityStatus: 'forbidden',
        compatibilityNote: 'PVC toxic fumes on laser',
        managerOverrideReason: 'خامة خالية من الكلور بشهادة المورد'
      })
    )
    expect(overridden.estimatedCostInt).toBeGreaterThan(0)
  })

  it('Case 23-24: HTV pressing with own garments vs customer garments (claim beyond tolerance)', () => {
    const l1 = baseLcInput().lines[0]!
    const ownPress = calculateLcCost(
      baseLcInput({
        defectRatePct: 5,
        lines: [
          {
            ...l1,
            processType: 'htv_press',
            machineType: 'cutter_plotter',
            includeHtvPress: true,
            blanksSource: 'own',
            blankUnitCost: 80,
            designs: [{ ...l1.designs[0]!, qty: 100 }]
          }
        ]
      })
    )
    const custPress = calculateLcCost(
      baseLcInput({
        defectRatePct: 5,
        customerBlankTolerancePct: 2,
        lines: [
          {
            ...l1,
            processType: 'htv_press',
            machineType: 'cutter_plotter',
            includeHtvPress: true,
            blanksSource: 'customer',
            blankUnitCost: 80,
            designs: [{ ...l1.designs[0]!, qty: 100 }]
          }
        ]
      })
    )
    // gross=106, spoiled=6, tol 2% -> 2 allowed -> claim 4
    expect(custPress.customerBlankClaimQty).toBe(4)
    expect(ownPress.estimatedCostInt).toBeGreaterThan(custPress.estimatedCostInt)
  })

  it('Case 25-27: rush, thick material surcharge, rounding policy, and costCurve', () => {
    const norm = calculateLcCost(baseLcInput())
    const rush = calculateLcCost(baseLcInput({ isRush: true }))
    const thick = calculateLcCost(
      baseLcInput({ lines: [{ ...baseLcInput().lines[0]!, thicknessMm: 8 }] })
    )
    const pieceFirst = calculateLcCost(baseLcInput({ roundingPolicy: 'per_unit_first' }))
    expect(rush.estimatedCostInt).toBeGreaterThan(norm.estimatedCostInt)
    expect(thick.estimatedCostInt).toBeGreaterThan(norm.estimatedCostInt)
    expect(pieceFirst.estimatedCostInt).toBeGreaterThan(0)
    expect(norm.costCurve.map((c) => c.qty)).toEqual([1, 10, 50, 100, 500])
  })

  it('Case 28-31: DB compatibility rules (PVC forbidden on laser, allowed on plotter), remnant reuse, and missing parameter errors', () => {
    const ctx = openDatabase(':memory:')
    ensureSchemaAndIndexes(ctx.sqlite)
    const nowIso = new Date().toISOString()
    ctx.sqlite.prepare(`INSERT OR IGNORE INTO roles (name, label_ar, can_view_cost) VALUES ('admin', 'مدير', 1)`).run()
    ctx.sqlite
      .prepare(`INSERT INTO users (username, password_hash, full_name, role, must_change_password, created_at) VALUES ('a', 'h', 'A', 'admin', 0, ?)`)
      .run(nowIso)

    expect(checkMaterialMachineCompatibility(ctx.sqlite, 'pvc', 'co2_laser').status).toBe('forbidden')
    expect(checkMaterialMachineCompatibility(ctx.sqlite, 'pvc', 'cutter_plotter').status).toBe('allowed')
    expect(checkMaterialMachineCompatibility(ctx.sqlite, 'acrylic', 'co2_laser').status).toBe('allowed')

    // Adding remnant triggers try_offcuts_first = true -> effective source = offcut
    addLcRemnant(ctx.sqlite, 1, {
      materialId: 1,
      widthMm: 500,
      lengthMm: 400,
      isIrregular: false,
      ownerType: 'own'
    })
    const built = buildLcEngineInputFromDb(ctx.sqlite, {
      machineId: 1,
      materialId: 1,
      processType: 'laser_cut',
      materialSource: 'own',
      isRush: false,
      sellingPriceTotal: 500,
      finishingStepCodes: ['packing'],
      designs: [
        {
          orderRef: 'O1',
          name: 'D',
          widthMm: 100,
          heightMm: 100,
          qty: 5,
          cutLengthMm: 400,
          engraveAreaCm2: 0,
          pierceCount: 2,
          allowRotation: true
        }
      ]
    })
    expect(built.lines[0]!.materialSource).toBe('offcut')

    // Missing setting throws clear error
    ctx.sqlite.prepare(`DELETE FROM app_settings WHERE key = 'lc_setup_minutes'`).run()
    expect(() =>
      buildLcEngineInputFromDb(ctx.sqlite, {
        machineId: 1,
        materialId: 1,
        processType: 'laser_cut',
        materialSource: 'own',
        isRush: false,
        sellingPriceTotal: 500,
        finishingStepCodes: [],
        designs: [
          {
            orderRef: 'O1',
            name: 'D',
            widthMm: 100,
            heightMm: 100,
            qty: 5,
            cutLengthMm: 400,
            engraveAreaCm2: 0,
            pierceCount: 2,
            allowRotation: true
          }
        ]
      })
    ).toThrow(/lc_setup_minutes/)
  })
})
