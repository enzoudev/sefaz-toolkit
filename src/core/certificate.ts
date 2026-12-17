import forge from 'node-forge'
import { CertificateError } from './errors.js'

// Certificado A1 já aberto: o que a conexão TLS e a assinatura precisam, mais os dados
// do titular para mostrar ou validar (CNPJ/CPF e validade).
export interface Certificate {
  privateKeyPem: string
  certificatePem: string
  // Certificados intermediários que vieram dentro do .pfx (cadeia da AC)
  chainPem: string[]
  subject: string
  cnpj?: string
  cpf?: string
  validFrom: Date
  validTo: Date
}

// OIDs da ICP-Brasil gravados no subjectAltName (otherName) do certificado
const OID_CNPJ = '2.16.76.1.3.3'
const OID_PF_DADOS = '2.16.76.1.3.1' // dados do titular PF: nascimento (8) + CPF (11) + ...

const SHROUDED_KEY_BAG = forge.pki.oids.pkcs8ShroudedKeyBag as string
const KEY_BAG = forge.pki.oids.keyBag as string
const CERT_BAG = forge.pki.oids.certBag as string

// Abre o .pfx com o node-forge em vez de entregar o arquivo direto ao TLS do Node:
// muitos A1 emitidos no Brasil protegem o arquivo com RC2-40, algoritmo que o OpenSSL 3 do Node recusa.
export function loadCertificate(pfx: Buffer | Uint8Array, password: string): Certificate {
  let p12: forge.pkcs12.Pkcs12Pfx
  try {
    const der = forge.util.createBuffer(Buffer.from(pfx).toString('binary'))
    p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(der), false, password)
  } catch (cause) {
    throw new CertificateError('Não foi possível abrir o certificado: senha errada ou arquivo inválido', { cause })
  }

  const bagsOf = (type: string) => p12.getBags({ bagType: type })[type] ?? []
  const keyBags = [...bagsOf(SHROUDED_KEY_BAG), ...bagsOf(KEY_BAG)]
  const key = keyBags.find((b) => b.key)?.key as forge.pki.rsa.PrivateKey | undefined
  if (!key) throw new CertificateError('O certificado não contém chave privada')

  const certs = bagsOf(CERT_BAG)
    .map((b) => b.cert)
    .filter((c): c is forge.pki.Certificate => Boolean(c))
  if (certs.length === 0) throw new CertificateError('O certificado não contém o certificado público')

  // O certificado do titular é o que tem a mesma chave pública da chave privada; o resto é cadeia
  const publicModulus = forge.pki.setRsaPublicKey(key.n, key.e).n.toString(16)
  const own = certs.find((c) => (c.publicKey as forge.pki.rsa.PublicKey).n.toString(16) === publicModulus)
  if (!own) throw new CertificateError('Nenhum certificado do arquivo corresponde à chave privada')

  return {
    privateKeyPem: forge.pki.privateKeyToPem(key),
    certificatePem: forge.pki.certificateToPem(own),
    chainPem: certs.filter((c) => c !== own).map((c) => forge.pki.certificateToPem(c)),
    subject: own.subject.attributes.map((a) => `${a.shortName ?? a.name}=${a.value}`).join(', '),
    ...documentOf(own),
    validFrom: own.validity.notBefore,
    validTo: own.validity.notAfter,
  }
}

// Dias até o vencimento (negativo se já venceu)
export function daysUntilExpiry(certificate: Certificate, now = new Date()): number {
  return Math.floor((certificate.validTo.getTime() - now.getTime()) / 86_400_000)
}

// Procura o CNPJ ou o CPF do titular. Primeiro no subjectAltName (onde a ICP-Brasil
// manda gravar), depois no padrão "NOME:documento" do CN, usado pela maioria das ACs.
function documentOf(cert: forge.pki.Certificate): { cnpj?: string; cpf?: string } {
  const fromSan = documentFromAltName(cert)
  if (fromSan.cnpj || fromSan.cpf) return fromSan

  const cn = String(cert.subject.getField('CN')?.value ?? '')
  const match = cn.match(/:([0-9A-Z]{14}|\d{11})$/)
  if (!match) return {}
  return match[1]!.length === 14 ? { cnpj: match[1] } : { cpf: match[1] }
}

function documentFromAltName(cert: forge.pki.Certificate): { cnpj?: string; cpf?: string } {
  const ext = cert.getExtension('subjectAltName') as { value?: string } | undefined
  if (!ext?.value) return {}
  let root: forge.asn1.Asn1
  try {
    root = forge.asn1.fromDer(ext.value)
  } catch {
    return {}
  }

  const result: { cnpj?: string; cpf?: string } = {}
  // Cada otherName é: [0] { OID, [0] { valor } }. Percorre a árvore procurando os OIDs.
  const visit = (node: forge.asn1.Asn1) => {
    if (!Array.isArray(node.value)) return
    const children = node.value as forge.asn1.Asn1[]
    const oidNode = children.find((c) => c.type === forge.asn1.Type.OID)
    if (oidNode && typeof oidNode.value === 'string') {
      const oid = forge.asn1.derToOid(forge.util.createBuffer(oidNode.value))
      const raw = innerString(children[children.indexOf(oidNode) + 1])
      if (oid === OID_CNPJ && raw) result.cnpj = raw.trim()
      if (oid === OID_PF_DADOS && raw && raw.length >= 19) {
        const cpf = raw.slice(8, 19)
        if (/^\d{11}$/.test(cpf) && cpf !== '00000000000') result.cpf = cpf
      }
    }
    children.forEach(visit)
  }
  visit(root)
  return result
}

// Desce pelos invólucros [0] até achar o texto
function innerString(node: forge.asn1.Asn1 | undefined): string | undefined {
  if (!node) return undefined
  if (typeof node.value === 'string') return node.value
  return innerString((node.value as forge.asn1.Asn1[])[0])
}
