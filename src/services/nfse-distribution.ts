import { gunzipSync } from 'node:zlib'
import { resolveNationalUrl } from '../catalog/endpoints.js'
import { normalizeParty, type Party } from '../core/documents.js'
import { ResponseFormatError } from '../core/errors.js'
import { httpError } from '../core/transport.js'
import type { ServiceContext } from './context.js'
import { formatNsu, type NsuInput } from './dfe-distribution.js'

// Distribuição de NFS-e pelo ADN (Ambiente de Dados Nacional), uma API REST com JSON.
// GET /contribuintes/DFe/{NSU}?lote=true&cnpjConsulta=...  (autenticação pelo certificado, no TLS)
// Desde a versão 1.1 do manual (nov/2026) o interessado precisa ser informado em cnpjConsulta/cpfConsulta.

export interface AdnMessage {
  code: string
  description: string
  complement?: string
}

export interface NfseDocument {
  nsu: string
  accessKey?: string
  documentType?: string // ex.: NFSE, EVENTO
  eventType?: string
  generatedAt?: string
  xml: string
}

export interface NfseDistributionResult {
  // StatusProcessamento devolvido pelo ADN, ex.: DOCUMENTOS_LOCALIZADOS, NENHUM_DOCUMENTO_LOCALIZADO, REJEICAO
  status: string
  httpStatus: number
  documents: NfseDocument[]
  errors: AdnMessage[]
  alerts: AdnMessage[]
  // Maior NSU recebido neste lote (ou o próprio NSU informado, se nada novo veio)
  lastNsu: string
  caughtUp: boolean
  // HTTP 429: o ADN limitou as consultas. retryAfter vem do cabeçalho Retry-After, quando existe.
  blocked: boolean
  retryAfter?: Date
}

// O ADN usa PascalCase, mas há relatos de variações; a leitura não depende de maiúsculas
function pick(obj: unknown, name: string): unknown {
  if (!obj || typeof obj !== 'object') return undefined
  const lower = name.toLowerCase()
  const entry = Object.entries(obj).find(([k]) => k.toLowerCase() === lower)
  return entry?.[1]
}

const str = (v: unknown) => (v === undefined || v === null ? undefined : String(v))

function readMessages(value: unknown): AdnMessage[] {
  if (!Array.isArray(value)) return []
  return value.map((m) => ({
    code: str(pick(m, 'Codigo')) ?? '',
    description: str(pick(m, 'Descricao')) ?? '',
    ...(pick(m, 'Complemento') != null && { complement: str(pick(m, 'Complemento')) }),
  }))
}

// ArquivoXml: XML em gzip e base64. Aceita base64 "URL-safe" e conteúdo sem compactação.
function decodeXml(value: string): string {
  const bytes = Buffer.from(value.replace(/-/g, '+').replace(/_/g, '/').replace(/\s/g, ''), 'base64')
  const isGzip = bytes[0] === 0x1f && bytes[1] === 0x8b
  return (isGzip ? gunzipSync(bytes) : bytes).toString('utf8')
}

export function readAdnResponse(
  httpStatus: number,
  body: unknown,
  requestedNsu: string,
  headers: Record<string, string | string[] | undefined>,
  now: Date,
): NfseDistributionResult {
  const status = str(pick(body, 'StatusProcessamento')) ?? ''
  const after = BigInt(requestedNsu)

  const documents = (Array.isArray(pick(body, 'LoteDFe')) ? (pick(body, 'LoteDFe') as unknown[]) : [])
    .map((item): NfseDocument => {
      const file = str(pick(item, 'ArquivoXml')) ?? ''
      return {
        nsu: str(pick(item, 'NSU')) ?? '',
        accessKey: str(pick(item, 'ChaveAcesso')),
        documentType: str(pick(item, 'TipoDocumento')),
        eventType: str(pick(item, 'TipoEvento')),
        generatedAt: str(pick(item, 'DataHoraGeracao')),
        xml: file ? decodeXml(file) : '',
      }
    })
    // Não está claro na documentação pública se o lote começa NO NSU informado ou DEPOIS dele.
    // Filtrar o que já se tem atende os dois casos sem perder documento.
    .filter((d) => /^\d+$/.test(d.nsu) && BigInt(d.nsu) > after)
    .sort((a, b) => (BigInt(a.nsu) < BigInt(b.nsu) ? -1 : 1))

  const blocked = httpStatus === 429
  const retryAfter = blocked ? parseRetryAfter(headers['retry-after'], now) : undefined
  return {
    status,
    httpStatus,
    documents,
    errors: readMessages(pick(body, 'Erros')),
    alerts: readMessages(pick(body, 'Alertas')),
    lastNsu: documents.at(-1)?.nsu ?? requestedNsu,
    caughtUp: !blocked && status !== 'REJEICAO' && documents.length === 0,
    blocked,
    ...(retryAfter && { retryAfter }),
  }
}

function parseRetryAfter(value: string | string[] | undefined, now: Date): Date | undefined {
  const raw = Array.isArray(value) ? value[0] : value
  if (!raw) return undefined
  if (/^\d+$/.test(raw)) return new Date(now.getTime() + Number(raw) * 1000)
  const date = new Date(raw)
  return Number.isNaN(date.getTime()) ? undefined : date
}

export function createNfseDistribution(ctx: ServiceContext) {
  const fetchBatch = async (party: Party, lastNsu: NsuInput): Promise<NfseDistributionResult> => {
    const { tag, value } = normalizeParty(party)
    // O ADN trabalha com o NSU sem zeros à esquerda
    const nsu = BigInt(formatNsu(lastNsu)).toString()
    const base = resolveNationalUrl('nfseAdn', ctx.environment, ctx.endpoints)
    const query = new URLSearchParams({ lote: 'true', [tag === 'CNPJ' ? 'cnpjConsulta' : 'cpfConsulta']: value })
    const url = `${base}/contribuintes/DFe/${nsu}?${query}`

    const response = await ctx.transport.send({ method: 'GET', url, headers: { Accept: 'application/json' } })

    let body: unknown = {}
    const text = response.body.trim()
    if (text) {
      try {
        body = JSON.parse(text)
      } catch {
        // Corpo não-JSON: erro de infraestrutura (página HTML de proxy, por exemplo)
        if (response.statusCode >= 400 && response.statusCode !== 429) throw httpError(url, response)
        if (response.statusCode < 400) throw new ResponseFormatError('Resposta do ADN não é JSON', text.slice(0, 2000))
      }
    }

    // 400 (rejeição) e 404 (nada encontrado) vêm com corpo JSON de negócio; 429 é limite de uso.
    // Os outros códigos de erro (401/403 certificado, 5xx indisponível) viram exceção.
    const businessStatus = response.statusCode < 400 || [400, 404, 429].includes(response.statusCode)
    if (!businessStatus) throw httpError(url, response)

    return readAdnResponse(response.statusCode, body, nsu, response.headers, ctx.now())
  }

  return {
    // Um lote de documentos com NSU maior que lastNsu
    byNsu(party: Party, options: { lastNsu: NsuInput }): Promise<NfseDistributionResult> {
      return fetchBatch(party, options.lastNsu)
    },

    // Lotes em sequência até não vir mais nada, até um bloqueio ou até uma rejeição
    async *sync(party: Party, options: { lastNsu: NsuInput }): AsyncGenerator<NfseDistributionResult> {
      let nsu = BigInt(formatNsu(options.lastNsu)).toString()
      for (;;) {
        const result = await fetchBatch(party, nsu)
        yield result
        if (result.caughtUp || result.blocked || result.status === 'REJEICAO' || result.lastNsu === nsu) return
        nsu = result.lastNsu
      }
    },
  }
}

export type NfseDistribution = ReturnType<typeof createNfseDistribution>
