/**
 * zkteco-js مابتشحنش تعريفات أنواع. بنعرّف الشكل اللي بنستخدمه بس،
 * والباقي بيتقرا ديناميكي جوه الطبقة الوسيطة.
 */
declare module 'zkteco-js' {
  export class ZKLib {
    constructor(ip: string, port: number, timeout: number, password?: number)
    createSocket(): Promise<unknown>
    getUsers(): Promise<unknown>
    getAttendances(): Promise<unknown>
    disconnect(): Promise<unknown>
  }
  const _default: typeof ZKLib
  export default _default
}
