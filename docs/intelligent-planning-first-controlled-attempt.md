# Primeira tentativa controlada do planejamento inteligente

**Resultado: REPROVADO — falha de execução por PLANNING_TIMEOUT.** A única tentativa autorizada foi enviada em 28/11/2026. O prazo local de 45 segundos encerrou a operação sem resposta utilizável do provedor. Nenhum plano foi aprovado, renderizado ou publicado; nenhuma repetição ou reparação foi executada.

O consumo remoto é **indeterminado**: não foram recebidos tokens, identificador da resposta ou confirmação de cobrança. Ausência desses registros não demonstra ausência de processamento ou cobrança pela OpenAI.

## Estado inicial e autorização

| Item | Confirmado antes da tentativa |
| --- | --- |
| Projeto | 987661bb-7914-4335-9696-b34a5f9a18f4 |
| Revisão e etapa | 13; etapa 6 |
| Status inicial | FAILED, referente à falha anterior |
| Motor | INTELLIGENT |
| Classificação | TOP_X / HUMOR / DYNAMIC |
| Narração | WITHOUT_NARRATION |
| Duração desejada | 30 s |
| Fontes | Três vídeos SOURCE autorizados, bytes/metadados/SHA-256 conferidos |
| Durações das fontes | Bicicleta 7,148 s; futebol 19,128 s; gato 5,148 s |
| Ranking | Subjetivo, três posições, referências de evidência válidas |
| Fragmento Copiar critério | Permanece literalmente salvo; não foi removido |
| Cache | Sete registros verificados: três agregados e quatro cenas |
| Preflight offline | Aprovado com as funções reais e dependências externas proibitivas |
| Plano aprovado | Ausente |
| Concorrência inicial | Nenhuma API/watcher identificado; nenhuma sessão ou advisory lock residual no banco |

O build atual foi concluído antes do bootstrap. Código de referência: commit `44d465e`. A autorização foi limitada a uma chamada ao planejador para este projeto, sem auxiliares, retries, novas tentativas, aprovação ou renderização. O PostgreSQL, inicialmente parado, foi iniciado isoladamente e confirmou saúde.

## Instância e configuração efetiva

Uma única instância NestJS, PID **16319**, foi iniciada por `npm run start`, sem watcher, com rastreamento de destinos de conexão por strace. Nenhuma credencial ou corpo de requisição foi capturado pelo rastreamento.

| Configuração | Valor efetivo |
| --- | --- |
| API_DIAGNOSTIC_MODE | false |
| YOUTUBE_COLLECTION_ENABLED | false |
| SEMANTIC_AUTO_PROCESSING_ENABLED | false |
| BACKGROUND_WORKERS_ENABLED | false |
| BACKGROUND_JOB_RECOVERY_ENABLED | false |
| YOUTUBE_PUBLICATION_WORKER_ENABLED | false |
| SHORT_PLANNING_ISOLATION_PROJECT_ID | 987661bb-7914-4335-9696-b34a5f9a18f4 |
| SHORT_PLANNING_ISOLATION_REQUEST_ID | b7aa0d2d-e07f-4886-8d54-e2eb69fcf347 |
| SHORT_PLANNING_CAPTURE_REJECTED | true |
| planningCallBudget | 1 |
| Modelo efetivo | gpt-4.1-mini |
| Timeout local do modelo | 45.000 ms; sem aumento |
| SDK retries | 0, conforme disableRetries=true e configuração do adaptador |
| Escuta HTTP | Apenas 127.0.0.1:3000 |

As variáveis foram fornecidas ao processo; `.env` não foi alterado. O log `execution-controls` confirmou projeto/UUID, orçamento 1, diagnóstico false e todos os auxiliares false. As configurações de autorização de motor pago e combinação experimental existentes foram conferidas antes de iniciar.

## Proteções e prontidão antes do POST

| Verificação | Resultado |
| --- | --- |
| Integridade dos arquivos e autorização | Aprovada na preparação offline |
| Sete entradas de cache | Chaves e conteúdo dos agregados/cenas validados; quatro observações recuperadas |
| Cache-only e semantic=false | Confirmados; análise visual não solicitada |
| Projeção otimizada/schema contextual | Ativos; 49 recursos elegíveis e 63 orientações |
| Orçamento visual/gráfico | Soma ≤12, áudio separado ≤64 |
| Captura privada | Habilitada; diretório 0700 e gravável |
| Escopo e orçamento de provedor | Projeto/UUID/modelo/schema vinculados, uma reserva, sem restituição automática |
| Chamadas auxiliares | Hooks desligados e provedores/transporte protegidos |
| GETs iniciais | /status, /shorts/options, /shorts e /shorts/:id retornaram 200 |
| Revisão retornada pelo GET | 13; motor INTELLIGENT |
| Primeira janela PostgreSQL | Zero timeouts/falhas/espera, Event Loop máximo 26 ms e p99 21 ms |
| Rede antes da chamada | Somente conexões PostgreSQL da árvore da API; sem destino externo |

O bootstrap existente executa seu DDL idempotente de inicialização; nenhum comando de migration foi invocado. Não houve alteração de código, mecanismo de autorização, modelo, timeout ou limites de pool nesta etapa.

## Contexto efetivo

A reconstrução anterior ao consumo utilizou o UUID desta sessão, o snapshot atual READ ONLY e as mesmas funções de preparação, contexto, prompt e conversão `zodTextFormat` do SDK. Dependências de análise visual/alinhamento/LLM e escrita de cache eram proibitivas nessa conferência.

| Parcela | Bytes UTF-8 |
| --- | ---: |
| System | 4.785 |
| User | 69.437 |
| Structured output do SDK | 123.414 |
| Total textual | **197.636** |

A execução real também registrou 69.437 bytes na fase PROMPT, em concordância com a conferência. O total considera as três parcelas textuais, não os envelopes HTTP ou a contagem faturável do provedor.

Os 55 recursos continuam registrados. Seis recursos foram excluídos por pré-requisitos ausentes; WATERMARK TEXT e WORD_HIGHLIGHT STATIC continuam elegíveis. Evidências, critério, posições, roteiro e preferências permaneceram intactos. A faixa heurística previamente medida de 39.173–65.287 tokens de entrada não é consumo observado desta chamada.

## Job e envio único

**Job e requestId:** `b7aa0d2d-e07f-4886-8d54-e2eb69fcf347`.

Foi enviado exatamente um POST HTTP autenticado para `/shorts/987661bb-7914-4335-9696-b34a5f9a18f4/jobs` com revision=13, o UUID autorizado, kind=PLAN, confirm=true e semantic=false. O backend respondeu **HTTP 201**. O botão da interface não foi utilizado. Os acompanhamentos posteriores foram apenas GET/leitura do banco/logs.

Horários em **America/Sao_Paulo**, 28/11/2026:

| Marco | Horário |
| --- | --- |
| Job criado | 10:03:55.076 |
| Início do preflight independente | 10:03:56.135 |
| Início da preparação | 10:03:56.147 |
| Início da fase MODEL | 10:03:57.957 |
| Cancelamento solicitado | 10:04:42.969 |
| Adaptador encerrado localmente | 10:04:42.973 |
| Cancelamento confirmado localmente | 10:04:43.015 |
| MODEL registrado como FAILED | 10:04:43.020 |
| Job concluído como FAILED | 10:04:43.043 |

## Tempos e consumo registrados

| Métrica | Observado | Evidência |
| --- | ---: | --- |
| Duração total do job | 47.967 ms | created_at → completed_at |
| Preflight independente | 0,57 ms | Evento PREFLIGHT END |
| Preparação total | 1.695,80 ms | PREPARATION END |
| Contexto inicial dos materiais | 28,90 ms | CONTEXT END, dentro da preparação |
| Recuperação semântica/cache | 60,62 ms | SEMANTIC_ANALYSIS END, dentro da preparação |
| HITs / MISSes reais | 3 / 0 | Eventos CACHE |
| Tempo das três consultas de cache | 5,73 / 1,71 / 2,61 ms | Eventos CACHE HIT |
| Contexto do planejador | 45,26 ms | CONTEXT END, após preparação |
| Preflight completo do planejador | 10,04 ms | PREFLIGHT END |
| Construção do prompt | 13,60 ms | PROMPT END |
| Operação do adaptador até settlement | **45.012,95 ms** | ADAPTER SETTLED |
| Retorno do provedor | Não recebido | Sem MODEL END/PARSING, sem requestId/usage |
| Tokens de entrada / saída | Indisponíveis | Nenhum uso de modelo retornado/persistido |
| Custo em USD | Indeterminado | Sem contagem faturada ou confirmação externa |
| Análises visuais novas | 0 | Nenhum VISUAL_REQUEST; cache-only |
| Retry / reparação automática | 0 | Um MODEL START; job terminal FAILED; orçamento e SDK sem retries |

As fases internas de contexto e cache se sobrepõem à preparação e não devem ser somadas novamente a ela. A espera do modelo teve orçamento próprio de 45 s; a preparação de aproximadamente 1,7 s não consumiu esse prazo.

A lista `usage.calls` do job contém três marcadores `intelligent-cache-hit`. Eles não representam três chamadas pagas. Não há consumo de tokens retornado nessa lista.

## Quantidade de chamadas e limites da evidência de rede

- Um POST para criar o job, um job novo e um evento MODEL START.
- Uma invocação lógica do planejador. A proteção existente admite uma reserva e um fetch autorizado para `/v1/responses`; SDK maxRetries=0, segundo fetch/redirect/chamada auxiliar bloqueados.
- Zero respostas utilizáveis do provedor, zero retries de aplicação e zero novos jobs de repetição.
- O rastreamento registrou **duas tentativas de conexão TCP na porta 443**, além de resolução DNS e conexões PostgreSQL. Tentativas de conexão TCP não equivalem a requisições HTTP nem a chamadas faturadas. O rastreamento capturou apenas connect, sem HTTP/TLS em claro, e não comprova quantos pedidos chegaram ao servidor ou se houve processamento remoto. Não se tratou esse número como duas chamadas de IA nem como prova de uma cobrança.

A quantidade comprovada pela aplicação é uma tentativa lógica autorizada, sem repetição. A recepção, processamento e cobrança remotos permanecem inconclusivos. Não foi feita chamada adicional para consultar o provedor.

## Diagnóstico da falha

**Causa confirmada:** expirou o temporizador local de 45.000 ms na fase MODEL. Ele acionou AbortController; o SDK registrou APIUserAbortError e a operação do adaptador terminou localmente em aproximadamente 45.013 ms. O job foi finalizado com código **PLANNING_TIMEOUT**, sem repetição.

Trecho de telemetria preservado:

```text
13:03:57.957Z MODEL START
13:04:42.969Z CANCELLATION REQUESTED — PLANNING_TIMEOUT
13:04:42.973Z ADAPTER SETTLED — 45012.945 ms
13:04:43.015Z CANCELLATION SETTLED — PLANNING_TIMEOUT
13:04:43.020Z MODEL FAILED — PLANNING_TIMEOUT
```

Esses timestamps do log estão em UTC; a tabela anterior faz a conversão para São Paulo.

Não houve resposta estruturada completa ou parcial disponibilizada ao adaptador. As fases PARSING e VALIDATION não foram atingidas. Portanto, **não há diagnóstico de schema, operações, textos, ranking ou timeline rejeitados nesta tentativa**. Não é possível afirmar que o servidor aceitou o schema nem que um plano inválido foi produzido.

**Não confirmado:** se a espera decorreu de transporte/conexão/TLS, latência/fila do provedor ou geração do modelo. Os logs existentes não distinguem essas causas. O nome da fase MODEL não comprova que o modelo recebeu ou estava gerando a resposta. As tentativas de conexão 443 justificam investigar também transporte, sem concluir falha de IPv6 ou indisponibilidade da OpenAI.

O cache foi recuperado, o preflight passou e não houve timeout PostgreSQL. A captura de Event Loop não mostra bloqueio de dezenas de segundos. Esses dados não sustentam atribuir a falha a análise visual repetida, contenção de pool ou preparação global acima do orçamento do modelo.

## Captura e replay

Captura privada estava habilitada, mas **nenhum artefato do job atual foi criado** em `api/storage/short-tmp/planning-rejections`. O mecanismo existente grava rejeições quando há resposta/plano capturável; neste timeout, o adaptador não disponibilizou esse conteúdo.

Consequentemente, replay offline de plano rejeitado não é aplicável a esta tentativa. Não foi inventada uma resposta, não se usou uma captura antiga de outro job e não houve reparação por IA. Logs, telemetria, snapshot inicial/final e parâmetros de entrada foram preservados para diagnóstico.

## PostgreSQL e Event Loop reais

Cinco janelas de `postgres-pools` foram registradas na API real, incluindo antes, durante e após a chamada. São amostras de janelas de 30 s, não uma medição contínua de toda ocupação instantânea.

| Métrica | Observado | Avaliação |
| --- | ---: | --- |
| Timeouts queries / workers | 0 / 0 | Sem contenção por timeout observada |
| Falhas de aquisição queries / workers | 0 / 0 | Sem postgres-acquire-failed |
| Máximo waiting queries / workers | 0 / 0 | Sem espera nos pools nas amostras |
| Worker ocupado durante MODEL | 1 | Lock/conexão legitimamente mantidos pelo ShortWorker |
| Worker ocupado após settlement | 0 | Permissão devolvida, leases vazias |
| Maior aquisição queries / workers | 39,74 / 31,74 ms | Muito abaixo do timeout de aquisição |
| Maior maxDelayMs do Event Loop | **261 ms** | Pico transitório; acima do critério de 200 ms citado na validação diagnóstica anterior |
| Maior p99DelayMs observado | 22 ms | Máximo entre janelas, não percentil agregado |
| Janela após a falha | max 29 ms; p99 22 ms | Recuperação do pico observada |
| Última janela | max 24 ms; p99 21 ms | Worker ocioso, sem leases |

O pico de 261 ms deve ser acompanhado; não é uma nova aprovação integral da infraestrutura e não explica isoladamente a espera de 45 s. Esta execução incluiu conversão/schema e strace; não é um benchmark diretamente equivalente às fixtures diagnósticas anteriores. Não houve mudança nos pools ou no controle de admissão.

## Estado final e encerramento

- Projeto continua na revisão **13**, etapa **6**, status **FAILED**, com mensagem de timeout da tentativa atual.
- Nenhum plano novo, aprovado ou pronto para revisão; não há resumo editorial de montagem porque nenhuma resposta foi obtida.
- Ranking, objeto data do projeto, três registros de arquivos e sete registros de evidência permaneceram idênticos aos iniciais. `.env` manteve o mesmo SHA-256.
- Comparação de hashes das 59 tabelas: somente `short_jobs` e `short_projects` mudaram, conforme criação/conclusão do job e atualização de status/mensagem. As demais 57 permaneceram iguais. Jobs do projeto passaram de quatro para cinco.
- Nenhuma renderização, publicação, migration, mudança de código, modelo, limite de pool ou timeout, nem commit.
- API recebeu SIGTERM após settlement e coleta das métricas. Processo, árvore npm/Nest/strace e listener 3000 encerrados; **zero sessões e zero advisory locks residuais**, confirmados em leitura PostgreSQL.
- PostgreSQL foi devolvido ao estado parado inicial após as conferências. Não foi iniciada outra API.

Os arquivos privados ficam em `/tmp/trends-stage143`, diretório 0700. `api.log`, `network.log`, snapshots e metadados têm acesso 0600. Evidências principais: `attempt.json`, `before.json`, `after.json`, `preflight.log`, `api.log`, `http-initial.json`, `submitted.json`, `post-response.json`, `get-latest.json`, `summary.json` e `network.log`. Nenhuma credencial é reproduzida neste relatório.

## Próxima ação recomendada

**Não repetir o planejamento agora e não aprovar/renderizar.** Primeiro conferir manualmente no painel de uso da OpenAI se há consumo associado ao horário da tentativa, pois não há requestId ou tokens locais para reconciliação automática. Não foi acessado esse painel nem consultada outra API nesta etapa.

Depois, avaliar um diagnóstico sem chamadas pagas para separar transporte e tempo de resposta do provedor com as evidências disponíveis. Se for necessária instrumentação adicional ou ajuste de orçamento/contexto, apresentar a alteração e seus testes antes de outra tentativa autorizada. Não aumentar o timeout arbitrariamente nem interpretar a ausência de tokens como crédito disponível sem consumo.

**Classificação final: REPROVADO por timeout de execução. Consumo remoto e causa subjacente da espera: INCONCLUSIVOS.** Uma nova chamada exige nova autorização; a autorização desta tentativa foi consumida e não será reutilizada automaticamente.
