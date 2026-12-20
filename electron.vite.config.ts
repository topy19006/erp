import { resolve } from 'path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin({ exclude: ['exceljs'] })],
    build: {
      rollupOptions: {
        output: {
          // موديول الترخيص (license.ts + machineFingerprint.ts) بيتطلّع في chunk
          // منفصل اسمه license-core، عشان scripts/obfuscate-license.cjs يشوّشه
          // لوحده بعد البناء. باقي المين بروسيس بيفضل مقروء.
          chunkFileNames: 'chunks/[name].js',
          manualChunks: (id: string) => {
            const normalized = id.replace(/\\/g, '/')
            if (
              normalized.endsWith('/src/main/services/license.ts') ||
              normalized.endsWith('/src/main/services/machineFingerprint.ts')
            ) {
              return 'license-core'
            }
            return undefined
          }
        }
      }
    },
    resolve: {
      alias: {
        '@shared': resolve('src/shared'),
        '@main': resolve('src/main')
      }
    }
  },
  preload: {
    plugins: [externalizeDepsPlugin()],
    resolve: {
      alias: {
        '@shared': resolve('src/shared')
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared')
      }
    },
    plugins: [react()]
  }
})
