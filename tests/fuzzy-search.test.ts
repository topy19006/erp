import { describe, expect, it } from 'vitest'
import { createArabicFuse, fuzzySearch, normalizeArabicSearch } from '@renderer/lib/fuzzy'

interface Party {
  id: number
  name: string
  code: string
  phone: string
}

const parties: Party[] = [
  { id: 1, name: 'شركة النصر للنسيج', code: 'CUS-0001', phone: '01012379950' },
  { id: 2, name: 'أحمد محمد علام', code: 'CUS-0002', phone: '01112223334' },
  { id: 3, name: 'مصنع الدلتا للتريكو', code: 'CUS-0003', phone: '01234567890' },
  { id: 4, name: 'مصطفى إبراهيم', code: 'SUP-0004', phone: '01555667788' },
  { id: 5, name: 'فاطمة السيد', code: 'CUS-0005', phone: '01098765432' }
]

const fuse = createArabicFuse(parties, { keys: ['name', 'code', 'phone'] })

function names(query: string): string[] {
  return fuzzySearch(fuse, query).map((p) => p.name)
}

describe('تطبيع البحث العربي', () => {
  it('يشيل التشكيل والتطويل', () => {
    expect(normalizeArabicSearch('مُحَمَّــد')).toBe(normalizeArabicSearch('محمد'))
    expect(normalizeArabicSearch('مُحَمَّد')).toBe('محمد')
  })

  it('يوحّد الألف والهمزة', () => {
    expect(normalizeArabicSearch('أحمد')).toBe(normalizeArabicSearch('احمد'))
    expect(normalizeArabicSearch('إبراهيم')).toBe('ابراهيم')
    expect(normalizeArabicSearch('آمنة')).toBe('امنه')
  })

  it('يوحّد التاء المربوطة والياء', () => {
    expect(normalizeArabicSearch('فاطمة')).toBe(normalizeArabicSearch('فاطمه'))
    expect(normalizeArabicSearch('مصطفى')).toBe(normalizeArabicSearch('مصطفي'))
  })

  it('يحوّل الأرقام العربية الهندية لإنجليزية', () => {
    expect(normalizeArabicSearch('٠١٠١٢٣٧٩٩٥٠')).toBe('01012379950')
    expect(normalizeArabicSearch('كود ١٢٣')).toBe('كود 123')
  })

  it('يشيل الترقيم والمسافات الزيادة', () => {
    expect(normalizeArabicSearch('  النصر   للنسيج!! ')).toBe('النصر للنسيج')
  })
})

describe('البحث الضبابي في قائمة العملاء', () => {
  it('يلاقي العميل بأي شكل من أشكال الحروف', () => {
    expect(names('احمد')).toContain('أحمد محمد علام')
    expect(names('مصطفي')).toContain('مصطفى إبراهيم')
  })

  it('يتسامح مع غلطة إملائية بسيطة', () => {
    expect(names('النصر للنسج')).toContain('شركة النصر للنسيج')
    expect(names('الدلتا للتريكه')).toContain('مصنع الدلتا للتريكو')
  })

  it('يبحث بالتليفون المكتوب بالأرقام العربية', () => {
    expect(names('٠١٠١٢٣٧٩٩٥٠')).toEqual(['شركة النصر للنسيج'])
  })

  it('يبحث بكود العميل', () => {
    expect(names('sup 0004')).toContain('مصطفى إبراهيم')
  })

  it('يرجع كل العناصر لو الاستعلام فاضي', () => {
    expect(fuzzySearch(fuse, '   ')).toHaveLength(parties.length)
  })

  it('يرجع نتيجة فاضية لاستعلام مش موجود', () => {
    expect(fuzzySearch(fuse, 'ززززززز')).toHaveLength(0)
  })

  it('يرتب المطابقة الأقرب الأول', () => {
    const result = names('مصطفى')
    expect(result[0]).toBe('مصطفى إبراهيم')
  })

  it('يشتغل على أي شكل عناصر، مش على العملاء بس', () => {
    const materials = [
      { id: 1, title: 'حبر بلاستيزول أبيض' },
      { id: 2, title: 'شبك حرير 77T' }
    ]
    const materialFuse = createArabicFuse(materials, { keys: ['title'] })
    expect(fuzzySearch(materialFuse, 'حبر بلاستزول').map((m) => m.id)).toEqual([1])
  })
})
