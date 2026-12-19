import type Database from 'better-sqlite3'
import type { CreateApprovedOrderInput } from '@shared/contracts'
import type { UserRole } from '@shared/constants'
import { createSilkOrderV2 } from '@main/modules/silkscreen/orders'
import { createDtfOrderV2 } from '@main/modules/dtf/orders'
import { createLcOrder } from '@main/modules/lc/orders'
import { createMatrixSewingOrder } from '@main/modules/sewing/service'
import { captureOrderCostSnapshot, getCostSnapshot } from './service'

export const APPROVAL_REQUIRED_MESSAGE = 'الأمر ما بيتعملش غير بعد الموافقة على التكلفة'

/**
 * إنشاء أمر إنتاج من شاشة القسم بعد الموافقة على التكلفة المعروضة.
 *
 * - `approved !== true` معناها مفيش أمر خالص، والخدمة بترفض قبل أي كتابة في الداتابيز.
 * - الأمر بيتعمل بالأرقام اللي المستخدم شافها ووافق عليها، وبعد كده بتتحفظ نسخة مجمّدة
 *   (cost_snapshots) فتغيير أي سعر خامة بعد كده ما بيغيّرش الأمر.
 */
export function createApprovedOrder(
  sqlite: Database.Database,
  actorUserId: number,
  role: UserRole,
  input: CreateApprovedOrderInput
): { orderId: number; orderNumber: string; department: string; snapshot: ReturnType<typeof getCostSnapshot> } {
  if (input.approved !== true) throw new Error(APPROVAL_REQUIRED_MESSAGE)

  let orderId: number
  let orderNumber: string

  switch (input.department) {
    case 'silk_screen': {
      const created = createSilkOrderV2(sqlite, actorUserId, role, input.payload)
      orderId = created.id
      orderNumber = created.orderNumber
      break
    }
    case 'dtf': {
      const created = createDtfOrderV2(sqlite, actorUserId, role, input.payload)
      orderId = created.id
      orderNumber = created.orderNumber
      break
    }
    case 'lc': {
      const created = createLcOrder(sqlite, actorUserId, input.payload)
      orderId = created.orderId
      orderNumber = created.orderNumber
      break
    }
    case 'sewing': {
      const created = createMatrixSewingOrder(sqlite, actorUserId, role, input.payload)
      orderId = created.id
      orderNumber = created.orderNumber
      break
    }
    default:
      throw new Error('قسم غير معروف')
  }

  // الأقسام كلها بتعمل النسخة بنفسها وقت الإنشاء؛ الاستدعاء ده شبكة أمان لو حصل أي مسار ناقص.
  captureOrderCostSnapshot(sqlite, orderId, actorUserId)

  return {
    orderId,
    orderNumber,
    department: input.department,
    snapshot: getCostSnapshot(sqlite, 'order', orderId)
  }
}
