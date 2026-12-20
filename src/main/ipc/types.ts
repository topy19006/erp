import type Database from 'better-sqlite3'
import type { BrowserWindow } from 'electron'

/** Everything an IPC handler needs from the Electron main process. */
export interface HandlerContext {
  sqlite: Database.Database
  dbPath: string
  backupDir: string
  licensePath: string
  getMainWindow: () => BrowserWindow | null
  getSession: () => import('@shared/contracts').AppSessionInfo | null
  setSession: (session: import('@shared/contracts').AppSessionInfo | null) => void
  /** مجلد بيانات البرنامج (فيه network.json). */
  userDataDir?: string
  /** إحصائيات سيرفر الشبكة لو الجهاز ده شغال كجهاز رئيسي. */
  networkStats?: () => import('@main/network/server').NetworkServerStats | null
  /** الطلب ده جاي من جهاز بعيد على الشبكة (سيرفر بيخدم عميل). */
  remote?: boolean
  /**
   * جامع الملفات في وضع السيرفر: الأوامر اللي بتفتح مربع حفظ بتاخد مسار مؤقت،
   * وبعد التنفيذ الملف بيتحوّل للعميل عشان يحفظه على جهازه.
   */
  delivery?: import('@main/ipc/delivery').DeliveryCollector
  /** مهمة الطباعة للأمر الحالي: طباعة مباشرة على طابعة الجهاز ده بدل الحفظ. */
  printJob?: import('@main/services/printJob').PrintJob
  /** حالة الاتصال بالجهاز الرئيسي (بتتحدد في وضع العميل بس). */
  networkConnection?: {
    retryNow: () => Promise<import('@main/network/connection').ConnectionStatus>
    status: () => import('@main/network/connection').ConnectionStatus | null
  }
}
