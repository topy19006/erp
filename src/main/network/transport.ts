import { request as requestHttp } from 'http'
import { request as requestHttps } from 'https'

/**
 * طبقة النقل (حل 26).
 *
 * كل الاتصال بالجهاز الرئيسي بيعدي من هنا، والمنطق اللي فوقها (client/connection)
 * مش عارف ولا مهتم إذا كان النقل HTTP أو HTTPS أو أي حاجة تانية. لو قررنا نضيف
 * TLS بعدين، بيتغير الملف ده بس: `createHttpTransport` بتختار https تلقائياً لو
 * العنوان بيبدأ بـ https://.
 */

/** خطأ نقل: الشبكة قطعت، الجهاز مش موجود، أو السيرفر مش بيرد. */
export class NetworkTransportError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'NetworkTransportError'
  }
}

export interface HttpTransportRequest {
  url: string
  method: 'GET' | 'POST'
  body?: string
  timeoutMs: number
}

export interface HttpTransportResponse {
  status: number
  body: string
}

export interface HttpTransport {
  send: (request: HttpTransportRequest) => Promise<HttpTransportResponse>
}

export function createHttpTransport(): HttpTransport {
  return {
    send: ({ url, method, body, timeoutMs }) =>
      new Promise<HttpTransportResponse>((resolve, reject) => {
        let parsed: URL
        try {
          parsed = new URL(url)
        } catch {
          reject(new NetworkTransportError('عنوان الجهاز الرئيسي غير صحيح'))
          return
        }
        const isHttps = parsed.protocol === 'https:'
        const send = isHttps ? requestHttps : requestHttp
        const headers: Record<string, string | number> = {}
        if (body !== undefined) {
          headers['content-type'] = 'application/json; charset=utf-8'
          headers['content-length'] = Buffer.byteLength(body)
        }
        const req = send(
          {
            protocol: parsed.protocol,
            hostname: parsed.hostname,
            port: parsed.port || (isHttps ? 443 : 80),
            path: parsed.pathname + parsed.search,
            method,
            headers,
            timeout: timeoutMs
          },
          (res) => {
            const chunks: Buffer[] = []
            res.on('data', (chunk: Buffer) => chunks.push(chunk))
            res.on('end', () =>
              resolve({
                status: res.statusCode ?? 0,
                body: Buffer.concat(chunks).toString('utf8')
              })
            )
          }
        )
        req.on('timeout', () => {
          req.destroy(new NetworkTransportError('الجهاز الرئيسي مش بيرد على الشبكة'))
        })
        req.on('error', (err) => {
          reject(
            new NetworkTransportError(
              err instanceof Error ? err.message : 'تعذر الاتصال بالجهاز الرئيسي'
            )
          )
        })
        if (body !== undefined) req.write(body)
        req.end()
      })
  }
}
