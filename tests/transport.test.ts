import https from 'node:https'
import type { AddressInfo } from 'node:net'
import type { TLSSocket } from 'node:tls'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { createSefazClient } from '../src/client.js'
import { loadCertificate } from '../src/core/certificate.js'
import { SoapFaultError, TransportError } from '../src/core/errors.js'
import { HttpsTransport } from '../src/core/transport.js'
import { CNPJ_DEST, soapResponse } from './support/fixtures.js'
import { createCa, createClientPfx, createServerCert } from './support/pki.js'

// SEFAZ falsa: servidor HTTPS local que exige certificado de cliente (TLS mútuo),
// como os servidores reais. Cada teste diz o que o servidor responde.

const ca = createCa('AC Teste SEFAZ')
const otherCa = createCa('AC Desconhecida')
const pfx = createClientPfx(ca, { cnpj: CNPJ_DEST })

type Handler = (body: string, req: import('node:http').IncomingMessage, res: import('node:http').ServerResponse) => void
let handler: Handler = (_b, _q, res) => res.end()
let lastClientCn: string | undefined
let server: https.Server
let baseUrl: string

beforeAll(async () => {
  const serverCert = createServerCert(ca)
  server = https.createServer(
    { key: serverCert.keyPem, cert: serverCert.certPem, ca: [ca.pem], requestCert: true, rejectUnauthorized: true },
    (req, res) => {
      lastClientCn = String((req.socket as TLSSocket).getPeerCertificate().subject?.CN ?? '')
      const chunks: Buffer[] = []
      req.on('data', (c: Buffer) => chunks.push(c))
      req.on('end', () => handler(Buffer.concat(chunks).toString('utf8'), req, res))
    },
  )
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `https://localhost:${(server.address() as AddressInfo).port}`
})

afterAll(async () => {
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
})

const statusXml = soapResponse(
  '<retConsStatServ versao="4.00" xmlns="http://www.portalfiscal.inf.br/nfe"><tpAmb>2</tpAmb><cStat>107</cStat><xMotivo>Servico em Operacao</xMotivo><tMed>2</tMed></retConsStatServ>',
)

describe('transporte HTTPS com TLS mútuo', () => {
  it('cliente completo: apresenta o A1, valida o servidor pela AC informada e lê a resposta', async () => {
    let received = ''
    let contentType = ''
    handler = (body, req, res) => {
      received = body
      contentType = String(req.headers['content-type'])
      res.writeHead(200, { 'Content-Type': 'application/soap+xml' }).end(statusXml)
    }
    const client = createSefazClient({
      certificate: { pfx, password: '1234' },
      environment: 'homologation',
      uf: 'PE',
      ca: ca.pem,
      endpoints: { nfe: { PE: { status: `${baseUrl}/ws/status` } } },
    })
    try {
      const result = await client.nfe.status()
      expect(result).toMatchObject({ online: true, averageResponseSeconds: 2 })
      expect(lastClientCn).toBe('EMPRESA TESTE LTDA')
      expect(contentType).toContain('application/soap+xml; charset=utf-8; action="http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4/nfeStatusServicoNF"')
      expect(received).toContain('<soap12:Envelope xmlns:soap12="http://www.w3.org/2003/05/soap-envelope"><soap12:Body><nfeDadosMsg xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4"><consStatServ')
    } finally {
      client.close()
    }
  })

  it('certificado de outra AC é recusado pelo servidor', async () => {
    const stranger = loadCertificate(createClientPfx(otherCa, { cnpj: CNPJ_DEST }), '1234')
    const transport = new HttpsTransport({ certificate: stranger, ca: ca.pem, retries: 0 })
    handler = (_b, _q, res) => res.end('ok')
    try {
      await expect(transport.send({ method: 'GET', url: `${baseUrl}/x` })).rejects.toThrow(TransportError)
    } finally {
      transport.close()
    }
  })

  it('sem a AC do servidor, a conexão é recusada (não confia em qualquer certificado)', async () => {
    const transport = new HttpsTransport({ certificate: loadCertificate(pfx, '1234'), retries: 0 })
    try {
      await expect(transport.send({ method: 'GET', url: `${baseUrl}/x` })).rejects.toThrow(TransportError)
    } finally {
      transport.close()
    }
  })

  it('tenta de novo em 503 e devolve a resposta seguinte', async () => {
    let calls = 0
    handler = (_b, _q, res) => {
      calls++
      if (calls === 1) res.writeHead(503).end('indisponível')
      else res.writeHead(200).end('ok')
    }
    const transport = new HttpsTransport({ certificate: loadCertificate(pfx, '1234'), ca: ca.pem, retries: 1 })
    try {
      const response = await transport.send({ method: 'GET', url: `${baseUrl}/x` })
      expect(response).toMatchObject({ statusCode: 200, body: 'ok' })
      expect(calls).toBe(2)
    } finally {
      transport.close()
    }
  })

  it('respeita retries: 0 por chamada (como no envio de eventos)', async () => {
    let calls = 0
    handler = (_b, _q, res) => {
      calls++
      res.writeHead(503).end('indisponível')
    }
    const transport = new HttpsTransport({ certificate: loadCertificate(pfx, '1234'), ca: ca.pem, retries: 3 })
    try {
      const response = await transport.send({ method: 'GET', url: `${baseUrl}/x`, retries: 0 })
      expect(response.statusCode).toBe(503)
      expect(calls).toBe(1)
    } finally {
      transport.close()
    }
  })

  it('tempo esgotado vira TransportError', async () => {
    handler = (_b, _q, res) => setTimeout(() => res.end('tarde demais'), 1500)
    const transport = new HttpsTransport({ certificate: loadCertificate(pfx, '1234'), ca: ca.pem, retries: 0, timeoutMs: 200 })
    try {
      await expect(transport.send({ method: 'GET', url: `${baseUrl}/x` })).rejects.toThrow(/Tempo esgotado/)
    } finally {
      transport.close()
    }
  })

  it('SOAP Fault vira SoapFaultError e página HTML de erro vira TransportError', async () => {
    const client = createSefazClient({
      certificate: { pfx, password: '1234' },
      environment: 'homologation',
      uf: 'PE',
      ca: ca.pem,
      retries: 0,
      endpoints: { nfe: { PE: { status: `${baseUrl}/ws/status` } } },
    })
    try {
      handler = (_b, _q, res) =>
        res.writeHead(500).end(
          '<soap:Envelope xmlns:soap="http://www.w3.org/2003/05/soap-envelope"><soap:Body><soap:Fault><soap:Code><soap:Value>soap:Receiver</soap:Value></soap:Code><soap:Reason><soap:Text xml:lang="pt">Erro interno</soap:Text></soap:Reason></soap:Fault></soap:Body></soap:Envelope>',
        )
      await expect(client.nfe.status()).rejects.toThrow(SoapFaultError)

      handler = (_b, _q, res) => res.writeHead(500).end('Internal Server Error')
      await expect(client.nfe.status()).rejects.toMatchObject({ details: { statusCode: 500 } })
    } finally {
      client.close()
    }
  })
})
