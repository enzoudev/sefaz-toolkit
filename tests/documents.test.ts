import { describe, expect, it } from 'vitest'
import { isValidAccessKey, isValidCnpj, isValidCpf, normalizeParty, parseAccessKey } from '../src/core/documents.js'
import { ValidationError } from '../src/core/errors.js'
import { CNPJ_EMIT, KEY_PE, makeKey } from './support/fixtures.js'

describe('CNPJ', () => {
  it('aceita CNPJ numérico válido e recusa DV errado', () => {
    expect(isValidCnpj('11222333000181')).toBe(true)
    expect(isValidCnpj('11222333000182')).toBe(false)
    expect(isValidCnpj('00000000000000')).toBe(false)
  })

  it('aceita o CNPJ alfanumérico do exemplo da Receita', () => {
    expect(isValidCnpj('12ABC34501DE35')).toBe(true)
    expect(isValidCnpj('12ABC34501DE36')).toBe(false)
  })

  it('normaliza pontuação e minúsculas', () => {
    expect(normalizeParty({ cnpj: '12.abc.345/01de-35' })).toEqual({ tag: 'CNPJ', value: '12ABC34501DE35' })
    expect(() => normalizeParty({ cnpj: '123' })).toThrow(ValidationError)
  })
})

describe('CPF', () => {
  it('valida os dígitos', () => {
    expect(isValidCpf('52998224725')).toBe(true)
    expect(isValidCpf('52998224724')).toBe(false)
    expect(isValidCpf('11111111111')).toBe(false)
    expect(normalizeParty({ cpf: '529.982.247-25' })).toEqual({ tag: 'CPF', value: '52998224725' })
  })
})

describe('chave de acesso', () => {
  it('valida o DV e separa as partes', () => {
    expect(isValidAccessKey(KEY_PE)).toBe(true)
    const wrong = KEY_PE.slice(0, 43) + String((Number(KEY_PE[43]) + 1) % 10)
    expect(isValidAccessKey(wrong)).toBe(false)

    const parts = parseAccessKey(KEY_PE)
    expect(parts).toMatchObject({ uf: 'PE', yearMonth: '2612', issuer: CNPJ_EMIT, model: '55', series: '001', number: '000001234' })
  })

  it('aceita chave com CNPJ alfanumérico do emitente', () => {
    const key = makeKey('262612' + '12ABC34501DE35' + '55001000000001100000001')
    expect(isValidAccessKey(key)).toBe(true)
    expect(parseAccessKey(key).issuer).toBe('12ABC34501DE35')
  })

  it('recusa formato errado e UF inexistente', () => {
    expect(isValidAccessKey('123')).toBe(false)
    expect(() => parseAccessKey(makeKey('99' + KEY_PE.slice(2, 43)))).toThrow(/UF/)
  })
})
