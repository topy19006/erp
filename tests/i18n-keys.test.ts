import { describe, expect, it } from 'vitest'
import { readFileSync, readdirSync, statSync } from 'fs'
import { join, relative } from 'path'
import { ar } from '../src/renderer/src/locales/ar'
import { en } from '../src/renderer/src/locales/en'
import {
  DEPARTMENTS,
  EXPENSE_CATEGORIES,
  INVENTORY_MOVEMENT_TYPES,
  ORDER_STATUSES,
  REPORT_TYPES,
  ROLES,
  ROLL_STATUSES
} from '@shared/constants'

/**
 * Guards against raw i18n keys leaking into the UI.
 *
 * The app renders Arabic by default with `fallbackLng: 'ar'`, so a key that exists in
 * neither catalogue is printed literally (e.g. "reports.types.stock_by_location").
 * These tests fail when that happens again:
 *  1. every key the code references with t('…') must exist in the Arabic catalogue;
 *  2. every value of an enum used to build a key (REPORT_TYPES, ORDER_STATUSES) must exist;
 *  3. English must never reference a key the Arabic fallback does not define.
 */

type LocaleTree = { [key: string]: string | LocaleTree }

function flattenKeys(tree: LocaleTree, prefix = ''): string[] {
  return Object.entries(tree).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return typeof value === 'string' ? [path] : flattenKeys(value, path)
  })
}

const arKeys = new Set(flattenKeys(ar as unknown as LocaleTree))
const enKeys = new Set(flattenKeys(en as unknown as LocaleTree))

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = join(dir, entry)
    if (statSync(full).isDirectory()) return sourceFiles(full)
    return /\.(ts|tsx)$/.test(entry) ? [full] : []
  })
}

/** Collect static t('key') / t("key") references; template literals are checked separately. */
function collectStaticKeys(): Map<string, string[]> {
  const found = new Map<string, string[]>()
  for (const file of sourceFiles(join(__dirname, '..', 'src', 'renderer', 'src'))) {
    if (file.includes(`${'locales'}`)) continue
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(/\bt\(\s*(['"])([^'"`$]+)\1/g)) {
      const key = match[2]
      if (!key) continue
      if (!key.includes('.')) continue
      const where = relative(join(__dirname, '..'), file)
      found.set(key, [...(found.get(key) ?? []), where])
    }
  }
  return found
}

describe('i18n catalogues', () => {
  it('defines every key the English catalogue uses in the Arabic fallback', () => {
    const missing = [...enKeys].filter((key) => !arKeys.has(key)).sort()
    expect(missing, `English keys with no Arabic fallback: ${missing.join(', ')}`).toEqual([])
  })

  it('defines a label for every report type', () => {
    const missing = REPORT_TYPES.filter((type) => !arKeys.has(`reports.types.${type}`))
    expect(missing, `Report tabs without an Arabic label: ${missing.join(', ')}`).toEqual([])
  })

  it('defines a label for every production order status', () => {
    const missing = ORDER_STATUSES.filter((status) => !arKeys.has(`productionStatus.${status}`))
    expect(missing, `Order statuses without an Arabic label: ${missing.join(', ')}`).toEqual([])
  })

  it('defines a label for every department', () => {
    const missing = DEPARTMENTS.filter((d) => !arKeys.has(`departments.${d}`))
    expect(missing, `Departments without an Arabic label: ${missing.join(', ')}`).toEqual([])
  })

  it('defines a label for every department status the modules can write', () => {
    // أوامر DTF والقص والنقش بتكتب حالات قسم إضافية (approved) فوق حالات النواة المشتركة.
    const statuses = [...ORDER_STATUSES, 'approved']
    const missing = statuses.filter((status) => !arKeys.has(`productionStatus.${status}`))
    expect(missing, `Statuses without an Arabic label: ${missing.join(', ')}`).toEqual([])
  })

  it('defines a label for every inventory movement type', () => {
    const missing = INVENTORY_MOVEMENT_TYPES.filter(
      (t) => !arKeys.has(`inventory.operations.${t}`) && !arKeys.has(`inventory.${t}`)
    )
    expect(missing, `Movement types without an Arabic label: ${missing.join(', ')}`).toEqual([])
  })

  it('defines a label for every roll status and user role', () => {
    const missing = [
      ...ROLL_STATUSES.map((s) => `inventory.rollStatuses.${s}`),
      ...ROLES.map((r) => `roles.${r}`)
    ].filter((key) => !arKeys.has(key))
    expect(missing, `Missing labels: ${missing.join(', ')}`).toEqual([])
  })

  it('defines a label for every expense category', () => {
    const missing = EXPENSE_CATEGORIES.filter((c) => !arKeys.has(`expenses.categories.${c}`))
    expect(missing, `Expense categories without an Arabic label: ${missing.join(', ')}`).toEqual([])
  })

  it('resolves every static t() key used by the renderer', () => {
    const used = collectStaticKeys()
    const missing = [...used.keys()].filter((key) => !arKeys.has(key)).sort()
    expect(missing, `Keys with no Arabic string (they would render literally): ${missing.join(', ')}`).toEqual([])
  })

  it('never stores a raw key as a translated value', () => {
    const keyLike = /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9_]+)+$/
    const offenders: string[] = []
    const walk = (tree: LocaleTree, prefix = ''): void => {
      for (const [key, value] of Object.entries(tree)) {
        const path = prefix ? `${prefix}.${key}` : key
        if (typeof value === 'string') {
          if (keyLike.test(value.trim())) offenders.push(`${path} = ${value}`)
        } else {
          walk(value, path)
        }
      }
    }
    walk(ar as unknown as LocaleTree)
    walk(en as unknown as LocaleTree)
    expect(offenders, `Values that look like raw keys: ${offenders.join(', ')}`).toEqual([])
  })
})
