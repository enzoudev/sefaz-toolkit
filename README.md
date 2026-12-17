# sefaz-toolkit

Cliente em Node.js e TypeScript para os web services da SEFAZ e para a API do ADN (NFS-e Nacional), usando o certificado digital A1.

- **Distribuição DF-e**: baixa as NF-e e os CT-e em que a empresa aparece (como destinatária, tomadora etc.) e as NFS-e do ADN.
- **Manifestação do destinatário**: Confirmação, Ciência, Desconhecimento e Operação não Realizada.
- **Consultas**: status do serviço, situação de uma NF-e e cadastro de contribuinte, para qualquer UF.

Sem dependência de banco de dados nem de framework: você decide onde guardar os XMLs e o último NSU.

## Instalação

A biblioteca não está publicada no npm. Instale direto do GitHub (o build roda na instalação):

```bash
npm install github:enzoudev/sefaz-toolkit
```

Requer Node.js 20 ou mais novo.

## Uso

```ts
import { readFileSync } from 'node:fs'
import { createSefazClient } from 'sefaz-toolkit'

const sefaz = createSefazClient({
  certificate: { pfx: readFileSync('empresa.pfx'), password: process.env.SENHA_PFX! },
  environment: 'production', // ou 'homologation'
  uf: 'PE', // UF da empresa
  ca: readFileSync('icp-brasil.pem'), // veja "Certificados do servidor"
})

console.log(sefaz.certificate.cnpj, sefaz.certificate.validTo)
```

### NF-e recebidas

```ts
let ultimoNsu = '0' // busque do seu banco

for await (const lote of sefaz.nfe.distribution.sync({ cnpj: '11222333000181' }, { lastNsu: ultimoNsu })) {
  for (const doc of lote.documents) {
    // doc.kind: 'summary' (resumo), 'document' (XML completo), 'event-summary' ou 'event'
    await salvar(doc.accessKey, doc.xml)
  }
  ultimoNsu = lote.lastNsu // salve depois de gravar os documentos

  if (lote.blocked) console.warn('SEFAZ recusou por consumo indevido (656)')
  if (lote.nextAllowedAt) console.log('Fila em dia. Próxima consulta a partir de', lote.nextAllowedAt)
}
```

Também existem `byNsu` (um lote só), `bySpecificNsu` (preencher uma lacuna) e `byAccessKey` (uma nota específica).

Quando a empresa é destinatária, a SEFAZ costuma entregar primeiro só o **resumo** da nota. O XML completo vem depois que a empresa manifesta a Ciência da Operação (ou outro evento de manifestação).

### CT-e e NFS-e

```ts
for await (const lote of sefaz.cte.distribution.sync({ cnpj }, { lastNsu })) { /* ... */ }

for await (const lote of sefaz.nfse.distribution.sync({ cnpj }, { lastNsu })) {
  // lote.documents: { nsu, accessKey, documentType, xml }
  // lote.errors / lote.alerts: mensagens do ADN
}
```

### Manifestação do destinatário

```ts
const r = await sefaz.nfe.events.acknowledge(chave) // Ciência da Operação
r.registered // true para 135 ou 136
r.duplicate // true para 573 (já estava registrada)

await sefaz.nfe.events.confirm(chave)
await sefaz.nfe.events.reject(chave) // Desconhecimento da Operação
await sefaz.nfe.events.notPerformed(chave, 'Mercadoria devolvida ao fornecedor')

// Vários de uma vez: a biblioteca divide em lotes de 20
await sefaz.nfe.events.send(chaves.map((accessKey) => ({ accessKey, type: 'awareness' })))
```

O autor do evento é o CNPJ (ou CPF) do certificado. Para manifestar em nome de uma filial, passe `{ author: { cnpj } }`.

### Consultas

```ts
await sefaz.nfe.status() // { online, averageResponseSeconds, ... }
await sefaz.nfe.status({ uf: 'SP' })

const nota = await sefaz.nfe.protocol(chave) // a UF sai da própria chave
nota.situation // 'authorized' | 'cancelled' | 'denied' | 'not-found' | 'other'
nota.events // cancelamento, carta de correção, manifestações...

await sefaz.taxpayer({ cnpj: '11222333000181' }, { uf: 'PE' })
await sefaz.taxpayer({ stateRegistration: '0123456789' })
```

## Regras da SEFAZ que você precisa respeitar

- **Uma hora de espera.** Pela NT 2014.002 (NF-e) e pela NT 2015.002 (CT-e), quando não há mais documentos (código 137, ou `ultNSU` igual a `maxNSU`), a próxima consulta sequencial só pode ser feita uma hora depois. O resultado traz essa hora em `nextAllowedAt`. A biblioteca não espera sozinha: agende a próxima execução.
- **Consumo indevido (656).** Consultas repetidas demais são recusadas com 656 e o CNPJ fica bloqueado por um tempo. O resultado vem com `blocked: true`. Não insista.
- **Guarde o NSU.** A numeração é sequencial e sem lacunas. Salve o `lastNsu` de cada lote só depois de gravar os documentos dele.
- **Documentos ficam disponíveis por tempo limitado** no Ambiente Nacional (três meses para NF-e e CT-e). Rode a distribuição com frequência.
- **NFS-e (ADN):** desde a versão 1.1 do manual do contribuinte (novembro de 2026), o interessado precisa ser informado na consulta. Consultar outro CNPJ ou CPF exige procuração cadastrada no portal da Receita.

## Certificados do servidor

Os servidores da SEFAZ usam certificados emitidos pela ICP-Brasil, que não estão na lista de autoridades confiáveis do Node. Sem a cadeia, a conexão falha com `unable to get local issuer certificate`.

Baixe as ACs raiz e intermediárias no repositório do ITI, junte num arquivo `.pem` e passe em `ca`. A opção `insecureSkipServerVerification` do `HttpsTransport` existe só para diagnóstico.

O seu certificado A1 é aberto com o node-forge, não com o OpenSSL do Node. Assim funcionam também os arquivos `.pfx` protegidos com algoritmos antigos (RC2), que o Node 17+ recusa.

## Erros

Rejeições da SEFAZ **não** viram exceção: voltam no campo `status` (`{ code, reason }`) para você tratar cada código. Exceções ficam para o que impede de obter uma resposta:

| Erro | Quando |
|---|---|
| `ValidationError` | chave, CNPJ, CPF ou NSU inválido (antes de chamar a SEFAZ) |
| `CertificateError` | senha errada ou `.pfx` inválido |
| `TransportError` | falha de rede, tempo esgotado, HTTP de erro (`details.statusCode`) |
| `SoapFaultError` | o servidor devolveu um SOAP Fault |
| `ResponseFormatError` | a resposta não tem o formato esperado |
| `UnsupportedServiceError` | não há endereço conhecido para o serviço naquela UF |

Falhas de rede e respostas 502, 503 e 504 são repetidas uma vez (opção `retries`). O envio de eventos nunca é repetido automaticamente.

## Endereços

Os endereços vêm da "Relação de Serviços Web" dos portais da NF-e e do CT-e. Se algum mudar, ou para usar um proxy, troque sem esperar uma versão nova:

```ts
createSefazClient({
  // ...
  endpoints: {
    nfe: { RJ: { registry: 'https://...' } },
    national: { nfseAdn: 'https://meu-proxy' },
  },
})
```

Limitações conhecidas:
- A consulta de situação atende só a NF-e modelo 55, não a NFC-e.
- A consulta cadastro só existe nas UFs que publicam o serviço.
- O formato da resposta do ADN foi montado a partir da documentação e de relatos públicos. A leitura não depende de maiúsculas e minúsculas nos nomes dos campos.

## Desenvolvimento

```bash
npm install
npm test           # Vitest
npm run typecheck
npm run build
```

Os testes não acessam a SEFAZ. Eles usam documentos fictícios e uma SEFAZ falsa local: um servidor HTTPS que exige certificado de cliente, com uma ICP de teste gerada na hora. Antes de usar em produção, teste no ambiente de homologação com o seu certificado.

## Licença

MIT
