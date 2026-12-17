import { SignedXml } from 'xml-crypto'
import { describe, expect, it } from 'vitest'
import { buildSignedEvent } from '../src/services/recipient-events.js'
import { KEY_PE } from './support/fixtures.js'
import { FIXED_NOW, testCertificate } from './support/client.js'

const author = { tag: 'CNPJ' as const, value: '11222333000181' }
const ctx = { environment: 'production' as const, certificate: testCertificate }

function verify(xml: string) {
  const signature = xml.match(/<Signature[\s\S]*<\/Signature>/)![0]
  const verifier = new SignedXml({ publicCert: testCertificate.certificatePem })
  verifier.loadSignature(signature)
  return verifier.checkSignature(xml)
}

describe('assinatura do evento', () => {
  it('assina o infEvento e coloca a Signature logo depois dele, dentro do evento', () => {
    const xml = buildSignedEvent({ accessKey: KEY_PE, type: 'awareness' }, author, ctx, FIXED_NOW)
    expect(xml).toMatch(/^<evento versao="1.00" xmlns="http:\/\/www.portalfiscal.inf.br\/nfe"><infEvento Id="ID210210/)
    expect(xml).toMatch(/<\/infEvento><Signature xmlns="http:\/\/www.w3.org\/2000\/09\/xmldsig#">/)
    expect(xml).toMatch(/<\/Signature><\/evento>$/)
    expect(xml).toContain(`<Reference URI="#ID210210${KEY_PE}01">`)
    expect(xml).toContain('Algorithm="http://www.w3.org/2000/09/xmldsig#rsa-sha1"')
    expect(xml).toContain('<X509Certificate>')
    expect(verify(xml)).toBe(true)
  })

  it('a assinatura deixa de valer se o conteúdo mudar', () => {
    const xml = buildSignedEvent({ accessKey: KEY_PE, type: 'confirmation' }, author, ctx, FIXED_NOW)
    expect(verify(xml.replace('<tpAmb>1</tpAmb>', '<tpAmb>2</tpAmb>'))).toBe(false)
  })
})
