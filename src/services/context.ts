import type { EndpointOverrides, Environment } from '../catalog/endpoints.js'
import type { Uf } from '../catalog/states.js'
import type { Certificate } from '../core/certificate.js'
import type { Transport } from '../core/transport.js'

export interface ServiceContext {
  transport: Transport
  certificate: Certificate
  environment: Environment
  uf: Uf
  endpoints?: EndpointOverrides
  now: () => Date
}

export interface SefazStatus {
  code: string // cStat
  reason: string // xMotivo
}

export const tpAmb = (environment: Environment) => (environment === 'production' ? 1 : 2)
