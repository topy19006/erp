/** نوع الجهاز: ربط مباشر على الشبكة، ملف من فلاشة، أو استقبال تلقائي. */
export type DeviceKind = 'lan' | 'file' | 'adms'

export interface DeviceConfig {
  id: number
  name: string
  kind: DeviceKind
  ip: string
  port: number
  commPassword: string
  serialNo: string
}

export interface DeviceUser {
  userId: string
  name: string
}

export interface DevicePunch {
  userId: string
  /** وقت البصمة بالتوقيت المحلي بصيغة YYYY-MM-DDTHH:mm:ss */
  at: string
  kind: 'in' | 'out' | 'unknown'
  raw?: string
}

export interface ConnectionResult {
  ok: boolean
  message: string
}

/**
 * الطبقة الوسيطة: أي مكتبة أو بروتوكول بيتحط ورا الواجهة دي،
 * فباقي البرنامج مايعرفش إننا بنتكلم ZK أو أي حاجة تانية.
 */
export interface AttendanceDeviceAdapter {
  testConnection(): Promise<ConnectionResult>
  fetchUsers(): Promise<DeviceUser[]>
  fetchPunches(from: string, to: string): Promise<DevicePunch[]>
  close(): Promise<void>
}
