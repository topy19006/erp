import type Database from 'better-sqlite3'
import ExcelJS from 'exceljs'
import { existsSync } from 'fs'
import { basename } from 'path'
import { toMoneyInt } from '@shared/money'
import type { UserRole } from '@shared/constants'
import type {
  ExcelImportCommitResultDto,
  ExcelImportErrorDto,
  ExcelImportKind,
  ExcelImportPreviewDto,
  ItemImportRowDto,
  OpeningBalanceImportRowDto,
  PartyImportRowDto
} from '@shared/contracts'
import { findDuplicateParties, previewAndImportParties } from '@main/modules/customers/master'
import { saveItemMaster } from '@main/modules/inventory/inv2'
import { recordStockMovement } from '@main/modules/inventory/service'
import { writeAuditLog } from '@main/services/audit'

/**
 * استيراد من Excel مع تحقق كامل قبل أي كتابة.
 *
 * الخطوة الأولى (preview) بتقرأ الملف وتتحقق من كل صف وترجع الأخطاء بأرقام صفوفها،
 * ومفيش أي كتابة في قاعدة البيانات. الخطوة التانية (commit) بتعيد التحقق على نفس
 * الصفوف وبعدين بتكتب الصفوف السليمة بس في معاملة واحدة.
 * أسماء الأعمدة بتتقبل عربي (زي ملفات التصدير) أو إنجليزي.
 */

type CellRow = Record<string, string | number | null | undefined>

const PARTY_HEADERS: Record<keyof PartyImportRowDto, string[]> = {
  name: ['الاسم', 'اسم', 'name', 'اسم الطرف'],
  phone: ['الهاتف', 'هاتف', 'phone', 'الموبايل', 'موبايل', 'telephone'],
  taxRegNo: ['الرقم الضريبي', 'رقم ضريبي', 'taxRegNo', 'tax_reg_no', 'tax id'],
  partyRole: ['الدور', 'دور', 'partyRole', 'party_role', 'role'],
  partyType: ['النوع', 'نوع', 'partyType', 'party_type', 'type'],
  creditLimitEgp: ['حد الائتمان', 'حد ائتمان', 'creditLimitEgp', 'credit_limit', 'credit limit']
}

const ITEM_HEADERS: Record<keyof ItemImportRowDto, string[]> = {
  sku: ['الكود', 'كود', 'sku', 'code', 'كود الصنف'],
  name: ['الاسم', 'اسم', 'name', 'اسم الصنف'],
  unit: ['الوحدة', 'وحدة', 'unit', 'unit_name'],
  minQty: ['حد أدنى', 'الحد الأدنى', 'minQty', 'min_qty', 'min'],
  maxQty: ['حد أقصى', 'الحد الأقصى', 'maxQty', 'max_qty', 'max'],
  openingQty: ['كمية افتتاحية', 'الكمية الافتتاحية', 'openingQty', 'opening_qty', 'qty'],
  openingUnitCostEgp: ['تكلفة الوحدة', 'سعر الوحدة', 'openingUnitCostEgp', 'unit_cost', 'unitCost']
}

const OPENING_BALANCE_HEADERS: Record<keyof OpeningBalanceImportRowDto, string[]> = {
  partyCode: ['كود الطرف', 'الكود', 'partyCode', 'code', 'party_code'],
  partyName: ['الاسم', 'اسم', 'partyName', 'name', 'party_name'],
  balanceEgp: ['الرصيد', 'الرصيد الافتتاحي', 'balanceEgp', 'balance', 'opening balance'],
  balanceType: ['النوع', 'طبيعة الرصيد', 'balanceType', 'balance_type', 'type'],
  balanceDate: ['التاريخ', 'تاريخ', 'balanceDate', 'date']
}

function normalizeHeader(value: string): string {
  return value
    .replace(/[\u0640]/g, '')
    .replace(/[إأآ]/g, 'ا')
    .replace(/ى/g, 'ي')
    .replace(/ة/g, 'ه')
    .replace(/[\s_\-.:()]/g, '')
    .trim()
    .toLowerCase()
}

function cellText(value: ExcelJS.CellValue): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (value instanceof Date) return value.toISOString().slice(0, 10)
  if (typeof value === 'object') {
    const obj = value as unknown as Record<string, unknown>
    if (typeof obj.text === 'string') return obj.text.trim()
    if (obj.result !== undefined) return cellText(obj.result as ExcelJS.CellValue)
    if (Array.isArray(obj.richText)) {
      return obj.richText
        .map((part) => (typeof part.text === 'string' ? part.text : ''))
        .join('')
        .trim()
    }
  }
  return String(value).trim()
}

function mapRow(
  headers: Map<string, string>,
  row: ExcelJS.Row,
  aliases: Record<string, string[]>
): CellRow {
  const out: CellRow = {}
  for (const field of Object.keys(aliases)) {
    const headerKey = headers.get(field)
    if (!headerKey) {
      out[field] = null
      continue
    }
    const column = Number(headerKey)
    out[field] = cellText(row.getCell(column).value)
  }
  return out
}

function buildHeaderIndex(
  headerRow: ExcelJS.Row,
  aliases: Record<string, string[]>
): Map<string, string> {
  const wanted = new Map<string, string>()
  for (const [field, names] of Object.entries(aliases)) {
    for (const name of names) wanted.set(normalizeHeader(name), field)
  }
  const found = new Map<string, string>()
  headerRow.eachCell((cell, colNumber) => {
    const field = wanted.get(normalizeHeader(cellText(cell.value)))
    if (field && !found.has(field)) found.set(field, String(colNumber))
  })
  return found
}

async function readSheetRows(
  filePath: string,
  aliases: Record<string, string[]>
): Promise<{ rows: CellRow[]; missingHeaders: string[] }> {
  if (!existsSync(filePath)) throw new Error('ملف الاستيراد غير موجود')
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.readFile(filePath)
  const ws = wb.worksheets[0]
  if (!ws) throw new Error('الملف لا يحتوي على أي ورقة عمل')

  const headerRow = ws.getRow(1)
  const headers = buildHeaderIndex(headerRow, aliases)
  const missingHeaders = Object.keys(aliases).filter((field) => !headers.has(field))

  const rows: CellRow[] = []
  for (let i = 2; i <= ws.rowCount; i++) {
    const row = ws.getRow(i)
    const mapped = mapRow(headers, row, aliases)
    const hasAny = Object.values(mapped).some((v) => v !== null && String(v).trim() !== '')
    if (hasAny) rows.push(mapped)
  }
  return { rows, missingHeaders }
}

function num(value: string | number | null | undefined, fallback = 0): number {
  if (value === null || value === '') return fallback
  const parsed = Number(String(value).replace(/,/g, '').trim())
  return Number.isFinite(parsed) ? parsed : Number.NaN
}

function normalizeRole(raw: string | number | null | undefined): PartyImportRowDto['partyRole'] {
  const v = String(raw ?? '').trim().toLowerCase()
  if (['supplier', 'مورد', 'موردين'].includes(v)) return 'supplier'
  if (['both', 'عميل ومورد', 'both'].includes(v)) return 'both'
  return 'customer'
}

function normalizePartyType(raw: string | number | null | undefined): PartyImportRowDto['partyType'] {
  const v = String(raw ?? '').trim().toLowerCase()
  if (['individual', 'فرد', 'شخص'].includes(v)) return 'individual'
  return 'company'
}

function normalizeBalanceType(raw: string | number | null | undefined): 'debit' | 'credit' {
  const v = String(raw ?? '').trim().toLowerCase()
  if (['credit', 'دائن', 'له'].includes(v)) return 'credit'
  return 'debit'
}

export async function previewImportFile(
  sqlite: Database.Database,
  filePath: string,
  kind: ExcelImportKind
): Promise<ExcelImportPreviewDto> {
  const fileName = basename(filePath)
  const errors: ExcelImportErrorDto[] = []
  const result: ExcelImportPreviewDto = {
    kind,
    fileName,
    totalRows: 0,
    validCount: 0,
    errors,
    parties: [],
    items: [],
    openingBalances: []
  }

  if (kind === 'parties') {
    const { rows, missingHeaders } = await readSheetRows(filePath, PARTY_HEADERS)
    result.totalRows = rows.length
    if (missingHeaders.includes('name')) {
      errors.push({ rowIndex: 1, label: '', error: 'عمود «الاسم» مطلوب في الملف' })
      return result
    }
    rows.forEach((row, idx) => {
      const name = String(row.name ?? '').trim()
      if (!name) {
        errors.push({ rowIndex: idx + 2, label: '', error: 'الاسم مطلوب' })
        return
      }
      const creditLimitEgp = num(row.creditLimitEgp, 0)
      if (Number.isNaN(creditLimitEgp) || creditLimitEgp < 0) {
        errors.push({ rowIndex: idx + 2, label: name, error: 'حد الائتمان لازم يكون رقماً موجباً' })
        return
      }
      const phone = String(row.phone ?? '').trim()
      const taxRegNo = String(row.taxRegNo ?? '').trim()
      const dups = findDuplicateParties(sqlite, { name, phone, taxRegNo })
      if (dups.length > 0) {
        errors.push({
          rowIndex: idx + 2,
          label: name,
          error: `تكرار محتمل مع ${dups[0]!.code} (${dups[0]!.name})`
        })
        return
      }
      result.parties.push({
        name,
        phone,
        taxRegNo,
        partyRole: normalizeRole(row.partyRole),
        partyType: normalizePartyType(row.partyType),
        creditLimitEgp
      })
    })
    result.validCount = result.parties.length
    return result
  }

  if (kind === 'items') {
    const { rows, missingHeaders } = await readSheetRows(filePath, ITEM_HEADERS)
    result.totalRows = rows.length
    if (missingHeaders.includes('sku') || missingHeaders.includes('name')) {
      errors.push({ rowIndex: 1, label: '', error: 'عمودا «الكود» و«الاسم» مطلوبان في الملف' })
      return result
    }
    const existing = sqlite.prepare(`SELECT 1 FROM items WHERE sku = ? LIMIT 1`)
    const seen = new Set<string>()
    rows.forEach((row, idx) => {
      const sku = String(row.sku ?? '').trim()
      const name = String(row.name ?? '').trim()
      const unit = String(row.unit ?? '').trim() || 'قطعة'
      if (!sku) {
        errors.push({ rowIndex: idx + 2, label: name, error: 'كود الصنف مطلوب' })
        return
      }
      if (!name) {
        errors.push({ rowIndex: idx + 2, label: sku, error: 'اسم الصنف مطلوب' })
        return
      }
      if (seen.has(sku)) {
        errors.push({ rowIndex: idx + 2, label: sku, error: 'الكود مكرر جوه نفس الملف' })
        return
      }
      if (existing.get(sku)) {
        errors.push({ rowIndex: idx + 2, label: sku, error: 'يوجد صنف بنفس الكود بالفعل' })
        return
      }
      const minQty = num(row.minQty, 0)
      const maxQty = num(row.maxQty, 0)
      const openingQty = num(row.openingQty, 0)
      const openingUnitCostEgp = num(row.openingUnitCostEgp, 0)
      if ([minQty, maxQty, openingQty, openingUnitCostEgp].some((v) => Number.isNaN(v) || v < 0)) {
        errors.push({
          rowIndex: idx + 2,
          label: sku,
          error: 'الكميات والتكلفة لازم تكون أرقاماً موجبة'
        })
        return
      }
      seen.add(sku)
      result.items.push({ sku, name, unit, minQty, maxQty, openingQty, openingUnitCostEgp })
    })
    result.validCount = result.items.length
    return result
  }

  const { rows, missingHeaders } = await readSheetRows(filePath, OPENING_BALANCE_HEADERS)
  result.totalRows = rows.length
  if (missingHeaders.includes('balanceEgp')) {
    errors.push({ rowIndex: 1, label: '', error: 'عمود «الرصيد» مطلوب في الملف' })
    return result
  }
  const byCode = sqlite.prepare(
    `SELECT id FROM parties WHERE code = ? AND deleted_at IS NULL LIMIT 1`
  )
  const byName = sqlite.prepare(
    `SELECT id FROM parties WHERE name = ? AND deleted_at IS NULL LIMIT 1`
  )
  rows.forEach((row, idx) => {
    const partyCode = String(row.partyCode ?? '').trim()
    const partyName = String(row.partyName ?? '').trim()
    const balanceEgp = num(row.balanceEgp, Number.NaN)
    if (Number.isNaN(balanceEgp)) {
      errors.push({ rowIndex: idx + 2, label: partyCode || partyName, error: 'الرصيد لازم يكون رقماً' })
      return
    }
    const exists =
      (partyCode && byCode.get(partyCode)) || (partyName && byName.get(partyName)) || null
    if (!exists) {
      errors.push({
        rowIndex: idx + 2,
        label: partyCode || partyName,
        error: 'الطرف غير موجود في دليل الأطراف (راجع الكود أو الاسم)'
      })
      return
    }
    const rawDate = String(row.balanceDate ?? '').trim()
    const balanceDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : ''
    if (rawDate && !balanceDate) {
      errors.push({ rowIndex: idx + 2, label: partyCode || partyName, error: 'التاريخ لازم يكون YYYY-MM-DD' })
      return
    }
    result.openingBalances.push({
      partyCode,
      partyName,
      balanceEgp,
      balanceType: normalizeBalanceType(row.balanceType),
      balanceDate
    })
  })
  result.validCount = result.openingBalances.length
  return result
}

export function commitImport(
  sqlite: Database.Database,
  actorUserId: number,
  actorRole: UserRole,
  kind: ExcelImportKind,
  payload: {
    parties?: PartyImportRowDto[]
    items?: ItemImportRowDto[]
    openingBalances?: OpeningBalanceImportRowDto[]
  }
): ExcelImportCommitResultDto {
  const errors: ExcelImportErrorDto[] = []
  let importedCount = 0

  if (kind === 'parties') {
    const rows = payload.parties ?? []
    if (rows.length === 0) return { kind, importedCount: 0, errors }
    const res = previewAndImportParties(sqlite, actorUserId, rows, true)
    importedCount = res.importedCount
    for (const err of res.errors) {
      errors.push({ rowIndex: err.rowIndex, label: err.name, error: err.error })
    }
  } else if (kind === 'items') {
    const rows = payload.items ?? []
    const existing = sqlite.prepare(`SELECT 1 FROM items WHERE sku = ? LIMIT 1`)
    rows.forEach((row, idx) => {
      if (existing.get(row.sku)) {
        errors.push({ rowIndex: idx + 1, label: row.sku, error: 'يوجد صنف بنفس الكود بالفعل' })
        return
      }
      try {
        const saved = saveItemMaster(sqlite, actorUserId, {
          sku: row.sku,
          name: row.name,
          unit: row.unit,
          category: 'general',
          minQty: row.minQty,
          maxQty: row.maxQty
        })
        if (row.openingQty > 0) {
          recordStockMovement(sqlite, actorUserId, actorRole, {
            itemId: saved.id,
            movementType: 'adjustment',
            qty: row.openingQty,
            unitCost: row.openingUnitCostEgp
          })
        }
        importedCount++
      } catch (err) {
        errors.push({
          rowIndex: idx + 1,
          label: row.sku,
          error: err instanceof Error ? err.message : String(err)
        })
      }
    })
  } else {
    const rows = payload.openingBalances ?? []
    const byCode = sqlite.prepare(
      `SELECT id FROM parties WHERE code = ? AND deleted_at IS NULL LIMIT 1`
    )
    const byName = sqlite.prepare(
      `SELECT id FROM parties WHERE name = ? AND deleted_at IS NULL LIMIT 1`
    )
    const update = sqlite.prepare(
      `UPDATE parties SET opening_balance_int = ?, opening_balance_type = ?, opening_balance_date = ? WHERE id = ?`
    )
    const tx = sqlite.transaction(() => {
      rows.forEach((row, idx) => {
        const found =
          (row.partyCode && (byCode.get(row.partyCode) as { id: number } | undefined)) ||
          (row.partyName && (byName.get(row.partyName) as { id: number } | undefined)) ||
          null
        if (!found) {
          errors.push({
            rowIndex: idx + 1,
            label: row.partyCode || row.partyName,
            error: 'الطرف غير موجود في دليل الأطراف'
          })
          return
        }
        update.run(toMoneyInt(row.balanceEgp), row.balanceType, row.balanceDate, found.id)
        importedCount++
      })
    })
    tx()
  }

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'IMPORT_EXCEL',
    tableName: kind,
    recordId: 'batch',
    newValue: { importedCount, errorCount: errors.length }
  })

  return { kind, importedCount, errors }
}
