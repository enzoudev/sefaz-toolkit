// Erros da biblioteca. Rejeições de negócio da SEFAZ (cStat) NÃO viram exceção:
// elas voltam no resultado, porque quem chama precisa decidir o que fazer com cada código.
// Exceção fica para o que impede de obter uma resposta válida.

export class SefazToolkitError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = new.target.name
  }
}

// Falha ao abrir o .pfx ou ao extrair chave/certificado
export class CertificateError extends SefazToolkitError {}

// Falha de rede, timeout ou resposta HTTP fora da faixa 2xx
export class TransportError extends SefazToolkitError {
  constructor(
    message: string,
    readonly details: { url: string; statusCode?: number; body?: string; code?: string },
    options?: { cause?: unknown },
  ) {
    super(message, options)
  }
}

// A resposta chegou, mas não tem o formato esperado (ex.: HTML de erro no lugar do SOAP)
export class ResponseFormatError extends SefazToolkitError {
  constructor(message: string, readonly body: string) {
    super(message)
  }
}

// Não existe endereço conhecido para o serviço pedido nessa UF/ambiente
export class UnsupportedServiceError extends SefazToolkitError {}

// Parâmetro inválido informado por quem usa a biblioteca (chave com DV errado, CNPJ mal formado...)
export class ValidationError extends SefazToolkitError {}

// O servidor devolveu um SOAP Fault (erro de processamento antes da regra de negócio)
export class SoapFaultError extends SefazToolkitError {
  constructor(message: string, readonly details: { url: string; code?: string; body: string }) {
    super(message)
  }
}
