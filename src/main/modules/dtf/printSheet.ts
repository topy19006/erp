import type Database from 'better-sqlite3'
import { existsSync } from 'fs'
import type { DtfTechnicianSheetDto } from '@shared/contracts'
import { generateCode128Svg } from '@main/modules/silkscreen/printSheet'
import { packDtfGangSheet } from './nesting'

async function loadThumb(imagePath: string): Promise<string | null> {
  if (!imagePath || !existsSync(imagePath)) return null
  try {
    const { nativeImage } = await import('electron')
    const img = nativeImage.createFromPath(imagePath)
    if (img.isEmpty()) return null
    return img.resize({ width: 220 }).toDataURL()
  } catch {
    return null
  }
}

export async function buildDtfTechnicianSheetData(
  sqlite: Database.Database,
  orderId: number
): Promise<DtfTechnicianSheetDto> {
  // Strictly WHITELISTED fields only — NEVER prices, costs, margins, or customer prices
  const row = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.start_date AS orderDate,
              po.due_date AS dueDate, po.qty AS totalQty, c.name AS customerName,
              dod.job_name AS jobName, dod.service_type AS serviceType,
              dod.source_type AS sourceType, dod.quality_mode AS qualityMode,
              dod.white_ink_mode AS whiteInkMode, dod.priority,
              dod.shift_name AS shiftName, dod.supervisor_name AS supervisorName,
              dod.roll_width_cm AS rollWidthCm, dod.linear_meters_int AS linearMetersInt,
              dod.press_temp_c AS pressTempC, dod.press_seconds AS pressSeconds,
              dod.press_pressure AS pressPressure, dod.print_count AS printCount,
              COALESCE(p.name, 'طابعة DTF') AS printerName
       FROM production_orders po
       JOIN customers c ON c.id = po.customer_id
       JOIN dtf_order_details dod ON dod.production_order_id = po.id
       LEFT JOIN dtf_printers p ON p.id = dod.printer_id
       WHERE po.id = ? AND po.department = 'dtf'`
    )
    .get(orderId) as
    | {
        id: number
        orderNumber: string
        orderDate: string
        dueDate: string
        totalQty: number
        customerName: string
        jobName: string
        serviceType: 'film_only' | 'pressing'
        sourceType: 'internal_sewing' | 'external'
        qualityMode: string
        whiteInkMode: number
        priority: 'normal' | 'urgent' | 'critical'
        shiftName: string
        supervisorName: string
        rollWidthCm: number
        linearMetersInt: number
        pressTempC: number
        pressSeconds: number
        pressPressure: string
        printCount: number
        printerName: string
      }
    | undefined

  if (!row) throw new Error('أمر الـ DTF غير موجود')

  const designsRaw = sqlite
    .prepare(
      `SELECT design_name AS designName, image_path AS imagePath, width_cm AS widthCm,
              height_cm AS heightCm, qty, allow_rotation AS allowRotation,
              customer_approved AS customerApproved, notes
       FROM dtf_order_designs WHERE production_order_id = ? ORDER BY id ASC`
    )
    .all(orderId) as Array<{
    designName: string
    imagePath: string
    widthCm: number
    heightCm: number
    qty: number
    allowRotation: number
    customerApproved: number
    notes: string
  }>

  const garments = sqlite
    .prepare(
      `SELECT garment_type AS garmentType, fabric_type AS fabricType, size,
              garment_color AS garmentColor, garment_hex AS garmentHex,
              qty, blanks_source AS blanksSource
       FROM dtf_order_garments WHERE production_order_id = ? ORDER BY id ASC`
    )
    .all(orderId) as Array<{
    garmentType: string
    fabricType: string
    size: string
    garmentColor: string
    garmentHex: string
    qty: number
    blanksSource: 'own' | 'customer'
  }>

  const sheetRow = sqlite
    .prepare(
      `SELECT s.sheet_number AS sheetNumber, s.layout_svg AS layoutSvg,
              s.planned_length_m_int AS plannedMInt
       FROM dtf_sheet_orders dso
       JOIN dtf_sheets s ON s.id = dso.sheet_id
       WHERE dso.production_order_id = ? ORDER BY s.id DESC LIMIT 1`
    )
    .get(orderId) as { sheetNumber: string; layoutSvg: string; plannedMInt: number } | undefined

  let layoutSvg = sheetRow?.layoutSvg ?? ''
  let plannedLengthM = sheetRow ? sheetRow.plannedMInt / 1000 : row.linearMetersInt / 1000

  if (!layoutSvg && designsRaw.length > 0) {
    const nest = packDtfGangSheet({
      designs: designsRaw.map((d, i) => ({
        designKey: `D${i + 1}`,
        orderRef: row.orderNumber,
        name: d.designName,
        widthCm: d.widthCm,
        heightCm: d.heightCm,
        qty: d.qty,
        allowRotation: Boolean(d.allowRotation)
      })),
      rollWidthCm: row.rollWidthCm || 60,
      sideMarginCm: 1,
      topBottomMarginCm: 1.5,
      gapCm: 0.5,
      maxSheetLengthM: 10
    })
    layoutSvg = nest.svgMarkup
    plannedLengthM = nest.totalFilmLengthM
  }

  const missingWarnings: string[] = []
  if (designsRaw.length === 0) missingWarnings.push('لا توجد تصاميم مضافة')
  if (row.serviceType === 'pressing' && garments.length === 0) {
    missingWarnings.push('مصفوفة الملابس غير مسجلة')
  }

  const designs = await Promise.all(
    designsRaw.map(async (d) => ({
      designName: d.designName,
      imagePath: d.imagePath,
      thumbnailDataUrl: await loadThumb(d.imagePath),
      widthCm: d.widthCm,
      heightCm: d.heightCm,
      qty: d.qty,
      orderRef: row.orderNumber,
      customerApproved: Boolean(d.customerApproved),
      notes: d.notes
    }))
  )

  return {
    orderId: row.id,
    orderNumber: row.orderNumber,
    orderDate: row.orderDate,
    dueDate: row.dueDate,
    priority: row.priority,
    serviceType: row.serviceType,
    sourceType: row.sourceType,
    customerName: row.customerName,
    jobName: row.jobName,
    printerName: row.printerName,
    qualityMode: row.qualityMode,
    whiteInkMode: Boolean(row.whiteInkMode),
    shiftName: row.shiftName,
    supervisorName: row.supervisorName,
    sheetNumber: sheetRow?.sheetNumber ?? '—',
    rollWidthCm: row.rollWidthCm || 60,
    plannedLengthM,
    pressTempC: row.pressTempC,
    pressSeconds: row.pressSeconds,
    pressPressure: row.pressPressure,
    printCount: row.printCount,
    code128Svg: generateCode128Svg(row.orderNumber),
    layoutSvg,
    missingWarnings,
    designs,
    garments
  }
}
