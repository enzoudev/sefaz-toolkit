import { resolveNationalUrl } from '../catalog/endpoints.js'
import { AMBIENTE_NACIONAL } from '../catalog/states.js'
import { isValidAccessKey, normalizeParty, type Party } from '../core/documents.js'
import { ValidationError } from '../core/errors.js'
import { signXml } from '../core/signer.js'
import { callSoap, type SoapOperation } from '../core/soap.js'
import { asArray, childText, el, text, type XmlNode } from '../core/xml.js'
import { tpAmb, type SefazStatus, type ServiceContext } from './context.js'

// Manifestação do destinatário da NF-e: quatro eventos registrados no Ambiente Nacional (cOrgao 91).
// Leiaute de eventos versão 1.00, enviados em lotes (envEvento) de no máximo 20 eventos.

export type RecipientEventType = 'confirmation' | 'awareness' | 'unrecognized' | 'not-performed'

const EVENTS: Record<RecipientEventType, { code: string; description: string }> = {
  confirmation: { code: '210200', description: 'Confirmacao da Operacao' },
  awareness: { code: '210210', description: 'Ciencia da Operacao' },
  unrecognized: { code: '210220', description: 'Desconhecimento da Operacao' },
  'not-performed': { code: '210240', description: 'Operacao nao Realizada' },
}

export const MAX_EVENTS_PER_BATCH = 20

export interface RecipientEvent {
  accessKey: string
  type: RecipientEventType
  // Obrigatória em 'not-performed': de 15 a 255 caracteres
  justification?: string
  // Número sequencial do evento do mesmo tipo para a mesma nota (padrão 1)
  sequence?: number
}

export interface RecipientEventResult {
  accessKey: string
  type: RecipientEventType
  sequence: number
  status: SefazStatus
  // 135 (registrado e vinculado à NF-e) ou 136 (registrado, NF-e ainda não está na base)
  registered: boolean
  // 573: o mesmo evento já estava registrado. Na prática, o efeito desejado já existe.
  duplicate: boolean
  protocol?: string
  registeredAt?: string
}

export interface SendEventsOptions {
  // Quem manifesta. Padrão: o CNPJ/CPF do certificado.
  author?: Party
}

const SOAP: SoapOperation = {
  namespace: 'http://www.portalfiscal.inf.br/nfe/wsdl/NFeRecepcaoEvento4',
  operation: 'nfeRecepcaoEvento',
  dataElement: 'nfeDadosMsg',
}

const NFE_NS = 'http://www.portalfiscal.inf.br/nfe'

// Data e hora no fuso de Brasília (UTC-3, sem horário de verão desde 2019), formato AAAA-MM-DDThh:mm:ss-03:00
export function brasiliaDateTime(date: Date): string {
  const shifted = new Date(date.getTime() - 3 * 60 * 60 * 1000)
  return `${shifted.toISOString().slice(0, 19)}-03:00`
}

function validate(event: RecipientEvent) {
  if (!isValidAccessKey(event.accessKey)) throw new ValidationError(`Chave de acesso inválida: ${event.accessKey}`)
  if (event.accessKey.slice(20, 22) !== '55') {
    throw new ValidationError(`Manifestação do destinatário só existe para NF-e modelo 55: ${event.accessKey}`)
  }
  if (!(event.type in EVENTS)) throw new ValidationError(`Tipo de evento desconhecido: ${String(event.type)}`)
  const sequence = event.sequence ?? 1
  if (!Number.isInteger(sequence) || sequence < 1 || sequence > 20) {
    throw new ValidationError(`Sequência do evento fora da faixa 1-20: ${sequence}`)
  }
  if (event.type === 'not-performed') {
    const length = event.justification?.trim().length ?? 0
    if (length < 15 || length > 255) {
      throw new ValidationError('Operação não realizada exige justificativa de 15 a 255 caracteres')
    }
  }
}

// Monta e assina um <evento>. O namespace vai no próprio evento para que a assinatura
// (calculada sobre o infEvento) seja a mesma dentro do lote.
export function buildSignedEvent(
  event: RecipientEvent,
  author: { tag: 'CNPJ' | 'CPF'; value: string },
  ctx: Pick<ServiceContext, 'environment' | 'certificate'>,
  issuedAt: Date,
): string {
  const { code, description } = EVENTS[event.type]
  const sequence = event.sequence ?? 1
  const id = `ID${code}${event.accessKey}${String(sequence).padStart(2, '0')}`

  const detail = el(
    'detEvento',
    { versao: '1.00' },
    el('descEvento', {}, description),
    event.type === 'not-performed' && el('xJust', {}, text(event.justification!.trim())),
  )
  const xml = el(
    'evento',
    { versao: '1.00', xmlns: NFE_NS },
    el(
      'infEvento',
      { Id: id },
      el('cOrgao', {}, AMBIENTE_NACIONAL),
      el('tpAmb', {}, tpAmb(ctx.environment)),
      el(author.tag, {}, author.value),
      el('chNFe', {}, event.accessKey),
      el('dhEvento', {}, brasiliaDateTime(issuedAt)),
      el('tpEvento', {}, code),
      el('nSeqEvento', {}, sequence),
      el('verEvento', {}, '1.00'),
      detail,
    ),
  )
  return signXml(xml, 'infEvento', ctx.certificate)
}

function authorOf(ctx: ServiceContext, options: SendEventsOptions) {
  if (options.author) return normalizeParty(options.author)
  const { cnpj, cpf } = ctx.certificate
  if (cnpj) return normalizeParty({ cnpj })
  if (cpf) return normalizeParty({ cpf })
  throw new ValidationError('O certificado não informa CNPJ nem CPF; passe o autor em options.author')
}

export function createRecipientEvents(ctx: ServiceContext) {
  let lastBatchId = 0n

  // idLote: até 15 dígitos, crescente dentro do processo
  const nextBatchId = () => {
    const candidate = BigInt(ctx.now().getTime())
    lastBatchId = candidate > lastBatchId ? candidate : lastBatchId + 1n
    return lastBatchId.toString().slice(-15)
  }

  const sendBatch = async (events: RecipientEvent[], author: ReturnType<typeof authorOf>) => {
    const now = ctx.now()
    const payload = el(
      'envEvento',
      { versao: '1.00', xmlns: NFE_NS },
      el('idLote', {}, nextBatchId()),
      ...events.map((e) => buildSignedEvent(e, author, ctx, now)),
    )
    const url = resolveNationalUrl('nfeEvents', ctx.environment, ctx.endpoints)
    // Sem nova tentativa automática: um reenvio às cegas pode registrar o evento duas vezes
    const ret = await callSoap(ctx.transport, url, SOAP, payload, 'retEnvEvento', { retries: 0 })
    return readEventBatch(ret, events)
  }

  // Envia os eventos, dividindo em lotes de 20. O resultado segue a ordem da lista recebida.
  const send = async (events: RecipientEvent[], options: SendEventsOptions = {}): Promise<RecipientEventResult[]> => {
    events.forEach(validate)
    const author = authorOf(ctx, options)
    const results: RecipientEventResult[] = []
    for (let i = 0; i < events.length; i += MAX_EVENTS_PER_BATCH) {
      results.push(...(await sendBatch(events.slice(i, i + MAX_EVENTS_PER_BATCH), author)))
    }
    return results
  }

  const single = async (event: RecipientEvent, options?: SendEventsOptions) => (await send([event], options))[0]!

  return {
    send,
    // Atalhos para um evento só
    confirm: (accessKey: string, options?: SendEventsOptions) => single({ accessKey, type: 'confirmation' }, options),
    acknowledge: (accessKey: string, options?: SendEventsOptions) => single({ accessKey, type: 'awareness' }, options),
    reject: (accessKey: string, options?: SendEventsOptions) => single({ accessKey, type: 'unrecognized' }, options),
    notPerformed: (accessKey: string, justification: string, options?: SendEventsOptions) =>
      single({ accessKey, type: 'not-performed', justification }, options),
  }
}

export function readEventBatch(ret: XmlNode, events: RecipientEvent[]): RecipientEventResult[] {
  const batchStatus = { code: childText(ret, 'cStat') ?? '', reason: childText(ret, 'xMotivo') ?? '' }
  const answers = asArray(ret['retEvento'] as XmlNode[] | XmlNode | undefined).map((r) => (r['infEvento'] ?? r) as XmlNode)

  return events.map((event) => {
    const code = EVENTS[event.type].code
    const sequence = event.sequence ?? 1
    const answer = answers.find(
      (a) =>
        childText(a, 'chNFe') === event.accessKey &&
        childText(a, 'tpEvento') === code &&
        Number(childText(a, 'nSeqEvento') ?? sequence) === sequence,
    )
    // Lote rejeitado por inteiro (ex.: schema ou certificado): todos ficam com o status do lote
    const status = answer
      ? { code: childText(answer, 'cStat') ?? '', reason: childText(answer, 'xMotivo') ?? '' }
      : batchStatus
    return {
      accessKey: event.accessKey,
      type: event.type,
      sequence,
      status,
      registered: status.code === '135' || status.code === '136',
      duplicate: status.code === '573',
      protocol: answer ? childText(answer, 'nProt') : undefined,
      registeredAt: answer ? childText(answer, 'dhRegEvento') : undefined,
    }
  })
}

export type RecipientEvents = ReturnType<typeof createRecipientEvents>
