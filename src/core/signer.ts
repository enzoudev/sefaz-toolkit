import { SignedXml } from 'xml-crypto'
import type { Certificate } from './certificate.js'

// Assinatura XMLDSig no padrão exigido pelos manuais da NF-e e do CT-e:
// envelopada, canonicalização C14N 1.0, RSA-SHA1 e digest SHA-1, com o certificado em X509Data.
const C14N = 'http://www.w3.org/TR/2001/REC-xml-c14n-20010315'
const ENVELOPED = 'http://www.w3.org/2000/09/xmldsig#enveloped-signature'
const RSA_SHA1 = 'http://www.w3.org/2000/09/xmldsig#rsa-sha1'
const SHA1 = 'http://www.w3.org/2000/09/xmldsig#sha1'

// Assina o elemento `tag` (que precisa ter o atributo Id) e insere a <Signature>
// logo depois dele, como irmão, que é a posição definida nos schemas.
export function signXml(xml: string, tag: string, certificate: Certificate): string {
  const signer = new SignedXml({
    privateKey: certificate.privateKeyPem,
    publicCert: certificate.certificatePem,
    signatureAlgorithm: RSA_SHA1,
    canonicalizationAlgorithm: C14N,
  })
  signer.addReference({
    xpath: `//*[local-name()='${tag}']`,
    transforms: [ENVELOPED, C14N],
    digestAlgorithm: SHA1,
  })
  signer.computeSignature(xml, {
    location: { reference: `//*[local-name()='${tag}']`, action: 'after' },
  })
  return signer.getSignedXml()
}
