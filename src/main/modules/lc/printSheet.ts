import type Database from 'better-sqlite3'
import { existsSync } from 'fs'
import { generateCode128Svg } from '@main/modules/silkscreen/printSheet'
import { listLcFinishingRates, listLcProcessParams } from './master'
import { packLcMaterial } from './nesting'

async function loadThumb(imagePath: string): Promise<string | null> {
  if (!imagePath || !existsSync(imagePath)) return null
  try {
    const { nativeImage } = await import('electron')
    const img = nativeImage.createFromPath(imagePath)
    if (img.isEmpty()) return null
    return img.resize({ width: 320 }).toDataURL()
  } catch {
    return null
  }
}

export interface LcTechnicianSheetLineDto {
  designName: string
  previewImagePath: string
  thumbnailDataUrl: string | null
  widthMm: number
  heightMm: number
  qty: number
  operation: 'cut' | 'engrave' | 'plotter_cut'
  materialName: string
  thicknessMm: number
  colorFinish: string
  ownerType: 'own' | 'customer' | 'remnant'
  ownerLabel: string
  sheetReference: string
  layoutSvg: string
  paramsRef: {
    speedMmS: number
    powerPct: number
    passes: number
    lineIntervalMm: number
    bladeForce: number
    label: string
  }
  finishingStepsAr: string[]
  safetyNote: string
  compatibilityStatus: string
  notes: string
}

export interface LcTechnicianSheetDto {
  orderId: number
  orderNumber: string
  orderDate: string
  dueDate: string
  priority: 'normal' | 'urgent' | 'critical'
  sourceType: 'internal' | 'external'
  customerName: string
  jobName: string
  machineName: string
  machineType: 'co2_laser' | 'cutter_plotter'
  shiftName: string
  supervisorName: string
  printCount: number
  code128Svg: string
  missingWarnings: string[]
  lines: LcTechnicianSheetLineDto[]
  technicianNotes: string
}

export async function buildLcTechnicianSheetData(
  sqlite: Database.Database,
  orderId: number
): Promise<LcTechnicianSheetDto> {
  // Strictly WHITELISTED fields only — NEVER prices, costs, margins, or customer prices
  const row = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.start_date AS orderDate,
              po.due_date AS dueDate, c.name AS customerName,
              d.source_type AS sourceType, d.job_name AS jobName, d.priority,
              d.shift_name AS shiftName, d.supervisor_name AS supervisorName,
              d.machine_id AS machineId, d.print_count AS printCount, d.notes AS technicianNotes,
              COALESCE(m.name, 'ماكينة قص ونقش') AS machineName,
              COALESCE(m.machine_type, 'co2_laser') AS machineType
       FROM production_orders po
       JOIN customers c ON c.id = po.customer_id
       JOIN lc_order_details d ON d.production_order_id = po.id
       LEFT JOIN lc_machines m ON m.id = d.machine_id
       WHERE po.id = ? AND po.department = 'lc'`
    )
    .get(orderId) as
    | {
        id: number
        orderNumber: string
        orderDate: string
        dueDate: string
        customerName: string
        sourceType: 'internal' | 'external'
        jobName: string
        priority: 'normal' | 'urgent' | 'critical'
        shiftName: string
        supervisorName: string
        machineId: number | null
        printCount: number
        technicianNotes: string
        machineName: string
        machineType: 'co2_laser' | 'cutter_plotter'
      }
    | undefined

  if (!row) throw new Error('أمر القص غير موجود')

  const rawLines = sqlite
    .prepare(
      `SELECT l.id, l.design_name AS designName, l.preview_image_path AS previewImagePath,
              l.operation, l.material_id AS materialId, l.owner_type AS ownerType,
              l.width_mm AS widthMm, l.height_mm AS heightMm, l.qty,
              l.allow_rotation AS allowRotation, l.finishing_steps_json AS finishingStepsJson,
              l.compatibility_status AS compatibilityStatus, l.safety_note AS safetyNote, l.notes,
              mat.name AS materialName, mat.thickness_mm_x10 / 10.0 AS thicknessMm,
              mat.color_finish AS colorFinish, mat.format_type AS formatType,
              mat.width_mm AS stockWidthMm, mat.length_mm AS stockLengthMm
       FROM lc_order_lines l
       JOIN lc_materials mat ON mat.id = l.material_id
       WHERE l.production_order_id = ?
       ORDER BY l.id ASC`
    )
    .all(orderId) as Array<{
    id: number
    designName: string
    previewImagePath: string
    operation: 'cut' | 'engrave' | 'plotter_cut'
    materialId: number
    ownerType: 'own' | 'customer' | 'remnant'
    widthMm: number
    heightMm: number
    qty: number
    allowRotation: number
    finishingStepsJson: string
    compatibilityStatus: string
    safetyNote: string
    notes: string
    materialName: string
    thicknessMm: number
    colorFinish: string
    formatType: 'sheet' | 'roll'
    stockWidthMm: number
    stockLengthMm: number
  }>

  const sheetRow = sqlite
    .prepare(
      `SELECT sh.sheet_number AS sheetNumber
       FROM lc_sheet_shares ss
       JOIN lc_sheets sh ON sh.id = ss.sheet_id
       WHERE ss.production_order_id = ?
       ORDER BY sh.id DESC LIMIT 1`
    )
    .get(orderId) as { sheetNumber: string } | undefined

  const paramsAll = listLcProcessParams(sqlite)
  const finishingRates = listLcFinishingRates(sqlite)
  const missingWarnings: string[] = []
  if (rawLines.length === 0) missingWarnings.push('لا توجد بنود تصميم مضافة للأمر')

  const lines: LcTechnicianSheetLineDto[] = await Promise.all(
    rawLines.map(async (l, idx) => {
      if (!l.previewImagePath.trim()) {
        missingWarnings.push(`البند #${idx + 1} (${l.designName}): صورة المعاينة غير مرفقة`)
      }
      if (l.widthMm <= 0 || l.heightMm <= 0 || l.qty <= 0) {
        missingWarnings.push(`البند #${idx + 1} (${l.designName}): الأبعاد أو الكمية غير مكتملة`)
      }

      const param =
        paramsAll.find(
          (p) =>
            p.machineId === row.machineId &&
            p.materialId === l.materialId &&
            p.operation === l.operation
        ) ?? paramsAll.find((p) => p.machineId === row.machineId)

      const nest = packLcMaterial({
        designs: [
          {
            designKey: `L${l.id}`,
            orderRef: row.orderNumber,
            name: l.designName,
            widthMm: l.widthMm,
            heightMm: l.heightMm,
            qty: l.qty,
            allowRotation: Boolean(l.allowRotation)
          }
        ],
        formatType: l.formatType,
        stockWidthMm: l.stockWidthMm,
        stockLengthMm: l.stockLengthMm,
        marginMm: 10,
        kerfMm: param?.kerfMm ?? 0.2,
        minRemnantCm2: 100
      })

      let stepCodes: string[] = []
      try {
        stepCodes = JSON.parse(l.finishingStepsJson || '[]') as string[]
      } catch {
        stepCodes = []
      }
      const finishingStepsAr = stepCodes.map(
        (code) => finishingRates.find((f) => f.stepCode === code)?.nameAr ?? code
      )

      const ownerLabel =
        l.ownerType === 'customer'
          ? `أمانة عميل — ${row.customerName}`
          : l.ownerType === 'remnant'
            ? 'بواقي مخزن'
            : 'ملك المصنع'

      return {
        designName: l.designName,
        previewImagePath: l.previewImagePath,
        thumbnailDataUrl: await loadThumb(l.previewImagePath),
        widthMm: l.widthMm,
        heightMm: l.heightMm,
        qty: l.qty,
        operation: l.operation,
        materialName: l.materialName,
        thicknessMm: l.thicknessMm,
        colorFinish: l.colorFinish,
        ownerType: l.ownerType,
        ownerLabel,
        sheetReference: sheetRow?.sheetNumber ?? (l.formatType === 'sheet' ? 'لوح قياسي' : 'رول'),
        layoutSvg: nest.svgMarkup,
        paramsRef: {
          speedMmS: param?.speedMmS ?? 20,
          powerPct: param?.powerPct ?? 65,
          passes: param?.passes ?? 1,
          lineIntervalMm: param?.lineIntervalMm ?? 0.1,
          bladeForce: param?.bladeForce ?? 0,
          label: 'مرجعي — اعمل قص تجريبي'
        },
        finishingStepsAr,
        safetyNote: l.compatibilityStatus === 'allowed_with_warning' || l.compatibilityStatus === 'forbidden' ? l.safetyNote : '',
        compatibilityStatus: l.compatibilityStatus,
        notes: l.notes
      }
    })
  )

  return {
    orderId: row.id,
    orderNumber: row.orderNumber,
    orderDate: row.orderDate,
    dueDate: row.dueDate,
    priority: row.priority,
    sourceType: row.sourceType,
    customerName: row.customerName,
    jobName: row.jobName,
    machineName: row.machineName,
    machineType: row.machineType,
    shiftName: row.shiftName,
    supervisorName: row.supervisorName,
    printCount: row.printCount,
    code128Svg: generateCode128Svg(row.orderNumber),
    missingWarnings,
    lines,
    technicianNotes: row.technicianNotes
  }
}
