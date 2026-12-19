import { describe, expect, it } from 'vitest'
import { ensureSchemaAndIndexes, openDatabase } from '@main/db/client'
import { seedDatabaseIfEmpty } from '@main/db/seed'
import { toMoneyInt } from '@shared/money'
import {
  buildCogsReport,
  getCogsRows,
  normalizeCogsMode,
  pickCogsCostInt,
  readCogsMode
} from '@main/modules/reports/cogs'

describe('أوضاع تكلفة البضاعة المبيعة', () => {
  it('بيقرأ الأوضاع التلاتة وأي قيمة غلط بترجع هجين', () => {
    expect(normalizeCogsMode('estimated')).toBe('estimated')
    expect(normalizeCogsMode('ACTUAL')).toBe('actual')
    expect(normalizeCogsMode('hybrid')).toBe('hybrid')
    expect(normalizeCogsMode('')).toBe('hybrid')
    expect(normalizeCogsMode('anything')).toBe('hybrid')
  })

  it('تقديري بياخد التقديري، فعلي بياخد الفعلي، هجين بياخد الفعلي لو موجود', () => {
    const row = { estimatedCostInt: toMoneyInt(1000), actualCostInt: toMoneyInt(1300), hasActualConsumption: true }
    expect(pickCogsCostInt('estimated', row)).toBe(toMoneyInt(1000))
    expect(pickCogsCostInt('actual', row)).toBe(toMoneyInt(1300))
    expect(pickCogsCostInt('hybrid', row)).toBe(toMoneyInt(1300))
  })

  it('هجين بيرجع للتقديري لو مفيش صرف فعلي', () => {
    const row = { estimatedCostInt: toMoneyInt(1000), actualCostInt: 0, hasActualConsumption: false }
    expect(pickCogsCostInt('hybrid', row)).toBe(toMoneyInt(1000))
  })
})

describe('تقرير COGS على أوامر الإنتاج', () => {
  function setup(): { sqlite: ReturnType<typeof openDatabase>['sqlite'] } {
    const ctx = openDatabase(':memory:')
    ensureSchemaAndIndexes(ctx.sqlite)
    seedDatabaseIfEmpty(ctx.sqlite)
    const nowIso = new Date().toISOString()
    const c = ctx.sqlite
      .prepare(
        `INSERT INTO customers (code, name, phone, balance_int, created_at) VALUES ('C-COGS', 'عميل التكلفة', '01000001010', 0, ?)`
      )
      .run(nowIso)
    const customerId = Number(c.lastInsertRowid)

    const mk = (num: string, est: number, act: number, selling: number): number => {
      const r = ctx.sqlite
        .prepare(
          `INSERT INTO production_orders (order_number, customer_id, department, status, start_date, due_date, qty,
             estimated_cost_int, actual_cost_int, selling_price_int, profit_int, profit_margin_pct_int, created_at)
           VALUES (?, ?, 'sewing_own', 'in_progress', '2026-02-01', '2026-02-10', 100, ?, ?, ?, 0, 0, ?)`
        )
        .run(num, customerId, toMoneyInt(est), toMoneyInt(act), toMoneyInt(selling), nowIso)
      return Number(r.lastInsertRowid)
    }

    const withActual = mk('PO-COGS-1', 1000, 1300, 2000)
    mk('PO-COGS-2', 800, 0, 1500)

    // أمر عليه تكلفة فعلية مسجلة على بنود التكلفة
    ctx.sqlite
      .prepare(
        `INSERT INTO order_cost_lines (production_order_id, category, description, estimated_int, actual_int)
         VALUES (?, 'materials', 'قماش', ?, ?)`
      )
      .run(withActual, toMoneyInt(1000), toMoneyInt(1300))

    return { sqlite: ctx.sqlite }
  }

  it('الإعداد الافتراضي هجين', () => {
    const { sqlite } = setup()
    expect(readCogsMode(sqlite)).toBe('hybrid')
    sqlite.close()
  })

  it('التلات أوضاع بتدي تكلفة مختلفة على نفس الأوامر', () => {
    const { sqlite } = setup()
    const mine = (rows: ReturnType<typeof getCogsRows>): ReturnType<typeof getCogsRows> =>
      rows.filter((r) => r.orderNumber.startsWith('PO-COGS-'))
    const est = mine(getCogsRows(sqlite, '2026-01-01', '2026-12-31', 'estimated'))
    const act = mine(getCogsRows(sqlite, '2026-01-01', '2026-12-31', 'actual'))
    const hyb = mine(getCogsRows(sqlite, '2026-01-01', '2026-12-31', 'hybrid'))

    const estTotal = est.reduce((s, r) => s + r.cogsInt, 0)
    const actTotal = act.reduce((s, r) => s + r.cogsInt, 0)
    const hybTotal = hyb.reduce((s, r) => s + r.cogsInt, 0)

    expect(estTotal).toBe(toMoneyInt(1800))
    expect(actTotal).toBe(toMoneyInt(1300))
    expect(hybTotal).toBe(toMoneyInt(2100))

    const hyb1 = hyb.find((r) => r.orderNumber === 'PO-COGS-1')!
    const hyb2 = hyb.find((r) => r.orderNumber === 'PO-COGS-2')!
    expect(hyb1.costSource).toBe('فعلي')
    expect(hyb2.costSource).toContain('تقديري')
    expect(hyb1.profitInt).toBe(toMoneyInt(700))
    expect(hyb1.marginPctInt).toBe(350000)
    sqlite.close()
  })

  it('التقرير بيرجّع صفوف وأعمدة وإجماليات، والدور غير المصرح له بيتحجب عنه التكلفة', () => {
    const { sqlite } = setup()
    const admin = buildCogsReport(sqlite, 'admin', '2026-01-01', '2026-12-31', null, 'hybrid')
    expect(admin.reportType).toBe('cogs_summary')
    const myRows = admin.rows.filter((r) => String(r.orderNumber).startsWith('PO-COGS-'))
    expect(myRows).toHaveLength(2)
    expect(admin.columns.map((c) => c.key)).toContain('cogsInt')
    expect(admin.redactedCostFields).toBe(false)

    const op = buildCogsReport(sqlite, 'operator', '2026-01-01', '2026-12-31', null, 'hybrid')
    expect(op.redactedCostFields).toBe(true)
    expect(op.rows.every((r) => r.cogsInt === null)).toBe(true)
    sqlite.close()
  })
})
