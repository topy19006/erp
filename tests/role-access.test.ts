import { describe, expect, it } from 'vitest'
import { getChannelAccess, rolesForAccess } from '@main/ipc/access-matrix'

function allowed(channel: string, role: 'admin' | 'manager' | 'accountant' | 'storekeeper' | 'operator'): boolean {
  const access = getChannelAccess(channel)
  if (access.kind === 'public') return true
  const roles = access.kind === 'roles' ? access.roles : rolesForAccess(access)
  return roles.includes(role)
}

describe('حدود الأدوار: الصنايعي مايشوفش مرتبات ولا أرباح، والمحاسب مايشوفش النظام', () => {
  it('مشرف التشغيل ممنوع من المرتبات والحضور والربحية', () => {
    expect(allowed('hr:list-payroll', 'operator')).toBe(false)
    expect(allowed('hr:print-payslip', 'operator')).toBe(false)
    expect(allowed('hr:list-employees', 'operator')).toBe(false)
    expect(allowed('profitability:report', 'operator')).toBe(false)
  })

  it('أمين المخزن ممنوع من الربحية لكن بيشوف المخزن', () => {
    expect(allowed('profitability:report', 'storekeeper')).toBe(false)
    expect(allowed('inventory:list-items', 'storekeeper')).toBe(true)
  })

  it('المحاسب ممنوع من إعدادات النظام والمستخدمين، ومسموح له بالمرتبات والربحية', () => {
    expect(allowed('settings:update', 'accountant')).toBe(false)
    expect(allowed('users:list', 'accountant')).toBe(false)
    expect(allowed('hr:list-payroll', 'accountant')).toBe(true)
    expect(allowed('profitability:report', 'accountant')).toBe(true)
  })

  it('المدير مسموح له بالربحية والمرتبات وممنوع من المستخدمين', () => {
    expect(allowed('profitability:report', 'manager')).toBe(true)
    expect(allowed('hr:list-payroll', 'manager')).toBe(true)
    expect(allowed('users:list', 'manager')).toBe(false)
  })
})
