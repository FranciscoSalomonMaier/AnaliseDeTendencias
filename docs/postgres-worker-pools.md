# PostgreSQL: pools de consultas e workers

## Diagnóstico e escopo

Na inspeção local, PostgreSQL estava saudável, com `max_connections=100`. Dez sessões do cliente da aplicação tinham início compatível com o mesmo bootstrap. Quatro locks persistentes foram identificados: `content-images:worker`, `content-tts:worker`, `content-subtitles:worker`, `content-video:worker`. Uma amostra anterior tinha seis sessões com advisory locks, incluindo locks transitórios. Não foi possível confirmar pelo namespace de processos quantas instâncias da API estavam ativas.

O código confirmava dois problemas de capacidade:

- Consultas e sessões reservadas por locks usavam o mesmo pool de dez conexões. Alguns workers retinham uma conexão e aguardavam outra para consultar/persistir. Quando as dez estavam ocupadas, a aquisição interna expirava em cinco segundos.
- `AiModule` e `YoutubeModule` registravam separadamente `PostgresDatabaseService`, permitindo dois pools independentes de até dez conexões por processo. A contagem de sessões abertas não prova que ambos atingiram o máximo.

Também havia caminhos de falha de inicialização que devolviam uma sessão com lock ao pool sem destruí-la. Isso é um defeito de ciclo de vida confirmado no código; não foi demonstrado que todas as sessões observadas eram vazamentos. Sessões reservadas intencionalmente pelos quatro líderes são uso legítimo.

O teste sintético reproduziu esgotamento do pool compartilhado em 5.002 ms. Isso confirma o mecanismo de contenção, mas os logs históricos não permitem atribuir cada timeout a um ocupante específico.

## Orçamento por processo

| Uso | Antes | Agora |
| --- | --- | --- |
| Consultas/transactions | Compartilhava dez slots com líderes | Quatro slots próprios |
| Sessões de workers | Compartilhavam os mesmos dez slots | Seis slots próprios |
| Instâncias do serviço DB | Dois registros de provider | Um provider exportado por DatabaseModule |
| Timeout de aquisição | 5.000 ms | 5.000 ms |
| Limite servidor | 100 | Sem alteração |

Limites definidos em `PostgresDatabaseService.limits`; nenhuma variável de ambiente foi alterada/adicionada. O teto combinado é dez por processo. Para N processos, reservar até `10*N`, além de ferramentas, manutenção e outras aplicações. Não executar dez instâncias simplesmente porque o servidor aceita cem conexões: é necessário deixar margem para os demais clientes.

| Worker | Conexões reservadas |
| --- | --- |
| Imagens | Uma enquanto líder |
| Narração | Uma enquanto líder |
| Legendas | Uma enquanto líder |
| Renderização de conteúdo | Uma enquanto líder |
| Publicação YouTube | Uma enquanto líder, se integração configurada |
| Criar Short (LEGACY/INTELLIGENT) | Uma durante o ciclo de trabalho |
| Remix análise, roteiro, montagem e revisão | Uma por ciclo ativo, cada um |
| Repositório de edição inteligente | Uma durante o callback protegido |

Os workers transitórios compartilham os slots restantes. Com cinco líderes, existe um slot transitório disponível. Isso limita concorrência deliberadamente, sem elevar o teto total. Uma tentativa que expira antes de obter conexão não inicia o callback nem uma chamada paga. Nem todos os workers podem executar simultaneamente; o isolamento garante capacidade para as consultas normais mesmo nesse cenário. Callbacks transitórios não devem adquirir outro slot do mesmo pool de workers.

Locks de curta duração ligados a requisições/transações permanecem no pool normal. Operações com aquisição aninhada nesse pool ainda merecem acompanhamento sob carga; esta correção não muda todas as transações da aplicação.

## Instrumentação

`metrics()` e o log `postgres-pools` a cada 30 segundos reportam, por pool: total, idle, busy, waiting, acquisitions, failures, timeouts, lastAcquireMs e maxAcquireMs. Os leases mostram rótulo, idade e perda de conexão, sem SQL, projetos ou credenciais. Falhas de aquisição registram também o tempo decorrido e uma amostra dos pools. `busy` significa conexão fora do pool, não necessariamente consulta SQL ativa.

`application_name`: `trends-api-queries` / `trends-api-workers`. Para identificar instâncias, agrupar também por `client_addr`, portas e início das sessões. Um lease antigo de líder é esperado; não classificar sua idade isoladamente como vazamento.

## Recuperação e encerramento

- Os mesmos advisory locks de sessão e SQL de claim são preservados.
- Erros de conexão marcam o lease como perdido; workers transitórios com AbortController recebem cancelamento. Os líderes não iniciam novas claims após detectar a perda.
- Inicialização transitória falha não impede a instalação do polling. Narração/render/legendas/imagens retomam aquisição controladamente; publicação tenta novamente em cinco segundos.
- Antes de readquirir liderança, aguarda-se trabalho local ainda em andamento. Não se reexecuta automaticamente uma operação paga ambígua. A política anterior de marcar operações interrompidas como falhas é mantida.
- Sessões reservadas são destruídas após falha e na liberação final; um lock não retorna silenciosamente como sessão idle reutilizável.
- Shutdown habilitado em Nest: interromper polling, sinalizar cancelamento onde suportado, aguardar trabalho iniciado, liberar sessões e então encerrar ambos os pools em `onApplicationShutdown`.
- A fila de imagens descarta closures ainda não iniciadas no shutdown e aguarda as iniciadas antes de liberar liderança. A recuperação persistida segue a política anterior.

Advisory locks não são fencing tokens distribuídos. Perder uma sessão não garante cancelar instantaneamente uma chamada externa já recebida pelo provedor. A correção preserva as claims e os locks existentes; não promete exactly-once externo durante partições. Nenhuma IA, renderização de projeto ou publicação real foi executada para validar esta mudança.

## Validação

- `npm run build` em `api`.
- `npm test -- --config jest.ai-cache.config.cjs --runInBand` em `api` (mocks/fixtures).
- `node test/database/pools.integration.cjs` em `api`: exige PostgreSQL do compose local e acesso ao Docker. Consulta a senha do container sem imprimi-la. Não inicia Nest, não executa DDL/migrations nem altera tabelas.

Integração real sintética: dez slots do desenho anterior produzem timeout; seis leases de workers do desenho novo coexistem com 24 SELECTs normais (84 ms, máximo observado de quatro conexões normais); esgotamento do pool de workers registra waiting e timeout; dois clientes disputam o mesmo lock com um vencedor; destruição/falha libera o lock; término de uma sessão criada pelo teste detecta perda e permite reconexão; pools fecham com zero conexões/leases. São medições locais, não benchmark de carga real.

Não reiniciar a API automaticamente como parte destes testes: seu bootstrap normal executa rotinas de recuperação de jobs existentes. Aplicar o novo código requer o reinício habitual e observar os logs de métricas sob a carga real antes de redimensionar.

Resultado final: build aprovado; 80 suítes / 1.159 testes aprovados, incluindo os 11 novos testes offline de pools, falhas de startup, recuperação dos quatro líderes, destruição de leases e shutdown da fila de imagens. O teste de integração PostgreSQL foi aprovado separadamente. A suíte existente cobre LEGACY e INTELLIGENT com fixtures; não foi executado processamento real de nenhum projeto.

## Arquivos desta correção

- `api/src/database/postgres-database.service.ts`: dois pools, métricas, leases e encerramento.
- `api/src/database/database.module.ts`: provider único.
- `api/src/database/postgres-workers.spec.ts`: testes offline.
- `api/test/database/pools.integration.cjs`: integração somente com sessões/locks sintéticos.
- `api/src/ai/ai.module.ts`, `api/src/sources/youtube/youtube.module.ts`: importação do provider único.
- `api/src/main.ts`: hooks de shutdown.
- `api/src/content-assets/content-asset.repository.ts`, `content-assets.service.ts`, `image-generation.queue.ts`: sessão líder, recuperação, bloqueio sem lease e espera de operações iniciadas.
- `api/src/content-narration/narration.repository.ts`, `content-narration.service.ts`: sessão líder e recuperação.
- `api/src/content-subtitles/subtitle.repository.ts`, `subtitle.service.ts`: sessão líder e recuperação.
- `api/src/video-render/render.repository.ts`, `video-render.service.ts`: sessão líder, recuperação e cleanup antes de claims.
- `api/src/youtube-publishing/youtube-publication.worker.ts`: recuperação da liderança e shutdown.
- `api/src/short-creation/short.worker.ts`: conexão do ciclo no pool de workers e sinalização de perda.
- `api/src/video-remix/remix-analysis.worker.ts`, `remix-story.worker.ts`, `remix-assembly.worker.ts`, `remix-review.worker.ts`: pool de workers e sinalização de perda.
- `api/src/content-intelligent-editing/editing-plan.repository.ts`: callback de worker no pool dedicado.
- Este relatório.

Outras alterações já presentes no working tree pertencem às etapas anteriores e foram preservadas. Nenhum `.env`, migration, dado de projeto, regra editorial ou implementação de renderizador foi modificado por esta correção. Não houve commit.

## Complemento: timeouts após a separação dos pools

Os logs enviados após o reinício (22/11/2026, 00:13, horário de São Paulo) mostraram a correção inicial incompleta para a carga real: workers `total=6,busy=6,waiting=4`, com timeouts acumulados. Havia quatro líderes legítimos e duas sessões de workers transitórios. Consultas normais também apareciam ocupadas. As mensagens sobre migrations eram avisos genéricos dos catches; o evento concreto era `postgres-acquire-failed`, não uma prova de migration ausente.

A leitura de `pg_stat_activity` durante o problema mostrou as dez sessões em `idle/ClientRead`: quatro líderes, uma sessão normal cuja última consulta era de embeddings, três consultas de claim e dois workers cuja última consulta era `pg_try_advisory_lock`. Não havia SQL ativo esperando lock naquele instante. Posteriormente, outra amostra já não tinha advisory locks ativos; nenhuma sessão da aplicação foi terminada por esta investigação.

Foi identificado outro mecanismo de contenção: `TopicClusteringService.groupSemantically` executava todas as comparações e fusões sincronamente na thread principal. `SemanticTopicsProcessor` mantinha legitimamente uma sessão com advisory lock durante o processamento de regiões. O agrupamento bloqueava callbacks de rede, timers e devoluções de conexões dos demais serviços, mesmo quando o PostgreSQL já havia respondido.

Reprodução offline sem IA/banco: 757 vídeos sintéticos, vetores de 256 dimensões, agrupamento síncrono em 18.031 ms; um timer de zero milissegundos só executou após 18.032 ms. Isso confirma o defeito de agendamento no código. Os logs históricos não mediram o event loop diretamente; não é possível atribuir todos os timeouts exclusivamente a esse cálculo, nem afirmar que cada região real demorou o mesmo que a fixture.

Correção complementar, sem alterar limites ou regras de classificação:

- O algoritmo foi extraído para um único gerador determinístico. A API síncrona existente continua disponível.
- O processador semântico usa o caminho cooperativo: entre linhas das comparações, após uma fatia de aproximadamente 8 ms, entrega execução ao event loop via `setImmediate`. Esse valor é orçamento de CPU por fatia, não aumento de timeout. Não usa apenas microtasks.
- Comparações, thresholds, tie-breaks, membros, ordenação e centroides não mudaram.
- O evento `semantic-clustering` mede duração por região e quantidade de vídeos.
- `postgres-pools.eventLoop` mede `maxDelayMs` e `p99DelayMs` via `monitorEventLoopDelay`, com reset a cada log periódico. Esses valores serão observáveis após reiniciar com o novo build.

Teste de concorrência complementar (`node test/database/semantic-concurrency.cjs`, em `api`): 757 vídeos sintéticos, 256 dimensões, seis leases de workers ocupados; agrupamento cooperativo retornou oito clusters e atendeu 1.406 SELECTs normais durante o cálculo. Maior duração de SELECT: 107 ms; maior intervalo observado pelo timer periódico: 60 ms; zero timeouts do pool normal. O agrupamento completo durou 36.085 ms nessa execução, simultânea à regressão de testes; a correção promove responsividade, não promete reduzir o tempo total de CPU.

Arquivos adicionais desta etapa:

- `api/trends/topic-clustering.service.ts`: algoritmo compartilhado e execução cooperativa.
- `api/trends/semantic/semantic-topics.processor.ts`: uso cooperativo e duração por região.
- `api/trends/semantic/semantic-scheduling.spec.ts`: seis testes de equivalência, validação e atendimento de callbacks.
- `api/test/database/semantic-concurrency.cjs`: CPU sintética concorrente com SELECTs.
- `api/src/database/postgres-database.service.ts`: métricas de event loop.

A contenção legítima entre workers longos continua possível: seis slots não permitem todos os workers simultaneamente quando líderes reservam quatro/cinco. Esta etapa elimina o bloqueio síncrono reproduzido; não transforma o teto de conexões em concorrência ilimitada. Após reiniciar, acompanhar waiting/timeouts junto de maxDelayMs/p99DelayMs antes de propor outro dimensionamento ou mecanismo de admissão de polling. Outras fases síncronas do processador também devem ser investigadas se o atraso continuar alto.

Validação complementar final: build aprovado e regressão offline aprovada com 81 suítes / 1.165 testes. Nenhuma chamada real à IA, migration, alteração de `.env`, mudança em projetos, reinício da API ou commit foi realizado nesta investigação complementar.
