import type { IpcHandlerDef } from '../registry'
import { appHandlers } from './app'
import { authHandlers } from './auth'
import { usersHandlers } from './users'
import { settingsHandlers } from './settings'
import { systemHandlers } from './system'
import { customersHandlers } from './customers'
import { inv2Handlers } from './inv2'
import { accountingHandlers } from './accounting'
import { expensesHandlers } from './expenses'
import { reportsHandlers } from './reports'
import { inventoryHandlers } from './inventory'
import { sewingHandlers } from './sewing'
import { productionHandlers } from './production'
import { productionFloorHandlers } from './productionFloor'
import { silkscreenHandlers } from './silkscreen'
import { dtfHandlers } from './dtf'
import { lcHandlers } from './lc'
import { hrHandlers } from './hr'
import { costingHandlers } from './costing'
import { workCenterHandlers } from './workCenters'
import { exportHandlers } from './export'
import { briefHandlers } from './brief'
import { profitabilityHandlers } from './profitability'
import { silkOpsHandlers } from './silkOps'
import { importHandlers } from './imports'
import { draftsHandlers } from './drafts'
import { etaHandlers } from './eta'
import { salesHandlers } from './sales'
import { scheduleHandlers } from './schedule'
import { vatHandlers } from './vat'
import { custodyHandlers } from './custody'
import { auditViewHandlers } from './auditView'
import { backupOpsHandlers } from './backupOps'

/** كل أوامر IPC في النظام، مجمّعة من ملفات النطاقات. */
export function allIpcHandlers(): IpcHandlerDef[] {
  return [
    ...appHandlers(),
    ...authHandlers(),
    ...usersHandlers(),
    ...settingsHandlers(),
    ...systemHandlers(),
    ...customersHandlers(),
    ...inv2Handlers(),
    ...accountingHandlers(),
    ...expensesHandlers(),
    ...reportsHandlers(),
    ...inventoryHandlers(),
    ...sewingHandlers(),
    ...productionHandlers(),
    ...productionFloorHandlers(),
    ...silkscreenHandlers(),
    ...dtfHandlers(),
    ...lcHandlers(),
    ...hrHandlers(),
    ...costingHandlers(),
    ...workCenterHandlers(),
    ...exportHandlers(),
    ...briefHandlers(),
    ...profitabilityHandlers(),
    ...silkOpsHandlers(),
    ...importHandlers(),
    ...draftsHandlers(),
    ...etaHandlers(),
    ...salesHandlers(),
    ...scheduleHandlers(),
    ...vatHandlers(),
    ...custodyHandlers(),
    ...auditViewHandlers(),
    ...backupOpsHandlers()
  ]
}
