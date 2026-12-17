import { gunzipSync } from 'node:zlib'
import { resolveNationalUrl } from '../catalog/endpoints.js'
import { UF_CODES } from '../catalog/states.js'
import { isValidAccessKey, normalizeParty, type Party } from '../core/documents.js'
import { ResponseFormatError, ValidationError } from '../core/errors.js'
import { callSoap, type SoapOperation } from '../core/soap.js'
import { asArray, childText, el, findNode, parseXml, textOf, type XmlNode } from '../core/xml.js'
import { tpAmb, type SefazStatus, type ServiceContext } from './context.js'

// Distribuição DF-e do Ambiente Nacional, para NF-e (NT 2014.002) e CT-e (NT 2015.002).
// Os dois serviços têm o mesmo leiaute (distDFeInt); mudam versão, namespace e a consulta por chave,
// que só existe na NF-e.

export type DocumentKind = 'summary' | 'document' | 'event-summary' | 'event' | 'unknown'

export interface DistributedDocument {
  nsu: string
  // Nome do schema informado pela SEFAZ, ex.: resNFe_v1.01.xsd, procNFe_v4.00.xsd
  schema: string
  kind: DocumentKind
  // Chave de acesso do documento (ou do documento ao qual o evento se refere)
  accessKey?: string
  xml: string
}

export interface DistributionResult {
  status: SefazStatus
  respondedAt?: string
  lastNsu: string // ultNSU devolvido: continue a partir dele
  maxNsu: string // maior NSU existente para o interessado
  documents: DistributedDocument[]
  // Não há mais nada a buscar agora (137, ou ultNSU = maxNSU)
  caughtUp: boolean
  // 656: a SEFAZ considerou o uso indevido e bloqueou temporariamente o interessado
  blocked: boolean
  // Quando a próxima consulta sequencial pode ser feita, pela regra da NT (1 hora depois de esgotar a fila)
  nextAllowedAt?: Date
}

export interface DistributionFlavor {
  label: 'NF-e' | 'CT-e'
  version: string
  namespace: string
  soap: SoapOperation
  service: 'nfeDistribution' | 'cteDistribution'
  keyQueryTag?: { group: string; field: string }
}

export const NFE_FLAVOR: DistributionFlavor = {
  label: 'NF-e',
  version: '1.01',
  namespace: 'http://www.portalfiscal.inf.br/nfe',
  soap: {
    namespace: 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeDistribuicaoDFe',
    operation: 'nfeDistDFeInteresse',
    dataElement: 'nfeDadosMsg',
    wrapInOperation: true,
  },
  service: 'nfeDistribution',
  keyQueryTag: { group: 'consChNFe', field: 'chNFe' },
}

export const CTE_FLAVOR: DistributionFlavor = {
  label: 'CT-e',
  version: '1.00',
  namespace: 'http://www.portalfiscal.inf.br/cte',
  soap: {
    namespace: 'http://www.portalfiscal.inf.br/cte/wsdl/CTeDistribuicaoDFe',
    operation: 'cteDistDFeInteresse',
    dataElement: 'cteDadosMsg',
    wrapInOperation: true,
  },
  service: 'cteDistribution',
}

const ONE_HOUR = 60 * 60 * 1000

export type NsuInput = string | number | bigint

// NSU tem até 15 dígitos; a SEFAZ espera o campo completo, com zeros à esquerda
export function formatNsu(nsu: NsuInput): string {
  const digits = String(nsu)
  if (!/^\d{1,15}$/.test(digits)) throw new ValidationError(`NSU inválido: ${digits}`)
  return digits.padStart(15, '0')
}

type Query =
  | { mode: 'sequence'; nsu: string }
  | { mode: 'single'; nsu: string }
  | { mode: 'key'; key: string }

export function buildDistributionRequest(
  flavor: DistributionFlavor,
  ctx: Pick<ServiceContext, 'environment' | 'uf'>,
  party: Party,
  query: Query,
): string {
  const { tag, value } = normalizeParty(party)
  let group: string
  if (query.mode === 'sequence') group = el('distNSU', {}, el('ultNSU', {}, query.nsu))
  else if (query.mode === 'single') group = el('consNSU', {}, el('NSU', {}, query.nsu))
  else group = el(flavor.keyQueryTag!.group, {}, el(flavor.keyQueryTag!.field, {}, query.key))

  return el(
    'distDFeInt',
    { versao: flavor.version, xmlns: flavor.namespace },
    el('tpAmb', {}, tpAmb(ctx.environment)),
    el('cUFAutor', {}, UF_CODES[ctx.uf]),
    el(tag, {}, value),
    group,
  )
}

export function readDistributionResponse(ret: XmlNode, query: Query, now: Date): DistributionResult {
  const status = { code: childText(ret, 'cStat') ?? '', reason: childText(ret, 'xMotivo') ?? '' }
  const lastNsu = childText(ret, 'ultNSU') ?? ''
  const maxNsu = childText(ret, 'maxNSU') ?? ''
  const lot = ret['loteDistDFeInt'] as XmlNode | undefined
  const documents = asArray(lot?.['docZip'] as XmlNode[] | XmlNode | undefined).map(readDocZip)

  const exhausted = status.code === '137' || (status.code === '138' && lastNsu !== '' && lastNsu === maxNsu)
  const caughtUp = query.mode === 'sequence' && exhausted
  return {
    status,
    respondedAt: childText(ret, 'dhResp'),
    lastNsu,
    maxNsu,
    documents,
    caughtUp,
    blocked: status.code === '656',
    ...(caughtUp && { nextAllowedAt: new Date(now.getTime() + ONE_HOUR) }),
  }
}

// Cada docZip é o XML compactado em gzip e codificado em base64
function readDocZip(node: XmlNode): DistributedDocument {
  const nsu = String(node['@NSU'] ?? '')
  const schema = String(node['@schema'] ?? '')
  const base64 = textOf(node) ?? ''
  let xml: string
  try {
    xml = gunzipSync(Buffer.from(base64, 'base64')).toString('utf8')
  } catch {
    throw new ResponseFormatError(`docZip do NSU ${nsu} não pôde ser descompactado`, base64.slice(0, 200))
  }
  return { nsu, schema, kind: kindOf(schema), accessKey: accessKeyOf(xml), xml }
}

function kindOf(schema: string): DocumentKind {
  if (schema.startsWith('resEvento')) return 'event-summary'
  if (schema.startsWith('procEvento')) return 'event'
  if (schema.startsWith('res')) return 'summary'
  if (schema.startsWith('proc')) return 'document'
  return 'unknown'
}

// Procura a chave no protocolo ou no evento antes de olhar o documento inteiro:
// dentro de um CT-e aparecem chaves de outros documentos (documentos anteriores, complementados...).
function accessKeyOf(xml: string): string | undefined {
  let doc: XmlNode
  try {
    doc = parseXml(xml)
  } catch {
    return undefined
  }
  const holder = findNode(doc, 'infProt') ?? findNode(doc, 'infEvento') ?? doc
  const key = textOf(findNode(holder, 'chNFe')) ?? textOf(findNode(holder, 'chCTe'))
  return key && isValidAccessKey(key) ? key : undefined
}

export interface SequenceOptions {
  // Último NSU que você já tem (0 para começar do mais antigo disponível)
  lastNsu: NsuInput
}

function createBase(flavor: DistributionFlavor, ctx: ServiceContext) {
  const send = async (party: Party, query: Query) => {
    const url = resolveNationalUrl(flavor.service, ctx.environment, ctx.endpoints)
    const payload = buildDistributionRequest(flavor, ctx, party, query)
    const ret = await callSoap(ctx.transport, url, flavor.soap, payload, 'retDistDFeInt')
    return readDistributionResponse(ret, query, ctx.now())
  }

  const api = {
    // Lote de até 50 documentos com NSU maior que lastNsu
    async byNsu(party: Party, options: SequenceOptions): Promise<DistributionResult> {
      return send(party, { mode: 'sequence', nsu: formatNsu(options.lastNsu) })
    },

    // Um NSU específico, para preencher uma lacuna
    async bySpecificNsu(party: Party, nsu: NsuInput): Promise<DistributionResult> {
      return send(party, { mode: 'single', nsu: formatNsu(nsu) })
    },

    // Percorre a fila desde lastNsu até alcançar o maxNSU, um lote por vez.
    // Pare quando quiser: o NSU para salvar é o lastNsu de cada lote recebido.
    async *sync(party: Party, options: SequenceOptions): AsyncGenerator<DistributionResult> {
      let nsu = formatNsu(options.lastNsu)
      for (;;) {
        const result = await send(party, { mode: 'sequence', nsu })
        yield result
        if (result.status.code !== '138' || result.caughtUp) return
        // Proteção contra laço: se o NSU não andou, a próxima chamada repetiria a mesma
        if (!result.lastNsu || result.lastNsu === nsu) return
        nsu = result.lastNsu
      }
    },
  }
  return { api, send }
}

export function createNfeDistribution(ctx: ServiceContext) {
  const { api, send } = createBase(NFE_FLAVOR, ctx)
  return {
    ...api,
    // Consulta por chave de acesso (só existe na NF-e)
    async byAccessKey(party: Party, accessKey: string): Promise<DistributionResult> {
      if (!isValidAccessKey(accessKey)) throw new ValidationError(`Chave de acesso inválida: ${accessKey}`)
      return send(party, { mode: 'key', key: accessKey })
    },
  }
}

export function createCteDistribution(ctx: ServiceContext) {
  return createBase(CTE_FLAVOR, ctx).api
}

export type NfeDistribution = ReturnType<typeof createNfeDistribution>
export type CteDistribution = ReturnType<typeof createCteDistribution>
