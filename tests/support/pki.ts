import { generateKeyPairSync } from 'node:crypto'
import forge from 'node-forge'

// Pequena ICP de teste: uma AC raiz, o certificado do servidor (localhost) e certificados A1
// de cliente no formato da ICP-Brasil (CNPJ/CPF gravados no subjectAltName como otherName).
// As chaves são geradas pelo crypto do Node, que é bem mais rápido que o node-forge.

const OID_SAN = '2.5.29.17'
const OID_CNPJ = '2.16.76.1.3.3'
const OID_PF = '2.16.76.1.3.1'

function newKeys() {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  return {
    privateKey: forge.pki.privateKeyFromPem(privateKey.export({ type: 'pkcs1', format: 'pem' }).toString()),
    publicKey: forge.pki.publicKeyFromPem(publicKey.export({ type: 'spki', format: 'pem' }).toString()),
  }
}

let serial = 1
function baseCert(publicKey: forge.pki.PublicKey, cn: string, days: number) {
  const cert = forge.pki.createCertificate()
  cert.publicKey = publicKey
  cert.serialNumber = String(serial++).padStart(2, '0')
  cert.validity.notBefore = new Date(Date.now() - 60_000)
  cert.validity.notAfter = new Date(Date.now() + days * 86_400_000)
  cert.setSubject([{ name: 'commonName', value: cn }, { name: 'countryName', value: 'BR' }])
  return cert
}

// otherName: [0] { OID, [0] { OCTET STRING valor } }
function otherName(oid: string, value: string) {
  const { asn1 } = forge
  return asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [
    asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OID, false, asn1.oidToDer(oid).getBytes()),
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, [
      asn1.create(asn1.Class.UNIVERSAL, asn1.Type.OCTETSTRING, false, value),
    ]),
  ])
}

export interface TestCa {
  cert: forge.pki.Certificate
  key: forge.pki.rsa.PrivateKey
  pem: string
}

export function createCa(name = 'AC Teste'): TestCa {
  const keys = newKeys()
  const cert = baseCert(keys.publicKey, name, 3650)
  cert.setIssuer(cert.subject.attributes)
  cert.setExtensions([
    { name: 'basicConstraints', cA: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true },
  ])
  cert.sign(keys.privateKey, forge.md.sha256.create())
  return { cert, key: keys.privateKey as forge.pki.rsa.PrivateKey, pem: forge.pki.certificateToPem(cert) }
}

export function createServerCert(ca: TestCa) {
  const keys = newKeys()
  const cert = baseCert(keys.publicKey, 'localhost', 365)
  cert.setIssuer(ca.cert.subject.attributes)
  cert.setExtensions([
    { name: 'basicConstraints', cA: false },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [{ type: 2, value: 'localhost' }, { type: 7, ip: '127.0.0.1' }] },
  ])
  cert.sign(ca.key, forge.md.sha256.create())
  return { keyPem: forge.pki.privateKeyToPem(keys.privateKey), certPem: forge.pki.certificateToPem(cert) }
}

export interface ClientCertOptions {
  cn?: string
  cnpj?: string
  cpf?: string
  password?: string
  days?: number
}

// Gera um A1 (.pfx) assinado pela AC de teste, com a AC dentro do arquivo como cadeia
export function createClientPfx(ca: TestCa, options: ClientCertOptions = {}): Buffer {
  const keys = newKeys()
  const cert = baseCert(keys.publicKey, options.cn ?? 'EMPRESA TESTE LTDA', options.days ?? 365)
  cert.setIssuer(ca.cert.subject.attributes)

  const names = []
  if (options.cnpj) names.push(otherName(OID_CNPJ, options.cnpj))
  // Dados de PF: nascimento (8) + CPF (11) + NIS (11) + RG (15) + órgão/UF (6)
  if (options.cpf) names.push(otherName(OID_PF, `01011990${options.cpf}${'0'.repeat(32)}`))
  const extensions: unknown[] = [
    { name: 'basicConstraints', cA: false },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, nonRepudiation: true },
    { name: 'extKeyUsage', clientAuth: true },
  ]
  if (names.length) {
    const { asn1 } = forge
    extensions.push({ id: OID_SAN, value: asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, names) })
  }
  cert.setExtensions(extensions as never)
  cert.sign(ca.key, forge.md.sha256.create())

  const p12 = forge.pkcs12.toPkcs12Asn1(keys.privateKey, [cert, ca.cert], options.password ?? '1234', {
    algorithm: '3des',
  })
  return Buffer.from(forge.asn1.toDer(p12).getBytes(), 'binary')
}
