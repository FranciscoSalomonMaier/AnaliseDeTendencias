# Etapa 14.6 — Identidade das operações e investigação offline

**Correção técnica: APROVADA nos testes offline. Plano real capturado: REPROVADO, com validações dependentes bloqueadas. Nova chamada paga: NÃO RECOMENDADA nesta etapa e não autorizada.** A identidade passou a ser compilada pelo backend, sem retirar `DUPLICATE_REFERENCE` nem alterar o contrato do executor. Não houve chamada à OpenAI, novo job real, renderização, aprovação ou alteração de dados persistidos.

## Captura original e limites da investigação

Antes de modificar código, a captura do job `d24a6920-dc38-49d2-a144-a92c288ea918`, projeto `987661bb-7914-4335-9696-b34a5f9a18f4`, foi conferida e carregada pelo **RejectedPlanStore original**, usando o build anterior compatível:

```text
api/storage/short-tmp/planning-rejections/
987661bb-7914-4335-9696-b34a5f9a18f4_d24a6920-dc38-49d2-a144-a92c288ea918.json
```

| Verificação | Resultado |
| --- | --- |
| Tamanho | 39.093 bytes |
| SHA-256 | 6d3bdf43c6b03ab1e8784f9d7720321ea0b359e030f725e50aa39e8962e30faa |
| Permissões | Arquivo 0600; diretório 0700 |
| Versão | Artifact/validator 1; contrato, build e contexto aceitos pelo loader original |
| Expiração original | 30/11/2026 21:41:22.753, America/Sao_Paulo |
| Replay antes de editar | valid=false; DUPLICATE_REFERENCE; paidCalls=0; rendered=false |

O replay original terminou com exit 2, correspondente à rejeição. O artefato não foi modificado, migrado ou prorrogado; seu SHA permaneceu idêntico no encerramento.

Uma instância de diagnóstico manteve **somente em memória** o objeto já carregado sob as verificações originais. Após o build novo, as funções puras novas foram aplicadas a esse objeto, com verificação de prazo e hash a cada comando. Não se desabilitou a checagem de build do store novo. O processo de memória foi encerrado ao fim da investigação; uma inspeção temporária com detalhes privados foi removida. O repositório contém apenas fixtures sintéticas e este resumo, nunca a resposta privada integral.

O build novo altera deliberadamente o fingerprint de implementação. Portanto, o CLI novo não deve ser usado para contornar a incompatibilidade da captura antiga: seu replay original foi realizado **antes** da alteração, e a investigação posterior foi uma avaliação autorizada em memória, não uma recertificação do artefato para outro build. Nenhum relógio foi falsificado para contornar retenção.

## Causa e semântica dos identificadores

**Confirmado:** a resposta usou o nome do recurso como ID de instância. Havia três `CUT`, três `DYNAMIC_ZOOM`, dois `TEMPORARY_TEXT` e três `ORIGINAL_AUDIO` com IDs repetidos. O schema anterior exigia uma string de identificação, mas a unicidade global só era validada localmente; uma string válida não distinguia as instâncias.

Não é incorreto usar o mesmo **recurso** várias vezes. A falha foi repetir sua **identidade de operação**. A motivação interna do modelo não é conhecida e não foi tratada como fato.

| Campo / referência | Significado | Tratamento |
| --- | --- | --- |
| operation.id | Identidade técnica de uma instância | Backend gera nas respostas novas |
| usage.resourceId / resourceVersion | Tipo e versão do catálogo | Preservados; podem se repetir |
| plan.clips.clipId | Alias de vídeo | Preservado; não é ID de operação |
| clips.sourceId | Arquivo autorizado | Preservado |
| CUT.target.sourceId | Alias declarado, relógio original | Preservado |
| CONCAT.clipIds / alvos visuais | Dependências entre clipes/composições | Preservadas, incluindo ordem e primeiro alias sobrevivente |
| Gráficos panelId / revela panelId | Identidade do painel | Preservada; não é operação |
| Áudio clipId / triggerTrackId | Faixa ou clipe sonoro | Preservados |
| observationIds / timedTextId | Evidência ou timestamps autorizados | Preservados |
| events.operationIds | Operações associadas ao evento | Compilados de referências tipadas novas |
| ruleDecisions.operationIds | Operações que sustentam a decisão | Mesmo mecanismo |
| events.id / guidanceId | Evento / orientação editorial | Mantidos; regras próprias continuam valendo |
| reason / explanation | Justificativa textual | Não são interpretadas como referências; nenhuma substituição textual |

Não foram encontradas referências operacionais a `operation.id` nos parâmetros dos 55 recursos ou no executor. O executor consome `usage`, alvos, fontes e parâmetros; os IDs servem ao validador, eventos, decisões, diagnósticos e persistência. A interface `IntelligentPlanReview.jsx` usa `op.id` como chave React e mostra recurso/justificativa. Não foi necessário modificar a interface. A ordem declarativa de `plan.clips` não deve ser confundida com a ordem final especificada por CONCAT.

Arquivos de referência: `planning.schema.ts`, `planning-model.schema.ts`, `planning-ai.adapter.ts`, `planning-validator.ts`, `planning-temporal.ts`, `execution/execution.service.ts`, `short-engine.schema.ts`, `short-intelligent.service.ts`, `short.worker.ts` e `frontend/src/pages/CreateShort/IntelligentPlanReview.jsx`.

## Solução implementada

O fluxo novo é:

1. Structured output retorna operações **sem id**, com os mesmos recursos, parâmetros, ordem e justificativas.
2. O envelope informa `operationIdentityVersion: 1`.
3. Eventos e decisões usam `operationRefs`, por exemplo `{ "category": "VISUAL", "index": 2 }`. O índice é **base zero na lista visual correspondente**; GRAPHIC e AUDIO identificam suas listas próprias.
4. Depois do parse estrito e normalização de nulls, `compileOperationIdentity` gera `visual_001`, `visual_002`, `graphic_001`, `audio_001`, etc.
5. As referências tipadas viram os `operationIds` do contrato de domínio existente.
6. O plano compilado passa pelo **mesmo validatePlanningResponse**, compiladores de recursos, validação editorial e preflight posterior do executor.

Categorias têm prefixos distintos; índices são inteiros limitados e resolvidos contra a lista real. Referência a posição inexistente produz **OPERATION_REFERENCE_INVALID**. Strings como `CUT`, aliases de clipe ou IDs de fonte não são aceitas como substitutos de uma referência tipada. Não há busca por aproximação, ordenação, deduplicação, escolha por tempo ou interpretação de justificativas.

A compilação é pura: não altera a entrada, a ordem, alvos, parâmetros, textos, fontes ou decisões. Para a mesma resposta e ordem, produz os mesmos IDs. Recompilar um domínio já compilado preserva seus IDs e referências; planos de domínio com colisões continuam rejeitados. O par categoria/posição fornece o rastreamento exato entre resposta e plano. Em uma nova captura, `providerResponse` contém o draft e `plan` contém sua compilação; o replay verifica também a igualdade entre essa compilação e o plano capturado. Divergência produz **OPERATION_IDENTITY_MISMATCH**.

O nome de schema da chamada continua `short_editorial_plan_v1`, compatível com a autorização isolada. A revisão do wire é distinguida pelo novo marcador. O plano **persistido/executado** continua no contrato de domínio v1, biblioteca 3, sem o marcador ou operationRefs. Nenhuma migration foi necessária.

### Compatibilidade

- Planos antigos válidos mantêm IDs, referências, parâmetros e formato; não são renomeados ao carregar ou executar.
- O schema de provider anterior permanece disponível para replay compatível; a chamada nova utiliza exclusivamente `planningProviderDraftSchemaForContext`.
- Capturas novas e antigas usam a variante correspondente à resposta, respeitando os mesmos guards de contrato/build/contexto/retenção.
- `compileLegacyOperationIdentity` existe **somente para investigação offline**. Pode mapear referências antigas inequívocas, mas recusa qualquer nome com mais de um candidato. Não está ligado ao fluxo de aprovação ou execução de projetos.
- `planningResponseSchema`, `validatePlanningResponse`, recursos, conhecimentos, renderizadores e pools não foram alterados.

## Investigação do plano real em memória

### Ambiguidade impeditiva

Os três eventos OBSERVED referenciam apenas `CUT`. Cada referência possui **três candidatos**. A compilação segura da resposta antiga foi recusada com **OPERATION_REFERENCE_AMBIGUOUS**. Não se escolheu um CUT usando o horário, a observação ou a posição do ranking.

Para investigar checks independentes, foi criada uma **projeção diagnóstica em memória**, com IDs de instância únicos e referências ambíguas ainda não resolvidas. Essa projeção não é um plano corrigido válido: não é retornada pelo modo diagnóstico, não foi persistida e nunca foi entregue ao executor.

O validador de produção aplicado a essa projeção avançou além dos IDs e encontrou **TEMPORAL_INVALID**. A investigação agregou apenas verificações independentes cujas entradas eram conhecidas. Não alimentou os compiladores seguintes com uma timeline falsificada ou com parâmetros inventados.

### Resultados confirmados

| Verificação | Resultado |
| --- | --- |
| Operações / orçamento | 7 visuais + 4 gráficas = 11 de 12; 3 sonoras de 64 |
| Recursos e parâmetros isolados | 14 de 14 aceitos pelos contratos e capacidades; não equivale a composição válida |
| Referências dos eventos | Três ambiguidades, cada uma com três CUTs |
| Primeiro erro após projeção técnica | TEMPORAL_INVALID na compilação visual |
| CUT do gato | Fim 5,148 s excede o relógio de 154 frames = 5,133333… s usado pelo executor |
| CUT da bicicleta | Fim 7,148 s excede 214 frames = 7,133333… s |
| Zoom do futebol | Intervalo 6–12,3 s em clipe cortado para 10 s; ultrapassa o relógio processado |
| Seleção bruta de mídia | 5,148 + 10 + 7,148 = **22,296 s**, para alvo de 30 s, sem recurso de extensão |
| Gráficos tardios | Painel até 29 s e texto final em 27–29 s ultrapassam essa soma bruta |
| Textos estáticos | Correspondem literalmente a conteúdo permitido; não foram reescritos |
| Itens/posições/rótulos do ranking | Correspondem ao ranking fornecido no check independente |
| Critério editorial | **Ausente nos gráficos**, embora a decisão RANKING_CRITERION afirme SATISFIED |
| Evidência do item 2, futebol | Nenhum CUT selecionado contém integralmente uma observação exigida por esse item |
| Áudio isolado | O compilador sonoro aceitou as operações; não comprova sincronização com vídeo |
| WITHOUT_NARRATION | Preservado; somente ORIGINAL_AUDIO proposto |

Os erros de fim de CUT não significam que os arquivos tenham mudado: os limites contínuos dos metadados são distintos do relógio quantizado usado pelo compilador. Essa incompatibilidade foi observada nas funções reais de duração/intervalo. **Nenhum endpoint foi arredondado automaticamente** e nenhuma regra de tolerância ou renderer foi modificada. Deve-se avaliar esse contrato separadamente antes de outra chamada.

A soma **22,296 s é aritmética dos intervalos originais declarados**, não uma timeline compilada. Como os CUTs e o zoom falham, `cutOnlySeconds` compilado permanece indisponível. Não se normalizou a duração para 30 s, inseriu freeze/loop/silêncio de vídeo, estendeu intervalo ou removeu efeito para fazer o plano passar.

Códigos de produção encontrados: `DUPLICATE_REFERENCE`, `TEMPORAL_INVALID`. Compilação segura legada: `OPERATION_REFERENCE_AMBIGUOUS`. Checks adicionais independentes: `SELECTION_DURATION_SHORTFALL`, `GRAPHICS_EXCEEDS_SELECTED_DURATION`, `RANKING_CRITERION_NOT_PRESENTED`, `RANKING_SELECTION_EVIDENCE_GAP`. Estes últimos localizam condições necessárias verificadas offline; não são evidência de que o validador integral tenha atravessado todas as fases.

### Validações bloqueadas ou incompletas

- Correspondência final do áudio original com spans de vídeo processados.
- Correspondência temporal e identidade definitiva dos eventos OBSERVED.
- Cobertura completa de evidências por spans compilados do ranking.
- Compilação integral e verificação de todos os gráficos sobre uma composição válida, incluindo limites globais e animações dependentes.
- Preflight real de execução, medidas de fontes/glyphs, rasterização e comportamento audiovisual.
- Qualidade visual, legibilidade e ritmo efetivos sem renderização.

O modo diagnóstico retorna `diagnosticOnly=true`, `approved=false`, `persisted=false`, `rendered=false`, além dos bloqueios. Não substitui a aprovação do validador. Não se declara ausência de outros erros após os bloqueios, nem se aprova o plano por seus parâmetros isolados terem passado.

## Resumo editorial — proposta rejeitada em investigação

A concatenação proposta é **gato (#3) → futebol (#2) → bicicleta (#1)**, preservando `clip3` como alias final. A lista declarativa de clipes aparece em outra ordem, mas não determina a montagem.

| Trecho | Intervalo de origem | Duração bruta | Efeito proposto |
| --- | --- | ---: | --- |
| Gato | 0–5,148 s | 5,148 s | Zoom 1×→1,3× entre 0,5 e 4,29 s |
| Futebol | 2,5–12,5 s | 10 s | Zoom 1×→1,25× entre 6 e 12,3 s do clipe, inválido após o corte |
| Bicicleta | 0–7,148 s | 7,148 s | Zoom 1×→1,4× no clipe |

CONCAT foi escolhido sem transição entre clipes. As justificativas registradas propõem enfatizar a reação do gato, destacar a preparação/chute e reservar a ação da bicicleta para o primeiro lugar. Elas foram mantidas como explicações, não como prova de correspondência visual.

Gráficos: título inicial 0–5 s; texto de apresentação 0,1–5 s com fade; painel de ranking 0–29 s; encerramento 27–29 s com fade. Não há RANKING_REVEAL separado: o painel contém os três itens. Isso descreve a proposta, não demonstra atendimento de toda orientação ou legibilidade.

Áudio: três ORIGINAL_AUDIO para os mesmos intervalos de origem, ganho 1, rate 1, sem narração. Os horários declarados são 0–5,148 s, 5,148–15,148 s e 15,148–22,296 s. Esses relógios não foram certificados contra spans válidos de vídeo.

Riscos editoriais: trechos de comprimentos bastante diferentes, textos longos em janelas curtas, critério ausente, cobertura insuficiente da evidência do futebol e elementos até 29 s numa seleção bruta de 22,296 s. Sem renderização não se afirma como esses elementos apareceriam ou soariam.

## Impacto específico no prompt e schema

Foram acrescentadas apenas as instruções de identidade da operação e a revisão do wire. A projeção contextual, os 55 recursos, 49 elegíveis neste contexto, 63 orientações, ranking, roteiro, preferências e evidências foram preservados.

Medição offline com as funções reais e zodTextFormat do SDK instalado:

| Parcela | Antes | Depois | Diferença |
| --- | ---: | ---: | ---: |
| System | 4.785 | 5.031 | +246 |
| User | 69.437 | 69.863 | +426 |
| Structured output | 123.414 | 123.577 | +163 |
| Total UTF-8 | **197.636** | **198.471** | **+835 bytes, +0,42%** |

A referência por objeto é maior que uma string em alguns pontos do schema, apesar da remoção dos IDs de operações. Não houve otimização geral de contexto. Os números não são tokens faturados, estimativa de latência ou consumo de uma chamada nova.

## Event Loop — observação offline separada

Foram medidos cinco ciclos síncronos de cada fase no contexto autorizado, sem inferência, banco, API normal, strace ou renderização. Node v24.22.3:

| Operação síncrona | Faixa observada |
| --- | ---: |
| Construção do contexto | 19,08–32,56 ms |
| Construção do prompt | 2,46–8,80 ms |
| Construção do schema contextual | 16,42–20,99 ms |
| zodTextFormat | 40,43–71,77 ms |
| zodTextFormat + JSON.stringify | 38,23–49,52 ms |

São tempos de parede de funções síncronas, incluindo efeitos de warm-up/GC/escalonamento. A última linha inclui novamente a conversão, não mede somente JSON.stringify. Não se somam essas linhas como um caminho único nem se apresentam percentis com cinco observações.

Há trabalho síncrono relevante de dezenas de milissegundos que pode contribuir para ocupação do thread principal. **A causa do pico real de 811 ms permanece inconclusiva**: não houve reprodução do bootstrap, perfil de CPU da execução anterior ou correlação precisa que o atribua a uma função. Processos de mídia/preparação concorrentes e o strace anterior não foram reproduzidos. Nenhuma refatoração de infraestrutura, Worker Thread, pool ou timeout foi introduzida.

## Arquivos desta etapa

Criados:

- `api/src/short-creation/planning/planning-operation-identity.ts`: envelope de draft, referências, compilação determinística e investigação legada estrita.
- `api/src/short-creation/planning/planning-identity-diagnostics.ts`: agregação pura de checks independentes e bloqueios, sem retorno de plano reparado.
- `api/src/short-creation/planning/planning-operation-identity.spec.ts`: fixtures e casos de identidade, integração e replay sintéticos.
- Este relatório.

Modificados:

- `planning-model.schema.ts`: schema novo de provider sem IDs, derivado do catálogo contextual; preservação do schema anterior para replay.
- `planning-ai.adapter.ts`: parse do draft e compilação antes do validador.
- `planning-contract.ts`, `planning-prompt.ts`: diferença entre instância/recurso e referências tipadas.
- `planning-diagnostics.ts`: caminhos seguros dos novos campos.
- `planning-replay.ts`: dialetos antigo/novo e confirmação da rastreabilidade no novo.
- `planning.fixtures.ts`, `planning.spec.ts`, `short-intelligent.spec.ts`: encoder sintético e adaptação dos mocks ao contrato efetivamente solicitado.
- `api/scripts/measure-planning-context.cjs`: mede o schema que agora é enviado pelo adaptador.

As alterações locais anteriores da Etapa 14.4 permanecem; não foram reapresentadas como modificações desta etapa. Em particular, esta etapa não mudou `.env`, `.env.example`, timeout, provedor genérico, pools, catálogo, conhecimento, schema de domínio, validador de produção ou renderizadores.

## Testes e resultado final

A suíte nova cobre:

- Várias instâncias válidas de CUT/ORIGINAL_AUDIO e reutilização de recursos sem fundir operações.
- Duplicações dentro e entre categorias em planos legados, ainda rejeitadas pelo validador.
- Referências tipadas entre categorias, eventos e decisões; posições inexistentes, categorias/formas inválidas, ambiguidades e nomes legados inexistentes.
- Determinismo, repetição da compilação, imutabilidade, ordem, parâmetros, clipes, justificativas e preservação de IDs antigos válidos.
- Cinco fixtures aceitas passando por schema, parser, normalização, compilação e validador com os compiladores reais do executor, sem executar mídia.
- Orçamento combinado, timeline e ranking inválidos mesmo com IDs corretos.
- Diagnóstico que agrega falhas independentes, não resolve ambiguidades e nunca retorna/aprova um plano reparado.
- Replay privado com fixture sintética nova: igualdade entre resposta/compilação e rejeição de divergência.

A regressão existente cobre preflight, cache-only, ranking, textos, WITHOUT_NARRATION, conhecimento, recursos, execução, LEGACY/INTELLIGENT, locks, cancelamento, isolamento e orçamento de uma chamada. Nenhuma captura privada foi transformada em fixture versionada. Os testes de replay gravam apenas seus próprios dados sintéticos em diretórios temporários e os removem ao terminar.

**Build aprovado** (`npm run build --prefix api`, saída 0). **Regressão final aprovada: 1.332 testes em 91 suítes**, 40,686 s (`npm test -- --config jest.ai-cache.config.cjs --runInBand`, saída 0). `git diff --check` aprovado. A suíte nova passou em seus 27 casos. A primeira regressão no sandbox expôs quatro falhas de sockets/subprocessos por permissão e um mock antigo ainda retornando o dialeto anterior; esse mock foi atualizado sem alterar suas asserções de sucesso, ranking e chamada única. Nenhum teste foi enfraquecido para aceitar um plano inválido.

Evidências sanitizadas em `/tmp/trends-stage146` (0700, arquivos 0600): `replay-original.json`, `real-diagnostics.json`, `measure-before.json`, `measure-after.json`, `profile.json`, `identity-tests-final.log`, `build-final.log`, `regression-final.log`. São resultados de diagnóstico, não outro plano persistido. O artefato original continua sob sua política de retenção. O SHA de `.env` permanece `4ff970b04333e01877fdc83190b7785a7a153eede015f4d5cfb119f5d6cfd842`.

## Classificações e próxima etapa

| Dimensão | Classificação |
| --- | --- |
| Correção técnica dos IDs | **APROVADA offline**, com wire novo e referências determinísticas; validação remota não realizada |
| Plano real após investigação | **REPROVADO**; falhas confirmadas e validação integral dependente bloqueada, sem aprovação/persistência |
| Ausência de outros erros | **INCONCLUSIVA**, devido às dependências temporais e referências inválidas |
| Causa do pico de Event Loop | **INCONCLUSIVA** |
| Prontidão para outra chamada paga | **NÃO RECOMENDADA ainda**; requer tratar offline os contratos temporais e as condições editoriais identificadas, além de nova autorização |

Recomenda-se a próxima etapa continuar offline: alinhar a divulgação/checagem dos limites por frame com o executor, verificar viabilidade da duração antes do consumo, exigir apresentação literal do critério e cobertura das evidências selecionadas. Usar fixtures e esta investigação para evitar descobrir uma falha por chamada. Não renomear eventos ambíguos, arredondar cortes ou acrescentar operações silenciosamente no plano capturado.

Nenhuma OpenAI/IA, retry, reparação por IA, planejamento real, API normal, PostgreSQL real, migration, renderização, publicação, commit ou alteração de projeto/ranking/evidências/vídeos ocorreu nesta etapa. O plano rejeitado não foi aprovado, substituído ou salvo como plano do projeto. Aguardar autorização para qualquer nova tentativa paga.
