// Códigos IBGE das UFs, usados em cUF, cUFAutor e nos dois primeiros dígitos da chave de acesso
export const UF_CODES = {
  RO: 11, AC: 12, AM: 13, RR: 14, PA: 15, AP: 16, TO: 17,
  MA: 21, PI: 22, CE: 23, RN: 24, PB: 25, PE: 26, AL: 27, SE: 28, BA: 29,
  MG: 31, ES: 32, RJ: 33, SP: 35,
  PR: 41, SC: 42, RS: 43,
  MS: 50, MT: 51, GO: 52, DF: 53,
} as const

export type Uf = keyof typeof UF_CODES

// Código de órgão do Ambiente Nacional, usado nos eventos de manifestação do destinatário
export const AMBIENTE_NACIONAL = 91

const BY_CODE = new Map<number, Uf>(Object.entries(UF_CODES).map(([uf, code]) => [code, uf as Uf]))

export function ufFromCode(code: number | string): Uf | undefined {
  return BY_CODE.get(Number(code))
}

export function isUf(value: string): value is Uf {
  return value in UF_CODES
}
