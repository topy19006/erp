import Decimal from 'decimal.js'
import { mmToCm } from '@shared/units'
import { packDtfGangSheet, type DtfNestingResult } from '@main/modules/dtf/nesting'

export interface LcNestDesignMm {
  designKey: string
  orderRef: string
  name: string
  widthMm: number
  heightMm: number
  qty: number
  allowRotation: boolean
}

export interface LcNestingInput {
  designs: LcNestDesignMm[]
  formatType: 'sheet' | 'roll'
  stockWidthMm: number
  stockLengthMm: number
  kerfMm: number
  marginMm: number
  minRemnantCm2: number
  manualOverrides?: Array<{ pieceIndex: number; xCm: number; yCm: number; rotated?: boolean }>
}

export interface LcRemnantCandidate {
  widthMm: number
  lengthMm: number
  areaCm2: number
}

export interface LcNestingResult {
  baseNest: DtfNestingResult
  sheetsCount: number
  rollLengthUsedM: number
  materialAreaUsedM2: number
  designAreaM2: number
  packingEfficiencyPct: number
  usableRemnants: LcRemnantCandidate[]
  orderShares: Array<{ orderRef: string; shareFraction: number }>
  svgMarkup: string
}

/**
 * Reuses the deterministic Shelf/Row Nesting Planner from DTF, converting mm -> cm
 * via shared units.ts and computing usable rectangular remnants above minRemnantCm2.
 * Multi-order allocation rule: material & machine time allocated by share of used design area.
 */
export function packLcMaterial(input: LcNestingInput): LcNestingResult {
  const widthCm = mmToCm(input.stockWidthMm).toNumber()
  const marginCm = mmToCm(input.marginMm).toNumber()
  const gapCm = Math.max(0.1, mmToCm(input.kerfMm).toNumber())
  const maxLengthM =
    input.formatType === 'sheet'
      ? Math.max(0.1, input.stockLengthMm / 1000)
      : 10

  const baseNest = packDtfGangSheet({
    designs: input.designs.map((d) => ({
      designKey: d.designKey,
      orderRef: d.orderRef,
      name: d.name,
      widthCm: mmToCm(d.widthMm).toNumber(),
      heightCm: mmToCm(d.heightMm).toNumber(),
      qty: d.qty,
      allowRotation: d.allowRotation
    })),
    rollWidthCm: widthCm,
    sideMarginCm: marginCm,
    topBottomMarginCm: marginCm,
    gapCm,
    maxSheetLengthM: maxLengthM,
    manualOverrides: input.manualOverrides
  })

  const usableRemnants: LcRemnantCandidate[] = []
  if (input.formatType === 'sheet') {
    const sheetLenCm = mmToCm(input.stockLengthMm).toNumber()
    for (const sh of baseNest.sheets) {
      const unusedLenCm = Math.max(0, sheetLenCm - sh.filmLengthCm)
      const areaCm2 = Number((widthCm * unusedLenCm).toFixed(2))
      if (areaCm2 >= input.minRemnantCm2) {
        usableRemnants.push({
          widthMm: input.stockWidthMm,
          lengthMm: Math.round(unusedLenCm * 10),
          areaCm2
        })
      }
    }
  }

  return {
    baseNest,
    sheetsCount: baseNest.sheets.length,
    rollLengthUsedM: baseNest.totalFilmLengthM,
    materialAreaUsedM2: baseNest.totalFilmAreaUsedM2,
    designAreaM2: baseNest.totalPrintedDesignAreaM2,
    packingEfficiencyPct: baseNest.overallEfficiencyPct,
    usableRemnants,
    orderShares: baseNest.orderShares.map((s) => ({
      orderRef: s.orderRef,
      shareFraction: s.shareFraction
    })),
    svgMarkup: baseNest.svgMarkup
  }
}

export function computeRemnantCreditEgp(
  remnants: LcRemnantCandidate[],
  sheetAreaM2: number,
  sheetCostEgp: number,
  creditPct: number
): number {
  if (sheetAreaM2 <= 0 || sheetCostEgp <= 0 || creditPct <= 0) return 0
  let totalCredit = new Decimal(0)
  for (const r of remnants) {
    const remM2 = new Decimal(r.areaCm2).div(10000)
    const val = remM2.div(sheetAreaM2).times(sheetCostEgp).times(creditPct / 100)
    totalCredit = totalCredit.plus(val)
  }
  return totalCredit.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber()
}
