# Etapa 13 — Validação real da infraestrutura em modo diagnóstico

## Resultado

**APROVADA para a infraestrutura em modo diagnóstico e os cenários executados.** Esta classificação não aprova o processamento normal de jobs, o planejamento pago, a qualidade editorial ou a renderização. Nenhum planejamento pago foi solicitado ou executado.

Uma única instância NestJS, PID **27147**, foi iniciada por `API_DIAGNOSTIC_MODE=true npm run start`, sem watcher e sem reinicializações. O PostgreSQL estava parado e foi iniciado isoladamente antes da validação; confirmou saúde. O banco permaneceu disponível após encerrar a API.

- Build atual concluído antes da inicialização; o próprio start também compilou o mesmo código. Código-fonte não alterado nesta etapa.
- Ambiente não produtivo: NODE_ENV ausente, confirmado na configuração e no processo; API_DIAGNOSTIC_MODE=true confirmado no processo.
- HTTP somente em 127.0.0.1:3000; socket Unix privado com pasta 0700 e socket 0600.
- Estado inicial e final: revisão 13, etapa 6, ranking com três itens, nenhum plano aprovado, último PLAN 969c9bbb-d13b-4eb1-8c43-440bf7a25fae com LIMIT_EXCEEDED. A falha preexistente do projeto não é uma falha da validação da infraestrutura.

Horários abaixo usam America/Sao_Paulo. Início dos testes: 26/11/2026, 20:21:50. Fim da observação: 26/11/2026, 20:27:02.

## Proteções verificadas

| Proteção | Resultado e evidência |
| --- | --- |
| Diagnóstico explícito | Aviso no bootstrap e flag do processo = true; nenhuma instância normal identificada |
| PostgreSQL somente leitura | Flag ativa seleciona options=-c default_transaction_read_only=on nos dois pools, inclusive substituindo opções da URL; hook pula DDL e faz SELECT 1. Verificação por configuração/código em execução e ausência de gravações; não se tentou uma escrita no banco real nem se executou SHOW dentro da sessão da API, pois o CLI não expõe essa operação |
| Coleta, IA, semântico automático | Hooks retornam antes de timers/listeners; nenhuma fase automática nos logs; nenhum destino externo no rastreamento de conexões |
| Workers e recuperação reais | Zero aquisições no pool de workers antes dos testes explícitos; sem liderança/claims/recuperação automática. Depois dos testes, aquisições permaneceram constantes durante a observação |
| Limpezas e manutenção | Hooks de limpeza e inicialização de schema protegidos; hashes das tabelas idênticos; nenhuma migration executada |
| GET não revisado | ranking-evidence retornou 403 antes do processamento; não foi contornado |
| Instrumentação | 71 janelas postgres-pools, mais amostras pelo socket durante testes e 31 amostras após testes; métricas do Event Loop e aquisição disponíveis |
| Rede | 8 tentativas de conexão TCP da árvore da API, todas exclusivamente para PostgreSQL em 127.0.0.1:5433; 0 destinos externos. strace acompanhou a árvore desde o lançamento, inclusive npm/Nest; não capturou conteúdo de autenticação |

As integrações HTTP atuais usam guardedFetch e os providers são bloqueados antes de criar clientes. Os providers das fixtures semânticas registraram zero tentativas externas. Não foram enviados pedidos à OpenAI, publicação, renderização ou jobs reais.

## Métricas e critérios

| Métrica | Valor observado | Resultado | Evidência |
| --- | ---: | --- | --- |
| Timeouts espontâneos queries/workers | 0/0 | Aprovado | metrics e logs |
| Falhas de aquisição queries/workers | 0/0 | Aprovado | metrics; nenhum postgres-acquire-failed |
| Maior espera no pool queries/workers | 0/0 | Aprovado | amostras durante e após testes |
| Event Loop máximo, todas as amostras/janelas | 75 ms | Abaixo de 200 ms | histogramas da API |
| Maior p99 observado | 33 ms | Abaixo de 50 ms | histogramas da API |
| Deadlocks acumulados antes/depois | 0/0 | Aprovado | pg_stat_database |
| HTTP 5xx nos GETs de validação | 0 | Aprovado | 159 GETs revisados |
| Tabelas com dados diferentes | 0 | Aprovado | hashes e contagens de todas as 59 tabelas |
| Sessões de aplicação/auditoria residuais | 0 | Aprovado | pg_stat_activity após encerramento |
| Socket removido e processo encerrado | Sim | Aprovado | filesystem e processos do host |

Os p50/p95 do Event Loop não são expostos pela instrumentação atual e não foram inventados. Os valores p99 de diferentes janelas não foram tratados como um percentil agregado único: a tabela informa o maior p99 observado.

## Concorrência dentro da API real

| Teste | Líderes | Consumidores concluídos | Permissões temporárias | Máximo ocupado | Máximo aguardando pool | Maior espera admissão (ms) | Workers ocupados ao concluir |
| --- | ---: | --- | ---: | ---: | ---: | ---: | ---: |
| workers4 | 4 | 6/6 | 2 | 6 | 0 | 55 | 0 |
| workers5 | 5 | 6/6 | 1 | 6 | 0 | 99 | 0 |

Ambos os testes foram acionados pelo CLI e usaram o pool real da instância. Os seis consumidores receberam permissão; não houve starvation no cenário finito. As permissões terminaram com active=0 e waiting=[]; os locks sintéticos foram liberados. Não houve consulta/claim de jobs.

Amostragem antes/durante/depois: 25 amostras em workers4 e 22 em workers5, além das métricas internas de cada cenário. A ocupação máxima do pool de consultas durante todos os cenários foi 1. Uma consulta GET podia estar legitimamente ativa no instante de uma amostra após workers4; não era conexão de worker vazada e não persistiu na observação.

Exclusão mútua PostgreSQL verificada adicionalmente em duas sessões de auditoria somente leitura, com chave diagnóstico exclusiva: primeiro try_lock=true, segundo simultâneo=false, segundo após liberação=true. Não se disputaram locks da aplicação. Isso confirma a semântica do advisory lock no PostgreSQL real, não a execução normal dos workers nem o protocolo de claim distribuído. A admissão das fixtures é uma instância isolada da mesma classe WorkerAdmission; não altera a admissão de produção.

## Pipeline semântico no processo real

Fixtures em memória, com serialização/publicação interceptada em memória e sem cache persistido. GETs /status e /shorts/:id foram executados em paralelo.

| Fixture | Duração pipeline | Event Loop máximo | Event Loop p99 | Máximo anterior à correção | Isolado citado na solicitação | Etapa 12 isolada |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| 350 | 1147 ms | 27 ms | 25 ms | 3.165 ms | 33 ms | 104 ms |
| 757 | 6107 ms | 46 ms | 23 ms | 12.793 ms | 78 ms | 73 ms |

Não houve regressão significativa observada. As execuções não são um benchmark de cargas idênticas: fixtures, cache em memória, concorrência de GETs e instrumentação variam; a comparação é indicativa. As metas de atraso foram atendidas nesta execução.

| Fase | 350 vídeos (ms) | 757 vídeos (ms) |
| --- | ---: | ---: |
| preparation | 4 | 4 |
| embeddings-and-entities | 5 | 8 |
| clustering | 343 | 3919 |
| cache-and-existing-topics | 1 | 3 |
| association-initial | 8 | 55 |
| naming | 0 | 0 |
| consolidation | 243 | 1102 |
| association-final | 1 | 5 |
| publications-and-cache | 15 | 78 |
| persistence | 504 | 914 |

A preparação da fixture ocorre antes do cronômetro do pipeline. A fase persistence não mede gravação PostgreSQL real. Somas das fases podem diferir da duração total por arredondamento e instrumentação.

## Latência HTTP

Método GET, autenticação existente, chave mantida somente em memória. Valores em ms, percentis empíricos por ordem das amostras.

| Etapa | Quantidade | Status | p50 | p95 | p99 | Máximo |
| --- | ---: | --- | ---: | ---: | ---: | ---: |
| initial | 4 | 200 | 22.4 | 30.07 | 30.07 | 30.07 |
| guard-proof | 1 | 403 | 4.16 | 4.16 | 4.16 | 4.16 |
| workers4 | 8 | 200 | 9.25 | 15.04 | 15.04 | 15.04 |
| workers5 | 7 | 200 | 6.65 | 16.85 | 16.85 | 16.85 |
| semantic350 | 21 | 200 | 10.09 | 47.21 | 55.23 | 55.23 |
| semantic757 | 88 | 200 | 10.29 | 51.59 | 80 | 80 |
| observation | 31 | 200 | 1.82 | 3.28 | 4.23 | 4.23 |

/status, /shorts/options, /shorts e /shorts/:id responderam 200 na validação inicial. O projeto retornou ranking salvo com três itens e diagnóstico LIMIT_EXCEEDED do último job. Há sete registros de evidência persistida para o projeto, confirmados em consulta de leitura; a rota dedicada ranking-evidence permaneceu bloqueada com 403, conforme a allowlist. O teste não regenerou nem revalidou essas evidências.

## Teste combinado e limites

O controle existente rejeita dois comandos sintéticos de trabalho simultâneos com DIAGNOSTIC_BUSY. Por isso não foi executado pipeline757 + workers no mesmo instante. A limitação foi confirmada na implementação; não se modificou código nem se contornou a restrição. Os GETs e métricas foram concorrentes com cada teste individual.

Workers reais, recuperação de jobs, idempotência de efeitos externos, planejamento inteligente pago, renderização e publicação permanecem fora do escopo: estão deliberadamente desativados. Não se simulou indisponibilidade do PostgreSQL nesta etapa nem se alteraram sessões da API para forçar falha; a recuperação após falha de conexão continua com a evidência isolada da etapa anterior, não uma nova aprovação real.

## Observação e encerramento

Observação após os testes: **303.5 segundos**, 31 amostras espaçadas em cerca de 10 s, mais logs periódicos. Zero workers ocupados e zero timeouts em todas as amostras. Conexões ociosas foram fechadas pelo próprio pool; não se alteraram os limites 4/6 ou seus timeouts.

RSS inicial 137.2 MiB; pico observado após fixtures 386.4 MiB; final 138.3 MiB. Houve aumento transitório das fixtures e retorno após coleta de lixo; não se observou crescimento anormal sustentado nesta janela. Isso não é um teste prolongado de vazamento de memória.

Encerramento por SIGTERM exclusivamente do PID da API, com shutdown hooks ativos. Processo, árvore npm/Nest/strace e socket verificados após saída. Zero sessões residuais, zero advisory locks, zero deadlocks novos. Não houve restart para melhorar resultados.

## Integridade

Hashes MD5 sobre a agregação ordenada dos registros JSONB e contagens de **59 tabelas públicas / 88430 registros**, comparados antes e depois com a API encerrada. Todas as consultas de auditoria foram somente leitura. O hash SHA-256 de api/.env também permaneceu igual. Esses hashes verificam os dados SQL visíveis, não arquivos de mídia byte a byte, páginas físicas ou estatísticas internas do PostgreSQL.

| Tabela | Registros antes | Hash MD5 antes | Comparação final |
| --- | ---: | --- | --- |
| ai_analyses | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| content_assets | 36 | f1e1d78e02c64d239a6ad0479ebfc847 | Igual |
| content_editing_analysis_cache | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| content_editing_plan_events | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| content_editing_plans | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| content_generation_runs | 5 | 11a2440fe9be37b22f8f27b20328e57a | Igual |
| content_project_audio | 1 | cacfbade195176fe9016926b65f323fa | Igual |
| content_project_editing | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| content_project_subtitles | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| content_publication | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| content_publication_destinations | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| content_publication_generations | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| content_publication_thumbnails | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| content_scene_audio | 14 | deddf8a34905f93d2df5b9214dfe5056 | Igual |
| content_scene_visuals | 17 | 4acde72cd22245430dd63089d06c174f | Igual |
| content_schema_migrations | 17 | 69c2ecbcda94dc0720e95ddc629331e3 | Igual |
| content_subtitles | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| content_video_renders | 4 | 487845af892593d3d67fe450dc83711d | Igual |
| short_files | 12 | 1437bb33cbe302916a2be5373a61b3d7 | Igual |
| short_intelligent_evidence | 7 | b7489df61321bee4ea4b9c9d1515fc0d | Igual |
| short_jobs | 27 | 093e2d837218c741f8108aedccebc20b | Igual |
| short_projects | 4 | bbc542aaaa414301579d0d4bdb167e1f | Igual |
| short_reference_analyses | 2 | f5036ca72be4eceee8b52e99f76aaeae | Igual |
| short_storage_cleanup | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| video_remix_analyses | 2 | c5ccbda12b7c1703b0b908e0a6542029 | Igual |
| video_remix_caption_alignments | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| video_remix_deliveries | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| video_remix_discovery_cache | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| video_remix_discovery_rate | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| video_remix_exports | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| video_remix_files | 1 | b67c548ee5f35e63c1d2c3be710c0d98 | Igual |
| video_remix_finalization_jobs | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| video_remix_narrations | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| video_remix_projects | 1 | 4ffb2abd6b85d92169369ebbaec62c70 | Igual |
| video_remix_review_events | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| video_remix_reviews | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| video_remix_scene_frames | 63 | 9e6698b6e0bfd7cde9436d3db652f3ce | Igual |
| video_remix_scenes | 21 | afa5d60e25d942841a3337283a2ae7cc | Igual |
| video_remix_script_revisions | 8 | 5ae1905cfc86b43fc3dea9c19fbf833d | Igual |
| video_remix_script_segments | 5 | 7c7680312d3e642235de75e00c2cb833 | Igual |
| video_remix_scripts | 1 | 77745e562981776dffaa3d70a7ba4a58 | Igual |
| video_remix_segment_candidates | 15 | dd30990d255579605df644d50a825ce1 | Igual |
| video_remix_sources | 1 | c245c84caa0df205df425c082eb8e47d | Igual |
| video_remix_storage_cleanup | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| video_remix_story_jobs | 6 | a3ae5102a3cb87ff777dd960f2263d2f | Igual |
| video_remix_timelines | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| youtube_automation_rules | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| youtube_channel_connections | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| youtube_collection_regions | 10 | e83c94b511bcb3347786859d850b9d85 | Igual |
| youtube_oauth_states | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| youtube_publication_events | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| youtube_publications | 0 | d41d8cd98f00b204e9800998ecf8427e | Igual |
| youtube_semantic_processing_runs | 349 | f979e926d580781eb4e33fccb7cd271d | Igual |
| youtube_semantic_topics | 3429 | 7b000530800be653399641e251063f45 | Igual |
| youtube_video_embeddings | 3402 | 8c99577ea7a6797ec31faa38b3b441b1 | Igual |
| youtube_video_metric_snapshots | 68566 | f522d189783d61b6cc972e5ca92ac2d2 | Igual |
| youtube_video_regions | 4502 | 624efc38b69cf6ae4a05ae332be0cffd | Igual |
| youtube_video_topics | 4500 | 38f5d42ad0715acdb243d574f2694fbf | Igual |
| youtube_videos | 3402 | 6a22541f2c03f1c244eddb9369d80578 | Igual |

## Evidências privadas

Arquivos locais com acesso restrito: /tmp/stage13-api.log (bootstrap e telemetria), /tmp/stage13-network.* (destinos de conexão), /tmp/stage13-before.json e stage13-after.json (hashes), /tmp/stage13-results.json (amostras e respostas sanitizadas), /tmp/stage13-lock-proof.json, /tmp/stage13-shutdown.json e /tmp/stage13-build.log. O retorno completo do projeto foi mantido somente em /tmp/stage13-project-get.json, privado, sem reprodução neste relatório. Logs não incluem a chave de acesso ou credenciais PostgreSQL.

Nenhum código, .env, projeto, ranking ou limite de pool foi alterado; nenhuma migration ou commit realizado. Este relatório é o único arquivo de entrega desta etapa. Próxima etapa depende de autorização; não será disparado outro planejamento pago automaticamente.
