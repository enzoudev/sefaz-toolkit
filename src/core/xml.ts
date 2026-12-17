import { XMLParser } from 'fast-xml-parser'

// ---------- Montagem ----------
// Os XMLs enviados à SEFAZ são montados como texto, de forma explícita: a ordem das tags
// é definida pelo schema e a assinatura digital depende do texto exato, sem espaços extras.

const ESCAPES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }

export function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ESCAPES[c]!)
}

type Attributes = Record<string, string | number | undefined>
type Child = string | number | undefined | null | false

// el('tpAmb', {}, 1) => <tpAmb>1</tpAmb>
// Filhos do tipo string são tratados como XML já montado (para permitir aninhar el()).
// Para texto livre vindo do usuário, use text(): ele escapa o conteúdo.
export function el(name: string, attributes: Attributes = {}, ...children: Child[]): string {
  const attrs = Object.entries(attributes)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => ` ${k}="${escapeXml(String(v))}"`)
    .join('')
  const content = children.filter((c) => c !== undefined && c !== null && c !== false).join('')
  return `<${name}${attrs}>${content}</${name}>`
}

export function text(value: string | number): string {
  return escapeXml(String(value))
}

// ---------- Leitura ----------

// Tags que podem se repetir e por isso sempre viram lista, mesmo quando vem uma só.
const ALWAYS_ARRAY = new Set(['docZip', 'retEvento', 'infCad', 'procEventoNFe', 'procEventoCTe'])

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: '@',
  removeNSPrefix: true, // soap:Envelope, env:Body etc. viram Envelope e Body
  parseTagValue: false, // tudo como texto: NSU e chave têm zeros à esquerda que não podem sumir
  parseAttributeValue: false,
  trimValues: true,
  isArray: (name) => ALWAYS_ARRAY.has(name),
})

export type XmlNode = Record<string, unknown>

export function parseXml(xml: string): XmlNode {
  return parser.parse(xml) as XmlNode
}

// Busca em profundidade a primeira ocorrência de uma tag. Útil porque cada autorizador
// embrulha o resultado em camadas diferentes de SOAP (Result, Response, etc.).
export function findNode(node: unknown, name: string): unknown {
  if (node === null || typeof node !== 'object') return undefined
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = findNode(item, name)
      if (found !== undefined) return found
    }
    return undefined
  }
  const obj = node as XmlNode
  if (name in obj) return obj[name]
  for (const value of Object.values(obj)) {
    const found = findNode(value, name)
    if (found !== undefined) return found
  }
  return undefined
}

// Texto de uma tag simples. Tags com atributo viram objeto { '#text': ..., '@attr': ... }.
export function textOf(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (typeof value === 'object' && '#text' in (value as XmlNode)) return textOf((value as XmlNode)['#text'])
  return undefined
}

export function childText(node: unknown, name: string): string | undefined {
  if (node === null || typeof node !== 'object') return undefined
  return textOf((node as XmlNode)[name])
}

export function asArray<T>(value: T | T[] | undefined): T[] {
  if (value === undefined) return []
  return Array.isArray(value) ? value : [value]
}
