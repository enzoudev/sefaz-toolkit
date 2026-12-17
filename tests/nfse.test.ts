import { describe, expect, it } from 'vitest'
import { TransportError } from '../src/core/errors.js'
import { CNPJ_DEST, gz64 } from './support/fixtures.js'
import { FIXED_NOW, fakeClient } from './support/client.js'

const nfse = (n: number) => `<NFSe xmlns="http://www.sped.fazenda.gov.br/nfse"><infNFSe Id="NFS${n}"><nNFSe>${n}</nNFSe></infNFSe></NFSe>`
const item = (nsu: number) => ({
  NSU: nsu,
  ChaveAcesso: `2611606${String(nsu).padStart(43, '0')}`,
  TipoDocumento: 'NFSE',
  ArquivoXml: gz64(nfse(nsu)),
  DataHoraGeracao: '2026-12-16T09:00:00',
})

describe('distribuição de NFS-e (ADN)', () => {
  it('chama /contribuintes/DFe/{NSU} com lote e cnpjConsulta, e decodifica os XMLs', async () => {
    const { client, transport } = fakeClient()
    transport.reply(JSON.stringify({ StatusProcessamento: 'DOCUMENTOS_LOCALIZADOS', LoteDFe: [item(11), item(12)], Alertas: [], Erros: [] }))

    const result = await client.nfse.distribution.byNsu({ cnpj: CNPJ_DEST }, { lastNsu: 10 })

    expect(transport.requests[0]).toMatchObject({
      method: 'GET',
      url: `https://adn.nfse.gov.br/contribuintes/DFe/10?lote=true&cnpjConsulta=${CNPJ_DEST}`,
    })
    expect(result.status).toBe('DOCUMENTOS_LOCALIZADOS')
    expect(result.documents.map((d) => d.nsu)).toEqual(['11', '12'])
    expect(result.documents[0]!.xml).toBe(nfse(11))
    expect(result.lastNsu).toBe('12')
    expect(result.caughtUp).toBe(false)
  })

  it('descarta o que já se tinha, caso o lote comece no próprio NSU informado', async () => {
    const { client, transport } = fakeClient()
    transport.reply(JSON.stringify({ StatusProcessamento: 'DOCUMENTOS_LOCALIZADOS', LoteDFe: [item(10), item(11)] }))
    const result = await client.nfse.distribution.byNsu({ cnpj: CNPJ_DEST }, { lastNsu: 10 })
    expect(result.documents.map((d) => d.nsu)).toEqual(['11'])
  })

  it('404 sem documentos: fila em dia', async () => {
    const { client, transport } = fakeClient()
    transport.reply(JSON.stringify({ StatusProcessamento: 'NENHUM_DOCUMENTO_LOCALIZADO', LoteDFe: [] }), 404)
    const result = await client.nfse.distribution.byNsu({ cnpj: CNPJ_DEST }, { lastNsu: 50 })
    expect(result).toMatchObject({ caughtUp: true, lastNsu: '50', httpStatus: 404, blocked: false })
  })

  it('400 traz os erros do ADN sem lançar exceção', async () => {
    const { client, transport } = fakeClient()
    transport.reply(
      JSON.stringify({ StatusProcessamento: 'REJEICAO', Erros: [{ Codigo: 'E2245', Descricao: 'Não há procuração', Complemento: null }] }),
      400,
    )
    const result = await client.nfse.distribution.byNsu({ cpf: '52998224725' }, { lastNsu: 0 })
    expect(transport.requests[0]!.url).toContain('cpfConsulta=52998224725')
    expect(result.errors).toEqual([{ code: 'E2245', description: 'Não há procuração' }])
    expect(result.caughtUp).toBe(false)
  })

  it('429 é bloqueio, com a hora de voltar pelo Retry-After', async () => {
    const { client, transport } = fakeClient()
    transport.reply('', 429, { 'retry-after': '120' })
    const result = await client.nfse.distribution.byNsu({ cnpj: CNPJ_DEST }, { lastNsu: 0 })
    expect(result.blocked).toBe(true)
    expect(result.retryAfter).toEqual(new Date(FIXED_NOW.getTime() + 120_000))
  })

  it('401/403 (certificado recusado) vira TransportError', async () => {
    const { client, transport } = fakeClient()
    transport.reply('<html>Forbidden</html>', 403)
    await expect(client.nfse.distribution.byNsu({ cnpj: CNPJ_DEST }, { lastNsu: 0 })).rejects.toThrow(TransportError)
  })

  it('sync avança pelo maior NSU recebido e para quando não vem mais nada', async () => {
    const { client, transport } = fakeClient()
    transport
      .reply(JSON.stringify({ StatusProcessamento: 'DOCUMENTOS_LOCALIZADOS', LoteDFe: [item(2), item(1)] }))
      .reply(JSON.stringify({ StatusProcessamento: 'DOCUMENTOS_LOCALIZADOS', LoteDFe: [item(3)] }))
      .reply(JSON.stringify({ StatusProcessamento: 'NENHUM_DOCUMENTO_LOCALIZADO' }), 404)

    const lots = []
    for await (const lot of client.nfse.distribution.sync({ cnpj: CNPJ_DEST }, { lastNsu: 0 })) lots.push(lot)

    expect(lots.map((l) => l.lastNsu)).toEqual(['2', '3', '3'])
    expect(transport.requests.map((r) => r.url.match(/DFe\/(\d+)/)![1])).toEqual(['0', '2', '3'])
  })

  it('usa a produção restrita em homologação', async () => {
    const { client, transport } = fakeClient({ environment: 'homologation' })
    transport.reply(JSON.stringify({ StatusProcessamento: 'NENHUM_DOCUMENTO_LOCALIZADO' }), 404)
    await client.nfse.distribution.byNsu({ cnpj: CNPJ_DEST }, { lastNsu: 0 })
    expect(transport.requests[0]!.url).toMatch(/^https:\/\/adn\.producaorestrita\.nfse\.gov\.br\//)
  })
})
