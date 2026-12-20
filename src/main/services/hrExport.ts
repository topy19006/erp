import { PRINT_LOGO_HTML } from '../brand/printLogo'
import type Database from 'better-sqlite3'
import { getCompanyBranding } from '@main/modules/system/service'
import { renderPrintShell } from './printShell'
import { toMoneyInt } from '@shared/money'
import ExcelJS from 'exceljs'
import { writeFile } from 'fs/promises'
import type { PayrollRunDto, PayType } from '@shared/contracts'
import type { Department } from '@shared/constants'
import { formatMoney } from '@shared/money'
import type {
  AttendanceMatrixExportData,
  PaySlipData
} from '@main/modules/hr/service'
import type { HrMonthlyAttendanceSummaryDto } from '@shared/contracts'

const DEPT_LABELS: Record<string, string> = {
  sewing: 'الخياطة',
  silk_screen: 'السلك سكرين',
  dtf: 'طباعة DTF',
  sewing_own: 'خياطة (إنتاج خاص)',
  sewing_cmt: 'خياطة (CMT)',
  lc: 'القص والنقش',
  embroidery: 'التطريز',
  finishing: 'التشطيب',
  general: 'عام'
}

const PAY_TYPE_LABELS: Record<string, string> = {
  monthly: 'شهري',
  hourly: 'بالساعة',
  piecework: 'بالقطعة'
}

const STATUS_SHORT: Record<string, string> = {
  present: 'ح',
  late: 'ت',
  absent: 'غ',
  leave: 'ج'
}

const STATUS_AR: Record<string, string> = {
  present: 'حاضر',
  late: 'متأخر',
  absent: 'غائب',
  leave: 'إجازة'
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}

async function renderHtmlToPdf(html: string, filePath: string, landscape = false): Promise<void> {
  const { BrowserWindow } = await import('electron')
  const win = new BrowserWindow({
    show: false,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false
    }
  })

  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    const pdfBuffer = await win.webContents.printToPDF({
      pageSize: 'A4',
      landscape,
      printBackground: true
    })
    await writeFile(filePath, pdfBuffer)
  } finally {
    win.destroy()
  }
}

export async function exportHrAttendanceToExcel(
  data: AttendanceMatrixExportData,
  filePath: string
): Promise<void> {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = ''

  // Sheet 1: Monthly Attendance Matrix (1..daysInMonth)
  const matrixSheet = workbook.addWorksheet('سجل الحضور الشهري', {
    views: [{ rightToLeft: true, state: 'frozen', xSplit: 3, ySplit: 3 }]
  })

  matrixSheet.addRow([`سجل الحضور والانصراف والتأخيرات والسلف — شهر ${data.month}`])
  matrixSheet.getRow(1).font = { name: 'Cairo', size: 14, bold: true, color: { argb: 'FF046C4E' } }
  matrixSheet.addRow([
    'الرموز: ح = حاضر | ت = متأخر | غ = غائب | ج = إجازة | — = غير مسجل'
  ])
  matrixSheet.getRow(2).font = { name: 'Cairo', size: 10, italic: true, color: { argb: 'FF475569' } }

  const dayNumbers = Array.from({ length: data.daysInMonth }, (_, i) => String(i + 1))
  const headers = [
    'الكود',
    'اسم الموظف',
    'القسم',
    ...dayNumbers,
    'أيام الحضور',
    'أيام التأخير',
    'أيام الغياب',
    'الإجازات',
    'دقائق التأخير',
    'ساعات الإضافي',
    'الخصومات (ج.م)',
    'السلف (ج.م)'
  ]
  const headerRow = matrixSheet.addRow(headers)
  headerRow.height = 24
  headerRow.eachCell((cell) => {
    cell.font = { name: 'Cairo', size: 10, bold: true, color: { argb: 'FFFFFFFF' } }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF046C4E' } }
    cell.alignment = { horizontal: 'center', vertical: 'middle' }
    cell.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } }
    }
  })

  // Map employeeId -> day(1..31) -> log
  const logMap = new Map<string, string>()
  for (const log of data.dailyLogs) {
    const day = Number(log.workDate.slice(8, 10))
    logMap.set(`${log.employeeId}:${day}`, log.status)
  }

  const statusFill: Record<string, string> = {
    present: 'FFD1FAE5',
    late: 'FFFEF3C7',
    absent: 'FFFEE2E2',
    leave: 'FFDBEAFE'
  }

  for (const emp of data.summary) {
    const dayCells = Array.from({ length: data.daysInMonth }, (_, idx) => {
      const st = logMap.get(`${emp.employeeId}:${idx + 1}`)
      return st ? (STATUS_SHORT[st] ?? '—') : '—'
    })

    const row = matrixSheet.addRow([
      emp.employeeCode,
      emp.employeeName,
      DEPT_LABELS[emp.department] ?? emp.department,
      ...dayCells,
      emp.presentDays,
      emp.lateDays,
      emp.absentDays,
      emp.leaveDays,
      emp.totalLateMinutes,
      emp.totalOvertimeHours,
      emp.totalDeductionsInt === null ? '—' : Number(formatMoney(emp.totalDeductionsInt)),
      emp.advanceAmountInt === null ? '—' : Number(formatMoney(emp.advanceAmountInt))
    ])

    row.font = { name: 'Cairo', size: 10 }
    row.eachCell((cell, colNumber) => {
      cell.alignment = {
        horizontal: colNumber <= 3 ? 'right' : 'center',
        vertical: 'middle'
      }
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
      }
      if (colNumber >= 4 && colNumber < 4 + data.daysInMonth) {
        const st = logMap.get(`${emp.employeeId}:${colNumber - 3}`)
        if (st && statusFill[st]) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: statusFill[st] } }
        }
      }
    })
  }

  matrixSheet.getColumn(1).width = 12
  matrixSheet.getColumn(2).width = 24
  matrixSheet.getColumn(3).width = 14
  for (let d = 0; d < data.daysInMonth; d++) {
    matrixSheet.getColumn(4 + d).width = 4.2
  }
  for (let s = 0; s < 8; s++) {
    matrixSheet.getColumn(4 + data.daysInMonth + s).width = 14
  }

  // Sheet 2: Detailed Daily Log
  const detailSheet = workbook.addWorksheet('التفاصيل اليومية', {
    views: [{ rightToLeft: true, state: 'frozen', ySplit: 1 }]
  })
  const detailHeader = detailSheet.addRow([
    'التاريخ',
    'الكود',
    'الموظف',
    'القسم',
    'الحالة',
    'وقت الحضور',
    'وقت الانصراف',
    'دقائق التأخير',
    'ساعات الإضافي',
    'الخصم (ج.م)',
    'ملاحظات'
  ])
  detailHeader.font = { name: 'Cairo', size: 11, bold: true, color: { argb: 'FFFFFFFF' } }
  detailHeader.eachCell((c) => {
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF046C4E' } }
  })

  for (const log of data.dailyLogs) {
    detailSheet.addRow([
      log.workDate,
      log.employeeCode,
      log.employeeName,
      DEPT_LABELS[log.department] ?? log.department,
      STATUS_AR[log.status] ?? log.status,
      log.checkIn || '—',
      log.checkOut || '—',
      log.lateMinutes,
      log.overtimeHours,
      log.deductionAmountInt === null ? '—' : Number(formatMoney(log.deductionAmountInt)),
      log.notes || ''
    ])
  }
  detailSheet.columns.forEach((col) => {
    col.width = 16
  })

  await workbook.xlsx.writeFile(filePath)
}

export async function exportHrAttendanceToPdf(
  summary: HrMonthlyAttendanceSummaryDto[],
  month: string,
  filePath: string
): Promise<void> {
  const rowsHtml = summary
    .map(
      (r) => `<tr>
        <td>${escapeHtml(r.employeeCode)}</td>
        <td>${escapeHtml(r.employeeName)}</td>
        <td>${escapeHtml(DEPT_LABELS[r.department] ?? r.department)}</td>
        <td>${r.presentDays}</td>
        <td>${r.lateDays}</td>
        <td>${r.absentDays}</td>
        <td>${r.leaveDays}</td>
        <td>${r.totalLateMinutes}</td>
        <td>${r.totalOvertimeHours}</td>
        <td>${r.totalDeductionsInt === null ? '—' : escapeHtml(formatMoney(r.totalDeductionsInt))}</td>
        <td>${r.advanceAmountInt === null ? '—' : escapeHtml(formatMoney(r.advanceAmountInt))}</td>
      </tr>`
    )
    .join('')

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl"><head><meta charset="UTF-8" />
<style>
  @page { size: A4 landscape; margin: 12mm; }
  body { font-family: Cairo, Tahoma, Arial, sans-serif; color: #0f172a; font-size: 11px; }
  .head { display: flex; justify-content: space-between; border-bottom: 2px solid #046c4e; padding-bottom: 8px; margin-bottom: 12px; }
  .brand { font-size: 16px; font-weight: 700; color: #046c4e; }
  table { width: 100%; border-collapse: collapse; }
  th { background: #046c4e; color: #fff; padding: 6px; border: 1px solid #cbd5e1; text-align: right; }
  td { padding: 5px 6px; border: 1px solid #e2e8f0; font-variant-numeric: tabular-nums; }
  tr:nth-child(even) td { background: #f8fafc; }
</style></head>
<body>
  <div class="head">
    ${PRINT_LOGO_HTML}
    <div class="brand">ملخص الحضور والتأخير والسلف (<span dir="ltr">${escapeHtml(month)}</span>)</div>
    <div>${escapeHtml(new Date().toISOString().slice(0, 10))}</div>
  </div>
  <table>
    <thead>
      <tr>
        <th>الكود</th><th>الموظف</th><th>القسم</th>
        <th>حضور</th><th>تأخير</th><th>غياب</th><th>إجازة</th>
        <th>دقائق التأخير</th><th>ساعات الإضافي</th><th>الخصومات (ج.م)</th><th>السلف (ج.م)</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
  </table>
</body></html>`

  await renderHtmlToPdf(html, filePath, true)
}

export async function exportHrPayrollToExcel(
  rows: PayrollRunDto[],
  month: string,
  filePath: string
): Promise<void> {
  const workbook = new ExcelJS.Workbook()
  workbook.creator = ''
  const sheet = workbook.addWorksheet(`رواتب ${month}`, {
    views: [{ rightToLeft: true }]
  })

  sheet.addRow([`مسيّر الرواتب الشهري — ${month}`])
  sheet.getRow(1).font = { name: 'Cairo', size: 14, bold: true, color: { argb: 'FF046C4E' } }
  sheet.addRow([])

  const headerRow = sheet.addRow([
    'الشهر',
    'الموظف',
    'الأجر الأساسي',
    'أجر القطعة',
    'الإضافي',
    'الخصومات والسلف',
    'صافي المستحق'
  ])
  headerRow.eachCell((c) => {
    c.font = { name: 'Cairo', size: 11, bold: true, color: { argb: 'FFFFFFFF' } }
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF046C4E' } }
  })

  for (const r of rows) {
    sheet.addRow([
      r.month,
      r.employeeName,
      r.baseAmountInt === null ? '—' : Number(formatMoney(r.baseAmountInt)),
      r.pieceworkAmountInt === null ? '—' : Number(formatMoney(r.pieceworkAmountInt)),
      r.overtimeAmountInt === null ? '—' : Number(formatMoney(r.overtimeAmountInt)),
      r.deductionsInt === null ? '—' : Number(formatMoney(r.deductionsInt)),
      r.netPayInt === null ? '—' : Number(formatMoney(r.netPayInt))
    ])
  }

  sheet.columns.forEach((c) => {
    c.width = 20
  })
  await workbook.xlsx.writeFile(filePath)
}

export async function exportHrPayrollToPdf(
  rows: PayrollRunDto[],
  month: string,
  filePath: string
): Promise<void> {
  const trs = rows
    .map(
      (r) => `<tr>
        <td>${escapeHtml(r.employeeName)}</td>
        <td>${r.baseAmountInt === null ? '—' : escapeHtml(formatMoney(r.baseAmountInt))}</td>
        <td>${r.pieceworkAmountInt === null ? '—' : escapeHtml(formatMoney(r.pieceworkAmountInt))}</td>
        <td>${r.overtimeAmountInt === null ? '—' : escapeHtml(formatMoney(r.overtimeAmountInt))}</td>
        <td>${r.deductionsInt === null ? '—' : escapeHtml(formatMoney(r.deductionsInt))}</td>
        <td><strong>${r.netPayInt === null ? '—' : escapeHtml(formatMoney(r.netPayInt))}</strong></td>
      </tr>`
    )
    .join('')

  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl"><head><meta charset="UTF-8" />
<style>
  @page { size: A4; margin: 14mm; }
  body { font-family: Cairo, Tahoma, Arial, sans-serif; color: #0f172a; font-size: 12px; }
  .head { display: flex; justify-content: space-between; border-bottom: 2px solid #046c4e; padding-bottom: 8px; margin-bottom: 14px; }
  .brand { font-size: 16px; font-weight: 700; color: #046c4e; }
  table { width: 100%; border-collapse: collapse; }
  th { background: #046c4e; color: #fff; padding: 7px; border: 1px solid #cbd5e1; text-align: right; }
  td { padding: 6px 7px; border: 1px solid #e2e8f0; font-variant-numeric: tabular-nums; }
  tr:nth-child(even) td { background: #f8fafc; }
</style></head>
<body>
  <div class="head">
    ${PRINT_LOGO_HTML}
    <div class="brand">مسيّر الرواتب (<span dir="ltr">${escapeHtml(month)}</span>)</div>
    <div>${escapeHtml(new Date().toISOString().slice(0, 10))}</div>
  </div>
  <table>
    <thead><tr><th>الموظف</th><th>الأساسي</th><th>القطعة</th><th>الإضافي</th><th>الخصومات والسلف</th><th>صافي الراتب</th></tr></thead>
    <tbody>${trs}</tbody>
  </table>
</body></html>`

  await renderHtmlToPdf(html, filePath, false)
}

export async function exportPaySlipToPdf(slip: PaySlipData, filePath: string): Promise<void> {
  const fmt = (v: number | null) => (v === null ? 'مخفي' : `${formatMoney(v)} ج.م`)
  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl"><head><meta charset="UTF-8" />
<style>
  @page { size: A4; margin: 16mm; }
  body { font-family: Cairo, Tahoma, Arial, sans-serif; color: #0f172a; font-size: 13px; }
  .box { border: 1px solid #cbd5e1; border-radius: 12px; padding: 20px; }
  .head { display: flex; justify-content: space-between; border-bottom: 2px solid #046c4e; padding-bottom: 10px; margin-bottom: 16px; }
  .brand { font-size: 18px; font-weight: 700; color: #046c4e; }
  .meta { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; background: #f8fafc; padding: 12px; border-radius: 8px; margin-bottom: 16px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 16px; }
  th, td { padding: 8px 10px; border: 1px solid #e2e8f0; text-align: right; font-variant-numeric: tabular-nums; }
  th { background: #f1f5f9; font-weight: 700; }
  .net { background: #ecfdf5; font-size: 15px; font-weight: 700; color: #046c4e; }
  .sigs { display: flex; justify-content: space-between; margin-top: 36px; font-size: 12px; color: #475569; }
</style></head>
<body>
  <div class="box">
    <div class="head">
      ${PRINT_LOGO_HTML}
    <div class="brand">قسيمة راتب (Pay Slip)</div>
      <div>الشهر: <strong><span dir="ltr">${escapeHtml(slip.month)}</span></strong></div>
    </div>
    <div class="meta">
      <div>الموظف: <strong>${escapeHtml(slip.employeeName)}</strong></div>
      <div>الكود: <strong>${escapeHtml(slip.employeeCode)}</strong></div>
      <div>القسم: <strong>${escapeHtml(DEPT_LABELS[slip.department] ?? slip.department)}</strong></div>
      <div>نظام الأجر: <strong>${escapeHtml(PAY_TYPE_LABELS[slip.payType] ?? slip.payType)}</strong></div>
      <div>أيام الحضور / التأخير / الغياب: <strong><span dir="ltr">${slip.presentDays} / ${slip.lateDays} / ${slip.absentDays}</span></strong></div>
      <div>دقائق التأخير / ساعات الإضافي: <strong><span dir="ltr">${slip.totalLateMinutes} / ${slip.totalOvertimeHours}</span> دقيقة / ساعة</strong></div>
    </div>
    <table>
      <thead><tr><th>البند</th><th>القيمة</th></tr></thead>
      <tbody>
        <tr><td>الأجر الأساسي</td><td>${escapeHtml(fmt(slip.baseAmountInt))}</td></tr>
        <tr><td>أجر الإنتاج (القطعة)</td><td>${escapeHtml(fmt(slip.pieceworkAmountInt))}</td></tr>
        <tr><td>بدل الساعات الإضافية</td><td>${escapeHtml(fmt(slip.overtimeAmountInt))}</td></tr>
        <tr><td>إجمالي الخصومات والسلف (شامل سلف: ${escapeHtml(fmt(slip.advanceAmountInt))})</td><td>${escapeHtml(fmt(slip.deductionsInt))}</td></tr>
        ${
          (slip.earlyLeaveDeductionInt ?? 0) > 0
            ? `<tr><td>منها خصم انصراف مبكر</td><td>${escapeHtml(fmt(slip.earlyLeaveDeductionInt))}</td></tr>`
            : ''
        }
        ${
          (slip.employeeInsuranceInt ?? 0) > 0 || (slip.incomeTaxInt ?? 0) > 0
            ? `<tr><td>تأمينات اجتماعية — حصة العامل (أجر الاشتراك: ${escapeHtml(fmt(slip.insuranceBaseInt))})</td><td>${escapeHtml(fmt(slip.employeeInsuranceInt))}</td></tr>
               <tr><td>ضريبة كسب العمل</td><td>${escapeHtml(fmt(slip.incomeTaxInt))}</td></tr>`
            : ''
        }
        ${
          (slip.employerInsuranceInt ?? 0) > 0
            ? `<tr><td>تأمينات اجتماعية — حصة صاحب العمل (على الشركة، مش على الراتب)</td><td>${escapeHtml(fmt(slip.employerInsuranceInt))}</td></tr>`
            : ''
        }
        <tr class="net"><td>صافي الراتب المستحق</td><td>${escapeHtml(fmt(slip.netPayInt))}</td></tr>
      </tbody>
    </table>
    <div class="sigs">
      <div>توقيع الموظف: ..............................</div>
      <div>اعتماد الإدارة / المحاسب: ..............................</div>
    </div>
  </div>
</body></html>`

  await renderHtmlToPdf(html, filePath, false)
}


export interface EmploymentContractData {
  employeeCode: string
  employeeName: string
  nationalId: string
  phone: string
  department: Department
  jobTitle: string
  contractNumber: string
  contractType: 'permanent' | 'fixed' | 'temporary'
  contractStart: string
  contractEnd: string
  probationDays: number
  hireDate: string
  payType: PayType
  baseSalaryOrRateEgp: number | null
  fixedAllowanceEgp: number | null
  shiftName: string
  shiftStart: string
  shiftEnd: string
  annualLeaveDays: number
}

const CONTRACT_TYPE_LABELS: Record<string, string> = {
  permanent: 'دائم',
  fixed: 'محدد المدة',
  temporary: 'مؤقت'
}

/**
 * طباعة عقد العمل من بيانات ملف الموظف على ورقة الشركة الموحّدة.
 * أي حقل فاضي بيتطبع «—» بدل ما يطلع عقد ناقص من غير ما حد ياخد باله.
 */
export async function exportEmploymentContractToPdf(
  sqlite: Database.Database,
  data: EmploymentContractData,
  filePath: string
): Promise<void> {
  const branding = getCompanyBranding(sqlite)
  const val = (v: string | number | null | undefined): string => {
    if (v === null || v === undefined) return '—'
    const text = String(v).trim()
    return text === '' ? '—' : escapeHtml(text)
  }
  const money = (egp: number | null): string =>
    egp === null ? '—' : `${formatMoney(toMoneyInt(egp))} ج.م`

  const rows: Array<[string, string]> = [
    ['كود الموظف', val(data.employeeCode)],
    ['اسم الموظف', val(data.employeeName)],
    ['الرقم القومي', val(data.nationalId)],
    ['الهاتف', val(data.phone)],
    ['القسم', val(DEPT_LABELS[data.department] ?? data.department)],
    ['المسمى الوظيفي', val(data.jobTitle)],
    ['رقم العقد', val(data.contractNumber)],
    ['نوع العقد', val(CONTRACT_TYPE_LABELS[data.contractType] ?? data.contractType)],
    ['تاريخ بداية العقد', val(data.contractStart || data.hireDate)],
    ['تاريخ نهاية العقد', val(data.contractEnd)],
    ['مدة التجربة', data.probationDays > 0 ? `${data.probationDays} يوم` : '—'],
    ['نظام الأجر', val(PAY_TYPE_LABELS[data.payType] ?? data.payType)],
    ['الأجر الأساسي', money(data.baseSalaryOrRateEgp)],
    ['البدل الشهري', money(data.fixedAllowanceEgp)],
    ['الوردية', data.shiftName ? `${escapeHtml(data.shiftName)} من ${val(data.shiftStart)} إلى ${val(data.shiftEnd)}` : '—'],
    ['الإجازة السنوية', data.annualLeaveDays > 0 ? `${data.annualLeaveDays} يوم في السنة` : '—']
  ]

  const bodyHtml = `
    <p>أبرم هذا العقد بين الشركة المذكورة في رأس المستند، وبين الموظف المذكورة بياناته أدناه،
    على الشروط التالية:</p>
    <table>
      <tbody>
        ${rows.map(([label, value]) => `<tr><th style="width:34%">${label}</th><td>${value}</td></tr>`).join('')}
      </tbody>
    </table>
    <p>يلتزم الطرفان بأحكام قانون العمل المصري رقم ١٢ لسنة ٢٠٠٣ ولوائحه، وتُحتسب الإجازة السنوية
    والمكافأة والمستحقات على أساس مدة الخدمة والأجر وقت انتهاء العلاقة.</p>
    <div style="display:flex;justify-content:space-between;margin-top:36px;font-size:12px">
      <div>توقيع الموظف: ............................</div>
      <div>عن الشركة: ............................</div>
    </div>
    <div style="margin-top:18px;font-size:12px">التاريخ: ............................</div>
  `

  const html = renderPrintShell({
    title: 'عقد عمل',
    subtitle: data.contractNumber ? `رقم العقد ${data.contractNumber}` : undefined,
    bodyHtml,
    company: {
      name: branding.companyName || 'اسم الشركة غير مُعرَّف في الإعدادات',
      address: branding.companyAddress || '',
      phone: branding.companyPhone || '',
      taxId: branding.companyTaxId || '',
      commercialReg: branding.companyCommercialReg || '',
      footerNote: branding.printFooterNote || '',
      logoDataUrl: branding.logoDataUrl
    },
    docCode: 'HR-CONTRACT'
  })

  const { BrowserWindow } = await import('electron')
  const win = new BrowserWindow({
    show: false,
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  try {
    await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`)
    const pdf = await win.webContents.printToPDF({ pageSize: 'A4', printBackground: true })
    await writeFile(filePath, pdf)
  } finally {
    win.destroy()
  }
}
