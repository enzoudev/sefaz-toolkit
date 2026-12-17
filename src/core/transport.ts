import https from 'node:https'
import type { Certificate } from './certificate.js'
import { TransportError } from './errors.js'

export interface TransportRequest {
  method: 'GET' | 'POST'
  url: string
  headers?: Record<string, string>
  body?: string
  // Sobrescreve o número de novas tentativas só para esta chamada (ex.: 0 para envio de eventos)
  retries?: number
}

export interface TransportResponse {
  statusCode: number
  headers: Record<string, string | string[] | undefined>
  body: string
}

// Contrato mínimo de transporte. Existe para que testes, proxies ou outro cliente HTTP
// possam substituir a implementação padrão sem mexer nos serviços.
export interface Transport {
  send(request: TransportRequest): Promise<TransportResponse>
}

export interface HttpsTransportOptions {
  certificate: Certificate
  // Certificados de AC confiáveis para validar o servidor. Os servidores da SEFAZ usam
  // cadeias da ICP-Brasil que não estão no repositório padrão do Node.
  ca?: string | Buffer | Array<string | Buffer>
  timeoutMs?: number
  retries?: number
  // Só para diagnóstico: desliga a validação do certificado do servidor. Não use em produção.
  insecureSkipServerVerification?: boolean
}

// Códigos de erro de rede em que vale tentar de novo
const RETRYABLE_NETWORK = new Set(['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'EPIPE', 'EAI_AGAIN', 'ENOTFOUND'])
const RETRYABLE_STATUS = new Set([502, 503, 504])

// Transporte HTTPS com autenticação mútua (o certificado A1 do cliente vai no handshake TLS)
export class HttpsTransport implements Transport {
  private readonly agent: https.Agent
  private readonly timeoutMs: number
  private readonly retries: number

  constructor(options: HttpsTransportOptions) {
    const { certificate } = options
    this.agent = new https.Agent({
      key: certificate.privateKeyPem,
      // Cadeia junto do certificado: alguns servidores exigem os intermediários no handshake
      cert: [certificate.certificatePem, ...certificate.chainPem].join('\n'),
      ca: options.ca,
      rejectUnauthorized: !options.insecureSkipServerVerification,
      keepAlive: true,
      maxSockets: 4,
    })
    this.timeoutMs = options.timeoutMs ?? 30_000
    this.retries = options.retries ?? 1
  }

  async send(request: TransportRequest): Promise<TransportResponse> {
    const attempts = (request.retries ?? this.retries) + 1
    let lastError: TransportError | undefined
    for (let attempt = 1; attempt <= attempts; attempt++) {
      try {
        const response = await this.once(request)
        if (RETRYABLE_STATUS.has(response.statusCode) && attempt < attempts) {
          lastError = httpError(request.url, response)
        } else {
          return response
        }
      } catch (error) {
        if (!(error instanceof TransportError) || !isRetryable(error) || attempt === attempts) throw error
        lastError = error
      }
      await sleep(500 * 2 ** (attempt - 1)) // espera crescente: 0,5 s, 1 s, 2 s...
    }
    throw lastError!
  }

  // Encerra as conexões mantidas abertas (keepAlive)
  close(): void {
    this.agent.destroy()
  }

  private once(request: TransportRequest): Promise<TransportResponse> {
    return new Promise((resolve, reject) => {
      const body = request.body === undefined ? undefined : Buffer.from(request.body, 'utf8')
      const req = https.request(
        request.url,
        {
          method: request.method,
          agent: this.agent,
          headers: { ...request.headers, ...(body && { 'Content-Length': String(body.length) }) },
          timeout: this.timeoutMs,
        },
        (res) => {
          const chunks: Buffer[] = []
          res.on('data', (c: Buffer) => chunks.push(c))
          res.on('end', () =>
            resolve({ statusCode: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }),
          )
          res.on('error', (cause) => reject(new TransportError('Conexão interrompida durante a resposta', { url: request.url }, { cause })))
        },
      )
      req.on('timeout', () => {
        req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' }))
      })
      req.on('error', (cause: NodeJS.ErrnoException) => {
        const message = cause.code === 'ETIMEDOUT' ? `Tempo esgotado (${this.timeoutMs} ms)` : `Falha de conexão: ${cause.message}`
        reject(new TransportError(message, { url: request.url, code: cause.code }, { cause }))
      })
      if (body) req.write(body)
      req.end()
    })
  }
}

export function httpError(url: string, response: TransportResponse): TransportError {
  return new TransportError(`HTTP ${response.statusCode} em ${url}`, {
    url,
    statusCode: response.statusCode,
    body: response.body.slice(0, 2000),
  })
}

function isRetryable(error: TransportError): boolean {
  return error.details.code !== undefined && RETRYABLE_NETWORK.has(error.details.code)
}

function sleep(ms: number) {
  return new Promise((r) => setTimeout(r, ms))
}
