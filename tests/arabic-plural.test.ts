import { describe, expect, it } from 'vitest'
import { arabicCount } from '@renderer/lib/plural'

const FORMS = { one: 'صنف حرج', two: 'صنفان حرجان', few: 'أصناف حرجة', many: 'صنف حرج' }

describe('صيغ العدد العربية', () => {
  it('بيختار المفرد والمثنى والجمع والتمييز صح', () => {
    expect(arabicCount(0, FORMS)).toBe('صنف حرج')
    expect(arabicCount(1, FORMS)).toBe('صنف حرج')
    expect(arabicCount(2, FORMS)).toBe('صنفان حرجان')
    expect(arabicCount(3, FORMS)).toBe('أصناف حرجة')
    expect(arabicCount(10, FORMS)).toBe('أصناف حرجة')
    expect(arabicCount(11, FORMS)).toBe('صنف حرج')
    expect(arabicCount(25, FORMS)).toBe('صنف حرج')
  })
})
