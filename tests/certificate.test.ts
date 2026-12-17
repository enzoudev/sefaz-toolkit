import { describe, expect, it } from 'vitest'
import { daysUntilExpiry, loadCertificate } from '../src/core/certificate.js'
import { CertificateError } from '../src/core/errors.js'
import { CNPJ_DEST, CPF_PF } from './support/fixtures.js'
import { createCa, createClientPfx } from './support/pki.js'

const ca = createCa()

describe('loadCertificate', () => {
  it('lê chave, certificado, cadeia e o CNPJ gravado no subjectAltName', () => {
    const cert = loadCertificate(createClientPfx(ca, { cnpj: CNPJ_DEST, password: 'segredo' }), 'segredo')
    expect(cert.cnpj).toBe(CNPJ_DEST)
    expect(cert.cpf).toBeUndefined()
    expect(cert.privateKeyPem).toContain('PRIVATE KEY')
    expect(cert.certificatePem).toContain('BEGIN CERTIFICATE')
    expect(cert.chainPem).toHaveLength(1) // a AC veio junto no .pfx
    expect(cert.subject).toContain('CN=EMPRESA TESTE LTDA')
  })

  it('lê o CPF do certificado de pessoa física', () => {
    const cert = loadCertificate(createClientPfx(ca, { cn: 'FULANO DE TAL', cpf: CPF_PF }), '1234')
    expect(cert.cpf).toBe(CPF_PF)
    expect(cert.cnpj).toBeUndefined()
  })

  it('usa o padrão NOME:CNPJ do CN quando não há subjectAltName', () => {
    const cert = loadCertificate(createClientPfx(ca, { cn: `EMPRESA TESTE LTDA:${CNPJ_DEST}` }), '1234')
    expect(cert.cnpj).toBe(CNPJ_DEST)
  })

  it('senha errada vira CertificateError', () => {
    expect(() => loadCertificate(createClientPfx(ca), 'errada')).toThrow(CertificateError)
  })

  it('arquivo que não é PFX vira CertificateError', () => {
    expect(() => loadCertificate(Buffer.from('não é um certificado'), '1234')).toThrow(CertificateError)
  })

  it('calcula os dias até o vencimento', () => {
    const cert = loadCertificate(createClientPfx(ca, { days: 10 }), '1234')
    expect(daysUntilExpiry(cert)).toBe(9) // 10 dias menos o minuto de folga no início da validade
  })
})
