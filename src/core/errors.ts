// Rejeições de negócio da SEFAZ (cStat) voltam no resultado, não viram exceção.

export class SefazToolkitError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options)
    this.name = new.target.name
  }
}

export class CertificateError extends SefazToolkitError {}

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

export class UnsupportedServiceError extends SefazToolkitError {}

export class ValidationError extends SefazToolkitError {}

// O servidor devolveu um SOAP Fault (erro de processamento antes da regra de negócio)
export class SoapFaultError extends SefazToolkitError {
  constructor(message: string, readonly details: { url: string; code?: string; body: string }) {
    super(message)
  }
}
