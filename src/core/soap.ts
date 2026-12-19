import { ResponseFormatError, SoapFaultError } from './errors.js'
import { httpError, type Transport } from './transport.js'
import { childText, findNode, parseXml, textOf, type XmlNode } from './xml.js'

// Descrição de uma operação SOAP, tirada do WSDL público de cada serviço
export interface SoapOperation {
  // Namespace do WSDL, ex.: http://www.portalfiscal.inf.br/nfe/wsdl/NFeStatusServico4
  namespace: string
  // Nome da operação; a SOAPAction é namespace + "/" + operação
  operation: string
  // Elemento que carrega o XML de negócio (nfeDadosMsg / cteDadosMsg)
  dataElement: string
  // Alguns serviços (distribuição DF-e) embrulham o dado num elemento com o nome da operação
  wrapInOperation?: boolean
}

const SOAP12 = 'http://www.w3.org/2003/05/soap-envelope'

export function buildEnvelope(op: SoapOperation, payload: string): string {
  const data = op.wrapInOperation
    ? `<${op.operation} xmlns="${op.namespace}"><${op.dataElement}>${payload}</${op.dataElement}></${op.operation}>`
    : `<${op.dataElement} xmlns="${op.namespace}">${payload}</${op.dataElement}>`
  return `<?xml version="1.0" encoding="utf-8"?><soap12:Envelope xmlns:soap12="${SOAP12}"><soap12:Body>${data}</soap12:Body></soap12:Envelope>`
}

// Envia a operação e devolve o nó de resposta pedido (ex.: 'retConsStatServ'), já lido.
export async function callSoap(
  transport: Transport,
  url: string,
  op: SoapOperation,
  payload: string,
  resultTag: string,
  options: { retries?: number } = {},
): Promise<XmlNode> {
  const response = await transport.send({
    method: 'POST',
    url,
    headers: {
      'Content-Type': `application/soap+xml; charset=utf-8; action="${op.namespace}/${op.operation}"`,
    },
    body: buildEnvelope(op, payload),
    ...(options.retries !== undefined && { retries: options.retries }),
  })

  const looksLikeXml = response.body.trimStart().startsWith('<')
  if (!looksLikeXml) {
    if (response.statusCode >= 400) throw httpError(url, response)
    throw new ResponseFormatError('A resposta não é XML', response.body.slice(0, 2000))
  }

  let doc: XmlNode
  try {
    doc = parseXml(response.body)
  } catch {
    throw new ResponseFormatError('XML de resposta inválido', response.body.slice(0, 2000))
  }

  const fault = findNode(doc, 'Fault')
  if (fault) {
    const reason = textOf(findNode(fault, 'Text')) ?? textOf(findNode(fault, 'faultstring')) ?? 'SOAP Fault'
    const code = textOf(findNode(findNode(fault, 'Code'), 'Value')) ?? childText(fault, 'faultcode')
    throw new SoapFaultError(`SOAP Fault: ${reason}`, { url, code, body: response.body.slice(0, 2000) })
  }

  let result = findNode(doc, resultTag)
  // Alguns servidores devolvem o XML de negócio escapado como texto dentro do Result
  if (result === undefined) {
    const embedded = Object.values(doc).flatMap((v) => collectStrings(v)).find((s) => s.includes(`<${resultTag}`))
    if (embedded) {
      try {
        result = findNode(parseXml(embedded), resultTag)
      } catch {
        throw new ResponseFormatError('XML embutido inválido na resposta SOAP', embedded.slice(0, 2000))
      }
    }
  }
  if (result === undefined || typeof result !== 'object') {
    if (response.statusCode >= 400) throw httpError(url, response)
    throw new ResponseFormatError(`Resposta sem o elemento ${resultTag}`, response.body.slice(0, 2000))
  }
  return result as XmlNode
}

function collectStrings(node: unknown): string[] {
  if (typeof node === 'string') return [node]
  if (node && typeof node === 'object') return Object.values(node).flatMap(collectStrings)
  return []
}
