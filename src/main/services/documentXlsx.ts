import ExcelJS from 'exceljs'
import type { DocxDocument } from './documentsExport'

/**
 * نفس بيانات المستند تطلع Excel (حل 25): عنوان، عناوين أقسام، وجداول —
 * من نفس البلوكات اللي بيطلع منها الـPDF والـWord، فالأرقام واحدة في التلاتة.
 */
export async function writeDocumentXlsx(doc: DocxDocument, filePath: string): Promise<void> {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = 'ALLAM Textile ERP'
  const sheet = workbook.addWorksheet('المستند', { views: [{ rightToLeft: true }] })

  const titleRow = sheet.addRow([doc.title])
  titleRow.font = { name: 'Cairo', size: 14, bold: true }
  sheet.addRow([])

  for (const block of doc.blocks) {
    if (block.kind === 'table') {
      block.rows.forEach((row, index) => {
        const added = sheet.addRow(row)
        if (index === 0) {
          added.font = { name: 'Cairo', size: 11, bold: true }
          added.eachCell((cell) => {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } }
            cell.border = {
              top: { style: 'thin', color: { argb: 'FF94A3B8' } },
              left: { style: 'thin', color: { argb: 'FF94A3B8' } },
              bottom: { style: 'thin', color: { argb: 'FF94A3B8' } },
              right: { style: 'thin', color: { argb: 'FF94A3B8' } }
            }
          })
        }
      })
      sheet.addRow([])
      continue
    }
    if (block.kind === 'heading') {
      const heading = sheet.addRow([block.text])
      heading.font = { name: 'Cairo', size: 12, bold: true }
      continue
    }
    const row = sheet.addRow([block.text])
    row.font = { name: 'Cairo', size: 10, italic: block.kind === 'note', color: { argb: 'FF4B5563' } }
  }

  sheet.columns.forEach((column) => {
    column.width = 22
  })

  await workbook.xlsx.writeFile(filePath)
}
