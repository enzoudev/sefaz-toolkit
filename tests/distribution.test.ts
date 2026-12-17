import { describe, expect, it } from 'vitest'
import { ValidationError } from '../src/core/errors.js'
import { CNPJ_DEST, CNPJ_EMIT, KEY_PE, gz64, makeKey, soapResponse } from './support/fixtures.js'
import { FIXED_NOW, fakeClient } from './support/client.js'

const NFE_NS = 'http://www.portalfiscal.inf.br/nfe'

const resNFe = `<resNFe versao="1.01" xmlns="${NFE_NS}"><chNFe>${KEY_PE}</chNFe><CNPJ>${CNPJ_EMIT}</CNPJ><xNome>FORNECEDOR TESTE</xNome><vNF>150.00</vNF><cSitNFe>1</cSitNFe></resNFe>`
const procNFe = `<nfeProc versao="4.00" xmlns="${NFE_NS}"><NFe><infNFe Id="NFe${KEY_PE}" versao="4.00"><ide><cUF>26</cUF></ide></infNFe></NFe><protNFe versao="4.00"><infProt><chNFe>${KEY_PE}</chNFe><nProt>126260000000001</nProt><cStat>100</cStat></infProt></protNFe></nfeProc>`
const resEvento = `<resEvento versao="1.01" xmlns="${NFE_NS}"><cOrgao>26</cOrgao><chNFe>${KEY_PE}</chNFe><tpEvento>110111</tpEvento></resEvento>`

function retDist(cStat: string, xMotivo: string, ultNSU: string, maxNSU: string, docs: Array<[string, string, string]> = []) {
  const lot = docs.length
    ? `<loteDistDFeInt>${docs.map(([nsu, schema, xml]) => `<docZip NSU="${nsu}" schema="${schema}">${gz64(xml)}</docZip>`).join('')}</loteDistDFeInt>`
    : ''
  return soapResponse(
    `<retDistDFeInt versao="1.01" xmlns="${NFE_NS}"><tpAmb>1</tpAmb><verAplic>1.0</verAplic><cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo><dhResp>2026-12-17T10:00:00-03:00</dhResp><ultNSU>${ultNSU}</ultNSU><maxNSU>${maxNSU}</maxNSU>${lot}</retDistDFeInt>`,
    'nfeDistDFeInteresseResponse',
  )
}

describe('distribuição de NF-e', () => {
  it('monta o pedido distNSU com versão 1.01, cUFAutor e NSU com 15 dígitos', async () => {
    const { client, transport } = fakeClient()
    transport.reply(retDist('137', 'Nenhum documento localizado', '000000000000010', '000000000000010'))
    await client.nfe.distribution.byNsu({ cnpj: CNPJ_DEST }, { lastNsu: 10 })

    const [req] = transport.requests
    expect(req!.url).toBe('https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx')
    expect(req!.headers!['Content-Type']).toContain('action="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe/nfeDistDFeInteresse"')
    expect(req!.body).toContain(
      '<nfeDistDFeInteresse xmlns="http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe"><nfeDadosMsg>' +
        `<distDFeInt versao="1.01" xmlns="${NFE_NS}"><tpAmb>1</tpAmb><cUFAutor>26</cUFAutor><CNPJ>${CNPJ_DEST}</CNPJ>` +
        '<distNSU><ultNSU>000000000000010</ultNSU></distNSU></distDFeInt></nfeDadosMsg></nfeDistDFeInteresse>',
    )
  })

  it('descompacta os documentos, classifica pelo schema e acha a chave', async () => {
    const { client, transport } = fakeClient()
    transport.reply(
      retDist('138', 'Documento localizado', '000000000000003', '000000000000009', [
        ['000000000000001', 'resNFe_v1.01.xsd', resNFe],
        ['000000000000002', 'procNFe_v4.00.xsd', procNFe],
        ['000000000000003', 'resEvento_v1.01.xsd', resEvento],
      ]),
    )
    const result = await client.nfe.distribution.byNsu({ cnpj: CNPJ_DEST }, { lastNsu: 0 })

    expect(result.status).toEqual({ code: '138', reason: 'Documento localizado' })
    expect(result.documents.map((d) => [d.nsu, d.kind, d.accessKey])).toEqual([
      ['000000000000001', 'summary', KEY_PE],
      ['000000000000002', 'document', KEY_PE],
      ['000000000000003', 'event-summary', KEY_PE],
    ])
    expect(result.documents[0]!.xml).toBe(resNFe)
    expect(result.caughtUp).toBe(false)
    expect(result.nextAllowedAt).toBeUndefined()
  })

  it('137 ou ultNSU = maxNSU: fila esgotada, próxima consulta só daqui a 1 hora', async () => {
    const { client, transport } = fakeClient()
    transport.reply(retDist('138', 'Documento localizado', '000000000000005', '000000000000005', [['000000000000005', 'resNFe_v1.01.xsd', resNFe]]))
    const result = await client.nfe.distribution.byNsu({ cnpj: CNPJ_DEST }, { lastNsu: 4 })
    expect(result.caughtUp).toBe(true)
    expect(result.nextAllowedAt).toEqual(new Date(FIXED_NOW.getTime() + 3_600_000))
  })

  it('656 sinaliza bloqueio', async () => {
    const { client, transport } = fakeClient()
    transport.reply(retDist('656', 'Rejeicao: Consumo Indevido', '000000000000004', '000000000000009'))
    const result = await client.nfe.distribution.byNsu({ cnpj: CNPJ_DEST }, { lastNsu: 4 })
    expect(result.blocked).toBe(true)
    expect(result.caughtUp).toBe(false)
  })

  it('sync percorre os lotes até alcançar o maxNSU', async () => {
    const { client, transport } = fakeClient()
    transport
      .reply(retDist('138', 'Documento localizado', '000000000000002', '000000000000004', [['000000000000002', 'resNFe_v1.01.xsd', resNFe]]))
      .reply(retDist('138', 'Documento localizado', '000000000000004', '000000000000004', [['000000000000004', 'resNFe_v1.01.xsd', resNFe]]))

    const lots = []
    for await (const lot of client.nfe.distribution.sync({ cnpj: CNPJ_DEST }, { lastNsu: 1 })) lots.push(lot)

    expect(lots.map((l) => l.lastNsu)).toEqual(['000000000000002', '000000000000004'])
    expect(transport.requests[1]!.body).toContain('<ultNSU>000000000000002</ultNSU>')
    expect(lots.at(-1)!.caughtUp).toBe(true)
  })

  it('sync para em rejeição sem tentar de novo', async () => {
    const { client, transport } = fakeClient()
    transport.reply(retDist('656', 'Rejeicao: Consumo Indevido', '000000000000001', '000000000000009'))
    const lots = []
    for await (const lot of client.nfe.distribution.sync({ cnpj: CNPJ_DEST }, { lastNsu: 1 })) lots.push(lot)
    expect(lots).toHaveLength(1)
    expect(transport.requests).toHaveLength(1)
  })

  it('consulta um NSU específico e por chave de acesso', async () => {
    const { client, transport } = fakeClient()
    transport.reply(retDist('137', 'Nenhum documento localizado', '', '')).reply(retDist('137', 'Nenhum documento localizado', '', ''))
    const single = await client.nfe.distribution.bySpecificNsu({ cnpj: CNPJ_DEST }, '77')
    await client.nfe.distribution.byAccessKey({ cnpj: CNPJ_DEST }, KEY_PE)

    expect(transport.requests[0]!.body).toContain('<consNSU><NSU>000000000000077</NSU></consNSU>')
    expect(transport.requests[1]!.body).toContain(`<consChNFe><chNFe>${KEY_PE}</chNFe></consChNFe>`)
    // Fora da consulta sequencial não há espera a respeitar
    expect(single.caughtUp).toBe(false)
  })

  it('valida NSU, chave e documento antes de chamar a SEFAZ', async () => {
    const { client, transport } = fakeClient()
    await expect(client.nfe.distribution.byNsu({ cnpj: CNPJ_DEST }, { lastNsu: '12a' })).rejects.toThrow(ValidationError)
    await expect(client.nfe.distribution.byAccessKey({ cnpj: CNPJ_DEST }, '123')).rejects.toThrow(ValidationError)
    await expect(client.nfe.distribution.byNsu({ cnpj: '11111111111111' }, { lastNsu: 0 })).rejects.toThrow(ValidationError)
    expect(transport.requests).toHaveLength(0)
  })

  it('usa o endereço de homologação e tpAmb 2', async () => {
    const { client, transport } = fakeClient({ environment: 'homologation' })
    transport.reply(retDist('137', 'Nenhum documento localizado', '0', '0'))
    await client.nfe.distribution.byNsu({ cpf: '52998224725' }, { lastNsu: 0 })
    expect(transport.requests[0]!.url).toContain('hom1.nfe.fazenda.gov.br')
    expect(transport.requests[0]!.body).toContain('<tpAmb>2</tpAmb><cUFAutor>26</cUFAutor><CPF>52998224725</CPF>')
  })
})

describe('distribuição de CT-e', () => {
  it('usa o leiaute 1.00 do CT-e, o namespace do CT-e e lê o procCTe', async () => {
    const { client, transport } = fakeClient()
    const key = makeKey(KEY_PE.slice(0, 20) + '57' + KEY_PE.slice(22, 43))
    const procCTe = `<cteProc versao="4.00" xmlns="http://www.portalfiscal.inf.br/cte"><CTe><infCte Id="CTe${key}"><infDoc><infNFe><chave>${KEY_PE}</chave></infNFe></infDoc></infCte></CTe><protCTe versao="4.00"><infProt><chCTe>${key}</chCTe></infProt></protCTe></cteProc>`
    transport.reply(
      soapResponse(
        `<retDistDFeInt versao="1.00" xmlns="http://www.portalfiscal.inf.br/cte"><tpAmb>1</tpAmb><cStat>138</cStat><xMotivo>Documento localizado</xMotivo><ultNSU>000000000000001</ultNSU><maxNSU>000000000000001</maxNSU><loteDistDFeInt><docZip NSU="000000000000001" schema="procCTe_v4.00.xsd">${gz64(procCTe)}</docZip></loteDistDFeInt></retDistDFeInt>`,
        'cteDistDFeInteresseResult',
      ),
    )
    const result = await client.cte.distribution.byNsu({ cnpj: CNPJ_DEST }, { lastNsu: 0 })

    expect(transport.requests[0]!.url).toBe('https://www1.cte.fazenda.gov.br/CTeDistribuicaoDFe/CTeDistribuicaoDFe.asmx')
    expect(transport.requests[0]!.body).toContain('<cteDistDFeInteresse xmlns="http://www.portalfiscal.inf.br/cte/wsdl/CTeDistribuicaoDFe"><cteDadosMsg>')
    expect(transport.requests[0]!.body).toContain('<distDFeInt versao="1.00" xmlns="http://www.portalfiscal.inf.br/cte">')
    expect(result.documents[0]).toMatchObject({ kind: 'document', accessKey: key })
    expect('byAccessKey' in client.cte.distribution).toBe(false)
  })
})
