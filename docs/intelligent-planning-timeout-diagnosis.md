# Etapa 14.4 — Timeout e orçamento do planejador inteligente

**Resultado: preparação técnica validada offline; desempenho da inferência real INCONCLUSIVO.** Nenhuma chamada de inferência, novo planejamento real, renderização ou publicação foi executada nesta etapa. A configuração padrão permanece em 45.000 ms. Uma nova tentativa paga exige nova autorização.

## Diagnóstico das evidências anteriores

Revisados `attempt.json`, `summary.json`, `api.log`, `network.log` e os snapshots privados de `/tmp/trends-stage143` (diretório 0700, metadados 0600). Job `b7aa0d2d-e07f-4886-8d54-e2eb69fcf347`, projeto `987661bb-7914-4335-9696-b34a5f9a18f4`.

**Confirmado:** o timer de `EditorialPlanningService.plan` expirou durante MODEL. AbortController acionou o cancelamento; o SDK retornou APIUserAbortError e o adaptador encerrou localmente. Não houve resposta utilizável, parsing de domínio, validação ou plano capturável. O prazo de preparação não foi descontado dos 45 s do modelo.

| Evento anterior (UTC, 28/11/2026) | Valor |
| --- | --- |
| MODEL START | 13:03:57.957Z |
| CANCELLATION REQUESTED | 13:04:42.969Z |
| ADAPTER SETTLED | 13:04:42.973Z; 45.012,95 ms |
| CANCELLATION SETTLED | 13:04:43.015Z |
| MODEL FAILED | 13:04:43.020Z; PLANNING_TIMEOUT |
| Job total / preparação | 47.967 / 1.695,80 ms |
| Prompt / cache | 13,60 ms; três HITs, zero MISSes |
| PostgreSQL | Zero timeouts |
| Event Loop | Máximo 261 ms, maior p99 22 ms |

**Não confirmado:** conexão/TLS lento, espera por headers, fila do provedor, processamento inicial do schema ou geração longa. O rastreamento antigo contém somente `connect`, duas tentativas IPv6/443 com EINPROGRESS, sem timestamps por syscall, handshake, headers ou corpo. Isso não comprova conexão estabelecida, envio HTTP, recepção pela OpenAI, duas chamadas faturadas ou falha de IPv6. O nome MODEL também não prova que a geração começou remotamente.

O contexto de 197.636 bytes e o schema de 123.414 bytes são fatores plausíveis de latência, não causa demonstrada. Não há evidência para atribuir 45 s de espera ao cache, preparação, pools ou ao pico isolado de 261 ms. Tokens e cobrança anteriores continuam indeterminados. Abort local não confirma interrupção ou estorno remoto. Nenhum artefato novo de rejeição existe para esse job; replay de plano não é aplicável.

## Conectividade sem inferência

Executado script privado `/tmp/trends-stage144/connect.cjs`, sem dotenv, chave, Authorization, corpo de prompt ou endpoint de inferência. Operações: DNS; uma conexão TLS por endereço resolvido, com SNI e certificado validado, sem dados de aplicação; um HEAD em `https://api.openai.com/`, sem redirects e com prazo de 10 s. Cada conexão TLS tinha prazo de 5 s. A primeira execução restrita retornou EAI_AGAIN; o teste foi repetido com acesso de rede autorizado, sem alterar a rede do sistema.

Resultados da execução autorizada em 28/11/2026, 17:42:20Z, Node v24.22.3:

| Destino resolvido | TCP (ms) | TLS completo (ms desde início) | Resultado |
| --- | ---: | ---: | --- |
| IPv6 2a06:98c1:58::f3 | 21,89 | 91,02 | TLS 1.3; certificado autorizado |
| IPv6 2606:4700:7::f3 | 204,96 | 634,92 | TLS 1.3; certificado autorizado |
| IPv4 172.66.0.243 | 409,28 | 706,71 | TLS 1.3; certificado autorizado |
| IPv4 162.159.140.245 | 192,84 | 258,91 | TLS 1.3; certificado autorizado |
| Node global fetch, HEAD raiz | — | HTTP recebido em 270,93 ms | Status 421 |

O 421 confirma resposta HTTP ao HEAD da raiz, não sucesso de um endpoint autenticado. Não houve inferência nem envio de chave. `HTTP_PROXY`, `HTTPS_PROXY`, `ALL_PROXY`, `NO_PROXY`, `NODE_USE_ENV_PROXY` e `NODE_OPTIONS` estavam ausentes no processo de teste; não foram registrados valores potencialmente secretos. O código do SDK usa global fetch através de guardedFetch, sem dispatcher/proxy explícito configurado pela aplicação. Isso não exclui intermediários transparentes da rede ou configurações de outro processo.

Evidência: `/tmp/trends-stage144/connectivity.json` (0600), diretório 0700. **Conectividade atual aprovada nas sondagens; desempenho da geração e causa da espera anterior permanecem inconclusivos.** Endereços e condições de rede podem mudar. Não foi consultado painel de cobrança nem endpoint autenticado.

## Mapa dos limites e correção aplicada

| Camada | Antes | Agora / semântica |
| --- | --- | --- |
| ShortWorker.execute | Timer de 30 minutos | Inalterado; teto do job, abort em shutdown/cancelamento |
| Poll de estado do job | 300 ms | Inalterado; pode abortar por estado terminal/falha de consulta |
| Health check da conexão com lock | 5 s | Inalterado; falha aborta a operação |
| ShortIntelligentService | Usava default do planejador | Lê e valida configuração no preflight independente, antes de preparar/analisar materiais |
| EditorialPlanningService | MODEL 45 s; construtor até 120 s | Default 45 s; aceita orçamento inteiro finito até 300 s |
| OpenAiLlmProvider | OPENAI_TIMEOUT_MS=120000 no ambiente observado; clamp genérico 30–300 s | Genérico inalterado; somente schema short_editorial_plan_v1 com disableRetries=true recebe o prazo explícito do planejador sem min com o genérico |
| SDK OpenAI 7.15.0 | Prazo de request min(genérico, pedido); retries=0 | Opção timeout específica igual ao orçamento; retries continuam 0 |
| Transporte | global fetch/Node; AbortSignal composto pelo SDK | Mesmo transporte, guard e orçamento físico; observação do corpo sem clone/tee ou requisição adicional |
| Cancelamento local | AbortController, grace de 1 s para observar settlement | Inalterado; adaptadores que demoram a encerrar continuam rastreados |
| Liberação de lock/lease | Worker aguarda waitForPlanningAdapters no finally | Inalterado, exercitado com fila sintética |

Nova variável em `api/.env.example`:

```dotenv
SHORT_INTELLIGENT_PLANNING_TIMEOUT_MS=45000
```

Aceita inteiro entre **1000 e 300000 ms**, inclusive. Vazio, NaN, infinito, fração, zero, negativo ou fora da faixa são rejeitados. Ausente usa 45000. O `.env` real não foi modificado. O serviço valida antes da preparação; não se trata de cancelamento dinâmico de chamada já iniciada. Testes internos do construtor ainda podem usar milissegundos para deadlines sintéticos, mas a configuração operacional tem mínimo de 1 s.

Este é o **prazo total da operação MODEL**, incluindo adaptação/schema, espera HTTP, leitura e parsing do adaptador, e não timeout por inatividade. A preparação anterior e a validação de domínio posterior permanecem fases próprias; não se promete que o job inteiro dure exatamente esse número. O teto externo do job permanece em 30 minutos. Nenhum timeout de pool, análise visual, TTS, render ou outro provedor foi ampliado.

O SDK instalado implementa timer durante fetch até headers e orçamento remanescente durante leitura/parsing da resposta. Não há deadline DNS/TCP/TLS dedicado configurado no repositório; estes ficam sujeitos ao transporte Node e ao sinal/deadline global. Limites internos do transporte podem encerrar antes, e não foram alterados nem tratados como garantia de 300 s úteis. O temporizador JS também depende de atendimento pelo Event Loop; um bloqueio síncrono longo pode atrasar o abort. Adaptador que ignora cancelamento pode continuar retendo lock até settlement; não se libera a conexão enquanto a operação local ainda está ativa.

Arquivos principais: `short.settings.ts`, `short-intelligent.service.ts`, `planning/planning.service.ts`, `planning/planning-ai.adapter.ts`, `planning/planning-telemetry.ts`, `ai/llm.provider.ts`, `ai/openai-llm.provider.ts`. Nenhuma alteração nos repositórios de locks, pools, políticas de autorização ou renderizadores.

## Telemetria realmente disponível

| Evento | O que marca | Limite da interpretação |
| --- | --- | --- |
| REQUEST_PREPARATION START/END | Entrada do adaptador OpenAI e conclusão da conversão zodTextFormat antes de responses.parse | Não mede separadamente toda serialização interna do SDK |
| TRANSPORT START | Entrada no wrapper que chama guardedFetch | Uma tentativa local; autorização pode negar antes de qualquer rede |
| TRANSPORT FAILED | Rejeição de guardedFetch/fetch | Não identifica sozinho DNS/TCP/TLS/HTTP |
| RESPONSE_HEADERS END | Fetch resolveu com Response | Headers disponíveis, inclusive em resposta HTTP de erro; não significa plano aceito |
| RESPONSE_FIRST_CHUNK END | Primeiro chunk não vazio observado ao ler body | Primeiro chunk visto pelo wrapper, não instante do primeiro byte físico na rede nem primeiro token |
| RESPONSE_BODY END/FAILED | EOF do corpo ou erro durante leitura | EOF não garante JSON/schema/plano válido |
| PARSING START/END | Parsing/normalização do contrato após retorno do SDK | O parse interno do SDK não tem timestamps próprios expostos nesse caminho |
| VALIDATION START/END/FAILED | Validação local de domínio/executor | Continua obrigatória, mesmo após structured output |
| CANCELLATION REQUESTED/SETTLED/PENDING | Cancelamento e confirmação local existente | Não confirma cancelamento remoto |
| ADAPTER SETTLED | Promise do adaptador local encerrou | Não é confirmação de ausência de cobrança |

Cada marco tem timestamp ISO sanitizado pelo mecanismo existente. As durações entre marcos podem ser calculadas; não se atribui duração DNS/TCP/TLS à inferência sem medição. Não foram criados listeners globais de diagnóstico sem correlação com o request nem substituído o dispatcher para obter esses eventos. As sondagens externas têm medidas TCP/TLS próprias, separadas da chamada anterior.

Não são registrados chave, prompt, conteúdo de chunks, headers ou URL privada. Status, headers e bytes da resposta são preservados internamente para o SDK. A leitura observada é incremental, sem cópia integral paralela; erro/cancelamento são propagados. Os callbacks de persistência são acompanhados até settlement do adaptador; falhas de telemetria não aprovam nem reexecutam o plano. Política de captura privada continua igual: somente conteúdo capturável, permissões/retenção/limites existentes. Nenhum fragmento é promovido a plano.

## Streaming: proposta, sem integração aplicada

O SDK instalado **7.15.0** oferece `responses.stream(...)`, eventos de texto e `finalResponse()` em `lib/responses/ResponseStream.d.ts`. A documentação oficial confirma streaming com Structured Outputs; a ficha de **gpt-4.1-mini** informa suporte a streaming e structured outputs. Referências: [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) e [GPT-4.1 mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini).

Proposta futura: uma única chamada responses.stream com o mesmo text.format contextual, schemaName, modelo, AbortSignal e maxRetries=0; manter a autorização e o fetch protegido dentro do escopo até o stream encerrar. Registrar primeiro evento, contagem/tamanho agregado, maior intervalo entre eventos e conclusão, sem textos. Aguardar finalResponse, verificar status completo/ausência de recusa ou truncamento, depois fazer o mesmo parsing, normalização, validação e preflight de execução. Só após isso persistir um plano revisável. Interrupção ou saída parcial nunca vira plano executável.

Um timeout **total** conta todo o stream e não se renova a cada evento; um timeout **por inatividade** mede o silêncio entre eventos. Este último precisaria de implementação e testes próprios e nunca substituiria o teto total. Eventos de progresso não garantem conclusão. Stream pode ajudar a distinguir recepção/progresso e silêncio, mas não reduz por si só latência de geração, tamanho do schema ou custo. Acumular o resultado deve respeitar limites de bytes existentes; uma captura de fragmentos exigiria política explícita, sem enfraquecer a captura atual.

A compatibilidade do fluxo completo com nosso contrato, cancelamento, captura e orçamento físico ainda precisa ser exercitada com SDK/transporte simulados antes de mudar produção. **O fluxo atual permanece responses.parse, sem streaming.**

## Testes e validação

Novas suítes: `planning-timeout.spec.ts`, `planning-timeout-worker.spec.ts`; cobertura adicional em `openai-llm.provider.spec.ts`.

- Timers simulados: resposta válida a 20 s com 45 s; válida a 60 s com 120 s; resposta além de 180 s; conexão sem resposta; resposta inválida ou interrompida após 60 s; cancelamento e sinal de shutdown.
- Prazos 45/120/180/300 s chegam ao SDK sem corte pelo timeout genérico; operações comuns continuam limitadas pelo genérico e retries do planejador permanecem zero.
- Fetch simulado: headers, primeiro chunk, EOF e erro de leitura, sem conteúdo sensível na telemetria, uma chamada física no teste.
- Worker real com banco/fila sintéticos e adaptador atrasado: deadline de 180 s e onModuleDestroy; lock e lease mantidos durante settlement, liberados depois; workspace limpo; um claim, uma geração, uma transição FAILED, timers removidos. Segundo tick durante execução não cria consumo duplicado.
- Regressão existente: SDK/fence de uma chamada, retry/redirect/auxiliares negados, locks/admissão, recuperação, adapter não cooperativo rastreado, diagnóstico/captura/replay, contratos, catálogo completo, 63 orientações, ranking, WITHOUT_NARRATION, limite visual+gráfico 12 e motores LEGACY/INTELLIGENT.

As fixtures exercitam código real com dependências simuladas; não provam latência ou cobrança da OpenAI nem uma falha real do PostgreSQL nesta etapa. O teste chamado shutdown no planejador representa o sinal; a suíte do worker também chama onModuleDestroy real. Nenhuma API NestJS real foi iniciada para os testes desta etapa.

**Build aprovado:** `npm run build --prefix api`, saída 0. **Regressão completa aprovada: 1.305 testes em 90 suítes**, 50,221 s, `npm test -- --config jest.ai-cache.config.cjs --runInBand`, saída 0. `git diff --check` aprovado. A primeira regressão restrita teve quatro falhas em dois arquivos de testes de sockets/subprocessos, com 1299 aprovados; a execução final com permissões locais adequadas passou integralmente. Logs privados: `/tmp/trends-stage144/build-final.log` e `regression-final.log`.

O SHA-256 de `api/.env` permanece igual ao snapshot anterior. Não foram abertas conexões ao banco real nem feitas escritas nos dados do projeto para esta validação. Asserções de estado terminal, locks e leases são da fila/banco simulados, não uma nova aprovação operacional da infraestrutura real.

## Orçamento recomendado para futura autorização

| Prazo | Vantagem | Risco / justificativa |
| --- | --- | --- |
| 120 s | Limita exposição e espera; permite mais que os 45 s anteriores | Pode continuar insuficiente; não há tempo de geração observado |
| 180 s | Margem intermediária para contexto/schema grandes e resposta longa; inferior ao teto de 300 s | Mantém lock e uma chamada em curso por mais tempo; sucesso não demonstrado |
| 300 s | Maior tolerância dentro do limite finito implementado | Longa retenção e exposição a processamento remoto; não justificado como primeira escolha com os dados atuais |

**Recomendação condicional: 180 s para uma única próxima tentativa, somente após autorização e revisão do possível consumo anterior.** É um orçamento experimental explícito, não uma estimativa de SLA, correção comprovada da causa ou motivo para repetir automaticamente. Se o usuário preferir limitar espera, 120 s é alternativa conservadora. Não há evidência suficiente para recomendar 300 s inicialmente. O padrão não mudou para nenhum desses valores. A decisão exige aceitar que uma chamada pode consumir sem produzir plano ou tokens locais.

## Procedimento futuro exato — não executado

Antes: conferir ausência de outra API/watcher, saúde do PostgreSQL, build/testes, revisão/ranking/fontes/cache atuais em leitura; autorização nova para um único UUID. Não reutilizar o UUID b7aa0d2d-e07f-4886-8d54-e2eb69fcf347, já consumido. Garantir configuração de isolamento/captura e chave/modelo existentes sem exibi-los. Não iniciar API normal para esse teste.

Em um terminal, após autorização específica:

```bash
cd api
umask 077
SESSION_REQUEST_ID="$(node -p 'require("node:crypto").randomUUID()')"
printf '%s\n' "$SESSION_REQUEST_ID" > /tmp/trends-next-planning-request-id
API_DIAGNOSTIC_MODE=false \
YOUTUBE_COLLECTION_ENABLED=false \
SEMANTIC_AUTO_PROCESSING_ENABLED=false \
BACKGROUND_WORKERS_ENABLED=false \
BACKGROUND_JOB_RECOVERY_ENABLED=false \
YOUTUBE_PUBLICATION_WORKER_ENABLED=false \
SHORT_PLANNING_ISOLATION_PROJECT_ID=987661bb-7914-4335-9696-b34a5f9a18f4 \
SHORT_PLANNING_ISOLATION_REQUEST_ID="$SESSION_REQUEST_ID" \
SHORT_PLANNING_CAPTURE_REJECTED=true \
SHORT_INTELLIGENT_PLANNING_TIMEOUT_MS=180000 \
npm run start > /tmp/trends-next-isolated-planning.log 2>&1
```

Não executar esse comando nesta etapa. O exemplo usa 180 s sujeito à aprovação do orçamento. O bootstrap já existente tem DDL idempotente; não é um bootstrap estritamente READ ONLY, embora não haja comando de migration. Não se deve descrevê-lo como ausência absoluta de escrita no banco.

Conferir `execution-controls`: diagnóstico false, auxiliares false, projeto/UUID exatos, budget=1, loopback. Fazer GET autenticado `/shorts/987661bb-7914-4335-9696-b34a5f9a18f4` e usar a revisão retornada, sem presumir 13. Enviar **uma vez**, por cliente local que leia o Bearer com segurança sem imprimir/registrar credenciais, o POST ao endpoint `/shorts/987661bb-7914-4335-9696-b34a5f9a18f4/jobs`:

```json
{
  "revision": 13,
  "requestId": "<UUID salvo no mesmo terminal do bootstrap>",
  "kind": "PLAN",
  "confirm": true,
  "semantic": false
}
```

13 é somente a revisão anterior; substituir pelo GET. Content-Type application/json e Authorization Bearer da chave local são obrigatórios. Não usar o botão comum, que gera UUID diferente. Acompanhar apenas GET e logs; não repetir POST em resposta ambígua. Em sucesso, somente revisar, sem aprovar/renderizar. Em falha, preservar telemetria/captura e analisar antes de qualquer nova autorização. Encerrar uma vez após settlement; conferir processos, leases e locks, sem reinícios para obter resultado melhor.

## Riscos e prontidão

**APROVADO para configuração e testes offline; prontidão operacional CONDICIONAL, geração remota INCONCLUSIVA.** Não existe garantia de saída válida em 180 s. Continua desconhecido o consumo remoto anterior. O isolamento de uma chamada é por processo; exige uma única instância. A rede pode variar; uma sonda TLS não testa schema nem inferência. O SDK/Node podem aplicar limites próprios antes do teto. Telemetria pode falhar com o banco e não mede todas as fases de rede. Um adaptador não cooperativo permanece rastreado e segura o lock em vez de permitir duplicação.

Não houve alteração de `.env`, modelo, projetos, ranking, evidências, pools, renderizadores, regras/editorial/schema, catálogo ou limites de operações. Não houve migration, commit ou inicialização de API/banco real nesta etapa. As únicas conexões externas de diagnóstico foram as sondagens sem autenticação descritas acima e a consulta à documentação oficial.
