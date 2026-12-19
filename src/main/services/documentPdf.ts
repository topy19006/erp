import type Database from 'better-sqlite3'
import { writeFile } from 'fs/promises'
import type { DocxBlock, DocxDocument } from './documentsExport'
import { getCompanyBranding } from '@main/modules/system/service'

function esc(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** HTML للمستند: نفس محتوى Word لكن بتنسيق الطباعة (ترويسة الشركة + تذييل). */
export function renderDocumentHtml(sqlite: Database.Database, doc: DocxDocument): string {
  const branding = getCompanyBranding(sqlite)

  const blocks = doc.blocks
    .map((block: DocxBlock) => {
      if (block.kind === 'table') {
        const rows = block.rows
          .map(
            (row, rowIndex) =>
              `<tr>${row
                .map((cell) =>
                  rowIndex === 0 ? `<th>${esc(cell)}</th>` : `<td>${esc(cell)}</td>`
                )
                .join('')}</tr>`
          )
          .join('')
        return `<table><tbody>${rows}</tbody></table>`
      }
      if (block.kind === 'heading') return `<h2>${esc(block.text)}</h2>`
      if (block.kind === 'note') return `<p class="note">${esc(block.text)}</p>`
      return `<p>${esc(block.text)}</p>`
    })
    .join('')

  const logo = branding.logoDataUrl
    ? `<img src="${branding.logoDataUrl}" alt="logo" class="logo" />`
    : ''

  return `<!doctype html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8" />
<style>
  @page { size: A4; margin: 14mm; }
  body { font-family: Cairo, Tahoma, Arial, sans-serif; color: #111; font-size: 13px; }
  header { display: flex; justify-content: space-between; align-items: center; border-bottom: 2px solid #111; padding-bottom: 8px; margin-bottom: 14px; }
  .logo { height: 54px; object-fit: contain; filter: grayscale(1) brightness(0); }
  .brand { font-size: 18px; font-weight: 800; }
  .brand small { display: block; font-size: 11px; font-weight: 400; color: #444; margin-top: 2px; }
  h2 { font-size: 16px; margin: 14px 0 8px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 10px; }
  th, td { border: 1px solid #94a3b8; padding: 6px 8px; text-align: right; font-variant-numeric: tabular-nums; }
  th { background: #e2e8f0; font-weight: 700; }
  p { margin: 6px 0; line-height: 1.7; }
  .note { color: #444; font-size: 11px; }
  footer { margin-top: 16px; border-top: 1px solid #94a3b8; padding-top: 6px; font-size: 10px; color: #444; display: flex; justify-content: space-between; }
</style></head>
<body>
  <header>
    <div class="brand">${esc(branding.companyName || 'ALLAM Textile ERP')}
      <small>${esc(branding.companyAddress || '')} ${branding.companyPhone ? `— ${esc(branding.companyPhone)}` : ''}</small>
    </div>
    ${logo}
  </header>
  <h1 style="font-size:20px;margin:0 0 10px;">${esc(doc.title)}</h1>
  ${blocks}
  <footer>
    <span>${esc(branding.printFooterNote || '')}</span>
    <span>${new Date().toLocaleDateString('ar-EG')}</span>
  </footer>
</body></html>`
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
      displayHeaderFooter: true,
      headerTemplate: '<div></div>',
      footerTemplate: `<div style="width:100%;font-size:8px;color:#444;padding:0 14mm;display:flex;justify-content:space-between;direction:rtl;font-family:Tahoma,Arial,sans-serif;">
        <span>${doc.title}</span>
        <span>صفحة <span class="pageNumber"></span> من <span class="totalPages"></span></span>
      </div>`
    })
    await writeFile(filePath, pdf)
  } finally {
    win.destroy()
  }
}
