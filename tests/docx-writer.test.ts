import { describe, expect, it } from 'vitest'
import { buildDocxDocument, buildZip } from '@main/services/docxWriter'

/** قارئ ZIP بسيط للاختبار: بيقرا الملفات المخزّنة (store) من الـcentral directory. */
function readZipEntries(buf: Buffer): Map<string, string> {
  const entries = new Map<string, string>()
  let offset = 0
  while (offset + 30 <= buf.length && buf.readUInt32LE(offset) === 0x04034b50) {
    const method = buf.readUInt16LE(offset + 8)
    const size = buf.readUInt32LE(offset + 18)
    const nameLen = buf.readUInt16LE(offset + 26)
    const extraLen = buf.readUInt16LE(offset + 28)
    const name = buf.subarray(offset + 30, offset + 30 + nameLen).toString('utf8')
    const dataStart = offset + 30 + nameLen + extraLen
    const data = buf.subarray(dataStart, dataStart + size)
    if (method !== 0) throw new Error('compressed entry')
    entries.set(name, data.toString('utf8'))
    offset = dataStart + size
  }
  return entries
}

describe('كاتب Word (.docx)', () => {
  it('بيطلع ZIP قياسي فيه كل ملفات الـdocx المطلوبة', () => {
    const buf = buildDocxDocument({
      title: 'أمر إنتاج',
      blocks: [
        { kind: 'heading', text: 'أمر إنتاج SS-2026-0009' },
        { kind: 'paragraph', text: 'العميل: شركة النيل للملابس' },
        {
          kind: 'table',
          rows: [
            ['المقاس', 'الكمية'],
            ['M', '150'],
            ['L', '150']
          ]
        },
        { kind: 'note', text: 'الأسعار مجمّدة على الأمر وقت الموافقة' }
      ]
    })

    // توقيع ZIP
    expect(buf.readUInt32LE(0)).toBe(0x04034b50)
    const entries = readZipEntries(buf)
    expect([...entries.keys()].sort()).toEqual([
      '[Content_Types].xml',
      '_rels/.rels',
      'docProps/app.xml',
      'docProps/core.xml',
      'word/_rels/document.xml.rels',
      'word/document.xml',
      'word/styles.xml'
    ])
  })

  it('العربي RTL والنصوص والجداول موجودة في document.xml', () => {
    const buf = buildDocxDocument({
      title: 'فاتورة',
      blocks: [
        { kind: 'heading', text: 'فاتورة INV-2026-0001' },
        { kind: 'table', rows: [['البند', 'القيمة'], ['إجمالي', '11,400.00']] }
      ]
    })
    const doc = readZipEntries(buf).get('word/document.xml')!
    expect(doc).toContain('w:bidi')
    expect(doc).toContain('w:rtl')
    expect(doc).toContain('فاتورة INV-2026-0001')
    expect(doc).toContain('11,400.00')
    expect(doc).toContain('<w:tbl>')
    expect(doc).toContain('bidiVisual')
  })

  it('بيهرب حروف XML بدل ما تكسر الملف', () => {
    const buf = buildDocxDocument({
      title: 'test',
      blocks: [{ kind: 'paragraph', text: 'خصم < 5% & رسوم > 0' }]
    })
    const doc = readZipEntries(buf).get('word/document.xml')!
    expect(doc).toContain('&lt; 5% &amp; رسوم &gt; 0')
    expect(doc).not.toContain('خصم < 5%')
  })

  it('buildZip بيرتب الـcentral directory صح مع أكتر من ملف', () => {
    const buf = buildZip([
      { name: 'a.txt', data: Buffer.from('أهلاً') },
      { name: 'b/c.txt', data: Buffer.from('hello') }
    ])
    const entries = readZipEntries(buf)
    expect(entries.get('a.txt')).toBe('أهلاً')
    expect(entries.get('b/c.txt')).toBe('hello')
    // end of central directory
    expect(buf.readUInt32LE(buf.length - 22)).toBe(0x06054b50)
    expect(buf.readUInt16LE(buf.length - 22 + 10)).toBe(2)
  })
})
