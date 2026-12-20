import type Database from 'better-sqlite3'
import { buildDocxDocument } from './docxWriter'
import { getCompanyBranding } from '@main/modules/system/service'
import { printDocumentToPdf } from './documentPdf'
import { writeDocumentXlsx } from './documentXlsx'
import type { DocxDocument } from './documentsExport'

/**
 * تصدير جدول عام (أي شاشة) إلى PDF / Excel / Word من نفس مصدر البيانات:
 * الشاشة بتبعت العنوان والأعمدة والصفوف كما هي معروضة، والمستند بيتولد
 * من نفس بلوكات المستندات الموحّدة، فالأرقام واحدة في التلات صيغ.
 */
export type DatasetFormat = 'pdf' | 'xlsx' | 'docx'

export interface DatasetExportInput {
  title: string
  subtitle?: string
  columns: string[]
  rows: Array<Array<string | number>>
  format: DatasetFormat
}

export function buildDatasetDocument(input: Omit<DatasetExportInput, 'format'>): DocxDocument {
  const blocks: DocxDocument['blocks'] = []
  if (input.subtitle && input.subtitle.trim()) {
    blocks.push({ kind: 'note', text: input.subtitle.trim() })
  }
  if (input.columns.length === 0 || input.rows.length === 0) {
    blocks.push({ kind: 'note', text: 'لا توجد بيانات للتصدير في الوقت الحالي.' })
  } else {
    blocks.push({
      kind: 'table',
      rows: [input.columns, ...input.rows.map((row) => row.map((cell) => String(cell ?? '')))]
    })
    blocks.push({ kind: 'note', text: `عدد السطور: ${input.rows.length}` })
  }
  return { title: input.title, blocks }
}

export async function exportDataset(
  sqlite: Database.Database,
  input: DatasetExportInput,
  filePath: string
): Promise<{ rows: number }> {
  const doc = buildDatasetDocument(input)
  const branding = getCompanyBranding(sqlite)
  const companyName = branding.companyName.trim() || 'اسم الشركة غير مُعرَّف في الإعدادات'
  const header = {
    name: companyName,
    address: branding.companyAddress,
    phone: branding.companyPhone,
    taxId: branding.companyTaxId,
    commercialReg: branding.companyCommercialReg
  }
  if (input.format === 'xlsx') {
    await writeDocumentXlsx(doc, filePath, header)
  } else if (input.format === 'docx') {
    const { writeFile } = await import('fs/promises')
    const headerBlocks = [
      { kind: 'heading' as const, text: companyName },
      ...(branding.companyAddress || branding.companyPhone
        ? [
            {
              kind: 'paragraph' as const,
              text: [branding.companyAddress, branding.companyPhone].filter(Boolean).join(' — ')
            }
          ]
        : []),
      ...(branding.companyTaxId
        ? [{ kind: 'paragraph' as const, text: `الرقم الضريبي: ${branding.companyTaxId}` }]
        : []),
      ...(branding.companyCommercialReg
        ? [{ kind: 'paragraph' as const, text: `السجل التجاري: ${branding.companyCommercialReg}` }]
        : [])
    ]
    await writeFile(
      filePath,
      buildDocxDocument({ title: doc.title, blocks: [...headerBlocks, ...doc.blocks], creator: companyName })
    )
  } else {
    await printDocumentToPdf(sqlite, doc, filePath)
  }
  return { rows: input.rows.length }
}
