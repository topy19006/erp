/**
 * كاتب ملفات Word (.docx) من غير أي مكتبة خارجية.
 *
 * الـ.docx ملف ZIP قياسي جواه ملفات XML. بنكتب هنا نسخة ZIP بسيطة (من غير ضغط)
 * وبنبني الـXML بالعربي RTL، فالملف بيفتح في Word وأي برنامج بيقرا الصيغة
 * من غير رسائل إصلاح، وبيشتغل أوفلاين تمامًا.
 */

export interface DocxTableBlock {
  kind: 'table'
  /** السطر الأول بيتعرض كرأس جدول بخط عريض. */
  rows: string[][]
  /** نسب عرض الأعمدة (اختياري) — بتتقسم بالتساوي لو مش موجودة. */
  widths?: number[]
}

export interface DocxTextBlock {
  kind: 'heading' | 'paragraph' | 'note'
  text: string
}

export type DocxBlock = DocxTableBlock | DocxTextBlock

const CRC_TABLE = (() => {
  const table = new Int32Array(256)
  for (let i = 0; i < 256; i++) {
    let c = i
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[i] = c
  }
  return table
})()

function crc32(buf: Buffer): number {
  let crc = -1
  for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]!) & 0xff]!
  return (crc ^ -1) >>> 0
}

interface ZipEntry {
  name: string
  data: Buffer
}

/** ZIP بسيط بطريقة store (بدون ضغط) — كافي لملفات Office. */
export function buildZip(entries: ZipEntry[]): Buffer {
  const chunks: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0

  for (const entry of entries) {
    const nameBuf = Buffer.from(entry.name, 'utf8')
    const crc = crc32(entry.data)

    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6) // أسماء UTF-8
    local.writeUInt16LE(0, 8) // store
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(entry.data.length, 18)
    local.writeUInt32LE(entry.data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)

    chunks.push(local, nameBuf, entry.data)

    const cen = Buffer.alloc(46)
    cen.writeUInt32LE(0x02014b50, 0)
    cen.writeUInt16LE(20, 4)
    cen.writeUInt16LE(20, 6)
    cen.writeUInt16LE(0x0800, 8)
    cen.writeUInt16LE(0, 10)
    cen.writeUInt16LE(0, 12)
    cen.writeUInt16LE(0, 14)
    cen.writeUInt32LE(crc, 16)
    cen.writeUInt32LE(entry.data.length, 20)
    cen.writeUInt32LE(entry.data.length, 24)
    cen.writeUInt16LE(nameBuf.length, 28)
    cen.writeUInt16LE(0, 30)
    cen.writeUInt16LE(0, 32)
    cen.writeUInt16LE(0, 34)
    cen.writeUInt16LE(0, 36)
    cen.writeUInt32LE(0, 38)
    cen.writeUInt32LE(offset, 42)
    central.push(cen, nameBuf)

    offset += local.length + nameBuf.length + entry.data.length
  }

  const centralBuf = Buffer.concat(central)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054b50, 0)
  end.writeUInt16LE(0, 4)
  end.writeUInt16LE(0, 6)
  end.writeUInt16LE(entries.length, 8)
  end.writeUInt16LE(entries.length, 10)
  end.writeUInt32LE(centralBuf.length, 12)
  end.writeUInt32LE(offset, 16)
  end.writeUInt16LE(0, 20)

  return Buffer.concat([...chunks, centralBuf, end])
}

/**
 * تاريخ 2026-12-19 جوه فقرة عربية بيتقلب (بيطلع 19-12-2026) لأن الأجزاء
 * بتتقري كأرقام منفصلة. بنعزله بـLRE…PDF عشان يفضل بترتيبه.
 */
function isolateDates(text: string): string {
  return text.replace(/(\d{4}-\d{2}-\d{2})/g, '\u202A$1\u202C')
}

function esc(raw: string): string {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

/** فقرة عربية: اتجاه من اليمين لليسار مع محاذاة يمين. */
function paragraph(text: string, opts: { bold?: boolean; size?: number; note?: boolean } = {}): string {
  const size = opts.size ?? (opts.note ? 18 : 22)
  const bold = opts.bold ? '<w:b/>' : ''
  const color = opts.note ? '<w:color w:val="555555"/>' : ''
  return `<w:p><w:pPr><w:bidi/><w:jc w:val="right"/></w:pPr><w:r><w:rPr><w:rtl/><w:sz w:val="${size}"/><w:szCs w:val="${size}"/>${bold}${color}<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/></w:rPr><w:t xml:space="preserve">${esc(isolateDates(text))}</w:t></w:r></w:p>`
}

function table(rows: string[][], widths?: number[]): string {
  if (rows.length === 0) return ''
  const cols = Math.max(...rows.map((r) => r.length))
  const total = 9360
  const colWidths =
    widths && widths.length === cols
      ? widths.map((w) => Math.round((w / widths.reduce((a, b) => a + b, 0)) * total))
      : Array.from({ length: cols }, () => Math.round(total / cols))

  const border = (side: string) =>
    `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="94A3B8"/>`

  const body = rows
    .map((row, rowIndex) => {
      const isHeader = rowIndex === 0
      const cells = Array.from({ length: cols }, (_, i) => {
        const value = row[i] ?? ''
        return `<w:tc><w:tcPr><w:tcW w:w="${colWidths[i]}" w:type="dxa"/><w:vAlign w:val="center"/>${
          isHeader ? '<w:shd w:val="clear" w:color="auto" w:fill="E2E8F0"/>' : ''
        }</w:tcPr>${paragraph(value, { bold: isHeader, size: 18 })}</w:tc>`
      }).join('')
      return `<w:tr>${cells}</w:tr>`
    })
    .join('')

  return `<w:tbl><w:tblPr><w:bidiVisual/><w:tblW w:w="${total}" w:type="dxa"/><w:tblBorders>${border('top')}${border('left')}${border('bottom')}${border('right')}${border('insideH')}${border('insideV')}</w:tblBorders></w:tblPr>${body}</w:tbl><w:p><w:pPr><w:bidi/></w:pPr></w:p>`
}

export function buildDocxDocument(input: {
  title: string
  blocks: DocxBlock[]
  /** اسم الشركة من الإعدادات (خصائص الملف) — مش اسم مزروع في الكود. */
  creator?: string
}): Buffer {
  const body = input.blocks
    .map((block) => {
      if (block.kind === 'table') return table(block.rows, block.widths)
      if (block.kind === 'heading') return paragraph(block.text, { bold: true, size: 30 })
      if (block.kind === 'note') return paragraph(block.text, { note: true })
      return paragraph(block.text)
    })
    .join('')

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="709" w:footer="709" w:gutter="0"/><w:bidi/></w:sectPr></w:body></w:document>`

  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault></w:docDefaults></w:styles>`

  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`

  const rootRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`

  const documentRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`

  const coreXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${esc(input.title)}</dc:title><dc:creator>${esc(input.creator ?? '')}</dc:creator></cp:coreProperties>`

  const appXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>${esc(input.creator ?? '')}</Application></Properties>`

  return buildZip([
    { name: '[Content_Types].xml', data: Buffer.from(contentTypes, 'utf8') },
    { name: '_rels/.rels', data: Buffer.from(rootRels, 'utf8') },
    { name: 'docProps/core.xml', data: Buffer.from(coreXml, 'utf8') },
    { name: 'docProps/app.xml', data: Buffer.from(appXml, 'utf8') },
    { name: 'word/document.xml', data: Buffer.from(documentXml, 'utf8') },
    { name: 'word/_rels/document.xml.rels', data: Buffer.from(documentRels, 'utf8') },
    { name: 'word/styles.xml', data: Buffer.from(stylesXml, 'utf8') }
  ])
}
