import { describe, expect, it } from 'vitest'
import { ValidationError } from '../src/core/errors.js'
import { CNPJ_DEST, KEY_NFCE, KEY_PE, KEY_SP, makeKey, soapResponse } from './support/fixtures.js'
import { fakeClient } from './support/client.js'

const NFE_NS = 'http://www.portalfiscal.inf.br/nfe'

function retEvento(key: string, tpEvento: string, cStat: string, xMotivo: string, nProt?: string) {
  return `<retEvento versao="1.00"><infEvento><tpAmb>1</tpAmb><cOrgao>91</cOrgao><cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo><chNFe>${key}</chNFe><tpEvento>${tpEvento}</tpEvento><nSeqEvento>1</nSeqEvento>${nProt ? `<dhRegEvento>2026-12-17T10:00:01-03:00</dhRegEvento><nProt>${nProt}</nProt>` : ''}</infEvento></retEvento>`
}

const retEnvEvento = (cStat: string, xMotivo: string, inner = '') =>
  soapResponse(`<retEnvEvento versao="1.00" xmlns="${NFE_NS}"><idLote>1</idLote><tpAmb>1</tpAmb><cOrgao>91</cOrgao><cStat>${cStat}</cStat><xMotivo>${xMotivo}</xMotivo>${inner}</retEnvEvento>`)

describe('manifestação do destinatário', () => {
  it('envia ciência ao Ambiente Nacional com o CNPJ do certificado e sem nova tentativa', async () => {
    const { client, transport } = fakeClient()
    transport.reply(retEnvEvento('128', 'Lote de Evento Processado', retEvento(KEY_PE, '210210', '135', 'Evento registrado e vinculado a NF-e', '891260000000001')))

    const result = await client.nfe.events.acknowledge(KEY_PE)

    const [req] = transport.requests
    expect(req!.url).toBe('https://www.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx')
    expect(req!.retries).toBe(0)
    expect(req!.headers!['Content-Type']).toContain('NFeRecepcaoEvento4/nfeRecepcaoEvento')
    expect(req!.body).toMatch(new RegExp(`<envEvento versao="1.00" xmlns="${NFE_NS}"><idLote>\\d{1,15}</idLote><evento `))
    expect(req!.body).toContain(`<cOrgao>91</cOrgao><tpAmb>1</tpAmb><CNPJ>${CNPJ_DEST}</CNPJ><chNFe>${KEY_PE}</chNFe><dhEvento>2026-12-17T10:00:00-03:00</dhEvento><tpEvento>210210</tpEvento>`)
    expect(req!.body).toContain('<descEvento>Ciencia da Operacao</descEvento>')
    expect(result).toEqual({
      accessKey: KEY_PE,
      type: 'awareness',
      sequence: 1,
      status: { code: '135', reason: 'Evento registrado e vinculado a NF-e' },
      registered: true,
      duplicate: false,
      protocol: '891260000000001',
      registeredAt: '2026-12-17T10:00:01-03:00',
    })
  })

  it('divide em lotes de 20 e devolve na ordem pedida', async () => {
    const { client, transport } = fakeClient()
    const keys = Array.from({ length: 45 }, (_, i) => makeKey(`262612${CNPJ_DEST}55001${String(i + 1).padStart(9, '0')}100000001`))
    // Responde cada lote com 135 para todos os eventos que vieram nele
    for (let lot = 0; lot < 3; lot++) {
      transport.replyWith((req) => {
        const sent = [...req.body!.matchAll(/<chNFe>(\d{44})<\/chNFe>/g)].map((m) => m[1]!)
        return { statusCode: 200, headers: {}, body: retEnvEvento('128', 'Lote processado', sent.reverse().map((k) => retEvento(k, '210200', '135', 'ok')).join('')) }
      })
    }
    const results = await client.nfe.events.send(keys.map((accessKey) => ({ accessKey, type: 'confirmation' as const })))

    expect(transport.requests.map((r) => (r.body!.match(/<evento /g) ?? []).length)).toEqual([20, 20, 5])
    expect(results.map((r) => r.accessKey)).toEqual(keys)
    expect(results.every((r) => r.registered)).toBe(true)
    // idLote diferente em cada envio
    const ids = transport.requests.map((r) => r.body!.match(/<idLote>(\d+)<\/idLote>/)![1])
    expect(new Set(ids).size).toBe(3)
  })

  it('573 (duplicidade) é marcado como duplicado; lote rejeitado passa o status para todos', async () => {
    const { client, transport } = fakeClient()
    transport
      .reply(retEnvEvento('128', 'Lote processado', retEvento(KEY_PE, '210220', '573', 'Rejeicao: Duplicidade de evento')))
      .reply(retEnvEvento('215', 'Rejeicao: Falha no schema XML'))

    const [dup] = await client.nfe.events.send([{ accessKey: KEY_PE, type: 'unrecognized' }])
    expect(dup).toMatchObject({ duplicate: true, registered: false })

    const rejected = await client.nfe.events.send([{ accessKey: KEY_PE, type: 'confirmation' }, { accessKey: KEY_SP, type: 'confirmation' }])
    expect(rejected.map((r) => r.status.code)).toEqual(['215', '215'])
  })

  it('operação não realizada exige justificativa e a envia escapada', async () => {
    const { client, transport } = fakeClient()
    await expect(client.nfe.events.notPerformed(KEY_PE, 'curta')).rejects.toThrow(ValidationError)

    transport.reply(retEnvEvento('128', 'Lote processado', retEvento(KEY_PE, '210240', '135', 'ok')))
    await client.nfe.events.notPerformed(KEY_PE, 'Mercadoria recusada <avariada> & devolvida')
    expect(transport.requests[0]!.body).toContain('<xJust>Mercadoria recusada &lt;avariada&gt; &amp; devolvida</xJust>')
    expect(transport.requests[0]!.body).toContain('<tpEvento>210240</tpEvento>')
  })

  it('recusa NFC-e, chave inválida e sequência fora da faixa sem chamar a SEFAZ', async () => {
    const { client, transport } = fakeClient()
    await expect(client.nfe.events.confirm(KEY_NFCE)).rejects.toThrow(/modelo 55/)
    await expect(client.nfe.events.confirm('1'.repeat(44))).rejects.toThrow(ValidationError)
    await expect(client.nfe.events.send([{ accessKey: KEY_PE, type: 'awareness', sequence: 21 }])).rejects.toThrow(ValidationError)
    expect(transport.requests).toHaveLength(0)
  })

  it('aceita outro autor (ex.: filial)', async () => {
    const { client, transport } = fakeClient()
    transport.reply(retEnvEvento('128', 'Lote processado', retEvento(KEY_PE, '210210', '135', 'ok')))
    await client.nfe.events.acknowledge(KEY_PE, { author: { cnpj: '11222333000262' } })
    expect(transport.requests[0]!.body).toContain('<CNPJ>11222333000262</CNPJ>')
  })
})
