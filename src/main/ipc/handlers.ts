import { ipcMain, dialog, app, type BrowserWindow } from 'electron'
import type Database from 'better-sqlite3'
import { z } from 'zod'
import { getSmartAlerts } from '../services/alerts'
import {
  AddLcRemnantSchema,
  ApplyDtfCalibrationSchema,
  ApplySilkCalibrationSchema,
  ActivateLicenseSchema,
  BatchSaveDailyAttendanceSchema,
  ChangePasswordSchema,
  CloseSilkInkBatchSchema,
  CreateDtfOrderSchema,
  CreateDtfOrderV2Schema,
  CreateDtfQuotationSchema,
  CreateDtfSheetSchema,
  CreateLcOrderSchema,
  CreateLcQuotationSchema,
  CreateLcSheetSchema,
  CreateExpenseSchema,
  CreateInvoiceSchema,
  CreateManualJournalSchema,
  CreateMatrixSewingOrderSchema,
  CreateSewingOrderSchema,
  CreateSilkOrderV2Schema,
  CreateSilkScreenOrderSchema,
  DtfCommercialPriceSchema,
  DtfPreviewV2Schema,
  DtfReportKindSchema,
  CreateUserSchema,
  DashboardRequestSchema,
  DtfCostingInputSchema,
  ExportHrMonthSchema,
  ExportInventoryReportSchema,
  ExportReportSchema,
  GeneratePayrollSchema,
  InventoryOperationSchema,
  IssueSewingMaterialSchema,
  IssueSilkMaterialSchema,
  LcPreviewSchema,
  LcReportKindSchema,
  LcCommercialPriceSchema,
  LoginSchema,
  OfflineUpdateSchema,
  PartyTypeSchema,
  PrintPaySlipSchema,
  RecordCuttingLogSchema,
  RecordDtfMaintenanceSchema,
  RecordDtfSheetLogSchema,
  RecordLcMaintenanceSchema,
  RecordLcShopfloorSchema,
  TransitionLcOrderSchema,
  RecordInvoicePaymentSchema,
  RecordSewingDeliverySchema,
  RecordSilkInkBatchSchema,
  RecordSilkStageLogSchema,
  RecordStageEntrySchema,
  ReportRequestSchema,
  RestoreBackupSchema,
  SaveDtfConsumptionRateSchema,
  SaveDtfPrinterSchema,
  SaveDtfPricingTierSchema,
  SaveLcCompatibilitySchema,
  SaveDefectReasonSchema,
  SaveEmployeeSchema,
  SaveHrAdjustmentSchema,
  SaveItemSchema,
  SaveOperationSchema,
  SavePackingCartonSchema,
  SavePartySchema,
  SaveSilkColorRecipeSchema,
  SaveSilkInkDepositSchema,
  SaveSilkInkTypeSchema,
  SaveSilkPressRateSchema,
  SaveSilkScreenSchema,
  SaveStyleSchema,
  SewingCostingInputSchema,
  SewingPdfPrintSchema,
  SewingReportExportSchema,
  SilkCalculatorPreviewSchema,
  SilkScreenCostingInputSchema,
  StockMovementInputSchema,
  SwitchRoleSchema,
  TransitionDtfOrderSchema,
  TransitionOrderStatusSchema,
  TransitionSewingOrderSchema,
  TransitionSilkOrderSchema,
  UpdateActualCostSchema,
  UpdateSettingSchema,
  type AppSessionInfo
} from '@shared/contracts'
import { APP_VERSION, DEPARTMENTS, ROLES, SEWING_STAGES, canViewCostAndProfit, type UserRole } from '@shared/constants'
import { getDashboardData } from '@main/modules/dashboard/service'
import { generateReport } from '@main/modules/reports/service'
import {
  authenticateUser,
  changeUserPassword,
  createUser,
  listRolePermissions,
  listRoles,
  listUsers,
  requireRole,
  resetUserPassword,
  saveRolePermission,
  softDeleteUser,
  unlockUserAccount,
  updateUser
} from '@main/modules/auth/service'
import { listSettings, markAllSettingsReviewed, updateSetting } from '@main/modules/settings/service'
import {
  exportAuditLogsExcel,
  exportBackupToPath,
  getCompanyBranding,
  getLoginHistory,
  getSystemHealth,
  queryAuditLogs,
  runDatabaseMaintenance
} from '@main/modules/system/service'
import { listParties, saveParty, softDeleteParty } from '@main/modules/customers/service'
import {
  archiveParty,
  checkPartyCreditLimit,
  exportPartiesToExcel,
  findDuplicateParties,
  listPartyMaster,
  listPartySpecs,
  lookupPartyPriceOverride,
  mergeParties,
  previewAndImportParties,
  savePartyMaster,
  savePartyPriceOverride,
  savePartySpec
} from '@main/modules/customers/master'
import {
  addPartyActivityLog,
  addPartyDocument,
  getCustomer360,
  getCustomerReminders,
  searchCustomerDirectory
} from '@main/modules/customers/customer360'
import { getCustomerReportData } from '@main/modules/customers/reports'
import {
  exportCustomerReportToFile,
  exportCustomerStatementPdf
} from '@main/services/cusReportsExport'
import {
  archiveItem,
  createAndInspectReceipt,
  createManualPurchaseOrder,
  exportReorderSuggestionsToExcel,
  generateItemVariants,
  getItemAvailability,
  getReorderSuggestions,
  listInvCategories,
  listItemMaster,
  postReceipt,
  saveInvCategory,
  saveItemMaster
} from '@main/modules/inventory/inv2'
import {
  approveCountSession,
  createCountSession,
  getCountSession,
  listInvBins,
  recordCountEntry,
  resolveScanBarcode,
  saveInvBin
} from '@main/modules/inventory/inv2PartB'
import {
  getInv2ReportData,
  getInvDashboardWidgets,
  getStockCard
} from '@main/modules/inventory/inv2Reports'
import {
  exportBarcodeLabelsPdf,
  exportInv2ReportFile
} from '@main/services/inv2PrintExport'
import {
  listAccountMapping,
  listAccountTree,
  listFiscalPeriods,
  reverseJournalEntryHardened,
  setFiscalPeriodStatus
} from '@main/modules/accounting/accCore'
import {
  createCheque,
  createVoucher,
  listCashBoxes,
  transitionChequeStatus
} from '@main/modules/accounting/accTreasury'
import {
  amortizeAccrualMonth,
  getPeriodTaxSummary,
  registerFixedAsset,
  runMonthlyDepreciation
} from '@main/modules/accounting/accAssetsTax'
import {
  getMonthEndCloseChecklist,
  lockPeriodWithChecklist,
  runYearEndClose
} from '@main/modules/accounting/accClosing'
import {
  getAccountingControlsReport,
  getBalanceSheet,
  getFullTrialBalance,
  getIncomeStatement,
  runAccountingIntegrityCheck
} from '@main/modules/accounting/accStatements'
import { exportFinancialStatementsPdf } from '@main/services/accPrintExport'
import {
  createExpenseV2,
  getExpenseAnalytics,
  listExpensesV2,
  reverseExpenseV2
} from '@main/modules/expenses/service'
import {
  exportExpensesFile,
  generateMonthlyRecurringExpenses,
  getExpenseMoMComparison,
  listExpenseAccruals,
  listRecurringExpenses,
  saveRecurringExpense
} from '@main/modules/expenses/advanced'
import {
  exportExecutiveExcelPack,
  exportUnifiedReportFile,
  getDepartmentOrdersDrilldown,
  getUnifiedExecutiveReport
} from '@main/modules/reports/unified'
import {
  executeInventoryOperation,
  getCustodyReconciliation,
  getItemDetail,
  listCustomerCustody,
  listItems,
  listStockBalances,
  listStockLocations,
  listStockMovements,
  recordStockMovement,
  saveItem,
  softDeleteItem
} from '@main/modules/inventory/service'
import {
  exportCustodyReconciliationToExcel,
  exportCustodyReconciliationToPdf,
  exportStockBalancesToExcel,
  exportStockBalancesToPdf
} from '@main/services/inventoryExport'
import {
  getProductionOrderDetails,
  listProductionOrders,
  printProductionJobCardPdf,
  redactCostLines,
  transitionProductionOrderStatus,
  updateProductionOrderActualCost
} from '@main/modules/production/core'
import {
  cancelLoan,
  createBonusPenalty,
  createLeaveRequest,
  createLoan,
  decideLeaveRequest,
  deleteBonusPenalty,
  disbursePayrollRun,
  getHrAnalytics,
  listBonusesPenalties,
  listLeaveRequests,
  listLoans,
  listShifts,
  markAllActivePresent,
  reversePayrollRun,
  saveShift
} from '@main/modules/hr/hrV2'
import { createExpense, listExpenses, softDeleteExpense } from '@main/modules/expenses/service'
import { createSewingOrder, SewingCostingStrategy } from '@main/modules/sewing/strategy'
import {
  createMatrixSewingOrder,
  deleteSewingOrder,
  getSewingOrderFullDetail,
  issueSewingMaterial,
  listSewingOperations,
  listStyles,
  previewMatrixSewingOrder,
  saveSewingOperation,
  saveStyle,
  transitionSewingOrderStatus
} from '@main/modules/sewing/service'
import {
  addPackingCarton,
  getSewingPipelineFlow,
  getSewingShopFloorSnapshot,
  listDefectReasons,
  recordBatchFiveStages,
  recordCuttingLog,
  recordSewingDelivery,
  recordStageEntry,
  saveDefectReason
} from '@main/modules/sewing/shopfloor'
import {
  getSilkOrderSettlementSummary,
  recordSilkOrderPayment
} from '@main/modules/silkscreen/postings'
import { exportSewingReportToFile, printSewingPdfToFile } from '@main/services/sewingExport'
import { createSilkScreenOrder, SilkScreenCostingStrategy } from '@main/modules/silkscreen/strategy'
import {
  buildSilkScreenEngineInputFromDb,
  SilkScreenEngineStrategy
} from '@main/modules/silkscreen/costEngine'
import {
  listColorRecipes,
  listInkDeposits,
  listInkTypes,
  listPressRates,
  listScreens,
  saveColorRecipe,
  saveInkDeposit,
  saveInkType,
  savePressRate,
  saveScreen
} from '@main/modules/silkscreen/master'
import {
  addSilkOrderNote,
  createSilkOrderV2,
  deleteSilkOrder,
  getSilkOrderDetailV2,
  getSilkOrderVariance,
  issueSilkMaterial,
  listSilkOrdersV2,
  transitionSilkOrderStatus
} from '@main/modules/silkscreen/orders'
import {
  applyCalibrationSuggestion,
  closeInkBatch,
  getSilkCalibrationSuggestions,
  getSilkShopFloorSnapshot,
  recordInkBatch,
  recordSilkStageLog
} from '@main/modules/silkscreen/shopfloor'
import { buildTechnicianPrintSheetData } from '@main/modules/silkscreen/printSheet'
import {
  printTechnicianSheetToPdf,
  renderTechnicianPrintSheetHtml
} from '@main/services/silkPrintExport'
import { createDtfOrder, DtfCostingStrategy } from '@main/modules/dtf/strategy'
import {
  buildDtfEngineInputFromDb,
  DtfEngineStrategy
} from '@main/modules/dtf/costEngine'
import {
  listDtfConsumables,
  listDtfConsumptionRates,
  listDtfPressProfiles,
  listDtfPrinters,
  saveDtfConsumptionRate,
  saveDtfPrinter
} from '@main/modules/dtf/master'
import {
  createDtfOrderV2,
  listDtfOrdersV2,
  transitionDtfOrderStatus
} from '@main/modules/dtf/orders'
import {
  applyDtfCalibration,
  createDtfSheetFromOrders,
  getDtfCalibrationSuggestions,
  listDtfMaintenance,
  listDtfSheets,
  recordDtfMaintenance,
  recordDtfSheetLog
} from '@main/modules/dtf/shopfloor'
import { buildDtfTechnicianSheetData } from '@main/modules/dtf/printSheet'
import {
  printDtfTechnicianSheetToPdf,
  renderDtfTechnicianSheetHtml
} from '@main/services/dtfPrintExport'
import {
  calculateDtfCommercialPrice,
  convertQuotationToDtfOrder,
  createDtfQuotation,
  listDtfPricingTiers,
  listDtfQuotations,
  saveDtfPricingTier
} from '@main/modules/dtf/pricing'
import { getDtfReportData } from '@main/modules/dtf/reports'
import { exportDtfQuotationPdf, exportDtfReportToFile } from '@main/services/dtfReportsExport'
import { buildLcEngineInputFromDb, LcCostingStrategy } from '@main/modules/lc/costEngine'
import {
  createLcOrder,
  deleteLcOrder,
  getLcOrderDetail,
  issueLcOrderMaterial,
  listLcOrders,
  setLcDesignApproval,
  transitionLcOrderStatus
} from '@main/modules/lc/orders'
import {
  approveLcCalibration,
  createLcSheetFromOrders,
  getLcMaintenanceStatus,
  recordLcMaintenanceLog,
  recordLcShopfloorLog,
  suggestLcCalibration
} from '@main/modules/lc/shopfloor'
import { buildLcTechnicianSheetData } from '@main/modules/lc/printSheet'
import {
  printLcTechnicianSheetToPdf,
  renderLcTechnicianSheetHtml
} from '@main/services/lcPrintExport'
import {
  calculateLcCommercialPrice,
  convertLcQuotationToOrder,
  createLcQuotation,
  listLcPricingTiers,
  listLcQuotations
} from '@main/modules/lc/pricing'
import { getLcReportData } from '@main/modules/lc/reports'
import { exportLcQuotationPdf, exportLcReportToFile } from '@main/services/lcReportsExport'
import {
  addLcRemnant,
  listLcCompatibilityRules,
  listLcFinishingRates,
  listLcMachines,
  listLcMaterials,
  listLcProcessParams,
  listLcRemnants,
  saveLcCompatibilityRule
} from '@main/modules/lc/master'
import {
  createAndIssueInvoice,
  createManualJournal,
  getAccountLedger,
  getAccountingSummary,
  getTrialBalance,
  listAccounts,
  listInvoices,
  listJournalEntryLines,
  listJournalEntries,
  printInvoiceToPdf,
  recordInvoicePayment,
  reverseInvoice
} from '@main/modules/accounting/service'
import {
  generatePayrollRun,
  getMonthlyAttendanceMatrixData,
  getMonthlyAttendanceSummary,
  getPaySlipData,
  listDailyAttendance,
  listEmployees,
  listHrAdjustments,
  listPayrollRuns,
  saveDailyAttendanceBatch,
  saveEmployee,
  saveHrAdjustment,
  softDeleteEmployee
} from '@main/modules/hr/service'
import {
  exportHrAttendanceToExcel,
  exportHrAttendanceToPdf,
  exportHrPayrollToExcel,
  exportHrPayrollToPdf,
  exportPaySlipToPdf
} from '@main/services/hrExport'
import {
  createDatabaseBackup,
  getBackupDirectory,
  getLastBackupTimestamp,
  listBackups,
  restoreDatabaseBackup
} from '@main/services/backup'
import { exportReportToExcel, exportReportToPdf } from '@main/services/export'
import { loadLicenseFromFile, saveAndVerifyLicenseFile } from '@main/services/license'
import { applyOfflineUpdate, loadUpdatePackageFromFile } from '@main/services/updater'
import { writeAuditLog } from '@main/services/audit'
import { join } from 'path'
import { readFileSync } from 'fs'

export interface HandlerContext {
  sqlite: Database.Database
  dbPath: string
  backupDir: string
  licensePath: string
  getMainWindow: () => BrowserWindow | null
  getSession: () => AppSessionInfo | null
  setSession: (session: AppSessionInfo | null) => void
}

function getGraceDaysFromSettings(sqlite: Database.Database): number {
  const row = sqlite
    .prepare(`SELECT value FROM app_settings WHERE key = 'license_grace_days'`)
    .get() as { value: string } | undefined
  const parsed = row ? Number(row.value) : 7
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 7
}

export function registerIpcHandlers(ctx: HandlerContext): void {
  ipcMain.handle('app:get-session', () => {
    const s = ctx.getSession()
    if (!s) return null
    return {
      ...s,
      lastBackupAt: getLastBackupTimestamp(ctx.sqlite)
    }
  })

  ipcMain.handle('auth:login', (_event, rawInput: unknown) => {
    const parsed = LoginSchema.parse(rawInput)
    const auth = authenticateUser(ctx.sqlite, parsed.username, parsed.password)
    const session: AppSessionInfo = {
      ...auth,
      appVersion: APP_VERSION,
      dbPath: ctx.dbPath,
      lastBackupAt: getLastBackupTimestamp(ctx.sqlite)
    }
    ctx.setSession(session)
    return session
  })

  ipcMain.handle('auth:logout', () => {
    ctx.setSession(null)
  })

  ipcMain.handle('auth:change-password', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = ChangePasswordSchema.parse(rawInput)
    changeUserPassword(ctx.sqlite, session.userId, parsed.currentPassword, parsed.newPassword)
    const updated: AppSessionInfo = { ...session, mustChangePassword: false }
    ctx.setSession(updated)
    return updated
  })

  ipcMain.handle('app:switch-role', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin'])
    const parsed = SwitchRoleSchema.parse(rawInput)
    const oldRole = session.role
    const updated: AppSessionInfo = { ...session, role: parsed.role as UserRole }
    ctx.setSession(updated)
    writeAuditLog(ctx.sqlite, {
      userId: session.userId,
      action: 'SWITCH_ROLE',
      tableName: 'session',
      recordId: String(session.userId),
      oldValue: { role: oldRole },
      newValue: { role: parsed.role }
    })
    return updated
  })

  ipcMain.handle('users:list', () => {
    requireRole(ctx.getSession(), ['admin'])
    return listUsers(ctx.sqlite)
  })

  ipcMain.handle('users:create', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin'])
    const parsed = CreateUserSchema.parse(rawInput)
    return createUser(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('users:delete', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin'])
    const parsed = z.object({ userId: z.number().int().positive() }).parse(rawInput)
    softDeleteUser(ctx.sqlite, session.userId, parsed.userId)
  })

  ipcMain.handle('users:update', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin'])
    const parsed = z
      .object({
        id: z.number().int().positive(),
        fullName: z.string().min(2),
        role: z.enum(ROLES)
      })
      .parse(rawInput)
    return updateUser(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('users:reset-password', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin'])
    const parsed = z
      .object({
        userId: z.number().int().positive(),
        newPassword: z.string().min(4)
      })
      .parse(rawInput)
    resetUserPassword(ctx.sqlite, session.userId, parsed.userId, parsed.newPassword)
  })

  ipcMain.handle('users:unlock', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin'])
    const parsed = z.object({ userId: z.number().int().positive() }).parse(rawInput)
    unlockUserAccount(ctx.sqlite, session.userId, parsed.userId)
  })

  ipcMain.handle('roles:list', () => {
    requireRole(ctx.getSession(), ['admin', 'manager'])
    return listRoles(ctx.sqlite)
  })

  ipcMain.handle('settings:list', () => {
    requireRole(ctx.getSession(), ['admin', 'manager'])
    return listSettings(ctx.sqlite)
  })

  ipcMain.handle('settings:update', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin'])
    const parsed = UpdateSettingSchema.parse(rawInput)
    return updateSetting(ctx.sqlite, session.userId, parsed.key, parsed.value)
  })

  ipcMain.handle('settings:mark-reviewed', () => {
    const session = requireRole(ctx.getSession(), ['admin'])
    return markAllSettingsReviewed(ctx.sqlite, session.userId)
  })

  ipcMain.handle('settings:pick-backup-folder', async () => {
    const session = requireRole(ctx.getSession(), ['admin'])
    const win = ctx.getMainWindow()
    const picked = await dialog.showOpenDialog(win ?? undefined!, {
      title: 'اختر مجلد النسخ الاحتياطي',
      properties: ['openDirectory', 'createDirectory']
    })
    if (picked.canceled || !picked.filePaths[0]) return null
    updateSetting(ctx.sqlite, session.userId, 'backup_folder', picked.filePaths[0])
    return picked.filePaths[0]
  })

  ipcMain.handle('backup:list', () => {
    requireRole(ctx.getSession(), ['admin'])
    return listBackups(ctx.sqlite)
  })

  ipcMain.handle('backup:create', async () => {
    const session = requireRole(ctx.getSession(), ['admin'])
    const targetDir = getBackupDirectory(ctx.sqlite, ctx.backupDir)
    const entry = await createDatabaseBackup(ctx.sqlite, targetDir, 'manual')
    writeAuditLog(ctx.sqlite, {
      userId: session.userId,
      action: 'CREATE_BACKUP',
      tableName: 'backup_log',
      recordId: String(entry.id),
      newValue: entry
    })
    return entry
  })

  ipcMain.handle('backup:restore', async (_event, rawInput: unknown) => {
    requireRole(ctx.getSession(), ['admin'])
    const parsed = RestoreBackupSchema.parse(rawInput)
    const targetDir = getBackupDirectory(ctx.sqlite, ctx.backupDir)
    const res = await restoreDatabaseBackup(ctx.sqlite, ctx.dbPath, targetDir, parsed.backupId)
    app.relaunch()
    app.exit(0)
    return { success: true, safetyBackupPath: res.safetyBackupPath }
  })

  ipcMain.handle('system:audit-logs', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = z
      .object({
        userId: z.number().int().positive().optional(),
        action: z.string().optional(),
        tableName: z.string().optional(),
        fromDate: z.string().optional(),
        toDate: z.string().optional(),
        search: z.string().optional(),
        limit: z.number().int().positive().optional()
      })
      .parse(rawInput ?? {})
    return queryAuditLogs(ctx.sqlite, parsed)
  })

  ipcMain.handle('system:export-audit', async (_event, rawInput: unknown) => {
    requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = z
      .object({
        userId: z.number().int().positive().optional(),
        action: z.string().optional(),
        tableName: z.string().optional(),
        fromDate: z.string().optional(),
        toDate: z.string().optional(),
        search: z.string().optional()
      })
      .parse(rawInput ?? {})
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'تصدير سجل التدقيق',
      defaultPath: `audit-log-${new Date().toISOString().slice(0, 10)}.xlsx`,
      filters: [{ name: 'Excel', extensions: ['xlsx'] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await exportAuditLogsExcel(ctx.sqlite, parsed, res.filePath)
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('system:health', () => {
    requireRole(ctx.getSession(), ['admin', 'manager'])
    return getSystemHealth(ctx.sqlite)
  })

  ipcMain.handle('system:export-backup-to', async () => {
    const session = requireRole(ctx.getSession(), ['admin'])
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'حفظ نسخة احتياطية في مسار خارجي',
      defaultPath: `allam-erp-backup-${new Date().toISOString().slice(0, 10)}.db`,
      filters: [{ name: 'SQLite Database', extensions: ['db', 'sqlite'] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    const out = await exportBackupToPath(ctx.sqlite, session.userId, res.filePath)
    return { canceled: false, filePath: out.filePath, sizeBytes: out.sizeBytes }
  })

  ipcMain.handle('system:role-permissions', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = z.object({ roleName: z.enum(ROLES).optional() }).parse(rawInput ?? {})
    return listRolePermissions(ctx.sqlite, parsed.roleName)
  })

  ipcMain.handle('system:save-role-permission', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin'])
    const parsed = z
      .object({
        roleName: z.enum(ROLES),
        moduleKey: z.string().min(1),
        canView: z.boolean(),
        canCreate: z.boolean(),
        canEdit: z.boolean(),
        canDelete: z.boolean(),
        canApprove: z.boolean(),
        canExport: z.boolean()
      })
      .parse(rawInput)
    return saveRolePermission(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('system:db-maintenance', () => {
    const session = requireRole(ctx.getSession(), ['admin'])
    return runDatabaseMaintenance(ctx.sqlite, session.userId)
  })

  ipcMain.handle('system:login-history', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = z.object({ limit: z.number().int().positive().optional() }).parse(rawInput ?? {})
    return getLoginHistory(ctx.sqlite, parsed.limit)
  })

  ipcMain.handle('system:branding', () => {
    requireRole(ctx.getSession())
    return getCompanyBranding(ctx.sqlite)
  })

  ipcMain.handle('parties:list', (_event, rawType: unknown) => {
    requireRole(ctx.getSession())
    const partyType = PartyTypeSchema.parse(rawType)
    return listParties(ctx.sqlite, partyType)
  })

  ipcMain.handle('parties:save', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = SavePartySchema.parse(rawInput)
    return saveParty(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('parties:delete', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = z.object({ partyType: PartyTypeSchema, id: z.number().int().positive() }).parse(rawInput)
    softDeleteParty(ctx.sqlite, session.userId, parsed.partyType, parsed.id)
  })

  ipcMain.handle('parties:master-list', () => {
    const session = requireRole(ctx.getSession())
    return listPartyMaster(ctx.sqlite, session.role)
  })

  ipcMain.handle('parties:master-save', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    return savePartyMaster(
      ctx.sqlite,
      session.userId,
      rawInput as Parameters<typeof savePartyMaster>[2]
    )
  })

  ipcMain.handle('parties:find-duplicates', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z
      .object({
        name: z.string(),
        phone: z.string().optional(),
        taxRegNo: z.string().optional(),
        excludeId: z.number().int().positive().optional()
      })
      .parse(rawInput)
    return findDuplicateParties(ctx.sqlite, parsed)
  })

  ipcMain.handle('parties:check-credit', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        partyId: z.number().int().positive(),
        additionalAmountInt: z.number().int().nonnegative(),
        overrideReason: z.string().optional()
      })
      .parse(rawInput)
    return checkPartyCreditLimit(
      ctx.sqlite,
      session.userId,
      session.role,
      parsed.partyId,
      parsed.additionalAmountInt,
      parsed.overrideReason
    )
  })

  ipcMain.handle('parties:archive', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = z.object({ partyId: z.number().int().positive() }).parse(rawInput)
    archiveParty(ctx.sqlite, session.userId, parsed.partyId)
  })

  ipcMain.handle('parties:merge', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = z
      .object({
        sourcePartyId: z.number().int().positive(),
        targetPartyId: z.number().int().positive(),
        confirmDifferentRoleOrStatus: z.boolean().optional()
      })
      .parse(rawInput)
    mergeParties(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('parties:list-specs', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z.object({ partyId: z.number().int().positive() }).parse(rawInput)
    return listPartySpecs(ctx.sqlite, parsed.partyId)
  })

  ipcMain.handle('parties:save-spec', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        partyId: z.number().int().positive(),
        department: z.enum(['sewing', 'silkscreen', 'dtf_lc', 'general']),
        specKey: z.string().min(1),
        specValue: z.string()
      })
      .parse(rawInput)
    savePartySpec(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('parties:save-price-override', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = z
      .object({
        partyId: z.number().int().positive(),
        department: z.string().min(1),
        serviceOrItemCode: z.string().min(1),
        overrideMode: z.enum(['fixed', 'discount_pct']),
        value: z.number().nonnegative(),
        validFrom: z.string().optional(),
        validTo: z.string().optional(),
        notes: z.string().optional()
      })
      .parse(rawInput)
    return savePartyPriceOverride(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('parties:lookup-price-override', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        partyId: z.number().int().positive().optional(),
        customerId: z.number().int().positive().optional(),
        department: z.string().min(1),
        serviceOrItemCode: z.string().min(1),
        asOfDate: z.string().optional()
      })
      .parse(rawInput)
    return lookupPartyPriceOverride(ctx.sqlite, session.role, parsed)
  })

  ipcMain.handle('parties:import', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = z
      .object({
        rows: z.array(
          z.object({
            name: z.string(),
            partyRole: z.enum(['customer', 'supplier', 'both']).optional(),
            partyType: z.enum(['individual', 'company', 'factory_cmt', 'internal_dept']).optional(),
            phone: z.string().optional(),
            taxRegNo: z.string().optional(),
            creditLimitEgp: z.number().optional()
          })
        ),
        commit: z.boolean()
      })
      .parse(rawInput)
    return previewAndImportParties(ctx.sqlite, session.userId, parsed.rows, parsed.commit)
  })

  ipcMain.handle('parties:export-excel', async () => {
    const session = requireRole(ctx.getSession())
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'تصدير دليل الأطراف (Excel)',
      defaultPath: 'parties-master.xlsx',
      filters: [{ name: 'Excel', extensions: ['xlsx'] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await exportPartiesToExcel(ctx.sqlite, session.role, res.filePath)
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('customers:search-directory', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    return searchCustomerDirectory(
      ctx.sqlite,
      session.role,
      (rawInput ?? {}) as Parameters<typeof searchCustomerDirectory>[2]
    )
  })

  ipcMain.handle('customers:get-360', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        partyId: z.number().int().positive(),
        opts: z.object({ fromDate: z.string().optional(), toDate: z.string().optional() }).optional()
      })
      .parse(rawInput)
    return getCustomer360(ctx.sqlite, session.role, parsed.partyId, parsed.opts)
  })

  ipcMain.handle('customers:add-activity', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        partyId: z.number().int().positive(),
        activityType: z.enum(['call', 'visit', 'complaint', 'note']),
        summary: z.string().min(1),
        followUpDate: z.string().optional(),
        status: z.enum(['open', 'done']).optional()
      })
      .parse(rawInput)
    return addPartyActivityLog(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('customers:add-document', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        partyId: z.number().int().positive(),
        title: z.string().min(1),
        filePath: z.string().min(1)
      })
      .parse(rawInput)
    return addPartyDocument(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('customers:reminders', () => {
    requireRole(ctx.getSession())
    return getCustomerReminders(ctx.sqlite)
  })

  const cusReportEnum = z.enum([
    'top_customers',
    'customer_ranking_over_time',
    'receivables_by_customer',
    'dormant_customers',
    'sales_by_department',
    'custody_held_by_customer',
    'payment_behavior'
  ])

  ipcMain.handle('customers:get-report', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ kind: cusReportEnum }).parse(rawInput)
    return getCustomerReportData(ctx.sqlite, session.role, parsed.kind)
  })

  ipcMain.handle('customers:export-report', async (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ kind: cusReportEnum, format: z.enum(['xlsx', 'pdf']) }).parse(rawInput)
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'تصدير تقرير العملاء',
      defaultPath: `customer-report-${parsed.kind}.${parsed.format}`,
      filters: [
        parsed.format === 'xlsx'
          ? { name: 'Excel', extensions: ['xlsx'] }
          : { name: 'PDF', extensions: ['pdf'] }
      ]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await exportCustomerReportToFile(ctx.sqlite, session.role, parsed.kind, parsed.format, res.filePath)
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('customers:export-statement-pdf', async (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z
      .object({
        partyId: z.number().int().positive(),
        opts: z.object({ fromDate: z.string().optional(), toDate: z.string().optional() }).optional()
      })
      .parse(rawInput)
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'حفظ كشف حساب العميل (PDF A4)',
      defaultPath: `customer-statement-${parsed.partyId}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await exportCustomerStatementPdf(ctx.sqlite, parsed.partyId, res.filePath, parsed.opts)
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('inv2:list-categories', () => {
    requireRole(ctx.getSession())
    return listInvCategories(ctx.sqlite)
  })

  ipcMain.handle('inv2:save-category', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'storekeeper'])
    const parsed = z
      .object({ id: z.number().int().positive().optional(), name: z.string().min(1), parentId: z.number().int().positive().nullable().optional() })
      .parse(rawInput)
    return saveInvCategory(ctx.sqlite, parsed)
  })

  ipcMain.handle('inv2:list-items', () => {
    const session = requireRole(ctx.getSession())
    return listItemMaster(ctx.sqlite, session.role)
  })

  ipcMain.handle('inv2:save-item', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'storekeeper'])
    return saveItemMaster(
      ctx.sqlite,
      session.userId,
      rawInput as Parameters<typeof saveItemMaster>[2]
    )
  })

  ipcMain.handle('inv2:archive-item', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = z.object({ itemId: z.number().int().positive() }).parse(rawInput)
    archiveItem(ctx.sqlite, session.userId, parsed.itemId)
  })

  ipcMain.handle('inv2:generate-variants', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'storekeeper'])
    const parsed = z
      .object({ parentItemId: z.number().int().positive(), colors: z.array(z.string()), sizes: z.array(z.string()) })
      .parse(rawInput)
    return generateItemVariants(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('inv2:create-receipt', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'storekeeper'])
    return createAndInspectReceipt(
      ctx.sqlite,
      session.userId,
      rawInput as Parameters<typeof createAndInspectReceipt>[2]
    )
  })

  ipcMain.handle('inv2:post-receipt', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'storekeeper'])
    const parsed = z.object({ receiptId: z.number().int().positive() }).parse(rawInput)
    return postReceipt(ctx.sqlite, session.userId, parsed.receiptId)
  })

  ipcMain.handle('inv2:item-availability', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z
      .object({ itemId: z.number().int().positive(), locationId: z.number().int().positive().optional(), ownerType: z.enum(['own', 'customer']).optional() })
      .parse(rawInput)
    return getItemAvailability(ctx.sqlite, parsed.itemId, parsed.locationId, parsed.ownerType)
  })

  ipcMain.handle('inv2:reorder-suggestions', () => {
    const session = requireRole(ctx.getSession())
    return getReorderSuggestions(ctx.sqlite, session.role)
  })

  ipcMain.handle('inv2:create-po', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'storekeeper'])
    const parsed = z
      .object({ supplierId: z.number().int().positive().nullable().optional(), itemId: z.number().int().positive(), orderedQtyBase: z.number().positive() })
      .parse(rawInput)
    return createManualPurchaseOrder(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('inv2:export-reorder-excel', async () => {
    const session = requireRole(ctx.getSession())
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'تصدير اقتراحات إعادة الطلب (Excel)',
      defaultPath: 'reorder-suggestions.xlsx',
      filters: [{ name: 'Excel', extensions: ['xlsx'] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await exportReorderSuggestionsToExcel(ctx.sqlite, session.role, res.filePath)
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('inv2:list-bins', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z.object({ locationId: z.number().int().positive().optional() }).parse(rawInput ?? {})
    return listInvBins(ctx.sqlite, parsed.locationId)
  })

  ipcMain.handle('inv2:save-bin', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'storekeeper'])
    const parsed = z
      .object({ locationCode: z.string(), binCode: z.string().min(1), description: z.string().optional() })
      .parse(rawInput)
    return saveInvBin(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('inv2:create-count', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'storekeeper'])
    const parsed = z
      .object({
        locationCode: z.string(),
        ownerType: z.enum(['own', 'customer']).optional(),
        binId: z.number().int().positive().nullable().optional(),
        isBlind: z.boolean()
      })
      .parse(rawInput)
    return createCountSession(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('inv2:get-count', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z.object({ sessionId: z.number().int().positive() }).parse(rawInput)
    return getCountSession(ctx.sqlite, parsed.sessionId)
  })

  ipcMain.handle('inv2:record-count', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'storekeeper'])
    const parsed = z
      .object({
        sessionId: z.number().int().positive(),
        itemId: z.number().int().positive(),
        countedQty: z.number().nonnegative(),
        varianceReason: z.string().optional()
      })
      .parse(rawInput)
    recordCountEntry(
      ctx.sqlite,
      parsed.sessionId,
      parsed.itemId,
      parsed.countedQty,
      parsed.varianceReason
    )
  })

  ipcMain.handle('inv2:approve-count', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = z.object({ sessionId: z.number().int().positive() }).parse(rawInput)
    approveCountSession(ctx.sqlite, session.userId, session.role, parsed.sessionId)
  })

  ipcMain.handle('inv2:scan-barcode', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z.object({ code: z.string() }).parse(rawInput)
    return resolveScanBarcode(ctx.sqlite, parsed.code)
  })

  ipcMain.handle('inv2:stock-card', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        itemId: z.number().int().positive(),
        ownerType: z.enum(['own', 'customer', 'all']).optional(),
        fromDate: z.string().optional(),
        toDate: z.string().optional()
      })
      .parse(rawInput)
    return getStockCard(ctx.sqlite, session.role, parsed)
  })

  const inv2RepEnum = z.enum([
    'stock_by_location_owner',
    'valuation_vs_ledger',
    'low_stock_reorder',
    'movement_summary',
    'consumption_by_item_dept',
    'slow_dead_stock',
    'stock_aging',
    'abc_by_value',
    'expiring_lots',
    'quarantine_rejected',
    'wac_history'
  ])

  ipcMain.handle('inv2:get-report', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ kind: inv2RepEnum }).parse(rawInput)
    return getInv2ReportData(ctx.sqlite, session.role, parsed.kind)
  })

  ipcMain.handle('inv2:export-report', async (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ kind: inv2RepEnum, format: z.enum(['xlsx', 'pdf']) }).parse(rawInput)
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'تصدير تقرير المخزون',
      defaultPath: `inv2-report-${parsed.kind}.${parsed.format}`,
      filters: [
        parsed.format === 'xlsx'
          ? { name: 'Excel', extensions: ['xlsx'] }
          : { name: 'PDF', extensions: ['pdf'] }
      ]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await exportInv2ReportFile(ctx.sqlite, session.role, parsed.kind, parsed.format, res.filePath)
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('inv2:export-labels-pdf', async (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z
      .object({
        labels: z.array(z.object({ code: z.string(), title: z.string(), subtitle: z.string().optional() })).min(1),
        layout: z.enum(['a4_grid', 'thermal'])
      })
      .parse(rawInput)
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'طباعة ملصقات الباركود (PDF)',
      defaultPath: 'barcode-labels.pdf',
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await exportBarcodeLabelsPdf(ctx.sqlite, parsed.labels, parsed.layout, res.filePath)
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('inv2:dashboard-widgets', () => {
    const session = requireRole(ctx.getSession())
    return getInvDashboardWidgets(ctx.sqlite, session.role)
  })

  ipcMain.handle('acc:list-account-tree', () => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    return listAccountTree(ctx.sqlite)
  })

  ipcMain.handle('acc:list-mapping', () => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    return listAccountMapping(ctx.sqlite)
  })

  ipcMain.handle('acc:list-periods', () => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    return listFiscalPeriods(ctx.sqlite)
  })

  ipcMain.handle('acc:set-period-status', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = z
      .object({
        periodId: z.number().int().positive(),
        nextStatus: z.enum(['open', 'closed', 'locked']),
        reason: z.string().optional()
      })
      .parse(rawInput)
    setFiscalPeriodStatus(
      ctx.sqlite,
      session.userId,
      session.role,
      parsed.periodId,
      parsed.nextStatus,
      parsed.reason
    )
  })

  ipcMain.handle('acc:reverse-journal', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = z
      .object({
        entryId: z.number().int().positive(),
        entryDate: z.string(),
        reason: z.string().min(1)
      })
      .parse(rawInput)
    return reverseJournalEntryHardened(
      ctx.sqlite,
      session.userId,
      session.role,
      parsed.entryId,
      parsed.entryDate,
      parsed.reason
    )
  })

  ipcMain.handle('acc:list-cash-boxes', () => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    return listCashBoxes(ctx.sqlite)
  })

  ipcMain.handle('acc:create-voucher', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    return createVoucher(
      ctx.sqlite,
      session.userId,
      session.role,
      rawInput as Parameters<typeof createVoucher>[3]
    )
  })

  ipcMain.handle('acc:create-cheque', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    return createCheque(
      ctx.sqlite,
      session.userId,
      session.role,
      rawInput as Parameters<typeof createCheque>[3]
    )
  })

  ipcMain.handle('acc:transition-cheque', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    transitionChequeStatus(
      ctx.sqlite,
      session.userId,
      session.role,
      rawInput as Parameters<typeof transitionChequeStatus>[3]
    )
  })

  ipcMain.handle('acc:tax-summary', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = z.object({ fromDate: z.string(), toDate: z.string() }).parse(rawInput)
    return getPeriodTaxSummary(ctx.sqlite, parsed.fromDate, parsed.toDate)
  })

  ipcMain.handle('acc:register-asset', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    return registerFixedAsset(
      ctx.sqlite,
      session.userId,
      session.role,
      rawInput as Parameters<typeof registerFixedAsset>[3]
    )
  })

  ipcMain.handle('acc:run-depreciation', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = z.object({ entryDate: z.string() }).parse(rawInput)
    return runMonthlyDepreciation(ctx.sqlite, session.userId, session.role, parsed.entryDate)
  })

  ipcMain.handle('acc:close-checklist', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = z.object({ periodId: z.number().int().positive() }).parse(rawInput)
    return getMonthEndCloseChecklist(ctx.sqlite, parsed.periodId)
  })

  ipcMain.handle('acc:lock-period', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = z.object({ periodId: z.number().int().positive() }).parse(rawInput)
    lockPeriodWithChecklist(ctx.sqlite, session.userId, session.role, parsed.periodId)
  })

  ipcMain.handle('acc:year-end-close', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = z.object({ yearCode: z.number().int().positive() }).parse(rawInput)
    return runYearEndClose(ctx.sqlite, session.userId, session.role, parsed.yearCode)
  })

  ipcMain.handle('acc:full-trial-balance', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = z.object({ fromDate: z.string(), toDate: z.string() }).parse(rawInput)
    return getFullTrialBalance(ctx.sqlite, parsed.fromDate, parsed.toDate)
  })

  ipcMain.handle('acc:income-statement', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = z
      .object({
        fromDate: z.string(),
        toDate: z.string(),
        opts: z.object({ department: z.string().optional(), includeElimination: z.boolean().optional() }).optional()
      })
      .parse(rawInput)
    return getIncomeStatement(ctx.sqlite, parsed.fromDate, parsed.toDate, parsed.opts)
  })

  ipcMain.handle('acc:balance-sheet', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = z.object({ asOfDate: z.string() }).parse(rawInput)
    return getBalanceSheet(ctx.sqlite, parsed.asOfDate)
  })

  ipcMain.handle('acc:integrity-check', () => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    return runAccountingIntegrityCheck(ctx.sqlite)
  })

  ipcMain.handle('acc:controls-report', () => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    return getAccountingControlsReport(ctx.sqlite)
  })

  ipcMain.handle('acc:export-statements-pdf', async (_event, rawInput: unknown) => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = z.object({ fromDate: z.string(), toDate: z.string() }).parse(rawInput)
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'حفظ القوائم المالية (PDF)',
      defaultPath: `financial-statements-${parsed.toDate}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await exportFinancialStatementsPdf(ctx.sqlite, parsed.fromDate, parsed.toDate, res.filePath)
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('expenses:list-v2', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z
      .object({
        month: z.string().optional(),
        department: z.string().optional(),
        category: z.string().optional()
      })
      .parse(rawInput ?? {})
    return listExpensesV2(ctx.sqlite, parsed)
  })

  ipcMain.handle('expenses:create-v2', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    return createExpenseV2(
      ctx.sqlite,
      session.userId,
      session.role,
      rawInput as Parameters<typeof createExpenseV2>[3]
    )
  })

  ipcMain.handle('expenses:reverse-v2', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = z.object({ expenseId: z.number().int().positive(), reason: z.string().min(1) }).parse(rawInput)
    reverseExpenseV2(ctx.sqlite, session.userId, session.role, parsed.expenseId, parsed.reason)
  })

  ipcMain.handle('expenses:analytics', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z.object({ fromDate: z.string(), toDate: z.string() }).parse(rawInput)
    return getExpenseAnalytics(ctx.sqlite, parsed.fromDate, parsed.toDate)
  })

  ipcMain.handle('reports:unified-executive', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        fromDate: z.string(),
        toDate: z.string(),
        department: z.string().optional(),
        includeElimination: z.boolean().optional()
      })
      .parse(rawInput)
    return getUnifiedExecutiveReport(ctx.sqlite, session.role, parsed)
  })

  ipcMain.handle('reports:export-unified', async (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        input: z.object({
          fromDate: z.string(),
          toDate: z.string(),
          department: z.string().optional(),
          includeElimination: z.boolean().optional()
        }),
        format: z.enum(['xlsx', 'pdf'])
      })
      .parse(rawInput)
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'تصدير التقرير التنفيذي الموحد',
      defaultPath: `executive-report-${parsed.input.toDate}.${parsed.format}`,
      filters: [
        parsed.format === 'xlsx'
          ? { name: 'Excel', extensions: ['xlsx'] }
          : { name: 'PDF', extensions: ['pdf'] }
      ]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await exportUnifiedReportFile(ctx.sqlite, session.role, parsed.input, parsed.format, res.filePath)
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('expenses:list-recurring', () => {
    requireRole(ctx.getSession())
    return listRecurringExpenses(ctx.sqlite)
  })

  ipcMain.handle('expenses:save-recurring', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    if (!['admin', 'manager', 'accountant'].includes(session.role)) {
      throw new Error('غير مصرح بإدارة المصروفات المتكررة')
    }
    const parsed = z
      .object({
        title: z.string().min(1),
        category: z.enum(['rent', 'electricity', 'maintenance', 'transport', 'supplies', 'other']),
        amountEgp: z.number().positive(),
        vatTreatment: z.enum(['taxable', 'exempt', 'non_deductible']).optional(),
        department: z.string().optional(),
        paymentMethod: z.enum(['cash', 'bank']).optional()
      })
      .parse(rawInput)
    return saveRecurringExpense(ctx.sqlite, parsed)
  })

  ipcMain.handle('expenses:generate-recurring', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) }).parse(rawInput)
    return generateMonthlyRecurringExpenses(ctx.sqlite, session.userId, session.role, parsed.month)
  })

  ipcMain.handle('expenses:mom-comparison', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) }).parse(rawInput)
    return getExpenseMoMComparison(ctx.sqlite, parsed.month)
  })

  ipcMain.handle('expenses:list-accruals', () => {
    requireRole(ctx.getSession())
    return listExpenseAccruals(ctx.sqlite)
  })

  ipcMain.handle('expenses:amortize-accrual', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        accrualId: z.number().int().positive(),
        entryDate: z.string()
      })
      .parse(rawInput)
    return amortizeAccrualMonth(ctx.sqlite, session.userId, session.role, parsed.accrualId, parsed.entryDate)
  })

  ipcMain.handle('expenses:export-file', async (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z
      .object({
        filters: z.object({
          month: z.string().optional(),
          department: z.string().optional(),
          category: z.string().optional()
        }),
        format: z.enum(['xlsx', 'pdf'])
      })
      .parse(rawInput)
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'تصدير المصروفات التشغيلية',
      defaultPath: `expenses-${parsed.filters.month || 'all'}.${parsed.format}`,
      filters: [
        parsed.format === 'xlsx'
          ? { name: 'Excel', extensions: ['xlsx'] }
          : { name: 'PDF', extensions: ['pdf'] }
      ]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await exportExpensesFile(ctx.sqlite, parsed.filters, parsed.format, res.filePath)
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('reports:department-drilldown', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        department: z.string(),
        fromDate: z.string(),
        toDate: z.string()
      })
      .parse(rawInput)
    return getDepartmentOrdersDrilldown(ctx.sqlite, session.role, parsed)
  })

  ipcMain.handle('reports:export-executive-pack', async (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        fromDate: z.string(),
        toDate: z.string(),
        department: z.string().optional(),
        includeElimination: z.boolean().optional()
      })
      .parse(rawInput)
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'تصدير حزمة التقارير التنفيذية الشاملة',
      defaultPath: `executive-pack-${parsed.toDate}.xlsx`,
      filters: [{ name: 'Excel', extensions: ['xlsx'] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await exportExecutiveExcelPack(ctx.sqlite, session.role, parsed, res.filePath)
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('inventory:list-items', () => {
    const session = requireRole(ctx.getSession())
    return listItems(ctx.sqlite, session.role)
  })

  ipcMain.handle('inventory:save-item', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'storekeeper'])
    const parsed = SaveItemSchema.parse(rawInput)
    return saveItem(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('inventory:delete-item', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = z.object({ id: z.number().int().positive() }).parse(rawInput)
    softDeleteItem(ctx.sqlite, session.userId, parsed.id)
  })

  ipcMain.handle('inventory:list-movements', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ itemId: z.number().int().positive().optional() }).parse(rawInput ?? {})
    return listStockMovements(ctx.sqlite, session.role, parsed.itemId)
  })

  ipcMain.handle('inventory:record-movement', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'storekeeper'])
    const parsed = StockMovementInputSchema.parse(rawInput)
    return recordStockMovement(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('inventory:list-locations', () => {
    const session = requireRole(ctx.getSession())
    return listStockLocations(ctx.sqlite, session.role)
  })

  ipcMain.handle('inventory:list-balances', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        locationCode: z.string().optional(),
        ownerType: z.enum(['own', 'customer']).optional(),
        ownerCustomerId: z.number().int().positive().optional()
      })
      .parse(rawInput ?? {})
    return listStockBalances(ctx.sqlite, session.role, parsed)
  })

  ipcMain.handle('inventory:item-detail', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ itemId: z.number().int().positive() }).parse(rawInput)
    return getItemDetail(ctx.sqlite, session.role, parsed.itemId)
  })

  ipcMain.handle('inventory:operation', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'storekeeper', 'operator'])
    const parsed = InventoryOperationSchema.parse(rawInput)
    return executeInventoryOperation(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('inventory:customer-custody', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({ customerId: z.number().int().positive().optional() })
      .parse(rawInput ?? {})
    return listCustomerCustody(ctx.sqlite, session.role, parsed.customerId)
  })

  ipcMain.handle('inventory:custody-reconciliation', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z
      .object({ customerId: z.number().int().positive().optional() })
      .parse(rawInput ?? {})
    return getCustodyReconciliation(ctx.sqlite, parsed.customerId)
  })

  ipcMain.handle('inventory:export-report', async (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = ExportInventoryReportSchema.parse(rawInput)
    const win = ctx.getMainWindow()
    const ext = parsed.format === 'excel' ? 'xlsx' : 'pdf'
    const res = await dialog.showSaveDialog(win!, {
      defaultPath: `${parsed.reportKind}-${new Date().toISOString().slice(0, 10)}.${ext}`,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }

    if (parsed.reportKind === 'custody_reconciliation') {
      const rows = getCustodyReconciliation(ctx.sqlite, parsed.customerId)
      if (parsed.format === 'excel') await exportCustodyReconciliationToExcel(rows, res.filePath)
      else await exportCustodyReconciliationToPdf(rows, res.filePath)
      return { canceled: false, filePath: res.filePath }
    }

    const rows = listStockBalances(ctx.sqlite, session.role, {
      locationCode: parsed.locationCode,
      ownerType: parsed.reportKind === 'valuation' ? 'own' : undefined,
      ownerCustomerId: parsed.customerId
    })
    const titleMap: Record<string, string> = {
      stock_by_location: 'تقرير المخزون حسب الموقع',
      stock_by_owner: 'تقرير المخزون حسب الملكية',
      valuation: 'تقرير تقييم المخزون (ملك المصنع فقط)'
    }
    const title = titleMap[parsed.reportKind] ?? 'تقرير المخزون'
    if (parsed.format === 'excel') await exportStockBalancesToExcel(rows, title, res.filePath)
    else await exportStockBalancesToPdf(rows, title, res.filePath)
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('sewing:preview-cost', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = SewingCostingInputSchema.parse(rawInput)
    const res = new SewingCostingStrategy(parsed.mode).calculate(parsed)
    const showCost = canViewCostAndProfit(session.role)
    return {
      estimatedCostInt: showCost ? res.estimatedCostInt : null,
      sellingPriceInt: res.sellingPriceInt,
      profitInt: showCost ? res.profitInt : null,
      profitMarginPctInt: showCost ? res.profitMarginPctInt : null,
      profitability: showCost ? res.profitability : null,
      lines: redactCostLines(res.lines, session.role)
    }
  })

  ipcMain.handle('sewing:create-order', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = CreateSewingOrderSchema.parse(rawInput)
    return createSewingOrder(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('sewing:list-styles', () => {
    const session = requireRole(ctx.getSession())
    return listStyles(ctx.sqlite, session.role)
  })

  ipcMain.handle('sewing:save-style', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = SaveStyleSchema.parse(rawInput)
    return saveStyle(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('sewing:pick-attachments', async () => {
    requireRole(ctx.getSession())
    const win = ctx.getMainWindow()
    const res = await dialog.showOpenDialog(win!, {
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Images & PDF', extensions: ['png', 'jpg', 'jpeg', 'webp', 'pdf'] }]
    })
    return res.canceled ? [] : res.filePaths
  })

  ipcMain.handle('sewing:list-operations', () => {
    const session = requireRole(ctx.getSession())
    return listSewingOperations(ctx.sqlite, session.role)
  })

  ipcMain.handle('sewing:save-operation', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = SaveOperationSchema.parse(rawInput)
    return saveSewingOperation(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('sewing:preview-matrix-order', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = CreateMatrixSewingOrderSchema.parse(rawInput)
    return previewMatrixSewingOrder(ctx.sqlite, session.role, parsed)
  })

  ipcMain.handle('sewing:create-matrix-order', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = CreateMatrixSewingOrderSchema.parse(rawInput)
    return createMatrixSewingOrder(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('sewing:order-detail', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ orderId: z.number().int().positive() }).parse(rawInput)
    return getSewingOrderFullDetail(ctx.sqlite, session.role, parsed.orderId)
  })

  ipcMain.handle('sewing:issue-material', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'storekeeper', 'operator'])
    const parsed = IssueSewingMaterialSchema.parse(rawInput)
    issueSewingMaterial(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('sewing:transition-status', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = TransitionSewingOrderSchema.parse(rawInput)
    return transitionSewingOrderStatus(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('sewing:delete-order', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = z.object({ orderId: z.number().int().positive() }).parse(rawInput)
    deleteSewingOrder(ctx.sqlite, session.userId, parsed.orderId)
  })

  ipcMain.handle('sewing:list-defect-reasons', () => {
    requireRole(ctx.getSession())
    return listDefectReasons(ctx.sqlite)
  })

  ipcMain.handle('sewing:save-defect-reason', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'operator'])
    const parsed = SaveDefectReasonSchema.parse(rawInput)
    return saveDefectReason(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('sewing:get-shopfloor-snapshot', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z.object({ orderId: z.number().int().positive() }).parse(rawInput)
    return getSewingShopFloorSnapshot(ctx.sqlite, parsed.orderId)
  })

  ipcMain.handle('sewing:record-cutting-log', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'operator', 'storekeeper'])
    const parsed = RecordCuttingLogSchema.parse(rawInput)
    return recordCuttingLog(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('sewing:record-stage-entry', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'operator'])
    const parsed = RecordStageEntrySchema.parse(rawInput)
    return recordStageEntry(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('sewing:add-packing-carton', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'operator', 'storekeeper'])
    const parsed = SavePackingCartonSchema.parse(rawInput)
    return addPackingCarton(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('sewing:record-delivery', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'operator', 'storekeeper'])
    const parsed = RecordSewingDeliverySchema.parse(rawInput)
    return recordSewingDelivery(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('sewing:print-pdf', async (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = SewingPdfPrintSchema.parse(rawInput)
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'حفظ ملف PDF',
      defaultPath: `sewing-${parsed.kind}-${parsed.orderId}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await printSewingPdfToFile(ctx.sqlite, session.role, parsed.kind, parsed.orderId, res.filePath)
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('sewing:export-report', async (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = SewingReportExportSchema.parse(rawInput)
    const ext = parsed.format === 'excel' ? 'xlsx' : 'pdf'
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'تصدير تقرير الخياطة',
      defaultPath: `sewing-report-${parsed.reportKind}.${ext}`,
      filters: [{ name: parsed.format === 'excel' ? 'Excel' : 'PDF', extensions: [ext] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await exportSewingReportToFile(ctx.sqlite, session.role, parsed.reportKind, parsed.format, res.filePath)
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('production:list-orders', (_event, rawDept: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.enum(DEPARTMENTS).optional().parse(rawDept)
    return listProductionOrders(ctx.sqlite, session.role, parsed)
  })

  ipcMain.handle('production:get-details', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ orderId: z.number().int().positive() }).parse(rawInput)
    return getProductionOrderDetails(ctx.sqlite, session.role, parsed.orderId)
  })

  ipcMain.handle('production:update-actual-cost', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = UpdateActualCostSchema.parse(rawInput)
    return updateProductionOrderActualCost(
      ctx.sqlite,
      session.userId,
      session.role,
      parsed.orderId,
      parsed.actualCost
    )
  })

  ipcMain.handle('production:print-job-card', async (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z.object({ orderId: z.number().int().positive() }).parse(rawInput)
    const win = ctx.getMainWindow()
    const saveRes = await dialog.showSaveDialog(win ?? undefined!, {
      title: 'حفظ بطاقة التشغيل PDF',
      defaultPath: `job-card-${parsed.orderId}.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }]
    })
    if (saveRes.canceled || !saveRes.filePath) return { canceled: true }
    await printProductionJobCardPdf(ctx.sqlite, parsed.orderId, saveRes.filePath)
    return { canceled: false, filePath: saveRes.filePath }
  })

  ipcMain.handle('expenses:list', (_event, rawMonth: unknown) => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = z.string().regex(/^\d{4}-\d{2}$/).optional().parse(rawMonth)
    return listExpenses(ctx.sqlite, parsed)
  })

  ipcMain.handle('expenses:create', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = CreateExpenseSchema.parse(rawInput)
    return createExpense(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('expenses:delete', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = z.object({ id: z.number().int().positive() }).parse(rawInput)
    softDeleteExpense(ctx.sqlite, session.userId, parsed.id)
  })

  ipcMain.handle('production:transition-status', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'operator'])
    const parsed = TransitionOrderStatusSchema.parse(rawInput)
    return transitionProductionOrderStatus(
      ctx.sqlite,
      session.userId,
      session.role,
      parsed.orderId,
      parsed.nextStatus
    )
  })

  ipcMain.handle('silkscreen:preview-cost', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = SilkScreenCostingInputSchema.parse(rawInput)
    const res = new SilkScreenCostingStrategy().calculate(parsed)
    const showCost = canViewCostAndProfit(session.role)
    return {
      estimatedCostInt: showCost ? res.estimatedCostInt : null,
      sellingPriceInt: res.sellingPriceInt,
      profitInt: showCost ? res.profitInt : null,
      profitMarginPctInt: showCost ? res.profitMarginPctInt : null,
      profitability: showCost ? res.profitability : null,
      lines: redactCostLines(res.lines, session.role)
    }
  })

  ipcMain.handle('silkscreen:create-order', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = CreateSilkScreenOrderSchema.parse(rawInput)
    return createSilkScreenOrder(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('silkscreen:list-ink-types', () => {
    requireRole(ctx.getSession())
    return listInkTypes(ctx.sqlite)
  })

  ipcMain.handle('silkscreen:save-ink-type', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant', 'operator'])
    const parsed = SaveSilkInkTypeSchema.parse(rawInput)
    return saveInkType(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('silkscreen:list-ink-deposits', () => {
    requireRole(ctx.getSession())
    return listInkDeposits(ctx.sqlite)
  })

  ipcMain.handle('silkscreen:save-ink-deposit', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant', 'operator'])
    const parsed = SaveSilkInkDepositSchema.parse(rawInput)
    return saveInkDeposit(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('silkscreen:list-press-rates', () => {
    requireRole(ctx.getSession())
    return listPressRates(ctx.sqlite)
  })

  ipcMain.handle('silkscreen:save-press-rate', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = SaveSilkPressRateSchema.parse(rawInput)
    return savePressRate(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('silkscreen:list-screens', () => {
    requireRole(ctx.getSession())
    return listScreens(ctx.sqlite)
  })

  ipcMain.handle('silkscreen:save-screen', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'operator'])
    const parsed = SaveSilkScreenSchema.parse(rawInput)
    return saveScreen(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('silkscreen:list-recipes', () => {
    requireRole(ctx.getSession())
    return listColorRecipes(ctx.sqlite)
  })

  ipcMain.handle('silkscreen:save-recipe', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'operator'])
    const parsed = SaveSilkColorRecipeSchema.parse(rawInput)
    return saveColorRecipe(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('silkscreen:preview-v2', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = SilkCalculatorPreviewSchema.parse(rawInput)
    const engineInput = buildSilkScreenEngineInputFromDb(ctx.sqlite, parsed)
    const res = new SilkScreenEngineStrategy().calculate(engineInput)
    const showCost = canViewCostAndProfit(session.role)
    return {
      goodQty: res.goodQty,
      grossQty: res.grossQty,
      spoiledQty: res.spoiledQty,
      fixedCostInt: showCost ? res.fixedCostInt : null,
      variableCostInt: showCost ? res.variableCostInt : null,
      estimatedCostInt: showCost ? res.estimatedCostInt : null,
      costPerGoodPieceInt: showCost ? res.costPerGoodPieceInt : null,
      setupCostPerPieceInt: showCost ? res.setupCostPerPieceInt : null,
      customerBlankClaimQty: res.customerBlankClaimQty,
      breakEvenPiecesAtPrice: showCost ? res.breakEvenPiecesAtPrice : null,
      sellingPriceInt: res.sellingPriceInt,
      profitInt: showCost ? res.profitInt : null,
      profitMarginPctInt: showCost ? res.profitMarginPctInt : null,
      detailedLines: res.detailedLines.map((l) => ({
        ...l,
        estimatedInt: showCost ? l.estimatedInt : null
      })),
      costCurve: res.costCurve.map((pt) => ({
        ...pt,
        totalCostInt: showCost ? pt.totalCostInt : null,
        costPerGoodPieceInt: showCost ? pt.costPerGoodPieceInt : null,
        fixedPerPieceInt: showCost ? pt.fixedPerPieceInt : null,
        variablePerPieceInt: showCost ? pt.variablePerPieceInt : null
      }))
    }
  })

  ipcMain.handle('silkscreen:list-orders-v2', () => {
    const session = requireRole(ctx.getSession())
    return listSilkOrdersV2(ctx.sqlite, session.role)
  })

  ipcMain.handle('silkscreen:get-order-v2', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ orderId: z.number().int().positive() }).parse(rawInput)
    return getSilkOrderDetailV2(ctx.sqlite, session.role, parsed.orderId)
  })

  ipcMain.handle('silkscreen:create-order-v2', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = CreateSilkOrderV2Schema.parse(rawInput)
    return createSilkOrderV2(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('silkscreen:transition-order', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant', 'operator'])
    const parsed = TransitionSilkOrderSchema.parse(rawInput)
    return transitionSilkOrderStatus(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('silkscreen:delete-order', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = z.object({ orderId: z.number().int().positive() }).parse(rawInput)
    deleteSilkOrder(ctx.sqlite, session.userId, parsed.orderId)
  })

  ipcMain.handle('silkscreen:add-order-note', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant', 'operator'])
    const parsed = z
      .object({ orderId: z.number().int().positive(), noteText: z.string().min(1) })
      .parse(rawInput)
    return addSilkOrderNote(ctx.sqlite, session.userId, parsed.orderId, parsed.noteText)
  })

  ipcMain.handle('silkscreen:issue-material', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'storekeeper', 'operator'])
    const parsed = IssueSilkMaterialSchema.parse(rawInput)
    issueSilkMaterial(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('silkscreen:get-variance', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z.object({ orderId: z.number().int().positive() }).parse(rawInput)
    return getSilkOrderVariance(ctx.sqlite, parsed.orderId)
  })

  ipcMain.handle('silkscreen:get-shopfloor', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z.object({ orderId: z.number().int().positive() }).parse(rawInput)
    return getSilkShopFloorSnapshot(ctx.sqlite, parsed.orderId)
  })

  ipcMain.handle('silkscreen:record-stage-log', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'operator'])
    const parsed = RecordSilkStageLogSchema.parse(rawInput)
    return recordSilkStageLog(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('silkscreen:record-ink-batch', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'operator'])
    const parsed = RecordSilkInkBatchSchema.parse(rawInput)
    return recordInkBatch(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('silkscreen:close-ink-batch', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'operator', 'storekeeper'])
    const parsed = CloseSilkInkBatchSchema.parse(rawInput)
    closeInkBatch(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('silkscreen:get-calibration', () => {
    requireRole(ctx.getSession())
    return getSilkCalibrationSuggestions(ctx.sqlite)
  })

  ipcMain.handle('silkscreen:apply-calibration', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = ApplySilkCalibrationSchema.parse(rawInput)
    applyCalibrationSuggestion(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('silkscreen:preview-tech-sheet', async (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z.object({ orderId: z.number().int().positive() }).parse(rawInput)
    const data = await buildTechnicianPrintSheetData(ctx.sqlite, parsed.orderId)
    const html = renderTechnicianPrintSheetHtml(data)
    return { data, html }
  })

  ipcMain.handle('silkscreen:print-tech-sheet', async (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        orderId: z.number().int().positive(),
        copies: z.number().int().min(1).max(20).optional()
      })
      .parse(rawInput)
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'حفظ أمر الطباعة الفني (PDF A4)',
      defaultPath: `silk-tech-sheet-${parsed.orderId}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await printTechnicianSheetToPdf(
      ctx.sqlite,
      session.userId,
      parsed.orderId,
      res.filePath,
      parsed.copies ?? 1
    )
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('silkscreen:pick-design-image', async () => {
    requireRole(ctx.getSession())
    const win = ctx.getMainWindow()
    const res = await dialog.showOpenDialog(win!, {
      title: 'اختيار صورة التصميم / ملف الطباعة',
      properties: ['openFile'],
      filters: [{ name: 'Design Files', extensions: ['png', 'jpg', 'jpeg', 'svg', 'pdf', 'ai'] }]
    })
    if (res.canceled || res.filePaths.length === 0) return null
    return res.filePaths[0] ?? null
  })

  ipcMain.handle('dtf:preview-cost', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = DtfCostingInputSchema.parse(rawInput)
    const res = new DtfCostingStrategy().calculate(parsed)
    const showCost = canViewCostAndProfit(session.role)
    return {
      estimatedCostInt: showCost ? res.estimatedCostInt : null,
      sellingPriceInt: res.sellingPriceInt,
      profitInt: showCost ? res.profitInt : null,
      profitMarginPctInt: showCost ? res.profitMarginPctInt : null,
      profitability: showCost ? res.profitability : null,
      lines: redactCostLines(res.lines, session.role)
    }
  })

  ipcMain.handle('dtf:create-order', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = CreateDtfOrderSchema.parse(rawInput)
    return createDtfOrder(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('dtf:list-printers', () => {
    requireRole(ctx.getSession())
    return listDtfPrinters(ctx.sqlite)
  })

  ipcMain.handle('dtf:save-printer', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = SaveDtfPrinterSchema.parse(rawInput)
    return saveDtfPrinter(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('dtf:list-consumables', () => {
    requireRole(ctx.getSession())
    return listDtfConsumables(ctx.sqlite)
  })

  ipcMain.handle('dtf:list-rates', () => {
    requireRole(ctx.getSession())
    return listDtfConsumptionRates(ctx.sqlite)
  })

  ipcMain.handle('dtf:save-rate', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'operator'])
    const parsed = SaveDtfConsumptionRateSchema.parse(rawInput)
    return saveDtfConsumptionRate(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('dtf:list-press-profiles', () => {
    requireRole(ctx.getSession())
    return listDtfPressProfiles(ctx.sqlite)
  })

  ipcMain.handle('dtf:preview-v2', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = DtfPreviewV2Schema.parse(rawInput)
    const engineInput = buildDtfEngineInputFromDb(ctx.sqlite, parsed)
    const res = new DtfEngineStrategy().calculate(engineInput)
    const showCost = canViewCostAndProfit(session.role)
    return {
      totalTransfers: res.totalTransfers,
      netFilmLengthM: res.netFilmLengthM,
      grossFilmLengthM: res.grossFilmLengthM,
      printedAreaM2: res.printedAreaM2,
      overallEfficiencyPct: res.nesting.overallEfficiencyPct,
      svgMarkup: res.nesting.svgMarkup,
      sheetsCount: res.nesting.sheets.length,
      fixedCostInt: showCost ? res.fixedCostInt : null,
      variableCostInt: showCost ? res.variableCostInt : null,
      estimatedCostInt: showCost ? res.estimatedCostInt : null,
      costPerMeterInt: showCost ? res.costPerMeterInt : null,
      costPerTransferInt: showCost ? res.costPerTransferInt : null,
      costPerPressedPieceInt: showCost ? res.costPerPressedPieceInt : null,
      costPerCm2Int: showCost ? res.costPerCm2Int : null,
      efficiencyWhatIfAt85PctTransferInt: showCost ? res.efficiencyWhatIfAt85PctTransferInt : null,
      customerBlankClaimQty: res.customerBlankClaimQty,
      sellingPriceInt: res.sellingPriceInt,
      profitInt: showCost ? res.profitInt : null,
      profitMarginPctInt: showCost ? res.profitMarginPctInt : null,
      orderAllocations: res.orderAllocations.map((a) => ({
        ...a,
        allocatedCostInt: showCost ? a.allocatedCostInt : null
      })),
      detailedLines: res.detailedLines.map((l) => ({
        ...l,
        estimatedInt: showCost ? l.estimatedInt : null
      })),
      costCurve: res.costCurve.map((pt) => ({
        ...pt,
        totalCostInt: showCost ? pt.totalCostInt : null,
        costPerMeterInt: showCost ? pt.costPerMeterInt : null
      }))
    }
  })

  ipcMain.handle('dtf:list-orders-v2', () => {
    const session = requireRole(ctx.getSession())
    return listDtfOrdersV2(ctx.sqlite, session.role)
  })

  ipcMain.handle('dtf:create-order-v2', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = CreateDtfOrderV2Schema.parse(rawInput)
    return createDtfOrderV2(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('dtf:transition-order', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant', 'operator'])
    const parsed = TransitionDtfOrderSchema.parse(rawInput)
    return transitionDtfOrderStatus(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('dtf:list-sheets', () => {
    requireRole(ctx.getSession())
    return listDtfSheets(ctx.sqlite)
  })

  ipcMain.handle('dtf:create-sheet', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'operator'])
    const parsed = CreateDtfSheetSchema.parse(rawInput)
    return createDtfSheetFromOrders(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('dtf:record-sheet-log', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'operator'])
    const parsed = RecordDtfSheetLogSchema.parse(rawInput)
    return recordDtfSheetLog(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('dtf:list-maintenance', () => {
    requireRole(ctx.getSession())
    return listDtfMaintenance(ctx.sqlite)
  })

  ipcMain.handle('dtf:record-maintenance', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'operator'])
    const parsed = RecordDtfMaintenanceSchema.parse(rawInput)
    return recordDtfMaintenance(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('dtf:get-calibration', () => {
    requireRole(ctx.getSession())
    return getDtfCalibrationSuggestions(ctx.sqlite)
  })

  ipcMain.handle('dtf:apply-calibration', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = ApplyDtfCalibrationSchema.parse(rawInput)
    applyDtfCalibration(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('dtf:preview-tech-sheet', async (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z.object({ orderId: z.number().int().positive() }).parse(rawInput)
    const data = await buildDtfTechnicianSheetData(ctx.sqlite, parsed.orderId)
    const html = renderDtfTechnicianSheetHtml(data)
    return { data, html }
  })

  ipcMain.handle('dtf:print-tech-sheet', async (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        orderId: z.number().int().positive(),
        copies: z.number().int().min(1).max(20).optional()
      })
      .parse(rawInput)
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'حفظ أمر طباعة DTF الفني (PDF A4)',
      defaultPath: `dtf-tech-sheet-${parsed.orderId}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await printDtfTechnicianSheetToPdf(
      ctx.sqlite,
      session.userId,
      parsed.orderId,
      res.filePath,
      parsed.copies ?? 1
    )
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('dtf:list-pricing-tiers', () => {
    requireRole(ctx.getSession())
    return listDtfPricingTiers(ctx.sqlite)
  })

  ipcMain.handle('dtf:save-pricing-tier', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = SaveDtfPricingTierSchema.parse(rawInput)
    return saveDtfPricingTier(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('dtf:preview-price', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = DtfCommercialPriceSchema.parse(rawInput)
    return calculateDtfCommercialPrice(ctx.sqlite, session.role, parsed)
  })

  ipcMain.handle('dtf:list-quotations', () => {
    requireRole(ctx.getSession())
    return listDtfQuotations(ctx.sqlite)
  })

  ipcMain.handle('dtf:create-quotation', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = CreateDtfQuotationSchema.parse(rawInput)
    return createDtfQuotation(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('dtf:convert-quotation', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = z.object({ quotationId: z.number().int().positive() }).parse(rawInput)
    return convertQuotationToDtfOrder(ctx.sqlite, session.userId, session.role, parsed.quotationId)
  })

  ipcMain.handle('dtf:print-quotation-pdf', async (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z.object({ quotationId: z.number().int().positive() }).parse(rawInput)
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'حفظ عرض السعر DTF (PDF)',
      defaultPath: `dtf-quotation-${parsed.quotationId}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await exportDtfQuotationPdf(ctx.sqlite, parsed.quotationId, res.filePath)
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('dtf:get-report', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ kind: DtfReportKindSchema }).parse(rawInput)
    return getDtfReportData(ctx.sqlite, session.role, parsed.kind)
  })

  ipcMain.handle('dtf:export-report', async (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({ kind: DtfReportKindSchema, format: z.enum(['excel', 'pdf']) })
      .parse(rawInput)
    const ext = parsed.format === 'excel' ? 'xlsx' : 'pdf'
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'تصدير تقرير DTF',
      defaultPath: `dtf-report-${parsed.kind}.${ext}`,
      filters: [{ name: parsed.format === 'excel' ? 'Excel' : 'PDF', extensions: [ext] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await exportDtfReportToFile(ctx.sqlite, session.role, parsed.kind, parsed.format, res.filePath)
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('lc:list-machines', () => {
    requireRole(ctx.getSession())
    return listLcMachines(ctx.sqlite)
  })

  ipcMain.handle('lc:list-materials', () => {
    requireRole(ctx.getSession())
    return listLcMaterials(ctx.sqlite)
  })

  ipcMain.handle('lc:list-compatibility', () => {
    requireRole(ctx.getSession())
    return listLcCompatibilityRules(ctx.sqlite)
  })

  ipcMain.handle('lc:save-compatibility', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = SaveLcCompatibilitySchema.parse(rawInput)
    return saveLcCompatibilityRule(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('lc:list-params', () => {
    requireRole(ctx.getSession())
    return listLcProcessParams(ctx.sqlite)
  })

  ipcMain.handle('lc:list-remnants', () => {
    requireRole(ctx.getSession())
    return listLcRemnants(ctx.sqlite)
  })

  ipcMain.handle('lc:add-remnant', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'operator'])
    const parsed = AddLcRemnantSchema.parse(rawInput)
    return addLcRemnant(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('lc:list-finishing', () => {
    requireRole(ctx.getSession())
    return listLcFinishingRates(ctx.sqlite)
  })

  ipcMain.handle('lc:preview-cost', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = LcPreviewSchema.parse(rawInput)
    if (parsed.managerOverrideReason && session.role !== 'admin' && session.role !== 'manager') {
      throw new Error('تجاوز قواعد الأمان متاح للمدير فقط')
    }
    const engineIn = buildLcEngineInputFromDb(ctx.sqlite, parsed)
    const res = new LcCostingStrategy().calculate(engineIn)
    const showCost = canViewCostAndProfit(session.role)
    return {
      totalQty: res.totalQty,
      grossQty: res.grossQty,
      totalCutMeters: res.totalCutMeters,
      totalEngraveCm2: res.totalEngraveCm2,
      totalMachineMinutes: res.totalMachineMinutes,
      timeSource: res.timeSource,
      packingEfficiencyPct: res.packingEfficiencyPct,
      svgMarkup: res.svgMarkup,
      fixedCostInt: showCost ? res.fixedCostInt : null,
      variableCostInt: showCost ? res.variableCostInt : null,
      estimatedCostInt: showCost ? res.estimatedCostInt : null,
      costPerPieceInt: showCost ? res.costPerPieceInt : null,
      costPerMeterCutInt: showCost ? res.costPerMeterCutInt : null,
      costPerCm2EngravedInt: showCost ? res.costPerCm2EngravedInt : null,
      costPerMachineHourInt: showCost ? res.costPerMachineHourInt : null,
      remnantCreditInt: showCost ? res.remnantCreditInt : null,
      compatibilityStatus: res.compatibilityStatus,
      compatibilityNote: res.compatibilityNote,
      sellingPriceInt: res.sellingPriceInt,
      profitInt: showCost ? res.profitInt : null,
      profitMarginPctInt: showCost ? res.profitMarginPctInt : null,
      detailedLines: res.detailedLines.map((l) => ({
        ...l,
        estimatedInt: showCost ? l.estimatedInt : null
      })),
      costCurve: res.costCurve.map((pt) => ({
        ...pt,
        totalCostInt: showCost ? pt.totalCostInt : null,
        costPerPieceInt: showCost ? pt.costPerPieceInt : null
      }))
    }
  })

  ipcMain.handle('lc:list-orders', () => {
    const session = requireRole(ctx.getSession())
    return listLcOrders(ctx.sqlite, session.role)
  })

  ipcMain.handle('lc:get-order-detail', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ orderId: z.number().int().positive() }).parse(rawInput)
    return getLcOrderDetail(ctx.sqlite, session.role, parsed.orderId)
  })

  ipcMain.handle('lc:create-order', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = CreateLcOrderSchema.parse(rawInput)
    return createLcOrder(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('lc:transition-order', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = TransitionLcOrderSchema.parse(rawInput)
    transitionLcOrderStatus(ctx.sqlite, session.userId, session.role, parsed.orderId, parsed.nextStatus, {
      overrideReason: parsed.overrideReason,
      cancelReason: parsed.cancelReason
    })
  })

  ipcMain.handle('lc:delete-order', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ orderId: z.number().int().positive() }).parse(rawInput)
    deleteLcOrder(ctx.sqlite, session.userId, parsed.orderId)
  })

  ipcMain.handle('lc:set-design-approval', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ orderId: z.number().int().positive(), approved: z.boolean() }).parse(rawInput)
    setLcDesignApproval(ctx.sqlite, session.userId, parsed.orderId, parsed.approved)
  })

  ipcMain.handle('lc:issue-material', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        orderId: z.number().int().positive(),
        issuedQty: z.number().nonnegative().optional(),
        overIssueReason: z.string().max(500).optional()
      })
      .parse(rawInput)
    issueLcOrderMaterial(ctx.sqlite, session.userId, parsed.orderId, {
      issuedQty: parsed.issuedQty,
      overIssueReason: parsed.overIssueReason
    })
  })

  ipcMain.handle('lc:list-sheets', () => {
    requireRole(ctx.getSession())
    return ctx.sqlite
      .prepare(
        `SELECT s.id, s.sheet_number AS sheetNumber, s.status, s.owner_type AS ownerType,
                s.planned_qty_x100 / 100.0 AS plannedQty, s.issued_qty_x100 / 100.0 AS issuedQty,
                s.packing_efficiency_pct_x100 / 100.0 AS efficiencyPct, s.created_at AS createdAt,
                m.name AS machineName, mat.name AS materialName
         FROM lc_sheets s
         JOIN lc_machines m ON m.id = s.machine_id
         JOIN lc_materials mat ON mat.id = s.material_id
         ORDER BY s.id DESC`
      )
      .all()
  })

  ipcMain.handle('lc:create-sheet', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = CreateLcSheetSchema.parse(rawInput)
    return createLcSheetFromOrders(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('lc:record-shopfloor', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = RecordLcShopfloorSchema.parse(rawInput)
    return recordLcShopfloorLog(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('lc:maintenance-status', () => {
    requireRole(ctx.getSession())
    return getLcMaintenanceStatus(ctx.sqlite)
  })

  ipcMain.handle('lc:record-maintenance', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = RecordLcMaintenanceSchema.parse(rawInput)
    return recordLcMaintenanceLog(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('lc:suggest-calibration', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z
      .object({
        machineId: z.number().int().positive(),
        materialId: z.number().int().positive(),
        operation: z.enum(['cut', 'engrave', 'plotter_cut'])
      })
      .parse(rawInput)
    return suggestLcCalibration(ctx.sqlite, parsed)
  })

  ipcMain.handle('lc:approve-calibration', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = z.object({ calibrationId: z.number().int().positive() }).parse(rawInput)
    approveLcCalibration(ctx.sqlite, session.userId, session.role, parsed.calibrationId)
  })

  ipcMain.handle('lc:preview-tech-sheet', async (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z.object({ orderId: z.number().int().positive() }).parse(rawInput)
    const data = await buildLcTechnicianSheetData(ctx.sqlite, parsed.orderId)
    const html = renderLcTechnicianSheetHtml(data)
    return { data, html }
  })

  ipcMain.handle('lc:print-tech-sheet', async (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        orderId: z.number().int().positive(),
        copies: z.number().int().min(1).max(20).optional()
      })
      .parse(rawInput)
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'حفظ أمر قص ونقش الفني (PDF A4)',
      defaultPath: `lc-tech-sheet-${parsed.orderId}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await printLcTechnicianSheetToPdf(
      ctx.sqlite,
      session.userId,
      parsed.orderId,
      res.filePath,
      parsed.copies ?? 1
    )
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('lc:list-pricing-tiers', () => {
    requireRole(ctx.getSession())
    return listLcPricingTiers(ctx.sqlite)
  })

  ipcMain.handle('lc:calculate-commercial-price', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = LcCommercialPriceSchema.parse(rawInput)
    return calculateLcCommercialPrice(ctx.sqlite, session.role, parsed)
  })

  ipcMain.handle('lc:create-quotation', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = CreateLcQuotationSchema.parse(rawInput)
    return createLcQuotation(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('lc:list-quotations', () => {
    const session = requireRole(ctx.getSession())
    return listLcQuotations(ctx.sqlite, session.role)
  })

  ipcMain.handle('lc:convert-quotation', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ quotationId: z.number().int().positive() }).parse(rawInput)
    return convertLcQuotationToOrder(ctx.sqlite, session.userId, parsed.quotationId)
  })

  ipcMain.handle('lc:export-quotation-pdf', async (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z.object({ quotationId: z.number().int().positive() }).parse(rawInput)
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'حفظ عرض سعر القص والنقش (PDF)',
      defaultPath: `lc-quotation-${parsed.quotationId}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await exportLcQuotationPdf(ctx.sqlite, parsed.quotationId, res.filePath)
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('lc:get-report', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ kind: LcReportKindSchema }).parse(rawInput)
    return getLcReportData(ctx.sqlite, session.role, parsed.kind)
  })

  ipcMain.handle('lc:export-report', async (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({ kind: LcReportKindSchema, format: z.enum(['xlsx', 'pdf']) })
      .parse(rawInput)
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      title: 'تصدير تقرير القص والنقش',
      defaultPath: `lc-report-${parsed.kind}.${parsed.format}`,
      filters: [
        parsed.format === 'xlsx'
          ? { name: 'Excel', extensions: ['xlsx'] }
          : { name: 'PDF', extensions: ['pdf'] }
      ]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await exportLcReportToFile(ctx.sqlite, session.role, parsed.kind, parsed.format, res.filePath)
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('accounting:list-accounts', () => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    return listAccounts(ctx.sqlite)
  })

  ipcMain.handle('accounting:list-invoices', () => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    return listInvoices(ctx.sqlite)
  })

  ipcMain.handle('accounting:create-invoice', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = CreateInvoiceSchema.parse(rawInput)
    return createAndIssueInvoice(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('accounting:record-payment', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = RecordInvoicePaymentSchema.parse(rawInput)
    return recordInvoicePayment(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('accounting:reverse-invoice', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'accountant'])
    const parsed = z.object({ invoiceId: z.number().int().positive() }).parse(rawInput)
    return reverseInvoice(ctx.sqlite, session.userId, parsed.invoiceId)
  })

  ipcMain.handle('accounting:print-invoice', async (_event, rawInput: unknown) => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = z.object({ invoiceId: z.number().int().positive() }).parse(rawInput)
    const inv = listInvoices(ctx.sqlite).find((i) => i.id === parsed.invoiceId)
    if (!inv) throw new Error('الفاتورة غير موجودة')
    const win = ctx.getMainWindow()
    const saveRes = await dialog.showSaveDialog(win ?? undefined!, {
      title: 'حفظ الفاتورة PDF',
      defaultPath: `${inv.invoiceNumber}.pdf`,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }]
    })
    if (saveRes.canceled || !saveRes.filePath) return { canceled: true }
    await printInvoiceToPdf(inv, saveRes.filePath)
    return { canceled: false, filePath: saveRes.filePath }
  })

  ipcMain.handle('accounting:list-journals', () => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    return listJournalEntries(ctx.sqlite)
  })

  ipcMain.handle('accounting:list-journal-lines', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = z.object({ journalEntryId: z.number().int().positive() }).parse(rawInput)
    return listJournalEntryLines(ctx.sqlite, parsed.journalEntryId)
  })

  ipcMain.handle('accounting:create-manual-journal', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'accountant'])
    const parsed = CreateManualJournalSchema.parse(rawInput)
    return createManualJournal(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('accounting:get-ledger', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = z.object({ accountId: z.number().int().positive() }).parse(rawInput)
    return getAccountLedger(ctx.sqlite, parsed.accountId)
  })

  ipcMain.handle('accounting:trial-balance', () => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    return getTrialBalance(ctx.sqlite)
  })

  ipcMain.handle('accounting:summary', () => {
    requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    return getAccountingSummary(ctx.sqlite)
  })

  ipcMain.handle('hr:list-employees', () => {
    const session = requireRole(ctx.getSession())
    return listEmployees(ctx.sqlite, session.role)
  })

  ipcMain.handle('hr:save-employee', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = SaveEmployeeSchema.parse(rawInput)
    return saveEmployee(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('hr:delete-employee', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager'])
    const parsed = z.object({ id: z.number().int().positive() }).parse(rawInput)
    softDeleteEmployee(ctx.sqlite, session.userId, parsed.id)
  })

  ipcMain.handle('hr:list-payroll', (_event, rawMonth: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.string().regex(/^\d{4}-\d{2}$/).optional().parse(rawMonth)
    return listPayrollRuns(ctx.sqlite, session.role, parsed)
  })

  ipcMain.handle('hr:generate-payroll', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'accountant'])
    const parsed = GeneratePayrollSchema.parse(rawInput)
    return generatePayrollRun(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('hr:list-adjustments', (_event, rawMonth: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.string().regex(/^\d{4}-\d{2}$/).parse(rawMonth)
    return listHrAdjustments(ctx.sqlite, session.role, parsed)
  })

  ipcMain.handle('hr:save-adjustment', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = SaveHrAdjustmentSchema.parse(rawInput)
    return saveHrAdjustment(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('hr:list-daily-attendance', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(rawInput)
    return listDailyAttendance(ctx.sqlite, session.role, parsed.workDate)
  })

  ipcMain.handle('hr:save-daily-attendance-batch', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin', 'manager', 'accountant'])
    const parsed = BatchSaveDailyAttendanceSchema.parse(rawInput)
    return saveDailyAttendanceBatch(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('hr:monthly-attendance-summary', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) }).parse(rawInput)
    return getMonthlyAttendanceSummary(ctx.sqlite, session.role, parsed.month)
  })

  ipcMain.handle('hr:export-attendance', async (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = ExportHrMonthSchema.parse(rawInput)
    const win = ctx.getMainWindow()
    const ext = parsed.format === 'excel' ? 'xlsx' : 'pdf'
    const res = await dialog.showSaveDialog(win!, {
      defaultPath: `attendance-${parsed.month}.${ext}`,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    if (parsed.format === 'excel') {
      const matrix = getMonthlyAttendanceMatrixData(ctx.sqlite, session.role, parsed.month)
      await exportHrAttendanceToExcel(matrix, res.filePath)
    } else {
      const summary = getMonthlyAttendanceSummary(ctx.sqlite, session.role, parsed.month)
      await exportHrAttendanceToPdf(summary, parsed.month, res.filePath)
    }
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('hr:export-payroll', async (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = ExportHrMonthSchema.parse(rawInput)
    const rows = listPayrollRuns(ctx.sqlite, session.role, parsed.month)
    const win = ctx.getMainWindow()
    const ext = parsed.format === 'excel' ? 'xlsx' : 'pdf'
    const res = await dialog.showSaveDialog(win!, {
      defaultPath: `payroll-${parsed.month}.${ext}`,
      filters: [{ name: ext.toUpperCase(), extensions: [ext] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    if (parsed.format === 'excel') {
      await exportHrPayrollToExcel(rows, parsed.month, res.filePath)
    } else {
      await exportHrPayrollToPdf(rows, parsed.month, res.filePath)
    }
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('hr:print-payslip', async (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = PrintPaySlipSchema.parse(rawInput)
    const slip = getPaySlipData(ctx.sqlite, session.role, parsed.month, parsed.employeeId)
    const win = ctx.getMainWindow()
    const res = await dialog.showSaveDialog(win!, {
      defaultPath: `payslip-${slip.employeeCode}-${parsed.month}.pdf`,
      filters: [{ name: 'PDF', extensions: ['pdf'] }]
    })
    if (res.canceled || !res.filePath) return { canceled: true }
    await exportPaySlipToPdf(slip, res.filePath)
    return { canceled: false, filePath: res.filePath }
  })

  ipcMain.handle('hr:list-shifts', () => {
    requireRole(ctx.getSession())
    return listShifts(ctx.sqlite)
  })

  ipcMain.handle('hr:save-shift', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    if (!['admin', 'manager', 'accountant'].includes(session.role)) {
      throw new Error('غير مصرح بإدارة الورديات')
    }
    const parsed = z
      .object({
        id: z.number().int().positive().optional(),
        name: z.string().min(1),
        startTime: z.string().regex(/^\d{2}:\d{2}$/),
        endTime: z.string().regex(/^\d{2}:\d{2}$/),
        graceMinutes: z.number().int().min(0),
        lateDeductionPerMinEgp: z.number().min(0),
        isDefault: z.boolean().optional()
      })
      .parse(rawInput)
    return saveShift(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('hr:list-loans', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z.object({ employeeId: z.number().int().positive().optional() }).parse(rawInput ?? {})
    return listLoans(ctx.sqlite, parsed.employeeId)
  })

  ipcMain.handle('hr:create-loan', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        employeeId: z.number().int().positive(),
        amountEgp: z.number().positive(),
        installmentCount: z.number().int().min(1).max(36),
        startMonth: z.string().regex(/^\d{4}-\d{2}$/),
        cashBoxId: z.number().int().positive().nullable().optional(),
        entryDate: z.string().optional(),
        notes: z.string().optional()
      })
      .parse(rawInput)
    return createLoan(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('hr:cancel-loan', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({ loanId: z.number().int().positive(), reason: z.string().default('') })
      .parse(rawInput)
    cancelLoan(ctx.sqlite, session.userId, session.role, parsed.loanId, parsed.reason)
  })

  ipcMain.handle('hr:list-leave-requests', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z.object({ employeeId: z.number().int().positive().optional() }).parse(rawInput ?? {})
    return listLeaveRequests(ctx.sqlite, parsed.employeeId)
  })

  ipcMain.handle('hr:create-leave-request', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        employeeId: z.number().int().positive(),
        leaveType: z.enum(['annual', 'sick', 'unpaid', 'emergency']),
        fromDate: z.string(),
        toDate: z.string(),
        daysCount: z.number().int().positive(),
        reason: z.string().optional()
      })
      .parse(rawInput)
    return createLeaveRequest(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('hr:decide-leave-request', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    if (!['admin', 'manager'].includes(session.role)) {
      throw new Error('اعتماد أو رفض الإجازات متاح للمدير فقط')
    }
    const parsed = z
      .object({
        requestId: z.number().int().positive(),
        decision: z.enum(['approved', 'rejected'])
      })
      .parse(rawInput)
    return decideLeaveRequest(ctx.sqlite, session.userId, parsed.requestId, parsed.decision)
  })

  ipcMain.handle('hr:list-bonuses-penalties', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z.object({ month: z.string().optional() }).parse(rawInput ?? {})
    return listBonusesPenalties(ctx.sqlite, parsed.month)
  })

  ipcMain.handle('hr:create-bonus-penalty', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        employeeId: z.number().int().positive(),
        month: z.string().regex(/^\d{4}-\d{2}$/),
        entryType: z.enum(['bonus', 'penalty']),
        amountEgp: z.number().positive(),
        reason: z.string().min(1)
      })
      .parse(rawInput)
    return createBonusPenalty(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('hr:delete-bonus-penalty', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ id: z.number().int().positive() }).parse(rawInput)
    deleteBonusPenalty(ctx.sqlite, session.userId, parsed.id)
  })

  ipcMain.handle('hr:mark-all-present', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ workDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(rawInput)
    return markAllActivePresent(ctx.sqlite, session.userId, parsed.workDate)
  })

  ipcMain.handle('hr:disburse-payroll', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        month: z.string().regex(/^\d{4}-\d{2}$/),
        cashBoxId: z.number().int().positive(),
        entryDate: z.string(),
        employeeIds: z.array(z.number().int().positive()).optional()
      })
      .parse(rawInput)
    return disbursePayrollRun(ctx.sqlite, session.userId, session.role, parsed)
  })

  ipcMain.handle('hr:reverse-payroll', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        month: z.string().regex(/^\d{4}-\d{2}$/),
        reason: z.string().min(1)
      })
      .parse(rawInput)
    reversePayrollRun(ctx.sqlite, session.userId, session.role, parsed.month, parsed.reason)
  })

  ipcMain.handle('hr:analytics', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z.object({ month: z.string().regex(/^\d{4}-\d{2}$/) }).parse(rawInput)
    return getHrAnalytics(ctx.sqlite, session.role, parsed.month)
  })

  ipcMain.handle('dashboard:get', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = DashboardRequestSchema.parse(rawInput ?? {})
    return getDashboardData(ctx.sqlite, session.role, parsed.months)
  })

  ipcMain.handle('alerts:list', () => {
    requireRole(ctx.getSession())
    return getSmartAlerts(ctx.sqlite)
  })

  ipcMain.handle('reports:get', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = ReportRequestSchema.parse(rawInput)
    return generateReport(ctx.sqlite, session.role, parsed)
  })

  ipcMain.handle('reports:export', async (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = ExportReportSchema.parse(rawInput)
    const report = generateReport(ctx.sqlite, session.role, parsed)
    const win = ctx.getMainWindow()
    const ext = parsed.format === 'excel' ? 'xlsx' : 'pdf'

    const saveResult = await dialog.showSaveDialog(win ?? undefined!, {
      title: 'حفظ التقرير',
      defaultPath: `report-${parsed.reportType}-${parsed.from}.${ext}`,
      filters: [
        parsed.format === 'excel'
          ? { name: 'Excel Workbook', extensions: ['xlsx'] }
          : { name: 'PDF Document', extensions: ['pdf'] }
      ]
    })

    if (saveResult.canceled || !saveResult.filePath) {
      return { canceled: true }
    }

    const title = `تقرير ${parsed.reportType}`
    if (parsed.format === 'excel') {
      await exportReportToExcel(report, saveResult.filePath, title)
    } else {
      await exportReportToPdf(report, saveResult.filePath, title, `${parsed.from} → ${parsed.to}`)
    }

    writeAuditLog(ctx.sqlite, {
      userId: session.userId,
      action: 'EXPORT_REPORT',
      tableName: 'reports',
      recordId: parsed.reportType,
      newValue: { format: parsed.format, filePath: saveResult.filePath }
    })

    return { canceled: false, filePath: saveResult.filePath }
  })

  ipcMain.handle('license:status', () => {
    const graceDays = getGraceDaysFromSettings(ctx.sqlite)
    return loadLicenseFromFile(ctx.licensePath, graceDays)
  })

  ipcMain.handle('license:activate', (_event, rawInput: unknown) => {
    const parsed = ActivateLicenseSchema.parse(rawInput)
    const graceDays = getGraceDaysFromSettings(ctx.sqlite)
    const status = saveAndVerifyLicenseFile(ctx.licensePath, parsed.licenseJson, graceDays)
    writeAuditLog(ctx.sqlite, {
      userId: ctx.getSession()?.userId ?? null,
      action: 'ACTIVATE_LICENSE',
      tableName: 'license',
      recordId: status.machineFingerprint,
      newValue: { status: status.status, allowed: status.allowed }
    })
    return status
  })

  ipcMain.handle('license:select-file', async () => {
    const win = ctx.getMainWindow()
    const openResult = await dialog.showOpenDialog(win ?? undefined!, {
      title: 'اختر ملف الترخيص',
      filters: [{ name: 'License File', extensions: ['lic', 'json'] }],
      properties: ['openFile']
    })
    if (openResult.canceled || !openResult.filePaths[0]) return null
    const raw = readFileSync(openResult.filePaths[0], 'utf8')
    const graceDays = getGraceDaysFromSettings(ctx.sqlite)
    return saveAndVerifyLicenseFile(ctx.licensePath, raw, graceDays)
  })

  ipcMain.handle('updater:run', async (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession(), ['admin'])
    const parsed = OfflineUpdateSchema.parse(rawInput ?? {})
    let pkgPath = parsed.packagePath
    if (!pkgPath) {
      const win = ctx.getMainWindow()
      const picked = await dialog.showOpenDialog(win ?? undefined!, {
        title: 'اختر حزمة التحديث الأوفلاين',
        filters: [{ name: 'Update Package', extensions: ['json'] }],
        properties: ['openFile']
      })
      if (picked.canceled || !picked.filePaths[0]) {
        return {
          success: false,
          backupPath: '',
          appliedMigrations: 0,
          rolledBack: false,
          error: 'canceled'
        }
      }
      pkgPath = picked.filePaths[0]
    }

    const pkg = loadUpdatePackageFromFile(pkgPath)
    const result = await applyOfflineUpdate(ctx.dbPath, join(ctx.backupDir, 'updates'), pkg)

    writeAuditLog(ctx.sqlite, {
      userId: session.userId,
      action: 'OFFLINE_UPDATE',
      tableName: 'system',
      recordId: pkg.version ?? APP_VERSION,
      newValue: result
    })

    return result
  })

  ipcMain.handle('sewing:pipeline-flow', () => {
    requireRole(ctx.getSession())
    return getSewingPipelineFlow(ctx.sqlite)
  })

  ipcMain.handle('sewing:record-batch-five-stages', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        productionOrderId: z.number().int().positive(),
        workDate: z.string(),
        entries: z.array(
          z.object({
            stage: z.enum(SEWING_STAGES),
            employeeId: z.number().int().positive(),
            pieceRateEgp: z.number().min(0),
            qtyGood: z.number().int().min(0),
            qtyDefect: z.number().int().min(0),
            defectReasonId: z.number().int().positive().nullable().optional(),
            deductDefects: z.boolean().optional(),
            minutesWorked: z.number().min(0).optional(),
            notes: z.string().optional()
          })
        )
      })
      .parse(rawInput)
    return recordBatchFiveStages(ctx.sqlite, session.userId, parsed)
  })

  ipcMain.handle('silk:settlement-summary', (_event, rawInput: unknown) => {
    requireRole(ctx.getSession())
    const parsed = z.object({ productionOrderId: z.number().int().positive() }).parse(rawInput)
    return getSilkOrderSettlementSummary(ctx.sqlite, parsed.productionOrderId)
  })

  ipcMain.handle('silk:record-payment', (_event, rawInput: unknown) => {
    const session = requireRole(ctx.getSession())
    const parsed = z
      .object({
        productionOrderId: z.number().int().positive(),
        cashBoxId: z.number().int().positive(),
        amountEgp: z.number().positive(),
        paymentMethod: z.enum(['cash', 'bank', 'transfer']),
        paymentDate: z.string(),
        notes: z.string().optional()
      })
      .parse(rawInput)
    return recordSilkOrderPayment(ctx.sqlite, session.userId, session.role, parsed)
  })
}
