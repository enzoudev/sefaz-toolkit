import { gzipSync } from 'node:zlib'
import type { Transport, TransportRequest, TransportResponse } from '../../src/core/transport.js'

// Dados fictícios. Os documentos passam na validação de DV, mas não pertencem a ninguém.
export const CNPJ_DEST = '11222333000181'
export const CNPJ_EMIT = '44555666000172'
export const CPF_PF = '52998224725'

// Calcula o DV de uma chave (pesos 2 a 9, da direita para a esquerda), de forma independente do código testado
export function makeKey(first43: string): string {
  let sum = 0
  let weight = 2
  for (let i = first43.length - 1; i >= 0; i--) {
    sum += (first43.charCodeAt(i) - 48) * weight
    weight = weight === 9 ? 2 : weight + 1
  }
  const rest = sum % 11
  return first43 + (rest < 2 ? 0 : 11 - rest)
}

// NF-e de Pernambuco (26), dezembro/2026, modelo 55
export const KEY_PE = makeKey(`262612${CNPJ_EMIT}55001000001234100000123`)
// NF-e de São Paulo (35)
export const KEY_SP = makeKey(`352612${CNPJ_EMIT}55001000004321100000456`)
// NFC-e (modelo 65)
export const KEY_NFCE = makeKey(`262612${CNPJ_EMIT}65001000000001100000789`)

export const gz64 = (xml: string) => gzipSync(Buffer.from(xml, 'utf8')).toString('base64')

// Envelope SOAP 1.2 de resposta, com o resultado dentro de <...Result>
export function soapResponse(inner: string, wrapper = 'nfeResultMsg'): string {
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body>' +
    `<${wrapper} xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/Teste">${inner}</${wrapper}>` +
    '</soap:Body></soap:Envelope>'
  )
}

// Transporte em memória: grava os pedidos e devolve as respostas da fila, em ordem
export class FakeTransport implements Transport {
  readonly requests: TransportRequest[] = []
  private readonly queue: Array<TransportResponse | ((req: TransportRequest) => TransportResponse)> = []

  reply(body: string, statusCode = 200, headers: Record<string, string> = {}): this {
    this.queue.push({ statusCode, headers, body })
    return this
  }

  replyWith(fn: (req: TransportRequest) => TransportResponse): this {
    this.queue.push(fn)
    return this
  }

  async send(request: TransportRequest): Promise<TransportResponse> {
    this.requests.push(request)
    const next = this.queue.shift()
    if (!next) throw new Error(`Sem resposta preparada para ${request.url}`)
    return typeof next === 'function' ? next(request) : next
  }
}
