import type Database from 'better-sqlite3'
import { existsSync } from 'fs'
import type { SilkTechnicianPrintSheetDto } from '@shared/contracts'
import { code128Svg } from '@shared/code128'

/**
 * باركود ورقة التشغيل. الترميز نفسه بقى في `@shared/code128` (حل 20) عشان
 * كارت الأمر والمخزون والتقارير كلهم يطلعوا بنفس الباركود ونفس الاختبار.
 * الدالة دي بتسيب نفس التوقيع القديم لللي بينده عليها.
 */
export function generateCode128Svg(text: string): string {
  const clean = text.replace(/[^\x20-\x7e]/g, '').slice(0, 40) || 'SS'
  try {
    return code128Svg(clean, {
      height: 34,
      moduleWidth: 1.6,
      quietZone: 3,
      caption: clean,
      color: '#0f172a'
    })
  } catch {
    return code128Svg('SS', { height: 34, moduleWidth: 1.6, quietZone: 3, caption: clean, color: '#0f172a' })
  }
}

export function buildGarmentPlacementSvg(pos: {
  positionType: string
  widthCm: number
  heightCm: number
  offsetFromCollarCm: number
  offsetFromCenterCm: number
  rotationDeg: number
}): string {
  // Garment coordinate box: width=220, height=240
  const isSleeve = pos.positionType === 'sleeve'
  const silhouette = isSleeve
    ? `<path d="M55,35 L165,35 L185,205 L35,205 Z" fill="#f8fafc" stroke="#334155" stroke-width="2"/>`
    : `<path d="M68,28 Q110,48 152,28 L195,52 L178,100 L162,92 L162,216 L58,216 L58,92 L42,100 L25,52 Z" fill="#f8fafc" stroke="#334155" stroke-width="2"/>`

  // Scale: 1 cm ~ 2.4 px
  const scale = 2.4
  const boxW = Math.min(96, Math.max(18, pos.widthCm * scale))
  const boxH = Math.min(120, Math.max(18, pos.heightCm * scale))
  const centerX = 110 + pos.offsetFromCenterCm * scale
  const boxX = centerX - boxW / 2
  const collarY = 42
  const boxY = Math.min(195 - boxH, Math.max(46, collarY + pos.offsetFromCollarCm * scale))

  return `<svg xmlns="http://www.w3.org/2000/svg" width="220" height="240" viewBox="0 0 220 240">
    ${silhouette}
    <line x1="110" y1="32" x2="110" y2="216" stroke="#cbd5e1" stroke-dasharray="3,3" stroke-width="1"/>
    <g transform="rotate(${pos.rotationDeg}, ${centerX}, ${boxY + boxH / 2})">
      <rect x="${boxX.toFixed(1)}" y="${boxY.toFixed(1)}" width="${boxW.toFixed(1)}" height="${boxH.toFixed(1)}" fill="#046c4e22" stroke="#046c4e" stroke-width="2" stroke-dasharray="4,2"/>
      <text x="${centerX.toFixed(1)}" y="${(boxY + boxH / 2 + 4).toFixed(1)}" font-size="10" font-weight="bold" text-anchor="middle" fill="#046c4e">${pos.widthCm}×${pos.heightCm} سم</text>
    </g>
    <line x1="${centerX.toFixed(1)}" y1="${collarY}" x2="${centerX.toFixed(1)}" y2="${boxY.toFixed(1)}" stroke="#dc2626" stroke-width="1.5"/>
    <text x="${(centerX + 4).toFixed(1)}" y="${((collarY + boxY) / 2 + 3).toFixed(1)}" font-size="9" fill="#dc2626">${pos.offsetFromCollarCm} سم</text>
    ${
      pos.offsetFromCenterCm !== 0
        ? `<text x="110" y="232" font-size="9" text-anchor="middle" fill="#2563eb">إزاحة من المنتصف: ${pos.offsetFromCenterCm > 0 ? 'يمين' : 'يسار'} ${Math.abs(pos.offsetFromCenterCm)} سم</text>`
        : ''
    }
  </svg>`
}

async function loadThumbnailDataUrl(imagePath: string): Promise<string | null> {
  if (!imagePath || !existsSync(imagePath)) return null
  try {
    const { nativeImage } = await import('electron')
    const img = nativeImage.createFromPath(imagePath)
    if (img.isEmpty()) return null
    const resized = img.resize({ width: 420 })
    return resized.toDataURL()
  } catch {
    return null
  }
}

function getSettingStr(sqlite: Database.Database, key: string, fallback: string): string {
  const row = sqlite.prepare(`SELECT value FROM app_settings WHERE key = ?`).get(key) as
    | { value: string }
    | undefined
  return row?.value ?? fallback
}

export async function buildTechnicianPrintSheetData(
  sqlite: Database.Database,
  orderId: number
): Promise<SilkTechnicianPrintSheetDto> {
  // Strictly WHITELISTED fields only — NEVER prices, costs, margins, or customer prices
  const row = sqlite
    .prepare(
      `SELECT po.id, po.order_number AS orderNumber, po.start_date AS orderDate,
              po.due_date AS dueDate, po.qty AS goodQty, c.name AS customerName,
              sod.design_name AS designName, sod.source_type AS sourceType,
              sod.product_name AS productName, sod.press_type AS pressType,
              sod.fabric_type AS fabricType, sod.priority,
              sod.design_image_path AS designImagePath, sod.artwork_file_path AS artworkFilePath,
              sod.design_version AS designVersion, sod.customer_approved AS customerApproved,
              sod.customer_approved_at AS customerApprovedAt,
              sod.curing_temp_c AS curingTempC, sod.curing_time_sec AS curingTimeSec,
              sod.squeegee_notes AS squeegeeNotes, sod.waste_pct_int AS wastePctInt,
              sod.print_count AS printCount
       FROM production_orders po
       JOIN customers c ON c.id = po.customer_id
       JOIN silkscreen_order_details sod ON sod.production_order_id = po.id
       WHERE po.id = ? AND po.department = 'silk_screen'`
    )
    .get(orderId) as
    | {
        id: number
        orderNumber: string
        orderDate: string
        dueDate: string
        goodQty: number
        customerName: string
        designName: string
        sourceType: 'internal_sewing' | 'external'
        productName: string
        pressType: string
        fabricType: string
        priority: 'normal' | 'urgent' | 'critical'
        designImagePath: string
        artworkFilePath: string
        designVersion: string
        customerApproved: number
        customerApprovedAt: string
        curingTempC: number
        curingTimeSec: number
        squeegeeNotes: string
        wastePctInt: number
        printCount: number
      }
    | undefined

  if (!row) throw new Error('أمر السلك سكرين غير موجود')

  const defectPct =
    row.wastePctInt > 0
      ? row.wastePctInt / 10000
      : Number(getSettingStr(sqlite, 'silk_defect_rate_pct', '3'))
  const grossQty = Math.ceil(row.goodQty / (1 - defectPct / 100))

  const matrix = sqlite
    .prepare(
      `SELECT size, garment_color AS garmentColor, garment_hex AS garmentHex,
              qty, blanks_source AS blanksSource, roll_box_ref AS rollBoxRef
       FROM silk_order_matrix WHERE production_order_id = ? ORDER BY id ASC`
    )
    .all(orderId) as Array<{
    size: string
    garmentColor: string
    garmentHex: string
    qty: number
    blanksSource: 'own' | 'customer'
    rollBoxRef: string
  }>

  const positionsRaw = sqlite
    .prepare(
      `SELECT id, position_type AS positionType, width_cm AS widthCm, height_cm AS heightCm,
              offset_from_collar_cm AS offsetFromCollarCm,
              offset_from_center_cm AS offsetFromCenterCm,
              reference_point AS referencePoint,
              per_size_overrides_json AS perSizeOverridesJson,
              rotation_deg AS rotationDeg, notes
       FROM silk_order_positions WHERE production_order_id = ? ORDER BY id ASC`
    )
    .all(orderId) as Array<{
    id: number
    positionType: string
    widthCm: number
    heightCm: number
    offsetFromCollarCm: number
    offsetFromCenterCm: number
    referencePoint: string
    perSizeOverridesJson: string
    rotationDeg: number
    notes: string
  }>

  // Sort colors: underbase first, then sort_order
  const colors = sqlite
    .prepare(
      `SELECT oc.id, oc.position_id AS positionId, oc.sort_order AS sequence,
              oc.color_name AS colorName, oc.hex_code AS hexCode, oc.pantone_code AS pantoneCode,
              oc.is_underbase AS isUnderbase,
              COALESCE(t.name, '') AS inkTypeName,
              COALESCE(r.name, '') AS recipeName,
              oc.mesh_count AS meshCount,
              COALESCE(s.code, 'جديدة') AS screenCode,
              oc.screen_mode AS screenMode,
              oc.coverage_pct AS coveragePct,
              oc.flash_after AS flashAfter,
              oc.notes
       FROM silk_order_colors oc
       LEFT JOIN silk_ink_types t ON t.id = oc.ink_type_id
       LEFT JOIN silk_color_recipes r ON r.id = oc.recipe_id
       LEFT JOIN silk_screens s ON s.id = oc.screen_id
       WHERE oc.production_order_id = ?
       ORDER BY oc.is_underbase DESC, oc.sort_order ASC`
    )
    .all(orderId) as Array<{
    id: number
    positionId: number | null
    sequence: number
    colorName: string
    hexCode: string
    pantoneCode: string
    isUnderbase: number
    inkTypeName: string
    recipeName: string
    meshCount: number
    screenCode: string
    screenMode: string
    coveragePct: number
    flashAfter: number
    notes: string
  }>

  const notes = sqlite
    .prepare(
      `SELECT note_text AS noteText FROM silk_order_notes WHERE production_order_id = ? ORDER BY id DESC`
    )
    .all(orderId) as Array<{ noteText: string }>

  const missingWarnings: string[] = []
  if (!row.designImagePath.trim()) missingWarnings.push('صورة التصميم غير مرفقة')
  if (positionsRaw.length === 0) missingWarnings.push('أبعاد موضع السقوط غير مسجلة')
  if (colors.length === 0) missingWarnings.push('قائمة ألوان الطباعة فارغة')
  if (matrix.length === 0) missingWarnings.push('مصفوفة المقاسات فارغة')

  const showCustomerName = getSettingStr(sqlite, 'silk_print_show_customer_name', 'true') === 'true'
  const copies = Number(getSettingStr(sqlite, 'silk_print_default_copies', '1')) || 1
  const defaultSqueegee = getSettingStr(
    sqlite,
    'silk_default_squeegee_notes',
    'ضغط متوسط - زاوية 75 درجة'
  )

  const effectivePositions =
    positionsRaw.length > 0
      ? positionsRaw
      : [
          {
            id: 0,
            positionType: 'front',
            widthCm: 25,
            heightCm: 30,
            offsetFromCollarCm: 8,
            offsetFromCenterCm: 0,
            referencePoint: 'collar',
            perSizeOverridesJson: '{}',
            rotationDeg: 0,
            notes: 'موضع افتراضي (يرجى استكمال الأبعاد)'
          }
        ]

  const positions = effectivePositions.map((p) => {
    let perSizeOverrides: Record<string, { widthCm?: number; heightCm?: number; offsetFromCollarCm?: number }> = {}
    try {
      perSizeOverrides = JSON.parse(p.perSizeOverridesJson || '{}')
    } catch {
      perSizeOverrides = {}
    }
    return {
      ...p,
      perSizeOverrides,
      diagramSvg: buildGarmentPlacementSvg(p)
    }
  })

  const designThumbnailDataUrl = await loadThumbnailDataUrl(row.designImagePath)

  return {
    orderId: row.id,
    orderNumber: row.orderNumber,
    orderDate: row.orderDate,
    dueDate: row.dueDate,
    priority: row.priority,
    sourceType: row.sourceType,
    customerName: showCustomerName ? row.customerName : 'عميل سري',
    showCustomerName,
    pressType: row.pressType,
    productName: row.productName,
    fabricType: row.fabricType,
    designName: row.designName,
    designVersion: row.designVersion,
    designImagePath: row.designImagePath,
    artworkFilePath: row.artworkFilePath,
    designThumbnailDataUrl,
    customerApproved: Boolean(row.customerApproved),
    customerApprovedAt: row.customerApprovedAt,
    goodQty: row.goodQty,
    grossQty,
    curingTempC: row.curingTempC,
    curingTimeSec: row.curingTimeSec,
    squeegeeNotes: row.squeegeeNotes || defaultSqueegee,
    copies,
    printCount: row.printCount,
    code128Svg: generateCode128Svg(row.orderNumber),
    missingWarnings,
    matrix,
    positions,
    colors: colors.map((c) => ({
      ...c,
      isUnderbase: Boolean(c.isUnderbase),
      flashAfter: Boolean(c.flashAfter)
    })),
    technicianNotes: notes.map((n) => n.noteText)
  }
}
