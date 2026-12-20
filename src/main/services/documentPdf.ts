import type Database from 'better-sqlite3'
import { writeFile } from 'fs/promises'
import type { DocxBlock, DocxDocument } from './documentsExport'
import { getCompanyBranding } from '@main/modules/system/service'
import { MISSING_COMPANY_NAME, printTable, renderPrintShell, printText } from './printShell'

function esc(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** جسم المستند من البلوكات: جداول الطباعة + العناوين + الملاحظات. */
function renderBlocksHtml(blocks: DocxBlock[]): string {
  return blocks
    .map((block) => {
      if (block.kind === 'table') return printTable(block.rows)
      if (block.kind === 'heading') return `<h2>${printText(block.text)}</h2>`
      if (block.kind === 'note') return `<p class="note">${printText(block.text)}</p>`
      return `<p>${printText(block.text)}</p>`
    })
    .join('')
}

/**
 * HTML المستند للطباعة والمعاينة — بيعدي على ورقة A4 الموحّدة (حل 27):
 * هوامش، رأس الشركة، تذييل، RTL، أرقام عربية-هندية، ومفيش صفوف مقطوعة.
 */
export function renderDocumentHtml(sqlite: Database.Database, doc: DocxDocument): string {
  const branding = getCompanyBranding(sqlite)
  return renderPrintShell({
    title: doc.title,
    bodyHtml: renderBlocksHtml(doc.blocks),
    company: {
      name: branding.companyName || MISSING_COMPANY_NAME,
      address: branding.companyAddress || '',
      phone: branding.companyPhone || '',
      taxId: branding.companyTaxId || '',
      commercialReg: branding.companyCommercialReg || '',
      footerNote: branding.printFooterNote || '',
      logoDataUrl: branding.logoDataUrl
    },
    docCode: 'A4'
  })
}

export async function printDocumentToPdf(
  sqlite: Database.Database,
  doc: DocxDocument,
  filePath: string
): Promise<void> {
  const html = renderDocumentHtml(sqlite, doc)
  const { BrowserWindow } = await import('electron')
  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    const pdf = await win.webContents.printToPDF({
      pageSize: 'A4',
      printBackground: true,
      margins: { top: 0.47, bottom: 0.7, left: 0.47, right: 0.47 },
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate: `<div style="width:100%;font-size:8px;color:#4b5563;padding:0 12mm;display:flex;justify-content:space-between;direction:rtl;font-family:Tahoma,Arial,sans-serif;">
        <span>${esc(doc.title)}</span>
        <span>صفحة <span class="pageNumber"></span> من <span class="totalPages"></span></span>
      </div>`
    })
    await writeFile(filePath, pdf)
  } finally {
    win.destroy()
  }
}
