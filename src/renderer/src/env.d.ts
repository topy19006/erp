/// <reference types="vite/client" />
import type { IpcApi } from '@shared/contracts'

declare global {
  interface Window {
    api: IpcApi
    windowControls: {
      minimize: () => void
      maximize: () => void
      close: () => void
    }
  }
}

export {}
