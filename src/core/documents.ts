import { ufFromCode, type Uf } from '../catalog/states.js'
import { ValidationError } from './errors.js'

// Validação de CNPJ, CPF e chave de acesso.
// Desde julho de 2026 existe o CNPJ alfanumérico (IN RFB 2.229/2024): as 12 primeiras posições
// aceitam letras maiúsculas e o cálculo do DV usa o código ASCII do caractere menos 48.
// Para dígitos o resultado é o mesmo de sempre, então uma regra só atende os dois formatos.

const charValue = (c: string) => c.charCodeAt(0) - 48

// DV por módulo 11 com pesos de 2 a `maxWeight`, da direita para a esquerda
function mod11(base: string, maxWeight: number): number {
  let sum = 0
  let weight = 2
  for (let i = base.length - 1; i >= 0; i--) {
    sum += charValue(base[i]!) * weight
    weight = weight === maxWeight ? 2 : weight + 1
  }
  const rest = sum % 11
  return rest < 2 ? 0 : 11 - rest
}

export function isValidCnpj(value: string): boolean {
  if (!/^[0-9A-Z]{12}\d{2}$/.test(value)) return false
  if (/^(\d)\1{13}$/.test(value)) return false
  const dv1 = mod11(value.slice(0, 12), 9)
  const dv2 = mod11(value.slice(0, 12) + dv1, 9)
  return value.endsWith(`${dv1}${dv2}`)
}

export function isValidCpf(value: string): boolean {
  if (!/^\d{11}$/.test(value) || /^(\d)\1{10}$/.test(value)) return false
  // CPF usa pesos crescentes de 2 até 10 e 11; equivale ao módulo 11 sem reiniciar o peso
  const dv = (base: string) => {
    let sum = 0
    for (let i = 0; i < base.length; i++) sum += Number(base[i]) * (base.length + 1 - i)
    const rest = sum % 11
    return rest < 2 ? 0 : 11 - rest
  }
  const dv1 = dv(value.slice(0, 9))
  const dv2 = dv(value.slice(0, 9) + dv1)
  return value.endsWith(`${dv1}${dv2}`)
}

// Remove pontuação: "11.222.333/0001-81" -> "11222333000181"
export function onlyDocumentChars(value: string): string {
  return value.toUpperCase().replace(/[^0-9A-Z]/g, '')
}

export interface AccessKeyParts {
  uf: Uf
  yearMonth: string // AAMM da emissão
  issuer: string // CNPJ ou CPF do emitente (14 posições)
  model: string // 55 NF-e, 65 NFC-e, 57 CT-e, 67 CT-e OS...
  series: string
  number: string
  emissionType: string
  code: string
  checkDigit: string
}

// Chave de acesso: 44 posições, DV por módulo 11 com pesos de 2 a 9.
export function isValidAccessKey(key: string): boolean {
  if (!/^\d{6}[0-9A-Z]{14}\d{24}$/.test(key)) return false
  return mod11(key.slice(0, 43), 9) === Number(key[43])
}

export function parseAccessKey(key: string): AccessKeyParts {
  if (!isValidAccessKey(key)) throw new ValidationError(`Chave de acesso inválida: ${key}`)
  const uf = ufFromCode(key.slice(0, 2))
  if (!uf) throw new ValidationError(`UF da chave de acesso desconhecida: ${key.slice(0, 2)}`)
  return {
    uf,
    yearMonth: key.slice(2, 6),
    issuer: key.slice(6, 20),
    model: key.slice(20, 22),
    series: key.slice(22, 25),
    number: key.slice(25, 34),
    emissionType: key.slice(34, 35),
    code: key.slice(35, 43),
    checkDigit: key.slice(43),
  }
}

// Interessado numa consulta: CNPJ (inclusive alfanumérico) ou CPF
export type Party = { cnpj: string } | { cpf: string }

export function normalizeParty(party: Party): { tag: 'CNPJ' | 'CPF'; value: string } {
  if ('cnpj' in party) {
    const cnpj = onlyDocumentChars(party.cnpj)
    if (!isValidCnpj(cnpj)) throw new ValidationError(`CNPJ inválido: ${party.cnpj}`)
    return { tag: 'CNPJ', value: cnpj }
  }
  const cpf = onlyDocumentChars(party.cpf)
  if (!isValidCpf(cpf)) throw new ValidationError(`CPF inválido: ${party.cpf}`)
  return { tag: 'CPF', value: cpf }
}
