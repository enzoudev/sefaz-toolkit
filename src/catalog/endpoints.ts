import { UnsupportedServiceError } from '../core/errors.js'
import type { Uf } from './states.js'

// Endereços dos web services, conforme a "Relação de Serviços Web" publicada nos portais
// da NF-e (www.nfe.fazenda.gov.br e hom.nfe.fazenda.gov.br) e do CT-e, consultados em dez/2026.
// O sufixo "?wsdl" que aparece em alguns itens da lista foi removido: ele só serve para baixar o WSDL.
// Para trocar algum endereço sem esperar uma versão nova, use a opção `endpoints` do cliente.

export type Environment = 'production' | 'homologation'

export type NfeUfService = 'status' | 'protocol' | 'registry' | 'events'

export type Authorizer = 'AM' | 'BA' | 'GO' | 'MG' | 'MS' | 'MT' | 'PE' | 'PR' | 'RS' | 'SP' | 'SVAN' | 'SVRS'

type ServiceUrls = Partial<Record<NfeUfService, string>>

export const NFE_AUTHORIZERS: Record<Authorizer, Record<Environment, ServiceUrls>> = {
  AM: {
    production: {
      status: 'https://nfe.sefaz.am.gov.br/services2/services/NfeStatusServico4',
      protocol: 'https://nfe.sefaz.am.gov.br/services2/services/NfeConsulta4',
      registry: 'https://nfe.sefaz.am.gov.br/services2/services/CadConsultaCadastro4',
      events: 'https://nfe.sefaz.am.gov.br/services2/services/RecepcaoEvento4',
    },
    homologation: {
      status: 'https://homnfe.sefaz.am.gov.br/services2/services/NfeStatusServico4',
      protocol: 'https://homnfe.sefaz.am.gov.br/services2/services/NfeConsulta4',
      registry: 'https://homnfe.sefaz.am.gov.br/services2/services/CadConsultaCadastro4',
      events: 'https://homnfe.sefaz.am.gov.br/services2/services/RecepcaoEvento4',
    },
  },
  BA: {
    production: {
      status: 'https://nfe.sefaz.ba.gov.br/webservices/NFeStatusServico4/NFeStatusServico4.asmx',
      protocol: 'https://nfe.sefaz.ba.gov.br/webservices/NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx',
      registry: 'https://nfe.sefaz.ba.gov.br/webservices/CadConsultaCadastro4/CadConsultaCadastro4.asmx',
      events: 'https://nfe.sefaz.ba.gov.br/webservices/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
    },
    homologation: {
      status: 'https://hnfe.sefaz.ba.gov.br/webservices/NFeStatusServico4/NFeStatusServico4.asmx',
      protocol: 'https://hnfe.sefaz.ba.gov.br/webservices/NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx',
      registry: 'https://hnfe.sefaz.ba.gov.br/webservices/CadConsultaCadastro4/CadConsultaCadastro4.asmx',
      events: 'https://hnfe.sefaz.ba.gov.br/webservices/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
    },
  },
  GO: {
    production: {
      status: 'https://nfe.sefaz.go.gov.br/nfe/services/NFeStatusServico4',
      protocol: 'https://nfe.sefaz.go.gov.br/nfe/services/NFeConsultaProtocolo4',
      registry: 'https://nfe.sefaz.go.gov.br/nfe/services/CadConsultaCadastro4',
      events: 'https://nfe.sefaz.go.gov.br/nfe/services/NFeRecepcaoEvento4',
    },
    homologation: {
      status: 'https://homolog.sefaz.go.gov.br/nfe/services/NFeStatusServico4',
      protocol: 'https://homolog.sefaz.go.gov.br/nfe/services/NFeConsultaProtocolo4',
      registry: 'https://homolog.sefaz.go.gov.br/nfe/services/CadConsultaCadastro4',
      events: 'https://homolog.sefaz.go.gov.br/nfe/services/NFeRecepcaoEvento4',
    },
  },
  MG: {
    production: {
      status: 'https://nfe.fazenda.mg.gov.br/nfe2/services/NFeStatusServico4',
      protocol: 'https://nfe.fazenda.mg.gov.br/nfe2/services/NFeConsultaProtocolo4',
      registry: 'https://nfe.fazenda.mg.gov.br/nfe2/services/CadConsultaCadastro4',
      events: 'https://nfe.fazenda.mg.gov.br/nfe2/services/NFeRecepcaoEvento4',
    },
    homologation: {
      status: 'https://hnfe.fazenda.mg.gov.br/nfe2/services/NFeStatusServico4',
      protocol: 'https://hnfe.fazenda.mg.gov.br/nfe2/services/NFeConsultaProtocolo4',
      registry: 'https://hnfe.fazenda.mg.gov.br/nfe2/services/CadConsultaCadastro4',
      events: 'https://hnfe.fazenda.mg.gov.br/nfe2/services/NFeRecepcaoEvento4',
    },
  },
  MS: {
    production: {
      status: 'https://nfe.sefaz.ms.gov.br/ws/NFeStatusServico4',
      protocol: 'https://nfe.sefaz.ms.gov.br/ws/NFeConsultaProtocolo4',
      registry: 'https://nfe.sefaz.ms.gov.br/ws/CadConsultaCadastro4',
      events: 'https://nfe.sefaz.ms.gov.br/ws/NFeRecepcaoEvento4',
    },
    homologation: {
      status: 'https://hom.nfe.sefaz.ms.gov.br/ws/NFeStatusServico4',
      protocol: 'https://hom.nfe.sefaz.ms.gov.br/ws/NFeConsultaProtocolo4',
      registry: 'https://hom.nfe.sefaz.ms.gov.br/ws/CadConsultaCadastro4',
      events: 'https://hom.nfe.sefaz.ms.gov.br/ws/NFeRecepcaoEvento4',
    },
  },
  MT: {
    production: {
      status: 'https://nfe.sefaz.mt.gov.br/nfews/v2/services/NfeStatusServico4',
      protocol: 'https://nfe.sefaz.mt.gov.br/nfews/v2/services/NfeConsulta4',
      registry: 'https://nfe.sefaz.mt.gov.br/nfews/v2/services/CadConsultaCadastro4',
      events: 'https://nfe.sefaz.mt.gov.br/nfews/v2/services/RecepcaoEvento4',
    },
    homologation: {
      status: 'https://homologacao.sefaz.mt.gov.br/nfews/v2/services/NfeStatusServico4',
      protocol: 'https://homologacao.sefaz.mt.gov.br/nfews/v2/services/NfeConsulta4',
      registry: 'https://homologacao.sefaz.mt.gov.br/nfews/v2/services/CadConsultaCadastro4',
      events: 'https://homologacao.sefaz.mt.gov.br/nfews/v2/services/RecepcaoEvento4',
    },
  },
  PE: {
    production: {
      status: 'https://nfe.sefaz.pe.gov.br/nfe-service/services/NFeStatusServico4',
      protocol: 'https://nfe.sefaz.pe.gov.br/nfe-service/services/NFeConsultaProtocolo4',
      registry: 'https://nfe.sefaz.pe.gov.br/nfe-service/services/CadConsultaCadastro4',
      events: 'https://nfe.sefaz.pe.gov.br/nfe-service/services/NFeRecepcaoEvento4',
    },
    homologation: {
      status: 'https://nfehomolog.sefaz.pe.gov.br/nfe-service/services/NFeStatusServico4',
      protocol: 'https://nfehomolog.sefaz.pe.gov.br/nfe-service/services/NFeConsultaProtocolo4',
      registry: 'https://nfehomolog.sefaz.pe.gov.br/nfe-service/services/CadConsultaCadastro4',
      events: 'https://nfehomolog.sefaz.pe.gov.br/nfe-service/services/NFeRecepcaoEvento4',
    },
  },
  PR: {
    production: {
      status: 'https://nfe.sefa.pr.gov.br/nfe/NFeStatusServico4',
      protocol: 'https://nfe.sefa.pr.gov.br/nfe/NFeConsultaProtocolo4',
      registry: 'https://nfe.sefa.pr.gov.br/nfe/CadConsultaCadastro4',
      events: 'https://nfe.sefa.pr.gov.br/nfe/NFeRecepcaoEvento4',
    },
    homologation: {
      status: 'https://homologacao.nfe.sefa.pr.gov.br/nfe/NFeStatusServico4',
      protocol: 'https://homologacao.nfe.sefa.pr.gov.br/nfe/NFeConsultaProtocolo4',
      registry: 'https://homologacao.nfe.sefa.pr.gov.br/nfe/CadConsultaCadastro4',
      events: 'https://homologacao.nfe.sefa.pr.gov.br/nfe/NFeRecepcaoEvento4',
    },
  },
  RS: {
    production: {
      status: 'https://nfe.sefazrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx',
      protocol: 'https://nfe.sefazrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx',
      registry: 'https://cad.svrs.rs.gov.br/ws/cadconsultacadastro/cadconsultacadastro4.asmx',
      events: 'https://nfe.sefazrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx',
    },
    homologation: {
      status: 'https://nfe-homologacao.sefazrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx',
      protocol: 'https://nfe-homologacao.sefazrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx',
      registry: 'https://cad-homologacao.svrs.rs.gov.br/ws/cadconsultacadastro/cadconsultacadastro4.asmx',
      events: 'https://nfe-homologacao.sefazrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx',
    },
  },
  SP: {
    production: {
      status: 'https://nfe.fazenda.sp.gov.br/ws/nfestatusservico4.asmx',
      protocol: 'https://nfe.fazenda.sp.gov.br/ws/nfeconsultaprotocolo4.asmx',
      registry: 'https://nfe.fazenda.sp.gov.br/ws/cadconsultacadastro4.asmx',
      events: 'https://nfe.fazenda.sp.gov.br/ws/nferecepcaoevento4.asmx',
    },
    homologation: {
      status: 'https://homologacao.nfe.fazenda.sp.gov.br/ws/nfestatusservico4.asmx',
      protocol: 'https://homologacao.nfe.fazenda.sp.gov.br/ws/nfeconsultaprotocolo4.asmx',
      registry: 'https://homologacao.nfe.fazenda.sp.gov.br/ws/cadconsultacadastro4.asmx',
      events: 'https://homologacao.nfe.fazenda.sp.gov.br/ws/nferecepcaoevento4.asmx',
    },
  },
  // A SVAN não oferece consulta cadastro
  SVAN: {
    production: {
      status: 'https://www.sefazvirtual.fazenda.gov.br/NFeStatusServico4/NFeStatusServico4.asmx',
      protocol: 'https://www.sefazvirtual.fazenda.gov.br/NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx',
      events: 'https://www.sefazvirtual.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
    },
    homologation: {
      status: 'https://hom.sefazvirtual.fazenda.gov.br/NFeStatusServico4/NFeStatusServico4.asmx',
      protocol: 'https://hom.sefazvirtual.fazenda.gov.br/NFeConsultaProtocolo4/NFeConsultaProtocolo4.asmx',
      events: 'https://hom.sefazvirtual.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
    },
  },
  SVRS: {
    production: {
      status: 'https://nfe.svrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx',
      protocol: 'https://nfe.svrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx',
      registry: 'https://cad.svrs.rs.gov.br/ws/cadconsultacadastro/cadconsultacadastro4.asmx',
      events: 'https://nfe.svrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx',
    },
    homologation: {
      status: 'https://nfe-homologacao.svrs.rs.gov.br/ws/NfeStatusServico/NfeStatusServico4.asmx',
      protocol: 'https://nfe-homologacao.svrs.rs.gov.br/ws/NfeConsulta/NfeConsulta4.asmx',
      registry: 'https://cad-homologacao.svrs.rs.gov.br/ws/cadconsultacadastro/cadconsultacadastro4.asmx',
      events: 'https://nfe-homologacao.svrs.rs.gov.br/ws/recepcaoevento/recepcaoevento4.asmx',
    },
  },
}

const OWN_AUTHORIZER = new Set<Uf>(['AM', 'BA', 'GO', 'MG', 'MS', 'MT', 'PE', 'PR', 'RS', 'SP'])

// Qual autorizador atende a NF-e de cada UF (lista "UF que utilizam a SVAN/SVRS" do portal)
export function nfeAuthorizerOf(uf: Uf): Authorizer {
  if (OWN_AUTHORIZER.has(uf)) return uf as Authorizer
  if (uf === 'MA') return 'SVAN'
  return 'SVRS'
}

// A consulta cadastro tem uma lista própria: só estas UFs usam a SVRS para ela.
// As demais UFs sem autorizador próprio não oferecem o serviço por web service.
const REGISTRY_VIA_SVRS = new Set<Uf>(['AC', 'ES', 'RN', 'PB', 'SC'])

export function registryAuthorizerOf(uf: Uf): Authorizer | undefined {
  if (OWN_AUTHORIZER.has(uf)) return uf as Authorizer
  if (REGISTRY_VIA_SVRS.has(uf)) return 'SVRS'
  return undefined
}

// Serviços do Ambiente Nacional (Receita Federal)
export const NATIONAL = {
  nfeDistribution: {
    production: 'https://www1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx',
    homologation: 'https://hom1.nfe.fazenda.gov.br/NFeDistribuicaoDFe/NFeDistribuicaoDFe.asmx',
  },
  // Recepção de eventos do AN: é para onde vão os eventos de manifestação do destinatário
  nfeEvents: {
    production: 'https://www.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
    homologation: 'https://hom1.nfe.fazenda.gov.br/NFeRecepcaoEvento4/NFeRecepcaoEvento4.asmx',
  },
  cteDistribution: {
    production: 'https://www1.cte.fazenda.gov.br/CTeDistribuicaoDFe/CTeDistribuicaoDFe.asmx',
    homologation: 'https://hom1.cte.fazenda.gov.br/CTeDistribuicaoDFe/CTeDistribuicaoDFe.asmx',
  },
  // Ambiente de Dados Nacional da NFS-e (API REST). Homologação = "produção restrita".
  nfseAdn: {
    production: 'https://adn.nfse.gov.br',
    homologation: 'https://adn.producaorestrita.nfse.gov.br',
  },
} as const satisfies Record<string, Record<Environment, string>>

export type NationalService = keyof typeof NATIONAL

// Endereços trocados por quem usa a biblioteca (ex.: um proxy, ou uma URL que mudou)
export interface EndpointOverrides {
  national?: Partial<Record<NationalService, string>>
  nfe?: Partial<Record<Uf, Partial<Record<NfeUfService, string>>>>
}

export function resolveNfeUrl(
  service: NfeUfService,
  uf: Uf,
  environment: Environment,
  overrides?: EndpointOverrides,
): string {
  const custom = overrides?.nfe?.[uf]?.[service]
  if (custom) return custom

  const authorizer = service === 'registry' ? registryAuthorizerOf(uf) : nfeAuthorizerOf(uf)
  const url = authorizer && NFE_AUTHORIZERS[authorizer][environment][service]
  if (!url) {
    throw new UnsupportedServiceError(
      `Não há endereço de ${service} para ${uf} em ${environment}; informe-o em endpoints.nfe.${uf}.${service}`,
    )
  }
  return url
}

export function resolveNationalUrl(service: NationalService, environment: Environment, overrides?: EndpointOverrides): string {
  return overrides?.national?.[service] ?? NATIONAL[service][environment]
}
