import { app } from 'electron'
import { dirname, join } from 'path'

/**
 * كل الأماكن اللي ممكن يكون فيها `license.lic` مدموج مع النسخة.
 *
 * على لينكس كان `process.resourcesPath` كفاية، لكن على ويندوز النسخة المحمولة
 * (portable) بتفك نفسها في مجلد مؤقت وبتشغّل البرنامج من مكان تاني، فمجلد
 * الملف التنفيذي اللي المستخدم شايفه مش هو `resourcesPath`. عشان كده بنجرّب
 * كل الأماكن المحتملة بدل مكان واحد.
 */
export function bundledLicenseDirs(env: NodeJS.ProcessEnv = process.env): string[] {
  const dirs: string[] = []
  const push = (value?: string | null): void => {
    if (value && value.trim()) dirs.push(value)
  }
  try {
    push(process.resourcesPath)
    push(dirname(process.resourcesPath))
  } catch {
    // مش متاح في بعض البيئات
  }
  // النسخة المحمولة: electron-builder بيحط مكان الـexe اللي المستخدم شغّله هنا.
  push(env.PORTABLE_EXECUTABLE_DIR)
  try {
    const exe = app.getPath('exe')
    push(dirname(exe))
    push(join(dirname(exe), 'resources'))
    push(join(dirname(exe), '..', 'resources'))
  } catch {
    // في الاختبارات مفيش electron
  }
  try {
    const appPath = app.getAppPath()
    push(appPath)
    push(dirname(appPath))
    push(dirname(dirname(appPath)))
  } catch {
    // في الاختبارات مفيش electron
  }
  push(process.cwd())
  push(join(process.cwd(), 'resources'))
  return dirs
}
