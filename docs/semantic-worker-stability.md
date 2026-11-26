# Estabilidade: pipeline semântico e admissão de workers

## Resultado e escopo

Correção implementada e validação isolada **APROVADA**. Validação da infraestrutura completa com a API real: **INCONCLUSIVA**. A API permaneceu parada; não foi executado um novo bootstrap NestJS com a configuração real. Os testes não iniciam a aplicação, coleta, filas de projetos, renderização ou provedores de IA.

Não houve edição de `.env`, execução de migrations, alteração de contratos HTTP, mudanças nos limites dos pools, commits ou chamadas externas de IA. Os limites permanecem quatro conexões normais, seis de workers e timeout de aquisição de 5.000 ms por processo.

## Causas tratadas

1. O agrupamento principal já cedia ao Event Loop, mas associação, consolidação, nova associação, cache, publicações e serialização ainda podiam bloquear a thread por segundos.
2. Quatro líderes ocupam conexões continuamente; seis consumidores temporários disputavam os dois slots restantes. Com publicação YouTube configurada, resta apenas um slot. Polls podiam esperar no próprio pool e expirar, mesmo sem jobs.

Os ciclos posteriores já demonstravam recuperação dos workers; esta correção mantém o mecanismo de recuperação, incluindo a espera de 60 segundos após erro real do `EditingAnalysisWorker`.

## Cooperação sequencial

`CooperativeBudget` executa lotes com orçamento aproximado de oito milissegundos e usa `setImmediate` entre lotes. Não usa paralelismo ou apenas microtasks. A ordem de decisões, desempates e somas dos centroides permanece sequencial.

A cobertura inclui preparação/fingerprint, entidades, associação inicial, consolidação, associação final, construção do cache/publicações, ordenações, centroides e serialização das publicações e embeddings. A ordenação cooperativa é estável; a associação escolhe o mesmo máximo e desempate por ID que a ordenação anterior. A serialização preserva os bytes JSON dos DTOs persistidos testados, incluindo datas e campos opcionais, sem mudar schemas ou SQL de persistência.

Entidades, chaves canônicas, hashes, heurísticas e fallbacks usam caches limitados à execução. O estado não é compartilhado entre execuções ou atualizado no banco por esses caches. A frequência da coleta e os checkpoints existentes permanecem iguais.

O evento `semantic-phase` registra `region`, `phase` e `elapsedMs` para preparação, embeddings/entidades, clustering, carregamento de cache/tópicos, associação inicial, naming, consolidação, associação final, publicações/cache e persistência. O repositório também mede `serialization-publications`. Tempo de fase inclui cooperação e I/O; **não equivale a tempo bloqueado**. O atraso do Event Loop continua sendo medido separadamente em `postgres-pools.eventLoop`.

## Admissão antes da conexão

`WorkerAdmission` é uma fila FIFO **local ao processo**, identificada por consumidor, com no máximo um ticket por consumidor. Um poll sem permissão retorna imediatamente por `WorkerAdmissionDeferred`, preservando sua posição para os próximos polls. Não há promessa aguardando permissão nem conexão PostgreSQL reservada nessa espera.

São admitidos:

- Dois consumidores temporários com quatro líderes reservados.
- Um consumidor temporário quando o YouTube está configurado, reservando o quinto líder.

A detecção usa as mesmas quatro credenciais consideradas por `YoutubePublishingSettings.configured`. Isso acompanha a ativação existente do worker, inclusive quando uploads estão desabilitados, mas o worker configurado ainda mantém liderança.

Consumers: análise, roteiro, montagem e revisão Remix, Criar Short e análise de edição inteligente. A permissão é liberada em `finally`, incluindo falha ao conectar e falha do callback. Cancelamento remove o ticket pendente; shutdown fecha a admissão e aguarda as operações já iniciadas antes de encerrar os pools.

Polls vivos renovam seu ticket a cada tentativa, mantendo a posição. Tickets abandonados expiram após 5.000 ms sem renovação; esse prazo não aumenta o timeout de conexão. Com polls regulares e operações finitas, consumidores novos não ultrapassam os que já aguardam. Um ticket cancelado ou abandonado não bloqueia a fila permanentemente. Não existe promessa de preempção de um job em andamento.

A deferral por capacidade é normal, não um erro PostgreSQL: não gera aviso de migration e não ativa o backoff de 60 segundos. Erros reais continuam seguindo os tratamentos anteriores.

O FIFO não altera os SQLs de claim, a ordem dos jobs dentro de cada fila, as chaves dos advisory locks ou a exclusão entre montagem/revisão. Não estabelece prioridade editorial entre jobs.

### Múltiplas instâncias

A admissão não coordena processos NestJS diferentes. Cada processo conserva seu orçamento de até dez conexões; o total deve ser dimensionado por instância. A exclusão global continua dependendo dos advisory locks PostgreSQL e das claims existentes. O teste com dois serviços de banco/admissões independentes confirmou um único vencedor para o mesmo lock sintético.

## Validação

Build aprovado. Regressão offline: **84 suítes e 1.182 testes aprovados**. Os novos testes cobrem FIFO com um/dois slots, ausência de starvation nas fixtures, ticket cancelado/abandonado, fechamento, liberação após falha de aquisição/callback, recuperação do polling dos cinco workers e recuperação de edição após 60 segundos.

### Equivalência do pipeline completo

`pipeline-stability.cjs` carrega versões congeladas do processador e clustering anteriores (`*.fixture`) e compara com a implementação atual. Usa fixtures de 350 e 757 vídeos com **1.536 dimensões**, mais oito vídeos de tema ambíguo para validar fallback e datas de retry. UUIDs e relógio de negócio são determinísticos durante a comparação; os timers e `performance.now()` continuam reais.

Asserções: mesmos clusters e centroides, IDs e associações, ordenação, memberships, cache de classificação, publicações e bytes JSON. Provedores externos são proibidos pelo harness. A persistência é interceptada em memória; apenas SELECTs de diagnóstico/concorrência vão ao banco local.

Medição integrada final, com cinco líderes e seis consumidores sintéticos concorrentes:

| Medição | 350 antes | 350 depois | 757 antes | 757 depois |
| --- | ---: | ---: | ---: | ---: |
| Pipeline completo | 3.573 ms | 2.534 ms | 18.591 ms | 13.535 ms |
| Event Loop máximo | 3.165 ms | 33 ms | 12.793 ms | 78 ms |
| Event Loop p95 | 57 ms | 21 ms | 19 ms | 19 ms |
| Event Loop p99 | 3.165 ms | 25 ms | 27 ms | 25 ms |
| SELECTs concorrentes após correção | — | 124 | — | 724 |
| Maior latência de SELECT | — | 131 ms | — | 122 ms |
| Entrega do sinal programado para 100 ms | 105 ms | 110 ms | 100 ms | 111 ms |

As cargas concorrentes são ativadas na execução corrigida, não no controle anterior, para evitar que o bloqueio conhecido mantenha operações de teste presas. As medidas são locais, não um benchmark de produção nem garantia de latência. O p99 pode ocultar uma pausa longa e rara; avaliar também o máximo.

Durante a execução corrigida, os seis consumidores receberam permissão. Máximo de seis conexões de workers ocupadas, zero espera no pool e zero timeouts. Após cancelar o polling sintético: zero permissões ativas e tickets pendentes; cinco leases de líderes ainda legitimamente ocupados. Ao fechar o harness: zero leases/conexões remanescentes.

Sinais de cancelamento/timers são atendidos durante o cálculo. Isso não cria um endpoint de cancelamento do processamento semântico nem prova interrupção instantânea de uma chamada externa já recebida por um provedor.

### Integração de admissão e locks no PostgreSQL local

`admission.integration.cjs` usa apenas sessões sintéticas, advisory locks, SELECTs e término de uma sessão criada pelo próprio teste. Não executa código de workers reais ou SQL de alteração de projetos.

| Caso | Slots temporários | Consumidores atendidos | Máximo W | Maior latência normal | Timeouts espontâneos |
| --- | ---: | ---: | ---: | ---: | ---: |
| Quatro líderes | 2 | 6 | 6 | 51 ms | 0 |
| Cinco líderes | 1 | 6 | 6 | 46 ms | 0 |

Exclusão mútua, conexão perdida, readmissão/reconexão, cancelamento de ticket e shutdown aprovados. Duas admissões independentes disputando o mesmo lock produziram uma única claim sintética. O script anterior `pools.integration.cjs` também passou, incluindo esgotamento intencional e liberação física após falha do callback. Os timeouts provocados deliberadamente nesse teste não são falhas espontâneas da aplicação.

### Dados existentes

Verificação final por SELECTs: os hashes de `short_projects`, `short_jobs`, `short_files` e `short_intelligent_evidence` do projeto `987661bb-7914-4335-9696-b34a5f9a18f4` coincidem com o baseline anterior ao trabalho. Revisão 13, ranking presente, `planApproved=false`, último job `969c9bbb-d13b-4eb1-8c43-440bf7a25fae` ainda `FAILED/LIMIT_EXCEEDED`. Nenhuma sessão sintética permaneceu aberta; contador de deadlocks consultado igual a zero.

## Comandos de reprodução

Executar em `api`, com PostgreSQL do compose saudável e acesso autorizado ao Docker:

```sh
npm run build
npm test -- --config jest.ai-cache.config.cjs --runInBand
node test/database/admission.integration.cjs
SYNTHETIC_POSTGRES=1 node test/semantic/pipeline-stability.cjs
SYNTHETIC_POSTGRES=1 SYNTHETIC_WORKER_LEADERS=5 node test/semantic/pipeline-stability.cjs
```

Os harnesses obtêm a senha do container sem imprimi-la e não carregam `.env`. Não executar `nest start` como substituto desses testes: o bootstrap real possui coleta, recuperação de filas e processamento semântico com persistência.

## Arquivos desta correção

| Arquivos | Causa tratada |
| --- | --- |
| `api/trends/semantic/cooperative.ts` | Orçamento de CPU, ordenação estável, centroides e JSON cooperativos |
| `api/trends/semantic/semantic-run-cache.ts` | Repetição de extração de entidades, primárias e chaves |
| `api/trends/semantic/semantic-topics.processor.ts` | Cooperação em preparação, associações, caches e publicações; duração por fase |
| `api/trends/semantic/topic-consolidation.ts` | Consolidação sequencial cooperativa |
| `api/trends/semantic/topic-naming.service.ts` | Memoização por execução de hashes, heurísticas e fallback |
| `api/trends/semantic/semantic-topics.repository.ts` | Serialização extensa antes da transação, com métricas |
| `api/trends/topic-clustering.service.ts` | Cooperação também na validação dos vetores e centroides finais |
| `api/src/database/worker-admission.ts` | FIFO local, capacidade reservada, cancelamento e expiração de tickets |
| `api/src/database/postgres-database.service.ts` | Admissão antes da conexão, liberação em falhas/shutdown e métricas |
| `api/src/video-remix/remix-analysis.worker.ts`, `remix-story.worker.ts`, `remix-assembly.worker.ts`, `remix-review.worker.ts` | Adiar polls sem capacidade, sem alertas de banco; cancelamento da admissão |
| `api/src/short-creation/short.worker.ts` | Mesmo tratamento para Criar Short |
| `api/src/content-intelligent-editing/editing-analysis.worker.ts`, `editing-plan.repository.ts` | Preservar backoff para falha real e propagar sinal de encerramento |
| `api/src/database/worker-admission.spec.ts`, `worker-recovery.spec.ts`, `postgres-workers.spec.ts` | Testes de capacidade, justiça, recuperação e liberação |
| `api/trends/semantic/cooperative.spec.ts` | Equivalência das operações cooperativas |
| `api/test/semantic/pipeline-stability.cjs`, `processor-before.fixture`, `clustering-before.fixture` | Comparação integral e medição com carga concorrente |
| `api/test/database/admission.integration.cjs` | Integração real somente com sessões/locks sintéticos |
| Este documento | Resultados e limites da validação |

Alterações anteriores do working tree foram preservadas e não devem ser atribuídas automaticamente a esta correção.

## Riscos e próximos critérios

- Falta observar um bootstrap real, com seus módulos, dados e configurações, sem executar trabalhos pagos. Os testes sintéticos não aprovam a infraestrutura completa.
- Cooperação limita lotes, mas não é isolamento de CPU: GC, strings individuais muito grandes e parsing do driver ainda podem afetar latência. As fixtures não cobrem todo volume possível de dados.
- Um consumidor com operação longa mantém sua permissão até terminar. A justiça da admissão pressupõe polls vivos e operações finitas, com os cancelamentos/timeouts já existentes.
- Advisory locks não são fencing tokens distribuídos e não garantem cancelar instantaneamente efeitos externos após perda de sessão.
- O contador de deferrals pode crescer normalmente sob carga: é adiamento antes da conexão, não timeout do pool.

Resultado final: **APROVADO nos testes isolados e integrados sintéticos; INCONCLUSIVO para a API real**. Não foi autorizado nem disparado outro planejamento pago.
