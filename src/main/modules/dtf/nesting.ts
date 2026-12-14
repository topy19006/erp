import Decimal from 'decimal.js'
import { cm2ToM2, cmToMeters, metersToCm } from '@shared/units'

export interface DtfNestDesignInput {
  designKey: string
  orderRef: string
  name: string
  widthCm: number
  heightCm: number
  qty: number
  allowRotation: boolean
}

export interface DtfNestPlacement {
  pieceIndex: number
  designKey: string
  orderRef: string
  name: string
  sheetIndex: number
  xCm: number
  yCm: number
  placedWidthCm: number
  placedHeightCm: number
  rotated: boolean
}

export interface DtfGangSheetLayout {
  sheetIndex: number
  usableWidthCm: number
  rollWidthCm: number
  filmLengthCm: number
  filmLengthM: number
  filmAreaUsedM2: number
  printedDesignAreaM2: number
  packingEfficiencyPct: number
  placements: DtfNestPlacement[]
}

export interface DtfNestingResult {
  sheets: DtfGangSheetLayout[]
  totalFilmLengthM: number
  totalFilmAreaUsedM2: number
  totalPrintedDesignAreaM2: number
  overallEfficiencyPct: number
  orderShares: Array<{
    orderRef: string
    designAreaM2: number
    shareFraction: number
  }>
  svgMarkup: string
}

export interface DtfNestingInput {
  designs: DtfNestDesignInput[]
  rollWidthCm: number
  sideMarginCm: number
  topBottomMarginCm: number
  gapCm: number
  maxSheetLengthM: number
  manualOverrides?: Array<{
    pieceIndex: number
    xCm: number
    yCm: number
    rotated?: boolean
  }>
}

export function renderGangSheetSvg(sheets: DtfGangSheetLayout[]): string {
  if (sheets.length === 0) return '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="40"></svg>'
  const s = sheets[0]!
  const scale = 4
  const svgW = Math.max(240, Math.round(s.rollWidthCm * scale))
  const svgH = Math.max(140, Math.min(600, Math.round(s.filmLengthCm * scale)))

  const rects = s.placements
    .map((p, idx) => {
      const rx = (p.xCm * scale).toFixed(1)
      const ry = (p.yCm * scale).toFixed(1)
      const rw = (p.placedWidthCm * scale).toFixed(1)
      const rh = (p.placedHeightCm * scale).toFixed(1)
      const hue = (idx * 53) % 360
      return `<g>
        <rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" fill="hsla(${hue}, 65%, 45%, 0.25)" stroke="hsl(${hue}, 65%, 35%)" stroke-width="1.2"/>
        <text x="${(Number(rx) + Number(rw) / 2).toFixed(1)}" y="${(Number(ry) + Number(rh) / 2 + 3).toFixed(1)}" font-size="8" text-anchor="middle" fill="#0f172a">${p.placedWidthCm}×${p.placedHeightCm}</text>
      </g>`
    })
    .join('')

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" width="100%" height="${svgH}">
    <rect x="0" y="0" width="${svgW}" height="${svgH}" fill="#f8fafc" stroke="#94a3b8" stroke-width="1.5"/>
    ${rects}
  </svg>`
}

/**
 * Deterministic Shelf / Row Packing Nesting Planner.
 * Multi-order allocation rule: film and printer costs are allocated by each order's
 * share of USED printed design area (orderDesignArea / totalPrintedDesignArea),
 * so waste/margin/gap costs are distributed proportionally and sum to 100% of sheet cost.
 */
export function packDtfGangSheet(input: DtfNestingInput): DtfNestingResult {
  const usableWidthCm = input.rollWidthCm - 2 * input.sideMarginCm
  if (usableWidthCm <= 0) {
    throw new Error('العرض القابل للطباعة أقل من أو يساوي صفر بعد خصم الهوامش')
  }
  const maxSheetLengthCm = metersToCm(input.maxSheetLengthM).toNumber()

  interface ExpandedPiece {
    pieceIndex: number
    designKey: string
    orderRef: string
    name: string
    w: number
    h: number
    rotated: boolean
  }

  const expanded: ExpandedPiece[] = []
  let idxCounter = 0

  for (const d of input.designs) {
    if (d.widthCm <= 0 || d.heightCm <= 0 || d.qty <= 0) {
      throw new Error(`أبعاد أو كمية غير صالحة للتصميم (${d.name})`)
    }
    // Choose orientation: if rotation allowed and rotating reduces height (shorter shelf) while fitting width
    let w = d.widthCm
    let h = d.heightCm
    let rotated = false
    if (w > usableWidthCm) {
      if (d.allowRotation && h <= usableWidthCm) {
        w = d.heightCm
        h = d.widthCm
        rotated = true
      } else {
        throw new Error(`التصميم (${d.name}) أكبر من العرض المتاح للرول (${usableWidthCm} سم)`)
      }
    } else if (d.allowRotation && h > w && h <= usableWidthCm) {
      // Rotate tall piece sideways so shelf height is shorter
      w = d.heightCm
      h = d.widthCm
      rotated = true
    }

    for (let i = 0; i < d.qty; i++) {
      expanded.push({
        pieceIndex: idxCounter++,
        designKey: d.designKey,
        orderRef: d.orderRef,
        name: d.name,
        w,
        h,
        rotated
      })
    }
  }

  if (expanded.length === 0) {
    throw new Error('يجب إضافة تصميم واحد على الأقل للتعشيش')
  }

  // Sort by descending height for clean shelf packing
  expanded.sort((a, b) => b.h - a.h || b.w - a.w)

  const overrideMap = new Map(
    (input.manualOverrides ?? []).map((o) => [o.pieceIndex, o])
  )

  const sheets: DtfGangSheetLayout[] = []
  let sheetIndex = 0
  let cursorX = input.sideMarginCm
  let cursorY = input.topBottomMarginCm
  let shelfHeight = 0
  let currentPlacements: DtfNestPlacement[] = []

  const flushSheet = () => {
    if (currentPlacements.length === 0) return
    const maxBottom = Math.max(
      ...currentPlacements.map((p) => p.yCm + p.placedHeightCm)
    )
    const filmLengthCm = maxBottom + input.topBottomMarginCm
    const filmLengthM = cmToMeters(filmLengthCm).toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber()
    const filmAreaUsedM2 = cm2ToM2(input.rollWidthCm * filmLengthCm)
      .toDecimalPlaces(4, Decimal.ROUND_HALF_UP)
      .toNumber()
    const printedDesignAreaCm2 = currentPlacements.reduce(
      (acc, p) => acc + p.placedWidthCm * p.placedHeightCm,
      0
    )
    const printedDesignAreaM2 = cm2ToM2(printedDesignAreaCm2)
      .toDecimalPlaces(4, Decimal.ROUND_HALF_UP)
      .toNumber()
    const packingEfficiencyPct =
      filmAreaUsedM2 > 0
        ? new Decimal(printedDesignAreaM2)
            .div(filmAreaUsedM2)
            .times(100)
            .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
            .toNumber()
        : 0

    sheets.push({
      sheetIndex,
      usableWidthCm,
      rollWidthCm: input.rollWidthCm,
      filmLengthCm,
      filmLengthM,
      filmAreaUsedM2,
      printedDesignAreaM2,
      packingEfficiencyPct,
      placements: currentPlacements
    })
  }

  for (const piece of expanded) {
    const ov = overrideMap.get(piece.pieceIndex)
    if (ov) {
      const pw = ov.rotated && !piece.rotated ? piece.h : piece.w
      const ph = ov.rotated && !piece.rotated ? piece.w : piece.h
      currentPlacements.push({
        pieceIndex: piece.pieceIndex,
        designKey: piece.designKey,
        orderRef: piece.orderRef,
        name: piece.name,
        sheetIndex,
        xCm: ov.xCm,
        yCm: ov.yCm,
        placedWidthCm: pw,
        placedHeightCm: ph,
        rotated: ov.rotated ?? piece.rotated
      })
      continue
    }

    const rightLimit = input.sideMarginCm + usableWidthCm
    if (cursorX + piece.w > rightLimit + 0.0001) {
      // New shelf row
      cursorX = input.sideMarginCm
      cursorY += shelfHeight + input.gapCm
      shelfHeight = 0
    }

    if (cursorY + piece.h + input.topBottomMarginCm > maxSheetLengthCm && currentPlacements.length > 0) {
      flushSheet()
      sheetIndex += 1
      cursorX = input.sideMarginCm
      cursorY = input.topBottomMarginCm
      shelfHeight = 0
      currentPlacements = []
    }

    currentPlacements.push({
      pieceIndex: piece.pieceIndex,
      designKey: piece.designKey,
      orderRef: piece.orderRef,
      name: piece.name,
      sheetIndex,
      xCm: Number(cursorX.toFixed(2)),
      yCm: Number(cursorY.toFixed(2)),
      placedWidthCm: piece.w,
      placedHeightCm: piece.h,
      rotated: piece.rotated
    })

    cursorX += piece.w + input.gapCm
    if (piece.h > shelfHeight) shelfHeight = piece.h
  }

  flushSheet()

  const totalFilmLengthM = sheets
    .reduce((acc, s) => acc.plus(s.filmLengthM), new Decimal(0))
    .toDecimalPlaces(4, Decimal.ROUND_HALF_UP)
    .toNumber()
  const totalFilmAreaUsedM2 = sheets
    .reduce((acc, s) => acc.plus(s.filmAreaUsedM2), new Decimal(0))
    .toDecimalPlaces(4, Decimal.ROUND_HALF_UP)
    .toNumber()
  const totalPrintedDesignAreaM2 = sheets
    .reduce((acc, s) => acc.plus(s.printedDesignAreaM2), new Decimal(0))
    .toDecimalPlaces(4, Decimal.ROUND_HALF_UP)
    .toNumber()
  const overallEfficiencyPct =
    totalFilmAreaUsedM2 > 0
      ? new Decimal(totalPrintedDesignAreaM2)
          .div(totalFilmAreaUsedM2)
          .times(100)
          .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
          .toNumber()
      : 0

  // Per-order area share
  const areaByOrder = new Map<string, Decimal>()
  for (const s of sheets) {
    for (const p of s.placements) {
      const aM2 = cm2ToM2(p.placedWidthCm * p.placedHeightCm)
      areaByOrder.set(p.orderRef, (areaByOrder.get(p.orderRef) ?? new Decimal(0)).plus(aM2))
    }
  }
  const totalOrdArea = Array.from(areaByOrder.values()).reduce((a, b) => a.plus(b), new Decimal(0))
  const orderShares = Array.from(areaByOrder.entries()).map(([orderRef, area]) => ({
    orderRef,
    designAreaM2: area.toDecimalPlaces(4, Decimal.ROUND_HALF_UP).toNumber(),
    shareFraction: totalOrdArea.gt(0)
      ? area.div(totalOrdArea).toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toNumber()
      : 0
  }))

  return {
    sheets,
    totalFilmLengthM,
    totalFilmAreaUsedM2,
    totalPrintedDesignAreaM2,
    overallEfficiencyPct,
    orderShares,
    svgMarkup: renderGangSheetSvg(sheets)
  }
}
