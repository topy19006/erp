/** بديل مبسّط لوحدة electron داخل الاختبارات فقط. */
export const ipcMain = {
  handle: (): void => {},
  on: (): void => {},
  removeHandler: (): void => {}
}

export const dialog = {
  showSaveDialog: async (): Promise<{ canceled: boolean; filePath?: string }> => ({ canceled: true }),
  showOpenDialog: async (): Promise<{ canceled: boolean; filePaths?: string[] }> => ({ canceled: true }),
  showErrorBox: (): void => {}
}

export const shell = {
  openExternal: async (): Promise<void> => {},
  showItemInFolder: (): void => {},
  openPath: async (): Promise<string> => ''
}

export const app = {
  getPath: (): string => '/tmp',
  getVersion: (): string => '1.0.0',
  getAppPath: (): string => '/tmp'
}

/** بديل مشفّر وهمي: ترميز base64 بس — للاختبارات فقط، مش أمان حقيقي. */
export const safeStorage = {
  isEncryptionAvailable: (): boolean => true,
  encryptString: (plain: string): Buffer => Buffer.from(plain, 'utf8'),
  decryptString: (buffer: Buffer): string => buffer.toString('utf8')
}

export class BrowserWindow {}

