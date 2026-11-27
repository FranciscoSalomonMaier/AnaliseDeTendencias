# Etapa 14 — Prontidão funcional do planejamento inteligente

## Resultado: NÃO PRONTO para uma tentativa paga isolada

O projeto, o cache e o preflight estão tecnicamente aptos para submeter um plano ao modelo. **Ainda não há procedimento seguro na API normal atual que garanta uma única chamada paga, sem consumo global não relacionado ao projeto.** O bootstrap normal inicia imediatamente a coleta YouTube e o pipeline semântico de tendências, que pode gerar embeddings/nomeações pagos. O modo diagnóstico impede esses processos, mas também impede o próprio planejamento pago; não deve ser usado para contornar essa proteção.

Esta é uma limitação concreta dos hooks existentes, não um novo diagnóstico geral de infraestrutura. Não foi implementada nenhuma correção, refatoração ou configuração adicional nesta etapa. A aprovação da infraestrutura na Etapa 13 permanece válida para seu escopo.

Há também riscos conhecidos de rejeição do modelo: o JSON Schema não exprime todas as restrições relacionais do domínio e ainda oferece alguns recursos sem insumos neste projeto. Eles continuam sendo rejeitados pelo backend, sem correção silenciosa.

## 1. Estado do projeto confirmado em leitura

Projeto `987661bb-7914-4335-9696-b34a5f9a18f4`:

| Item | Estado atual |
| --- | --- |
| Revisão / etapa | 13 / 6 |
| Status | FAILED, referente à rejeição anterior |
| Motor | INTELLIGENT |
| Classificação | TOP_X / HUMOR / DYNAMIC |
| Narração | WITHOUT_NARRATION |
| Alvo | 30 segundos, 1080 × 1920, 30 FPS |
| Roteiro | Aprovado |
| Fontes | Três arquivos SOURCE, pertencentes ao projeto, com declaração de direitos registrada |
| Ranking | Três posições, critério explicitamente subjetivo e referências existentes |
| Cache | Sete registros: três agregados visuais e quatro resultados de cenas |
| Último PLAN | 969c9bbb-d13b-4eb1-8c43-440bf7a25fae, FAILED, LIMIT_EXCEEDED |
| Plano aprovado / plano inteligente atual | Não / inexistente |
| Uso anterior registrado | 71.863 tokens de entrada + 4.592 de saída = 76.455 |
| Contador de PLAN INTELLIGENT | 3 de limite padrão 10; quatro jobs totais do projeto |
| Filas consultadas | Nenhum QUEUED/RUNNING/PENDING/GENERATING identificado nas filas auditadas |

As durações das fontes são 7,148 s, 19,128 s e 5,148 s: total **31,424 s**. Para atingir 30 s, o modelo precisa escolher cortes compatíveis; não pode manter tudo nem depender de truncamento posterior.

**Revisão editorial recomendada:** o critério salvo termina literalmente com `Copiar critério`. Esse fragmento faz parte do texto atualmente autorizado e poderá ser mostrado no vídeo, pois o validador exige reprodução exata. Não foi removido. Se o usuário decidir corrigir esse texto, será uma alteração de ranking/revisão: será necessário repetir o preflight e usar a nova revisão na solicitação futura.

Declaração de direitos e hashes técnicos não são validação jurídica da reutilização.

## 2. Correções mantidas no código atual

| Restrição | Prompt / schema / domínio |
| --- | --- |
| Visual + gráficos ≤ 12 | Constante central RESOURCE_COMPOSITION_MAX_OPERATIONS; fórmula explícita no prompt/plannerContract; validação local na fase BUDGET, caminho visualOperations + graphicOperations |
| Limites individuais | Visual até 12; gráficos até 12; áudio até 64; até oito aliases de clips. O limite combinado continua adicional aos individuais |
| Fontes autorizadas | Schema contextual enumera IDs reais de vídeo; contexto exige grants; validador confirma existência e autorização |
| Aliases | Candidatos clip1…clip8; aliases utilizados devem estar declarados; ID de arquivo não vira alias automaticamente |
| CONCAT | Dois a oito aliases; valida ordem/grafo, entradas consumidas e composição final; preserva o primeiro alias, não cria alias com nome da operação |
| Duração | Literal do alvo no schema contextual; composição e sobreposições validadas pelo compilador temporal, com tolerância de frame |
| Áudio | Relógios original/final separados, intervalos dentro de fonte e alvo; áudio original deve acompanhar spans visuais; orçamento sonoro separado |
| Textos gráficos | Oito textos exatos autorizados nesta projeção; rótulos/posições vinculados ao ranking, critério literal quando exigido |
| Ranking obrigatório | Decisões RANKING_CRITERION e RANKING_ITEMS obrigatórias, ambas SATISFIED; critério, rótulos, posições e evidências conferidos localmente |
| Fabricação humorística | COMEDIC_FABRICATION continua FORBIDDEN e exige decisão SATISFIED significando ausência da fabricação, não autorização para inventar acontecimentos |
| WITHOUT_NARRATION | NARRATION excluído do schema contextual; sem faixa de voz/alinhamento nesta entrada; domínio também rejeita narração |
| Executor | Limite central compartilhado; fixtures passam pela validação e compilação visual usada pelo executor. Nenhum vídeo foi renderizado nesta etapa |

Arquivos e funções principais:

- `api/src/short-creation/planning/planning-contract.ts`: planningContract.
- `planning-context.ts`: buildPlanningContext, grants, catálogo e bindingDecisions.
- `planning-prompt.ts`: buildPlanningPrompt, orçamento combinado e regras explícitas.
- `planning.schema.ts`: planningLimits e planningResponseSchema.
- `planning-model.schema.ts`: planningProviderSchemaForContext, resourceTarget e contextualParameters.
- `planning-validator.ts`: validatePlanningResponse, validações de gráficos, ranking e áudio; `planning-temporal.ts`: aliases, grafo e timeline.
- `api/src/short-creation/resources/editing-resource.schema.ts`: constante oficial; `execution/execution-compiler.ts`: compilação usada pelo executor.

**Não há equivalência integral entre JSON Schema e validação local.** Cada array aceita até 12 no schema; ele não representa a soma de dois arrays. A regra da soma é transmitida ao modelo e aplicada pelo backend. Declaração efetiva de aliases, consumo no grafo, duração após operações, sincronização, decisões obrigatórias e cobertura de evidências também dependem de validação local. Não se afirmou que o servidor de IA garante essas relações.

### Recursos incompatíveis ainda oferecidos

Todos os 55 recursos estão tecnicamente disponíveis no ambiente inspecionado (FFmpeg 7.0.2, FFprobe e dependências gráficas locais). Disponibilidade técnica não significa aplicabilidade ao projeto:

- O catálogo textual continua enviando **55 recursos** completos.
- O schema contextual oferece **52**, excluindo BACKGROUND_MUSIC, SOUND_EFFECT e NARRATION porque não existem fontes desses papéis.
- CAPTIONS ainda aparece sem timedText/voz; WORD_HIGHLIGHT permite variantes SYNC, sem timestamps/voz. O backend rejeitaria essas escolhas com TIMED_TEXT_INVALID/TEXT_EVIDENCE_INVALID. WORD_HIGHLIGHT estático pode ser permitido quando reproduzir texto autorizado.
- IMAGE_OVERLAY, LOGO e WATERMARK permanecem no schema mesmo sem imagens fornecidas. Uma referência a imagem inexistente seria rejeitada por SOURCE_UNAUTHORIZED.

Isso não impede um plano válido que use os recursos apropriados. Porém, prompt, schema e validador não eliminam todas as escolhas previsivelmente inválidas antes da chamada. Não houve filtragem adicional, remoção de regras ou alteração das validações.

## 3. Replay e fixtures

A captura original continua presente, 46.731 bytes, diretório 0700 e arquivo 0600, proprietário UID 1000. SHA-256 coincide com o registrado na investigação anterior:

`a725139d6684fc514d8dee4ffecf223ede1cc58fa99691048f1711b51df72d03`

Criada em 22/11/2026 01:42:53 UTC; expiração em 23/11/2026 01:42:53 UTC. Já está expirada. Não foi alterada, copiada para renovar retenção nem revalidada ignorando a política.

O CLI existente foi executado e terminou com **saída 1**, recusando carregar/revalidar o artefato. A investigação local da carga identificou **ARTIFACT_INCOMPATIBLE**: a checagem de build/contrato ocorre antes da checagem de expiração. Portanto, existem duas condições impeditivas conhecidas: incompatibilidade de build e expiração. Não foi possível fazer replay completo do plano antigo no build atual.

A rejeição histórica permanece LIMIT_EXCEEDED. O relatório anterior documentou 12 operações visuais + 6 gráficas = 18, além de três operações de áudio fora da soma. Isso é evidência histórica, **não um replay realizado nesta etapa**. Outros problemas históricos de aliases, textos, ranking e áudio permanecem documentados em `docs/planning-compatibility.md`.

Foram executadas as fixtures existentes, sem modelo e sem renderização:

```bash
cd api
npm test -- --config jest.ai-cache.config.cjs --runInBand --testPathPatterns='planning-compatibility|planning-recovery|planning-preflight|planning-prompt-budget'
```

**68 testes / quatro suítes aprovados.** Cobrem orçamento 12/13, aliases/CONCAT, áudio e duração, textos, ranking/critério, fabricação, schema contextual, preflight, captura/retenção e recuperação de diagnósticos. Não foi gerado um novo plano para o projeto real.

## 4. Prompt atual e estimativa de tokens

Reconstrução offline a partir dos registros atuais e dos arquivos reais, usando as funções do contexto, prompt e conversão do schema pelo SDK instalado. Nenhuma aplicação NestJS foi iniciada. FFprobe leu metadados; FFmpeg executou somente consultas de versão/filtros/codecs. A verificação gráfica usa uma pequena amostra de texto em memória; não produz vídeo ou arquivo de mídia.

| Parcela | Bytes UTF-8 |
| --- | ---: |
| System prompt | 4.785 |
| User prompt | 201.831 |
| Formato estruturado/schema enviado pelo SDK | 137.447 |
| Soma textual das parcelas | **344.063** |
| Catálogo completo, dentro do user prompt | 124.753 |
| Conhecimento editorial | 33.119 |
| Mapeamento conhecimento/recursos | 17.700 |
| Capacidades técnicas | 8.376 |
| Input do projeto | 8.514 |
| plannerContract | 7.128 |
| Mapeamento de preferências | 1.569 |
| Observações, dentro do input | 4.191 |

Há **63 orientações**, três decisões vinculantes e quatro observações visuais no contexto. As sete entradas de cache não são sete observações enviadas ao modelo.

O catálogo textual e o formato/schema somam aproximadamente **76%** dos bytes considerados. Há repetição de contratos de parâmetros entre catálogo e structured output, e de regras entre conhecimento, mapeamentos e decisões vinculantes. As observações visuais representam aproximadamente 1,2% do total; removê-las não resolveria a maior parcela do consumo e prejudicaria a fundamentação. Nenhuma informação foi removida.

O planejamento usa **gpt-4.1-mini**, pois ShortSettings.model prioriza SHORT_CREATION_MODEL → VIDEO_REMIX_SCRIPT_MODEL → VIDEO_REMIX_ANALYSIS_MODEL → OPENAI_MODEL. SHORT_CREATION_MODEL está ausente e VIDEO_REMIX_SCRIPT_MODEL está definido. OPENAI_MODEL=gpt-5.6-luna não é o modelo efetivo deste planejador.

Não há tokenizer BPE de LLM instalado no backend nem tiktoken no Python local. Sem instalar dependências ou chamar provedor, a heurística de 3–5 caracteres/token, aplicada a **341.108 caracteres** de prompt + schema, resulta em aproximadamente **68.222–113.703 tokens de entrada**. É uma faixa indicativa, não contagem exata, limite contratual ou estimativa de faturamento garantida: o provedor pode contabilizar o schema de forma diferente.

O último uso real registrado foi 71.863 de entrada e 4.592 de saída. O teto atual de saída é 16.000 tokens; não é previsão de saída. Não houve nova chamada para validar aceitação remota do schema/modelo.

### Custo

Nenhum preço de entrada/saída está configurado no `.env` auditado. Portanto, **não há estimativa confiável em dólares com base nos preços configurados**. Não foram inventadas tarifas nem tratados bytes como tokens faturados.

Com preços confirmados Pi/Po em USD por milhão de tokens, a estimativa seria:

`custo = (tokens_entrada × Pi + tokens_saída × Po) / 1.000.000`

Para uma projeção conservadora de operador, usar a faixa heurística de entrada e lembrar que a saída pode atingir 16.000; isso não cria um limite de gastos automático. Cache de evidências local evita análise visual, mas não implica desconto de prompt caching no provedor.

## 5. Cache: sete registros verificados

- Os três arquivos têm tamanho e metadados atuais compatíveis com os registros e declaração de direitos. SHA-256 dos bytes reais foi recalculado em leitura.
- As chaves dos três agregados coincidem com os hashes atuais, modelo efetivo e configuração ECONOMIC, incluindo versão, até seis segmentos por fonte/18 frames por fonte nesta configuração.
- `ShortSemanticService.enrich` foi executado offline com o snapshot do cache em memória, cacheOnly=true e dependências de análise/alinhamento proibitivas. Resultado: **três HITs, quatro observações, zero chamadas externas e zero escritas**.
- Os quatro resultados granulares de cenas também coincidem com suas chaves, intervalos e timestamps amostrados; schema e validSceneResult aprovados.
- Ranking: posições 1, 2, 3 apontam para scene-0-0, scene-1-1 e scene-2-0, respectivamente; todas existem. buildPlanningContext + preflightPlanningContext aprovados.
- O cache depende de projeto, bytes, modelo e configuração/versionamento, não do número da revisão isoladamente. Sua compatibilidade com a revisão 13 foi confirmada pelas fontes e referências atuais; a revisão não é uma chave mágica de validade.
- WITHOUT_NARRATION não fornece áudio NARRATION; o caminho de alinhamento não foi executado e não há TTS no planejamento.
- A soma das durações das fontes excede o alvo em 1,424 s; isso é tarefa do plano, não invalidade do cache.

Para TOP_X, prepare solicita cacheOnly mesmo quando há marcação de análise. Com semantic=false, a próxima tentativa reutiliza o cache; falta/invalidez deve causar CACHE_EVIDENCE_REQUIRED/CACHE_EVIDENCE_INVALID **antes da chamada do planejador**, sem análise paga automática de reposição.

Trocar arquivos/bytes, modelo, configuração de análise ou versão pode invalidar as chaves. Reordenar fontes pode mudar IDs derivados de observações e exigir revisão das referências do ranking. Para outros tipos com analyze=true, podem existir chamadas visuais/transcrição; isso não se aplica ao contexto atual sem narração e em cacheOnly.

## 6. Captura privada na próxima rejeição

SHORT_PLANNING_CAPTURE_REJECTED=true está configurado. Ambiente não é produção; a captura está habilitada pelo mecanismo existente. SHORT_PLANNING_DIAGNOSTIC_MODE é uma flag diferente de API_DIAGNOSTIC_MODE: a primeira é apenas a permissão adicional de captura em produção e não habilita diagnóstico seguro da API.

- Diretório atual 0700; arquivo atual 0600; dono correto.
- Limites: 2 MiB por arquivo, 32 arquivos, retenção 24 h, limpeza ao iniciar e a cada 60 s.
- Sem endpoint público; o mecanismo privado não usa StorageProvider. Não há servidor estático expondo esse diretório no código inspecionado.
- O artefato expirado poderá ser removido no próximo bootstrap normal pela política de limpeza; não se alterou sua retenção.
- Replay exige build/contrato/contexto compatíveis e artefato não expirado. Preservar o build da sessão paga e analisar prontamente uma rejeição, sem editar o artefato.
- Captura não está garantida para toda falha: exige resposta/entrada utilizável, espaço e limites; ausência de resposta após timeout pode impedir preservar um plano completo. Falha de gravação gera REJECTED_CAPTURE_FAILED, sem aprovar o plano.

## 7. Inicialização normal controlada: bloqueio atual

Configurações de planejamento disponíveis: OPENAI_API_KEY presente (valor não exposto), motor/pagamento habilitados, allowlist TOP_X/HUMOR/DYNAMIC, modelo gpt-4.1-mini e captura true. Há margem no contador 3/10. Não há jobs pendentes nas filas consultadas.

Timeout do modelo: **45.000 ms**, separado da preparação visual/cache. OPENAI_TIMEOUT_MS=120000 não transforma esse prazo em 120 s: o adaptador passa 45 s e o SDK usa o menor prazo. Última chamada registrada completou em aproximadamente 37.545 ms; esse tempo não garante a próxima chamada dentro de 45 s. Não se aumentou timeout.

Retentativas do planejamento: **zero automáticas**, disableRetries=true e SDK maxRetries=0. Um job inválido permanece FAILED. AbortSignal/telemetria e controle de settlement continuam presentes; uma resposta tardia deve ser investigada antes de repetir. A política de outros serviços no bootstrap pode ser diferente.

Bloqueio confirmado:

1. `YoutubeCollector.onApplicationBootstrap` chama collect imediatamente e agenda o timer. Usa a API oficial do YouTube e emite atualização.
2. `SemanticTopicsProcessor.onApplicationBootstrap` chama process imediatamente, agenda 60 s e escuta atualizações.
3. Faltando embeddings ou havendo mudança de textos, process pode chamar generateEmbeddings; clusters ambíguos podem chamar TopicNamingService.nameAmbiguous/IA.
4. Os checkpoints são locais ao processo; conteúdo recém-coletado pode introduzir material novo. Cache existente não garante ausência de consumo global futuro.
5. Não foi encontrada configuração independente para impedir esses dois processos mantendo o ShortWorker e o provedor do planejamento ativos. API_DIAGNOSTIC_MODE bloqueia tudo, inclusive a chamada desejada.

Logo, iniciar normalmente agora não satisfaz a exigência de uma tentativa paga isolada. Remover a chave, falsificar modelos ou contornar o modo diagnóstico não é solução. A menor ação futura seria um controle explícito e pontual para não agendar coleta/semântica globais durante a sessão funcional, mantendo o worker necessário; **depende de autorização para alteração e testes**, não foi implementada. Não se propõe nova refatoração dos pools ou do pipeline cooperativo.

## 8. Procedimento futuro exato, condicionado à resolução do bloqueio

**Não executar os comandos/requisição abaixo na configuração atual sem resolver o isolamento e obter autorização da tentativa paga.**

1. Confirmar nenhuma API em execução; build atual; filas sem jobs pendentes; cache/ranking/revisão novamente conferidos. Se o critério for editado, não reutilizar revisão 13.
2. Confirmar que os processos globais estão explicitamente impedidos de agendar/consumir IA, sem usar diagnóstico seguro para o planejamento.
3. Na pasta api, uma única instância, sem watcher, logs privados:

```bash
umask 077
API_DIAGNOSTIC_MODE=false SHORT_PLANNING_CAPTURE_REJECTED=true npm run start > /tmp/trends-single-planning.log 2>&1
```

Este comando só define modo normal e captura; **sozinho não resolve o isolamento dos coletores globais**. Não há flag existente a acrescentar para garantir essa condição hoje.

4. Fazer GET autenticado de /shorts/987661bb-7914-4335-9696-b34a5f9a18f4 e confirmar novamente revisão, fontes, estado e ausência de operação concorrente.
5. Após autorização específica, uma única solicitação a `POST /shorts/987661bb-7914-4335-9696-b34a5f9a18f4/jobs`, com Authorization Bearer da chave local e Content-Type application/json:

```json
{
  "revision": 13,
  "requestId": "<UUID novo, único e registrado para esta tentativa>",
  "kind": "PLAN",
  "confirm": true,
  "semantic": false
}
```

O placeholder deve ser substituído por UUID real antes da solicitação. A revisão deve ser a atual. Registrar o mesmo requestId e não gerar outro UUID para repetir uma solicitação com resposta HTTP ambígua: o backend faz idempotência por requestId. No frontend, cada novo clique gera outro UUID; por isso clicar apenas uma vez em **Gerar novo plano com IA (consome API)**, com a análise desmarcada, sem usar renderização/aprovação.

6. Acompanhar somente GETs, logs short-planning e métricas postgres-pools. O job deve mostrar CACHE HIT, PREFLIGHT, MODEL, PARSING e VALIDATION; requestId do provedor, uso e tempos devem ser registrados quando retornados. Não imprimir prompts, credenciais ou JSON completo nos logs públicos.
7. Sucesso deve produzir READY_FOR_REVIEW, não aprovação ou renderização automática. Se falhar, não reenviar: registrar diagnóstico/uso e executar replay no artefato novo, dentro de 24 h e com o mesmo build.
8. Encerrar a sessão controlada. A aprovação do plano e a renderização exigem decisão posterior.

## 9. Integridade e evidências desta etapa

Comparação final por serialização canônica recursiva e SHA-256 dos registros lidos: projeto, quatro jobs, três arquivos e sete registros de evidência permaneceram iguais. SHA-256 de api/.env inalterado. O SHA-256 do artefato coincide com a evidência histórica.

Arquivos privados de auditoria: /tmp/stage14-snapshot.json, stage14-state.json, stage14-analysis.json, stage14-context.json, stage14-replay.log, stage14-fixtures.log e stage14-integrity.json. O contexto completo foi mantido privado e não enviado a um provedor.

Nenhum código ou .env foi alterado. Nenhuma migration, chamada à OpenAI, análise visual nova, job, planejamento pago, renderização de vídeo, aprovação ou commit foi executado. Nenhuma API normal ou de diagnóstico foi iniciada nesta etapa. Este relatório é a entrega de prontidão; a execução paga permanece aguardando autorização e resolução do bloqueio.
