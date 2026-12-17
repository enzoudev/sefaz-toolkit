import { describe, expect, it } from 'vitest'
import { UnsupportedServiceError } from '../src/core/errors.js'
import { CNPJ_DEST, KEY_NFCE, KEY_PE, KEY_SP, soapResponse } from './support/fixtures.js'
import { fakeClient } from './support/client.js'

const NFE_NS = 'http://www.portalfiscal.inf.br/nfe'

describe('status do serviço', () => {
  it('consulta a UF do cliente e lê tMed em segundos', async () => {
    const { client, transport } = fakeClient()
    transport.reply(
      soapResponse(`<retConsStatServ versao="4.00" xmlns="${NFE_NS}"><tpAmb>1</tpAmb><verAplic>PE</verAplic><cStat>107</cStat><xMotivo>Servico em Operacao</xMotivo><cUF>26</cUF><dhRecbto>2026-12-17T10:00:00-03:00</dhRecbto><tMed>1</tMed></retConsStatServ>`),
    )
    const result = await client.nfe.status()
    expect(transport.requests[0]!.url).toBe('https://nfe.sefaz.pe.gov.br/nfe-service/services/NFeStatusServico4')
    expect(transport.requests[0]!.body).toContain(`<consStatServ versao="4.00" xmlns="${NFE_NS}"><tpAmb>1</tpAmb><cUF>26</cUF><xServ>STATUS</xServ></consStatServ>`)
    expect(result).toMatchObject({ online: true, uf: 'PE', averageResponseSeconds: 1 })
  })

  it('UFs sem autorizador próprio vão para SVRS ou SVAN', async () => {
    const { client, transport } = fakeClient()
    const ok = soapResponse(`<retConsStatServ versao="4.00" xmlns="${NFE_NS}"><cStat>107</cStat><xMotivo>ok</xMotivo></retConsStatServ>`)
    transport.reply(ok).reply(ok)
    await client.nfe.status({ uf: 'CE' })
    await client.nfe.status({ uf: 'MA' })
    expect(transport.requests[0]!.url).toContain('nfe.svrs.rs.gov.br')
    expect(transport.requests[1]!.url).toContain('sefazvirtual.fazenda.gov.br')
  })
})

describe('situação da NF-e', () => {
  it('descobre a UF pela chave e lê protocolo e eventos', async () => {
    const { client, transport } = fakeClient()
    transport.reply(
      soapResponse(
        `<retConsSitNFe versao="4.00" xmlns="${NFE_NS}"><tpAmb>1</tpAmb><cStat>101</cStat><xMotivo>Cancelamento de NF-e homologado</xMotivo><cUF>35</cUF><chNFe>${KEY_SP}</chNFe>` +
          `<protNFe versao="4.00"><infProt><chNFe>${KEY_SP}</chNFe><dhRecbto>2026-12-10T09:00:00-03:00</dhRecbto><nProt>135260000000001</nProt><digVal>abc=</digVal><cStat>100</cStat><xMotivo>Autorizado o uso da NF-e</xMotivo></infProt></protNFe>` +
          `<procEventoNFe versao="1.00"><evento versao="1.00"><infEvento Id="x"><tpEvento>110111</tpEvento><nSeqEvento>1</nSeqEvento><detEvento versao="1.00"><descEvento>Cancelamento</descEvento></detEvento></infEvento></evento><retEvento versao="1.00"><infEvento><cStat>135</cStat><xMotivo>Evento registrado</xMotivo><nProt>135260000000002</nProt><dhRegEvento>2026-12-11T09:00:00-03:00</dhRegEvento></infEvento></retEvento></procEventoNFe>` +
          `</retConsSitNFe>`,
      ),
    )
    const result = await client.nfe.protocol(KEY_SP)

    expect(transport.requests[0]!.url).toBe('https://nfe.fazenda.sp.gov.br/ws/nfeconsultaprotocolo4.asmx')
    expect(transport.requests[0]!.body).toContain(`<xServ>CONSULTAR</xServ><chNFe>${KEY_SP}</chNFe>`)
    expect(result.situation).toBe('cancelled')
    expect(result.authorization).toMatchObject({ protocol: '135260000000001', status: { code: '100' } })
    expect(result.events).toEqual([
      {
        type: '110111',
        description: 'Cancelamento',
        sequence: '1',
        status: { code: '135', reason: 'Evento registrado' },
        protocol: '135260000000002',
        registeredAt: '2026-12-11T09:00:00-03:00',
      },
    ])
  })

  it('NFC-e não é atendida por esta consulta', async () => {
    const { client } = fakeClient()
    await expect(client.nfe.protocol(KEY_NFCE)).rejects.toThrow(UnsupportedServiceError)
  })
})

describe('cadastro de contribuinte', () => {
  it('consulta por CNPJ e lê os dados cadastrais', async () => {
    const { client, transport } = fakeClient()
    transport.reply(
      soapResponse(
        `<retConsCad versao="2.00" xmlns="${NFE_NS}"><infCons><verAplic>PE</verAplic><cStat>111</cStat><xMotivo>Consulta cadastro com uma ocorrencia</xMotivo><UF>PE</UF><CNPJ>${CNPJ_DEST}</CNPJ>` +
          `<infCad><IE>0123456789</IE><CNPJ>${CNPJ_DEST}</CNPJ><UF>PE</UF><cSit>1</cSit><indCredNFe>1</indCredNFe><indCredCTe>4</indCredCTe><xNome>EMPRESA TESTE LTDA</xNome><xRegApur>NORMAL</xRegApur><CNAE>4711302</CNAE><dIniAtiv>2010-01-01</dIniAtiv><ender><xLgr>RUA TESTE</xLgr><nro>100</nro><xBairro>CENTRO</xBairro><cMun>2611606</cMun><xMun>RECIFE</xMun><CEP>50000000</CEP></ender></infCad>` +
          `</infCons></retConsCad>`,
      ),
    )
    const result = await client.taxpayer({ cnpj: CNPJ_DEST })

    expect(transport.requests[0]!.body).toContain(`<ConsCad versao="2.00" xmlns="${NFE_NS}"><infCons><xServ>CONS-CAD</xServ><UF>PE</UF><CNPJ>${CNPJ_DEST}</CNPJ></infCons></ConsCad>`)
    expect(result.status.code).toBe('111')
    expect(result.entries).toEqual([
      expect.objectContaining({ stateRegistration: '0123456789', active: true, name: 'EMPRESA TESTE LTDA', cnae: '4711302', address: expect.objectContaining({ city: 'RECIFE', zipCode: '50000000' }) }),
    ])
  })

  it('consulta por inscrição estadual em outra UF', async () => {
    const { client, transport } = fakeClient()
    transport.reply(soapResponse(`<retConsCad versao="2.00" xmlns="${NFE_NS}"><infCons><cStat>259</cStat><xMotivo>Rejeicao: CNPJ da consulta nao cadastrado como contribuinte na UF</xMotivo></infCons></retConsCad>`))
    const result = await client.taxpayer({ stateRegistration: '123.456.789' }, { uf: 'SC' })
    expect(transport.requests[0]!.url).toContain('cad.svrs.rs.gov.br')
    expect(transport.requests[0]!.body).toContain('<UF>SC</UF><IE>123456789</IE>')
    expect(result.entries).toEqual([])
  })

  it('UF sem o serviço publicado avisa como informar o endereço', async () => {
    const { client } = fakeClient()
    await expect(client.taxpayer({ cnpj: CNPJ_DEST }, { uf: 'RJ' })).rejects.toThrow(/endpoints\.nfe\.RJ\.registry/)
  })
})

it('mantém chave de exemplo válida', () => {
  expect(KEY_PE).toHaveLength(44)
})
