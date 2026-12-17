import { describe, expect, it } from 'vitest'
import { NATIONAL, nfeAuthorizerOf, registryAuthorizerOf, resolveNfeUrl, resolveNationalUrl } from '../src/catalog/endpoints.js'
import { UF_CODES, type Uf } from '../src/catalog/states.js'
import { UnsupportedServiceError } from '../src/core/errors.js'

const ALL_UFS = Object.keys(UF_CODES) as Uf[]

describe('catálogo de endereços', () => {
  it('toda UF tem status, situação e eventos nos dois ambientes, sempre em https e sem ?wsdl', () => {
    for (const uf of ALL_UFS) {
      for (const env of ['production', 'homologation'] as const) {
        for (const service of ['status', 'protocol', 'events'] as const) {
          const url = resolveNfeUrl(service, uf, env)
          expect(url, `${service} ${uf} ${env}`).toMatch(/^https:\/\/[^?]+$/)
        }
      }
    }
  })

  it('segue a lista de UFs atendidas pela SVRS e pela SVAN', () => {
    expect(nfeAuthorizerOf('MA')).toBe('SVAN')
    for (const uf of ['AC', 'AL', 'AP', 'CE', 'DF', 'ES', 'PA', 'PB', 'PI', 'RJ', 'RN', 'RO', 'RR', 'SC', 'SE', 'TO'] as Uf[]) {
      expect(nfeAuthorizerOf(uf)).toBe('SVRS')
    }
    expect(nfeAuthorizerOf('SP')).toBe('SP')
  })

  it('consulta cadastro só onde o serviço é publicado', () => {
    expect(registryAuthorizerOf('SC')).toBe('SVRS')
    expect(registryAuthorizerOf('PE')).toBe('PE')
    expect(registryAuthorizerOf('RJ')).toBeUndefined()
    expect(() => resolveNfeUrl('registry', 'MA', 'production')).toThrow(UnsupportedServiceError)
  })

  it('endereços trocados pelo usuário têm prioridade', () => {
    expect(resolveNfeUrl('registry', 'RJ', 'production', { nfe: { RJ: { registry: 'https://exemplo/cad' } } })).toBe('https://exemplo/cad')
    expect(resolveNationalUrl('nfseAdn', 'production', { national: { nfseAdn: 'https://proxy' } })).toBe('https://proxy')
    expect(resolveNationalUrl('nfeDistribution', 'homologation')).toBe(NATIONAL.nfeDistribution.homologation)
  })
})
