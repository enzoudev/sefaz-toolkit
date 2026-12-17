// Cliente
export { createSefazClient, type SefazClient, type SefazClientOptions } from './client.js'

// Certificado e documentos
export { loadCertificate, daysUntilExpiry, type Certificate } from './core/certificate.js'
export {
  isValidAccessKey,
  isValidCnpj,
  isValidCpf,
  parseAccessKey,
  type AccessKeyParts,
  type Party,
} from './core/documents.js'

// Endereços e UFs
export {
  NATIONAL,
  NFE_AUTHORIZERS,
  nfeAuthorizerOf,
  registryAuthorizerOf,
  type Authorizer,
  type EndpointOverrides,
  type Environment,
} from './catalog/endpoints.js'
export { UF_CODES, type Uf } from './catalog/states.js'

// Transporte e assinatura, para quem quiser montar outras chamadas
export { HttpsTransport, type Transport, type TransportRequest, type TransportResponse } from './core/transport.js'
export { signXml } from './core/signer.js'

// Erros
export {
  CertificateError,
  ResponseFormatError,
  SefazToolkitError,
  SoapFaultError,
  TransportError,
  UnsupportedServiceError,
  ValidationError,
} from './core/errors.js'

// Tipos dos resultados
export type { SefazStatus } from './services/context.js'
export type { DistributedDocument, DistributionResult, DocumentKind } from './services/dfe-distribution.js'
export type { NfseDistributionResult, NfseDocument, AdnMessage } from './services/nfse-distribution.js'
export type { RecipientEvent, RecipientEventResult, RecipientEventType } from './services/recipient-events.js'
export type {
  NfeProtocolEvent,
  NfeProtocolResult,
  NfeSituation,
  ServiceStatusResult,
  TaxpayerEntry,
  TaxpayerLookupResult,
  TaxpayerQuery,
} from './services/queries.js'
