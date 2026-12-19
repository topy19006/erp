/**
 * تفقيط المبالغ: تحويل الرقم لكلام عربي للطباعة على سند التحصيل.
 * المبالغ داخلة بالقرش (×10000 زي باقي البرنامج) والخرج نص عربي فصيح.
 */
const ONES = ['', 'واحد', 'اثنان', 'ثلاثة', 'أربعة', 'خمسة', 'ستة', 'سبعة', 'ثمانية', 'تسعة']
const TEENS = [
  'عشرة',
  'أحد عشر',
  'اثنا عشر',
  'ثلاثة عشر',
  'أربعة عشر',
  'خمسة عشر',
  'ستة عشر',
  'سبعة عشر',
  'ثمانية عشر',
  'تسعة عشر'
]
const TENS = ['', '', 'عشرون', 'ثلاثون', 'أربعون', 'خمسون', 'ستون', 'سبعون', 'ثمانون', 'تسعون']
const HUNDREDS = [
  '',
  'مئة',
  'مئتان',
  'ثلاثمئة',
  'أربعمئة',
  'خمسمئة',
  'ستمئة',
  'سبعمئة',
  'ثمانمئة',
  'تسعمئة'
]

/** 1..999 */
function underThousandToWords(n: number): string {
  const parts: string[] = []
  const hundreds = Math.floor(n / 100)
  const rest = n % 100
  if (hundreds > 0) parts.push(HUNDREDS[hundreds]!)
  if (rest > 0) {
    if (rest < 10) parts.push(ONES[rest]!)
    else if (rest < 20) parts.push(TEENS[rest - 10]!)
    else {
      const ones = rest % 10
      const tens = Math.floor(rest / 10)
      parts.push(ones > 0 ? `${ONES[ones]} و${TENS[tens]}` : TENS[tens]!)
    }
  }
  return parts.join(' و')
}

interface GroupForms {
  one: string
  two: string
  few: string // 3..10
  many: string // 11..99
  hundred: string // 100+
}

const GROUPS: GroupForms[] = [
  { one: '', two: '', few: '', many: '', hundred: '' },
  { one: 'ألف', two: 'ألفان', few: 'آلاف', many: 'ألفًا', hundred: 'ألف' },
  { one: 'مليون', two: 'مليونان', few: 'ملايين', many: 'مليونًا', hundred: 'مليون' },
  { one: 'مليار', two: 'مليار', few: 'مليارات', many: 'مليارًا', hundred: 'مليار' }
]

function groupToWords(count: number, groupIdx: number): string {
  if (count <= 0) return ''
  if (groupIdx === 0) return underThousandToWords(count)
  const forms = GROUPS[groupIdx]!
  if (count === 1) return forms.one
  if (count === 2) return forms.two
  const words = count < 1000 ? underThousandToWords(count) : integerToWords(count)
  const label = count <= 10 ? forms.few : count < 100 ? forms.many : forms.hundred
  return `${words} ${label}`
}

function integerToWords(value: number): string {
  if (value === 0) return 'صفر'
  const groups: number[] = []
  let rest = Math.floor(Math.abs(value))
  while (rest > 0) {
    groups.push(rest % 1000)
    rest = Math.floor(rest / 1000)
  }
  const parts: string[] = []
  for (let i = groups.length - 1; i >= 0; i--) {
    const count = groups[i]!
    if (count === 0) continue
    const words = groupToWords(count, i)
    if (words) parts.push(words)
  }
  return parts.join(' و')
}

/**
 * ١٢٣٤.٥٠ ج → «ألف ومئتان وأربعة وثلاثون جنيهًا مصريًا وخمسون قرشًا لا غير»
 */
export function tafqeetEgp(amountInt: number): string {
  const totalPiastres = Math.round(Math.abs(amountInt) / 100)
  const pounds = Math.floor(totalPiastres / 100)
  const piastres = totalPiastres % 100

  const poundText =
    pounds === 0
      ? 'صفر جنيه'
      : pounds === 1
        ? 'جنيه واحد مصري'
        : pounds === 2
          ? 'جنيهان مصريان'
          : pounds <= 10
            ? `${integerToWords(pounds)} جنيهات مصرية`
            : `${integerToWords(pounds)} جنيهًا مصريًا`

  const piastreText =
    piastres === 0
      ? ''
      : piastres === 1
        ? 'وقرش واحد'
        : piastres === 2
          ? 'وقرشان'
          : piastres <= 10
            ? `و${integerToWords(piastres)} قروش`
            : `و${integerToWords(piastres)} قرشًا`

  return [poundText, piastreText].filter(Boolean).join(' ') + ' لا غير'
}
