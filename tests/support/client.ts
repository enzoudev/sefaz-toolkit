import { createSefazClient } from '../../src/client.js'
import { loadCertificate } from '../../src/core/certificate.js'
import { CNPJ_DEST, FakeTransport } from './fixtures.js'
import { createCa, createClientPfx } from './pki.js'

// Certificado gerado uma vez por arquivo de teste
const ca = createCa()
export const testCertificate = loadCertificate(createClientPfx(ca, { cnpj: CNPJ_DEST }), '1234')

export const FIXED_NOW = new Date('2026-12-17T13:00:00Z') // 10:00 em Brasília

export function fakeClient(overrides: { environment?: 'production' | 'homologation' } = {}) {
  const transport = new FakeTransport()
  const client = createSefazClient({
    certificate: testCertificate,
    environment: overrides.environment ?? 'production',
    uf: 'PE',
    transport,
    now: () => FIXED_NOW,
  })
  return { client, transport }
}
