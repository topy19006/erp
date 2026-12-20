#!/usr/bin/env node
/**
 * سيرفر تطوير محلي من غير Cloudflare خالص.
 *
 *   npx tsx cloud/scripts/dev-server.ts            # http://localhost:8787
 *
 * بيشغّل نفس كود الوركر (cloud/src/app.ts) فوق Node + SQLite المدمجة،
 * وبيقرأ الأسرار من cloud/.dev.vars. الغرض إنك تجرّب اللوحة والـAPI
 * والبرنامج قبل ما تعمل أي حساب أو تنشر حاجة.
 */
import { createServer } from 'node:http'
import { createRequire } from 'node:module'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createApp } from '../src/app'
import type { Env } from '../src/handlers'

const require_ = createRequire(import.meta.url)
const { DatabaseSync } = require_('node:sqlite') as {
  DatabaseSync: new (path: string) => {
    prepare(sql: string): {
      get(...params: unknown[]): unknown
      all(...params: unknown[]): unknown[]
      run(...params: unknown[]): unknown
    }
    exec(sql: string): void
  }
}

const here = dirname(fileURLToPath(import.meta.url))
const cloudRoot = resolve(here, '..')
const port = Number(process.env.PORT ?? 8787)

function readDevVars(): Record<string, string> {
  const path = join(cloudRoot, '.dev.vars')
  const out: Record<string, string> = {}
  if (!existsSync(path)) return out
  for (const line of readFileSync(path, 'utf8').split('\n')) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim())
    if (!match) continue
    out[match[1] as string] = (match[2] as string).replace(/^"|"$/g, '')
  }
  return out
}

class Statement {
  constructor(
    private readonly db: { prepare(sql: string): { get(...p: unknown[]): unknown; all(...p: unknown[]): unknown[]; run(...p: unknown[]): unknown } },
    private readonly sql: string,
    private readonly values: unknown[] = []
  ) {}

  bind(...values: unknown[]) {
    return new Statement(this.db, this.sql, values)
  }

  async first(column?: string) {
    const row = this.db.prepare(this.sql).get(...this.values) as Record<string, unknown> | undefined
    if (!row) return null
    return column ? (row[column] ?? null) : row
  }

  async all() {
    return { success: true, results: this.db.prepare(this.sql).all(...this.values) }
  }

  async run() {
    this.db.prepare(this.sql).run(...this.values)
    return { success: true }
  }
}

const dbFile = process.env.LICENSE_DB ?? join(cloudRoot, '.wrangler', 'local-license.db')
const db = new DatabaseSync(dbFile)
db.exec(readFileSync(join(cloudRoot, 'migrations', '0001_init.sql'), 'utf8'))

const secrets = readDevVars()
const env = {
  DB: {
    prepare: (query: string) => new Statement(db, query),
    batch: async (statements: Array<{ run(): Promise<unknown> }>) => {
      const results = []
      for (const statement of statements) results.push(await statement.run())
      return results
    },
    exec: async (query: string) => {
      db.exec(query)
      return {}
    }
  },
  API_KEY: secrets.API_KEY ?? '',
  ADMIN_PASSWORD_HASH: secrets.ADMIN_PASSWORD_HASH ?? '',
  SESSION_SECRET: secrets.SESSION_SECRET ?? '',
  LICENSE_PRIVATE_KEY: secrets.LICENSE_PRIVATE_KEY ?? '',
  ENVIRONMENT: 'local'
} as unknown as Env

if (!env.API_KEY || !env.LICENSE_PRIVATE_KEY || !env.ADMIN_PASSWORD_HASH) {
  console.error('محتاج cloud/.dev.vars — شغّل: node cloud/scripts/init-secrets.mjs')
  process.exit(1)
}

const app = createApp({
  panelHtml: readFileSync(join(cloudRoot, 'public', 'index.html'), 'utf8')
})

const server = createServer(async (req, res) => {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  const body = chunks.length ? Buffer.concat(chunks) : undefined
  const url = `http://localhost:${port}${req.url ?? '/'}`
  const headers = new Headers()
  for (const [key, value] of Object.entries(req.headers)) {
    if (typeof value === 'string') headers.set(key, value)
    else if (Array.isArray(value)) headers.set(key, value.join(', '))
  }
  headers.set('cf-connecting-ip', '127.0.0.1')

  const request = new Request(url, {
    method: req.method,
    headers,
    body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body
  })

  const response = await app.handle(request, env)
  res.statusCode = response.status
  response.headers.forEach((value, key) => res.setHeader(key, value))
  res.end(Buffer.from(await response.arrayBuffer()))
})

server.listen(port, () => {
  console.log(`سيرفر التراخيص المحلي شغال على http://localhost:${port}`)
  console.log(`اللوحة: http://localhost:${port}/admin`)
})
