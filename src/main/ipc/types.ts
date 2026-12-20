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
}
