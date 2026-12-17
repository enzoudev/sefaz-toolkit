import { resolveNfeUrl } from '../catalog/endpoints.js'
import { UF_CODES, type Uf } from '../catalog/states.js'
import { normalizeParty, onlyDocumentChars, parseAccessKey, type Party } from '../core/documents.js'
import { UnsupportedServiceError, ValidationError } from '../core/errors.js'
import { callSoap, type SoapOperation } from '../core/soap.js'
import { asArray, childText, el, text, type XmlNode } from '../core/xml.js'
import { tpAmb, type SefazStatus, type ServiceContext } from './context.js'

// Consultas da NF-e nas SEFAZ estaduais: status do serviço, situação de uma NF-e e cadastro de contribuinte.

const NFE_NS = 'http://www.portalfiscal.inf.br/nfe'
const wsdl = (service: string) => `http://www.portalfiscal.inf.br/nfe/wsdl/${service}`

const STATUS_OP: SoapOperation = { namespace: wsdl('NFeStatusServico4'), operation: 'nfeStatusServicoNF', dataElement: 'nfeDadosMsg' }
const PROTOCOL_OP: SoapOperation = { namespace: wsdl('NFeConsultaProtocolo4'), operation: 'nfeConsultaNF', dataElement: 'nfeDadosMsg' }
const REGISTRY_OP: SoapOperation = { namespace: wsdl('CadConsultaCadastro4'), operation: 'consultaCadastro', dataElement: 'nfeDadosMsg' }

const statusOf = (node: unknown): SefazStatus => ({ code: childText(node, 'cStat') ?? '', reason: childText(node, 'xMotivo') ?? '' })

// ---------- Status do serviço ----------

export interface ServiceStatusResult {
  status: SefazStatus
  online: boolean // cStat 107
  uf: Uf
  receivedAt?: string
  averageResponseSeconds?: number // tMed: o manual define em segundos
  expectedReturnAt?: string // dhRetorno: previsão de volta, quando paralisado
  observation?: string
}

// ---------- Situação da NF-e ----------

export type NfeSituation = 'authorized' | 'cancelled' | 'denied' | 'not-found' | 'other'

export interface NfeProtocolEvent {
  type: string // tpEvento, ex.: 110111 cancelamento, 110110 carta de correção, 210210 ciência
  description?: string
  sequence?: string
  status: SefazStatus
  protocol?: string
  registeredAt?: string
}

export interface NfeProtocolResult {
  status: SefazStatus
  situation: NfeSituation
  accessKey: string
  authorization?: { protocol?: string; receivedAt?: string; status: SefazStatus; digest?: string }
  events: NfeProtocolEvent[]
}

const SITUATIONS: Record<string, NfeSituation> = {
  '100': 'authorized',
  '150': 'authorized',
  '101': 'cancelled',
  '151': 'cancelled',
  '155': 'cancelled',
  '110': 'denied',
  '301': 'denied',
  '302': 'denied',
  '303': 'denied',
  '217': 'not-found',
}

// ---------- Cadastro de contribuinte ----------

export interface TaxpayerAddress {
  street?: string
  number?: string
  complement?: string
  district?: string
  cityCode?: string
  city?: string
  zipCode?: string
}

export interface TaxpayerEntry {
  stateRegistration?: string // IE
  cnpj?: string
  cpf?: string
  uf?: string
  active: boolean // cSit = 1 (habilitado)
  name?: string
  tradeName?: string
  taxRegime?: string // xRegApur
  cnae?: string
  startedAt?: string
  lastStatusChangeAt?: string
  closedAt?: string
  // Credenciamento para emitir NF-e/CT-e, conforme tabela do manual (0 não credenciado, 1 credenciado...)
  nfeAccreditation?: string
  cteAccreditation?: string
  address?: TaxpayerAddress
}

export interface TaxpayerLookupResult {
  status: SefazStatus
  entries: TaxpayerEntry[]
}

export type TaxpayerQuery = Party | { stateRegistration: string }

export function createQueries(ctx: ServiceContext) {
  return {
    async serviceStatus(options: { uf?: Uf } = {}): Promise<ServiceStatusResult> {
      const uf = options.uf ?? ctx.uf
      const payload = el(
        'consStatServ',
        { versao: '4.00', xmlns: NFE_NS },
        el('tpAmb', {}, tpAmb(ctx.environment)),
        el('cUF', {}, UF_CODES[uf]),
        el('xServ', {}, 'STATUS'),
      )
      const ret = await callSoap(ctx.transport, resolveNfeUrl('status', uf, ctx.environment, ctx.endpoints), STATUS_OP, payload, 'retConsStatServ')
      const status = statusOf(ret)
      const tMed = childText(ret, 'tMed')
      return {
        status,
        online: status.code === '107',
        uf,
        receivedAt: childText(ret, 'dhRecbto'),
        averageResponseSeconds: tMed === undefined ? undefined : Number(tMed),
        expectedReturnAt: childText(ret, 'dhRetorno'),
        observation: childText(ret, 'xObs'),
      }
    },

    // A UF vem da própria chave. Só NF-e modelo 55: a NFC-e usa outros endereços.
    async nfeProtocol(accessKey: string): Promise<NfeProtocolResult> {
      const parts = parseAccessKey(accessKey)
      if (parts.model !== '55') throw new UnsupportedServiceError(`Consulta de situação disponível só para o modelo 55 (chave modelo ${parts.model})`)
      const payload = el(
        'consSitNFe',
        { versao: '4.00', xmlns: NFE_NS },
        el('tpAmb', {}, tpAmb(ctx.environment)),
        el('xServ', {}, 'CONSULTAR'),
        el('chNFe', {}, accessKey),
      )
      const url = resolveNfeUrl('protocol', parts.uf, ctx.environment, ctx.endpoints)
      const ret = await callSoap(ctx.transport, url, PROTOCOL_OP, payload, 'retConsSitNFe')
      return readProtocol(ret, accessKey)
    },

    // Consulta por CNPJ, CPF ou inscrição estadual. A UF padrão é a do cliente.
    async taxpayer(query: TaxpayerQuery, options: { uf?: Uf } = {}): Promise<TaxpayerLookupResult> {
      const uf = options.uf ?? ctx.uf
      let filter: string
      if ('stateRegistration' in query) {
        const ie = onlyDocumentChars(query.stateRegistration)
        if (!ie) throw new ValidationError('Inscrição estadual vazia')
        filter = el('IE', {}, text(ie))
      } else {
        const { tag, value } = normalizeParty(query)
        filter = el(tag, {}, value)
      }
      const payload = el(
        'ConsCad',
        { versao: '2.00', xmlns: NFE_NS },
        el('infCons', {}, el('xServ', {}, 'CONS-CAD'), el('UF', {}, uf), filter),
      )
      const url = resolveNfeUrl('registry', uf, ctx.environment, ctx.endpoints)
      const ret = await callSoap(ctx.transport, url, REGISTRY_OP, payload, 'retConsCad')
      return readTaxpayer(ret)
    },
  }
}

export function readProtocol(ret: XmlNode, accessKey: string): NfeProtocolResult {
  const status = statusOf(ret)
  const prot = (ret['protNFe'] as XmlNode | undefined)?.['infProt'] as XmlNode | undefined
  const events = asArray(ret['procEventoNFe'] as XmlNode[] | XmlNode | undefined).map((proc): NfeProtocolEvent => {
    const info = (proc['evento'] as XmlNode | undefined)?.['infEvento'] as XmlNode | undefined
    // retEvento é sempre lido como lista (no lote de eventos ele se repete); aqui há um só
    const answer = asArray(proc['retEvento'] as XmlNode[] | XmlNode | undefined)[0]?.['infEvento'] as XmlNode | undefined
    return {
      type: childText(info, 'tpEvento') ?? childText(answer, 'tpEvento') ?? '',
      description: childText((info?.['detEvento'] as XmlNode | undefined) ?? {}, 'descEvento') ?? childText(answer, 'xEvento'),
      sequence: childText(info, 'nSeqEvento'),
      status: statusOf(answer),
      protocol: childText(answer, 'nProt'),
      registeredAt: childText(answer, 'dhRegEvento'),
    }
  })
  return {
    status,
    situation: SITUATIONS[status.code] ?? 'other',
    accessKey: childText(ret, 'chNFe') ?? accessKey,
    ...(prot && {
      authorization: {
        protocol: childText(prot, 'nProt'),
        receivedAt: childText(prot, 'dhRecbto'),
        status: statusOf(prot),
        digest: childText(prot, 'digVal'),
      },
    }),
    events,
  }
}

export function readTaxpayer(ret: XmlNode): TaxpayerLookupResult {
  const info = (ret['infCons'] ?? ret) as XmlNode
  const entries = asArray(info['infCad'] as XmlNode[] | XmlNode | undefined).map((cad): TaxpayerEntry => {
    const addr = cad['ender'] as XmlNode | undefined
    return {
      stateRegistration: childText(cad, 'IE'),
      cnpj: childText(cad, 'CNPJ'),
      cpf: childText(cad, 'CPF'),
      uf: childText(cad, 'UF'),
      active: childText(cad, 'cSit') === '1',
      name: childText(cad, 'xNome'),
      tradeName: childText(cad, 'xFant'),
      taxRegime: childText(cad, 'xRegApur'),
      cnae: childText(cad, 'CNAE'),
      startedAt: childText(cad, 'dIniAtiv'),
      lastStatusChangeAt: childText(cad, 'dUltSit'),
      closedAt: childText(cad, 'dBaixa'),
      nfeAccreditation: childText(cad, 'indCredNFe'),
      cteAccreditation: childText(cad, 'indCredCTe'),
      ...(addr && {
        address: {
          street: childText(addr, 'xLgr'),
          number: childText(addr, 'nro'),
          complement: childText(addr, 'xCpl'),
          district: childText(addr, 'xBairro'),
          cityCode: childText(addr, 'cMun'),
          city: childText(addr, 'xMun'),
          zipCode: childText(addr, 'CEP'),
        },
      }),
    }
  })
  return { status: statusOf(info), entries }
}

export type Queries = ReturnType<typeof createQueries>
