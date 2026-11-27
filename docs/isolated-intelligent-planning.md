# Isolamento do planejamento inteligente e auditoria do prompt

Os controles da Etapa 14.1 estão implementados e testados offline. O projeto permanece na revisão 13; a preparação com os registros atuais recuperou quatro observações em três HITs de cache, sem escrita no banco e sem chamada ao modelo. **Prontidão técnica condicional para uma tentativa isolada**, sujeita à autorização do usuário, a uma única instância da API e à conferência do estado imediatamente antes da sessão.

Não houve chamada real à OpenAI, planejamento novo, renderização, publicação, migration, commit ou alteração de `.env`, projeto e ranking. O prompt, regras e biblioteca não foram alterados. Somente o container PostgreSQL existente foi iniciado para as leituras READ ONLY; a API não foi iniciada.

## Configurações implementadas

| Configuração | Padrão | Efeito |
| --- | --- | --- |
| YOUTUBE_COLLECTION_ENABLED | true | Controla bootstrap e timer de coleta YouTube. |
| SEMANTIC_AUTO_PROCESSING_ENABLED | true | Controla bootstrap, timer e listener de atualizações do pipeline global. |
| BACKGROUND_WORKERS_ENABLED | true | Controla filas auxiliares de imagens, narração, legendas, render, análise/roteiro/montagem/revisão Remix, edição inteligente e limpeza de arquivos. |
| BACKGROUND_JOB_RECOVERY_ENABLED | true | Pausa a inicialização/recuperação e os consumidores auxiliares, incluindo publicação, para não consumir filas sem sua inicialização segura. Não muda o worker Criar Short normal. |
| YOUTUBE_PUBLICATION_WORKER_ENABLED | true | Pausa integralmente o worker de publicação, incluindo liderança e automação. Continua respeitando credenciais e YOUTUBE_UPLOADS_ENABLED existentes. |
| SHORT_PLANNING_ISOLATION_PROJECT_ID | ausente | Junto do requestId, ativa a sessão restrita ao projeto. |
| SHORT_PLANNING_ISOLATION_REQUEST_ID | ausente | UUID novo e previamente escolhido; não pode corresponder a job já persistido no bootstrap. |

Flags aceitam apenas `true`/`false`; vazio em uma flag booleana é erro de configuração. IDs podem ficar vazios no exemplo; se um estiver preenchido, ambos precisam ser UUIDs válidos. Configurações normais mantêm os padrões anteriores. Os controles são definidos no início do processo; não são um mecanismo de cancelamento dinâmico de operações já iniciadas.

A sessão isolada força coleta, semântica, workers auxiliares, recuperação e publicação a false, mesmo se suas flags forem true. O modo diagnóstico mantém precedência e continua bloqueando o provedor; não pode ser usado para liberar planejamento pago. O bootstrap registra `execution-controls` com estados efetivos, escopo e orçamento, sem credenciais. API isolada escuta somente 127.0.0.1.

## Proteções de consumo

- O guard global permite apenas as leituras seguras existentes (`/status`, `/shorts`, `/shorts/options`, `/shorts/:id`) e POST `/shorts/<projeto-autorizado>/jobs`. Autenticação local e verificação de proprietário continuam valendo. Edição de ranking, upload, render e publicação ficam bloqueados na sessão.
- Enqueue exige kind PLAN, UUID exato autorizado, projeto exato, motor INTELLIGENT e análise visual desativada. A checagem do motor real ocorre dentro da trava do projeto antes de inserir o job.
- ShortWorker isolado mantém pool, admissão, advisory lock, health check e liberação no finally. Consulta somente esse UUID/projeto PLAN QUEUED/INTELLIGENT. Não recupera RUNNING antigos, não consome jobs de outros projetos e não executa limpeza histórica.
- Preparação isolada recusa analyze=true antes de preparar materiais. Para o TOP_X atual, cacheOnly permanece obrigatório; ausência/invalidez de cache rejeita antes do modelo. WITHOUT_NARRATION e ausência de faixa de voz evitam alinhamento/TTS.
- AsyncLocalStorage vincula autorização ao método de planejamento, ao projeto, ao job e ao modelo. OpenAiLlmProvider exige schema `short_editorial_plan_v1`, zero retries e ausência de imagens; embeddings e provedores de voz/imagem/alinhamento rejeitam o isolamento.
- O orçamento é de uma tentativa de chamada por processo e é reservado antes de construir o cliente, sem reembolso por falha. O transporte compartilhado admite somente um POST ao endpoint oficial `/v1/responses`, dentro da autorização ativa; segunda tentativa física e redirects são bloqueados. SDK recebe maxRetries=0. Chamadas fora do escopo, inclusive YouTube/OAuth, são bloqueadas.
- Não existe reparação automática nem fallback pago. Uma falha encerra a tentativa. O limite é de quantidade de chamadas, não um teto monetário ou garantia de plano válido.
- Limpeza periódica das capturas rejeitadas não é iniciada na sessão isolada. A gravação privada de eventual nova rejeição continua disponível, sujeita aos limites já existentes. O ciclo normal mantém sua política anterior.

## Procedimento futuro para uma única tentativa

**Não foi executado. Requer autorização específica antes de iniciar a API funcional ou enviar o POST pago.**

1. Confirmar uma única instância e ausência de watcher/API normal. Nenhuma outra instância pode consumir o mesmo banco durante a sessão. Conferir revisão, ranking, arquivos e cache novamente. Revisar o sufixo do critério antes da sessão, se desejado.
2. Na pasta `api`, gerar um UUID novo para a sessão. Ele deve ser o mesmo no comando e no POST; nunca reutilizar um UUID de job existente. Registrar o UUID em lugar privado. O bootstrap rejeita UUID já persistido.
3. Inicializar sem watcher, depois do build aprovado, com as variáveis abaixo fornecidas somente ao comando:

```bash
cd api
umask 077
SESSION_REQUEST_ID="$(node -p 'require("node:crypto").randomUUID()')"
API_DIAGNOSTIC_MODE=false \
YOUTUBE_COLLECTION_ENABLED=false \
SEMANTIC_AUTO_PROCESSING_ENABLED=false \
BACKGROUND_WORKERS_ENABLED=false \
BACKGROUND_JOB_RECOVERY_ENABLED=false \
YOUTUBE_PUBLICATION_WORKER_ENABLED=false \
SHORT_PLANNING_ISOLATION_PROJECT_ID=987661bb-7914-4335-9696-b34a5f9a18f4 \
SHORT_PLANNING_ISOLATION_REQUEST_ID="$SESSION_REQUEST_ID" \
SHORT_PLANNING_CAPTURE_REJECTED=true \
npm run start > /tmp/trends-isolated-planning.log 2>&1
```

O comando não altera `.env`. Guardar o UUID antes do comando em primeiro plano; usar outro terminal apenas para GET/POST. Não criar outro UUID para repetir uma resposta HTTP ambígua. Chave, modelo, motor pago e combinação autorizada continuam dependendo das configurações existentes do backend. O UUID da reconstrução offline não é um job criado e não deve ser confundido com autorização para executar.

4. Confirmar no log `execution-controls`: todos os auxiliares false, projeto/UUID corretos e planningCallBudget=1. Fazer GET autenticado `/shorts/987661bb-7914-4335-9696-b34a5f9a18f4`; usar a revisão retornada.
5. Após autorização, enviar uma vez ao POST `/shorts/987661bb-7914-4335-9696-b34a5f9a18f4/jobs`, com Authorization Bearer da chave local e Content-Type application/json:

```json
{
  "revision": 13,
  "requestId": "<mesmo SESSION_REQUEST_ID escolhido no bootstrap>",
  "kind": "PLAN",
  "confirm": true,
  "semantic": false
}
```

Revisão 13 é a observada agora; substituí-la se houver edição. O botão comum da interface gera UUID próprio e não recebe o UUID da sessão; neste teste usar a requisição explícita acima. Não clicar repetidamente para tentar contornar a autorização.

6. Acompanhar somente GET e logs. Sucesso deve resultar em plano pronto para revisão, sem aprovar ou renderizar. Registrar job/provider requestId, duração e tokens se retornados. Em falha, não repetir; preservar build/captura nova e analisar offline dentro da retenção. Encerrar a API com SIGINT após a observação.

O orçamento em memória não é um coordenador distribuído. Um segundo processo normal conectado ao mesmo banco não recebe a proteção desta sessão. A trava e o UUID evitam claim duplicado nos caminhos normais, mas não substituem a exigência operacional de uma única instância. Reiniciar com outro UUID é uma nova autorização, não continuação automática da tentativa anterior.

## Medição atual do prompt

Reconstrução offline com as funções reais prepare, enrich em cacheOnly, buildPlanningContext, buildPlanningPrompt e conversão zodTextFormat do SDK instalado. O snapshot veio de transação REPEATABLE READ READ ONLY. O acesso de enrich foi substituído por leituras do snapshot; escrita e dependências de análise/alinhamento/LLM eram proibitivas. Metadados e SHA dos arquivos foram conferidos durante a preparação; as cópias temporárias foram removidas. FFprobe e consultas locais de capacidades foram usados sem renderização.

| Parcela | Bytes UTF-8 |
| --- | ---: |
| System | 4.785 |
| User | 201.842 |
| Structured output do SDK | 137.458 |
| Total textual | **344.085** |

O contexto tem 341.130 caracteres Unicode. A diferença de 22 bytes em relação aos 344.063 da Etapa 14 decorre do identificador desta reconstrução refletido no input e no schema contextual, sem alteração do código do prompt. A medição exclui envelopes HTTP e não equivale ao payload faturável do provedor.

Não há tokenizer BPE compatível instalado: ausência de tiktoken Python e de tiktoken/js-tiktoken/gpt-tokenizer nas dependências do backend. Sem instalar ou consultar serviço externo, a faixa de 3–5 caracteres por token resulta em **68.226–113.710 tokens de entrada**. Os intervalos abaixo são heurísticos; não são contagem oficial nem garantia de cobrança. O modelo efetivo permanece gpt-4.1-mini.

| Componente | Bytes UTF-8 | Tokens indicativos | % total | Necessidade | Redundância e otimização proposta |
| --- | ---: | ---: | ---: | --- | --- |
| Instruções de sistema | 4,785 | 923–1,537 | 1.39% | Obrigatórias | Regras também aparecem no contrato; consolidar sem perder precedência. |
| Regras editoriais | 33,119 | 6,559–10,931 | 9.63% | Aplicáveis à classificação | 63 orientações; sobreposição com mapeamentos e decisões vinculantes. |
| Catálogo visual (33 recursos) | 29,695 | 5,790–9,650 | 8.63% | Somente subconjunto será usado | Enviar recursos compatíveis e contratos curtos; manter biblioteca completa. |
| Catálogo gráfico (12 recursos) | 71,947 | 14,281–23,801 | 20.91% | Ranking e critério precisam de gráficos | Principal catálogo; parâmetros extensos repetidos no schema. |
| Catálogo de áudio (10 recursos) | 23,113 | 4,531–7,551 | 6.72% | Áudio original pode ser necessário | Excluir apenas da projeção recursos sem insumos, nunca da biblioteca. |
| Evidências dos vídeos | 4,191 | 824–1,373 | 1.22% | Obrigatórias para TOP_X | Quatro observações, incluindo incertezas; baixo ganho ao compactar. |
| Ranking | 635 | 123–205 | 0.18% | Obrigatório | 635 bytes; preservar posições, textos literais e referências. |
| Preferências do usuário | 1,301 | 253–422 | 0.38% | Necessárias | Transmitir escolhas efetivas; evitar repetir defaults explicados em outros blocos. |
| Schema estruturado | 137,458 | 27,402–45,670 | 39.95% | Obrigatório | Contratos repetidos no catálogo; especializar enum/variantes por insumos. |
| Restrições do executor e decisões | 7,128 | 1,406–2,343 | 2.07% | Obrigatórias | Soma visual+gráficos ≤12, aliases, relógios, textos e decisões não podem desaparecer. |
| Capacidades técnicas | 8,376 | 1,676–2,792 | 2.43% | Disponibilidade é necessária | Eliminar campos internos de diagnóstico que não orientem a escolha. |
| Mapeamento de conhecimento | 17,700 | 3,540–5,900 | 5.14% | Parte é útil à seleção | 17.700 bytes; avaliar IDs e recomendações consolidadas por recurso. |
| Mapeamento de preferências | 1,569 | 314–523 | 0.46% | Parte é útil | Reduzir duplicação com preferências e catálogo. |
| Roteiro aprovado | 465 | 92–153 | 0.14% | Contexto editorial | Não confundir com voz; WITHOUT_NARRATION continua obrigatório. |
| Instruções adicionais | 456 | 88–146 | 0.13% | Restrições/evidências | Repetem algumas regras; não remover salvaguardas sem teste. |
| Metadados e envoltórios JSON | 2,147 | 430–716 | 0.62% | Fontes e alvo são obrigatórios | Inclui metadados dos vídeos, classificação, identificadores, flags e sintaxe JSON. |
| Exemplos independentes | 0 | 0 | 0% | Não há bloco few-shot separado | Exemplos embutidos em descrições/contratos já estão contabilizados. |


As três projeções de catálogo foram serializadas como arrays independentes; juntas adicionam dois bytes de delimitadores, compensados na linha de metadados. O restante dessa linha inclui fontes, alvo, classificação e sintaxe JSON. Regras semanticamente repetidas em blocos diferentes contam bytes em cada ocorrência. A soma das linhas corresponde ao total textual; intervalos arredondados por linha podem diferir em poucos tokens do intervalo global.

O catálogo soma 124.753 bytes; os 137.458 do schema mais o catálogo representam aproximadamente **76,2%**. Evidências representam aproximadamente 1,2%. Preferir otimizar catálogo/schema antes de reduzir as evidências.

## Proposta de otimização sem alteração aplicada

1. Construir uma projeção por disponibilidade **e insumos**: remover da oferta ao modelo NARRATION, música/SFX sem fonte, imagem/logo/watermark sem imagem, legendas/variantes sincronizadas sem timedText. Disponibilidade técnica não basta. Manter todos os recursos no registro do sistema e no executor.
2. Manter um contrato canônico de parâmetros no structured output; catálogo textual curto com ID, versão, finalidade e restrições não representáveis no schema. Avaliar variantes condicionais menores, sem flexibilizar o domínio.
3. Unificar orientações repetidas em knowledge, knowledgeMapping e plannerContract por IDs. Preservar regras REQUIRED/FORBIDDEN, decisões explícitas e preferências sem convertê-las em obrigações.
4. Reduzir metadados internos de capacidades e defaults repetidos. Preservar fontes autorizadas, hashes/fingerprint no servidor, relógios, alvo, aliases, limites, disponibilidade e versões.
5. Compactar evidências somente com teste de equivalência: manter ID, fonte, intervalo, fatos, confiança e incertezas. As mesmas descrições reaparecem no contrato de textos exatos; referenciá-las por IDs exige atualizar o contrato de projeção e testar os validadores.
6. Medir cada proposta offline antes de liberar: orçamento do prompt, schemas contextuais, preflight, ranking/critério literal, WITHOUT_NARRATION, fontes, soma visual+gráficos ≤12, áudio separado ≤64, timeline e replay de fixtures aceitas/rejeitadas. Não prever uma redução numérica sem produzir e medir essa projeção.

A tabela descreve oportunidades, não mudanças feitas. O catálogo continua com 55 recursos; o schema deste projeto oferece 52. Permanecem escolhas previsivelmente inválidas, como imagens sem arquivos e legendas sincronizadas sem timestamps, que o domínio rejeita. Uma tentativa isolada pode falhar e consumir tokens; isolamento não corrige a qualidade da saída da IA. Timeout do modelo continua 45 s, sem aumento.

## Fragmento Copiar critério

O critério do snapshot atual termina com `Copiar critério`. `frontend/src/pages/CreateShort/RankingConfiguration.jsx` inicializa o campo com o critério salvo, removendo somente o prefixo subjetivo; onChange copia e.target.value para o estado. `rankingConfiguration.js:rankingPayload` apenas valida, trim e acrescenta `Ordem editorial subjetiva: `. Não há botão/callback de copiar critérios nessa tela nem literal `Copiar critério` encontrado no frontend atual.

**Conclusão confirmada:** o caminho atual de salvamento não adiciona esse sufixo. **Origem inconclusiva:** não há histórico de teclas/clipboard/requisição que prove entrada manual, colagem ou versão antiga; atribuir a origem ao usuário seria hipótese.

Para corrigir pela interface, antes de iniciar a sessão isolada: abrir a configuração de ranking, apagar somente o sufixo no campo Critério editorial, preservar posições/rótulos/evidências, confirmar ordem subjetiva e salvar. O PATCH /shorts/:id valida ranking e incrementa revision em 1; o plano anterior fica obsoleto pelas dependências e exigirá novo preflight. A revisão seria 14 se esta fosse a única alteração desde a 13.

O cache de evidências depende de projeto, bytes/hashes, modelo, configuração e versão; mudar somente o critério não altera essas chaves. As evidências podem ser reutilizadas, mas as novas referências/condições do ranking continuam sendo validadas. Não é necessário repetir análise paga apenas por remover o sufixo. Nenhuma correção foi salva automaticamente.

## Arquivos e validação

Arquivos de política e integração:

- `api/src/execution-control/execution-policy.ts` e `execution-policy.spec.ts`: flags, escopo, orçamento, fence HTTP e testes.
- `api/src/app.module.ts`, `api/src/main.ts`, `api/src/diagnostic/diagnostic-policy.ts`, `diagnostic.module.ts`: validação, log efetivo, loopback, transporte e guard global.
- `api/src/sources/youtube/youtube-collector.ts`, `api/trends/semantic/semantic-topics.processor.ts`: hooks, timer e listener.
- `api/src/content-assets/content-assets.service.ts`, `api/src/content-narration/content-narration.service.ts`, `api/src/content-subtitles/subtitle.service.ts`, `api/src/video-render/video-render.service.ts`: suspensão dos consumidores/recuperação auxiliares.
- `api/src/video-remix/remix-analysis.worker.ts`, `remix-story.worker.ts`, `remix-assembly.worker.ts`, `remix-review.worker.ts`, `remix-files.service.ts`: filas e limpeza.
- `api/src/content-intelligent-editing/editing-analysis.worker.ts`, `api/src/youtube-publishing/youtube-publication.worker.ts`: filas e publicação.
- `api/src/short-creation/short.service.ts`, `short.worker.ts`, `short-intelligent.service.ts`: autorização, claim específico e contexto da chamada.
- `api/src/ai/openai-llm.provider.ts`, `api/src/content-assets/openai-image.provider.ts`, `api/src/content-narration/openai-tts.provider.ts`, `api/src/content-subtitles/openai-speech-alignment.provider.ts`: bloqueios dos provedores auxiliares e budget do planejador.
- `api/src/ai/openai-llm.provider.spec.ts`, `api/src/short-creation/short-semantic.spec.ts`: adaptação real com SDK simulado e cache-only isolado.
- `api/.env.example`: documentação das opções; este relatório em docs. `.env` não foi modificado.

Build `npm run build --prefix api`: aprovado. Regressão `npm test -- --config jest.ai-cache.config.cjs --runInBand`: resultado final abaixo. A primeira execução no sandbox falhou em socket/subprocessos; execução com permissões locais apropriadas passou. Mocks simulam falhas de provedor e banco, sem chamar OpenAI. Nenhuma alteração em PostgresDatabaseService, WorkerAdmission, repositórios de locks, limites dos pools, contratos editoriais ou renderizadores LEGACY/INTELLIGENT.

**1.258 testes / 87 suítes aprovados** na execução final. Snapshot posterior READ ONLY confirmou projeto, três arquivos, quatro jobs e sete registros de evidência idênticos aos anteriores. Evidências privadas em `/tmp/stage141-snapshot.json`, `/tmp/stage141-context.json`, `/tmp/stage141-measurements.json` (0600); log de regressão em `/tmp/stage141-final.log`.

Cobertura nova: padrões e flags independentes; rejeição de configuração inválida; precedência diagnóstica; hooks sem agendamento; listener/timer bloqueados; planejador com globais desligados; escopo HTTP/projeto/job/motor; bootstrap recusando UUID antigo; claim com lock/admissão e sem recuperação/limpeza; uma requisição no provider e no transporte, retry/redirect/auxiliares negados; cache-only reutilizando evidências e rejeitando MISS sem análise nova. A regressão inclui a cobertura preexistente de locks, admissão, recuperação de workers e motores.

A validação real de bootstrap isolado ainda não ocorreu por restrição desta etapa. Não se afirma aprovação operacional da chamada remota ou garantia de saída válida. Antes de pagar, conferir única instância, revisão/cache e logs efetivos; obter autorização específica. O limite em memória não sobrevive como orçamento financeiro distribuído, e falhas/timeout podem ter consumo sem resposta de uso. Analisar a nova captura/telemetria antes de qualquer repetição.
