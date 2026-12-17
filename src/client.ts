import type { EndpointOverrides, Environment } from './catalog/endpoints.js'
import { isUf, type Uf } from './catalog/states.js'
import { loadCertificate, type Certificate } from './core/certificate.js'
import { ValidationError } from './core/errors.js'
import { HttpsTransport, type Transport } from './core/transport.js'
import type { ServiceContext } from './services/context.js'
import { createCteDistribution, createNfeDistribution } from './services/dfe-distribution.js'
import { createNfseDistribution } from './services/nfse-distribution.js'
import { createQueries } from './services/queries.js'
import { createRecipientEvents } from './services/recipient-events.js'

export interface SefazClientOptions {
  // O .pfx com a senha, ou um certificado já aberto com loadCertificate()
  certificate: { pfx: Buffer | Uint8Array; password: string } | Certificate
  environment: Environment
  // UF do interessado: vai em cUFAutor na distribuição e é a UF padrão das consultas
  uf: Uf
  // Cadeia de AC para validar os servidores da SEFAZ (ICP-Brasil)
  ca?: string | Buffer | Array<string | Buffer>
  timeoutMs?: number
  // Novas tentativas em falhas de rede e HTTP 502/503/504 (padrão 1). Eventos nunca são reenviados.
  retries?: number
  endpoints?: EndpointOverrides
  // Substitui o transporte HTTPS padrão (testes, proxy, outro cliente HTTP)
  transport?: Transport
  // Relógio, para testes
  now?: () => Date
}

export function createSefazClient(options: SefazClientOptions) {
  if (!isUf(options.uf)) throw new ValidationError(`UF inválida: ${String(options.uf)}`)
  if (options.environment !== 'production' && options.environment !== 'homologation') {
    throw new ValidationError(`Ambiente inválido: ${String(options.environment)}`)
  }

  const certificate = 'pfx' in options.certificate
    ? loadCertificate(options.certificate.pfx, options.certificate.password)
    : options.certificate

  const ownTransport = options.transport
    ? undefined
    : new HttpsTransport({ certificate, ca: options.ca, timeoutMs: options.timeoutMs, retries: options.retries })

  const ctx: ServiceContext = {
    transport: options.transport ?? ownTransport!,
    certificate,
    environment: options.environment,
    uf: options.uf,
    endpoints: options.endpoints,
    now: options.now ?? (() => new Date()),
  }

  const queries = createQueries(ctx)

  return {
    certificate,
    nfe: {
      distribution: createNfeDistribution(ctx),
      events: createRecipientEvents(ctx),
      status: queries.serviceStatus,
      protocol: queries.nfeProtocol,
    },
    cte: {
      distribution: createCteDistribution(ctx),
    },
    nfse: {
      distribution: createNfseDistribution(ctx),
    },
    taxpayer: queries.taxpayer,
    // Fecha as conexões mantidas abertas, para o processo poder terminar
    close(): void {
      ownTransport?.close()
    },
  }
}

export type SefazClient = ReturnType<typeof createSefazClient>
