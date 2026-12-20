import type Database from 'better-sqlite3'
import { fromMoneyInt, toMoneyInt } from '@shared/money'
import {
  approvalReasonLabel,
  checkDiscountApproval,
  type ApprovalDecision,
  type ApprovalLimit
} from '@shared/discountApproval'
import { writeAuditLog } from '@main/services/audit'

export interface ApprovalLimitRow extends ApprovalLimit {
  role: string
  maxDiscountAmountEgp: number
  maxDiscountPct: number
  updatedAt: string
}

/** حدود كل الأدوار — الدور اللي لسه محدش حددله حدود بيظهر بقيم صفر. */
export function listApprovalLimits(sqlite: Database.Database): ApprovalLimitRow[] {
  const rows = sqlite
    .prepare(
      `SELECT role, max_discount_amount_int AS maxDiscountAmountInt,
              max_discount_pct_bp AS maxDiscountPctBp, updated_at AS updatedAt
       FROM approval_limits ORDER BY role`
    )
    .all() as Array<ApprovalLimit & { role: string; updatedAt: string }>

  return rows.map((row) => ({
    ...row,
    maxDiscountAmountEgp: fromMoneyInt(row.maxDiscountAmountInt).toNumber(),
    maxDiscountPct: row.maxDiscountPctBp / 100,
    updatedAt: row.updatedAt
  }))
}

export function getApprovalLimit(
  sqlite: Database.Database,
  role: string
): ApprovalLimit | null {
  const row = sqlite
    .prepare(
      `SELECT max_discount_amount_int AS maxDiscountAmountInt,
              max_discount_pct_bp AS maxDiscountPctBp
       FROM approval_limits WHERE role = ?`
    )
    .get(role) as ApprovalLimit | undefined
  return row ?? null
}

/** تحديد حدود دور: المبلغ بالجنيه والنسبة بالمئة — صفر يعني مفيش حد متاح. */
export function setApprovalLimit(
  sqlite: Database.Database,
  actorUserId: number,
  input: { role: string; maxDiscountAmountEgp: number; maxDiscountPct: number }
): ApprovalLimitRow {
  const amountInt = toMoneyInt(Math.max(0, input.maxDiscountAmountEgp || 0))
  const pctBp = Math.round(Math.max(0, input.maxDiscountPct || 0) * 100)
  const now = new Date().toISOString()

  sqlite
    .prepare(
      `INSERT INTO approval_limits (role, max_discount_amount_int, max_discount_pct_bp, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(role) DO UPDATE SET
         max_discount_amount_int = excluded.max_discount_amount_int,
         max_discount_pct_bp = excluded.max_discount_pct_bp,
         updated_at = excluded.updated_at`
    )
    .run(input.role, amountInt, pctBp, now)

  writeAuditLog(sqlite, {
    userId: actorUserId,
    action: 'UPDATE',
    tableName: 'approval_limits',
    recordId: input.role,
    newValue: { amountInt, pctBp }
  })

  return listApprovalLimits(sqlite).find((row) => row.role === input.role)!
}

/** فحص خصم قبل ما يتنفذ — بيرمي برسالة عربي لو الدور مش مسموح له. */
export function assertDiscountAllowed(
  sqlite: Database.Database,
  role: string,
  request: { amountInt: number; pctBp: number }
): ApprovalDecision {
  const decision = checkDiscountApproval(request, getApprovalLimit(sqlite, role))
  if (!decision.allowed) {
    throw new Error(approvalReasonLabel(decision.reason))
  }
  return decision
}
