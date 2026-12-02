# Etapa 14.7 — Consistência temporal e editorial

**Resultado geral: INCONCLUSIVO para aprovação integral da etapa.** As correções e fixtures offline passaram, mas a prova geral de viabilidade por orçamento de operações, transições e autorização de extensão/reuso permanece limitada. Essa lacuna está explicitada abaixo; não foi enfraquecido o contrato para classificá-la como aprovada.

Implementação e validação exclusivamente offline. Nenhuma chamada à OpenAI, análise visual nova, planejamento real, renderização, publicação, bootstrap da API real, acesso ao banco real, migration ou commit foi executado nesta etapa. O `.env` real não foi editado. Alterações anteriores das Etapas 14.4 e 14.6 foram preservadas.

## Estado inicial e causas

Os relatórios das Etapas 14.1, 14.2, 14.4, 14.5 e 14.6 foram consultados. A referência histórica é o job `d24a6920-dc38-49d2-a144-a92c288ea918`, revisão 13 do projeto `987661bb-7914-4335-9696-b34a5f9a18f4`. Não se afirma reconferência dessa revisão no banco nesta etapa.

A Etapa 14.6 registrou identificadores duplicados e, em investigação sanitizada, endpoints incompatíveis, seleção bruta de 22,296 s para alvo de 30 s, gráficos até 29 s, critério ausente e evidência incompleta. A seleção bruta não era uma timeline compilada. Não foi reaberta a captura privada: mudanças no build impedem seu replay sob as verificações atuais. Os snapshots privados anteriores em `/tmp/trends-stage145` e `/tmp/trends-stage146` não estavam disponíveis. Não houve bypass de build, contrato, retenção, integridade ou permissões.

Causas confirmadas no código:

- O contexto preservava a duração original, mas não oferecia diretamente a interseção entre autorização e duração quantizada executável. `resourceDuration` e `resourceInterval` já rejeitavam endpoints incompatíveis.
- Efeitos usam o clipe **já processado**, enquanto CUT seleciona segundos da fonte original. Não é correto reutilizar os offsets originais num efeito posterior.
- CONCAT e transições determinam a duração antes de posicionar gráficos e áudio. Gráficos não prolongam a composição.
- A declaração SATISFIED não demonstra atendimento. O verificador de critério já existia em `validateEditorial`, mas não era alcançado após uma falha anterior de timeline. O serviço rejeita diagnósticos ERROR mesmo quando a função de validação retorna normalmente.
- A cobertura de ranking aceitava spans sem exigir PLAY explicitamente; FREEZE foi excluído dessa comprovação de uma observação completa.

## Relógios e fonte de verdade

A fonte de verdade continua sendo `resources/editing-resource.duration.ts` e `compileResourceComposition`, reutilizados por `validateVisualTimeline` e `compileExecutionVisual`. Não foi criado um executor paralelo nem alterado o renderizador.

| Relógio | Representação e limites | Conversão e dependências |
| --- | --- | --- |
| Arquivo original | Segundos dos metadados e intervalos autorizados | CUT precisa caber também no input executável; o FPS original não é o FPS de saída |
| Vídeo executável | `round(duration * 30)` frames; segundos = frames / 30 | O compilador visual inicializa no mínimo um frame; fontes sem um frame selecionável são inviáveis para CUT |
| Clipe processado | Frames inteiros a 30 FPS | CUT, velocidade, repetição, freeze e combinações atualizam o estado; operações posteriores usam o novo estado |
| Composição final | Frames e spans derivados | CONCAT soma na ordem explícita; transições subtraem a sobreposição; o primeiro alias sobrevive |
| Gráficos | Segundos da composição, avaliados nos frames de saída | Intervalos [start,end); sem arredondamento novo dos parâmetros; animações relativas ao elemento |
| Áudio | Segundos da fonte, faixa e composição; saída 48 kHz | O compilador sonoro trata amostras; áudio original precisa corresponder aos spans de vídeo |
| Observações | Segundos da fonte original | PLAY mapeia observação para a composição; congelar uma imagem não comprova uma sequência completa |

`executableVideoClock` utiliza os mesmos `toFrames`, `toSeconds` e `RESOURCE_FPS`. Expõe duração original, executável, FPS original/efetivo, frames e intervalos de seleção intersectados com autorização. Não modifica metadados, arquivos, grants ou seleções propostas.

Gato: 5,148 s → 154 frames → 5,133333… s. Bicicleta: 7,148 s → 214 frames → 7,133333… s. Selecionar o endpoint bruto nesses casos continua inválido; selecionar explicitamente um endpoint permitido passa. Não foi adicionada tolerância. Quando a quantização resulta acima da duração original, o limite de seleção continua sendo o original autorizado; a política anterior de arredondamento e normalização do executor permanece.

A validação preserva as tolerâncias existentes: intervalos visuais com margem numérica de 1e-6 s; correspondência de duração compilada com metade de um frame mais 1e-6; alvo com 1/60 s; sincronização sonora com as tolerâncias já existentes de frame/amostra. O alvo persistido do usuário não é alterado.

## Mapa dos 55 recursos

Tabela derivada do registro atual por `temporalResourceContracts()`. Todos usam segundos no contrato persistido; os cálculos visuais usam frames a 30 FPS. A unidade de áudio não foi convertida indiscriminadamente em frames de vídeo. “Altera duração” é o indicador do catálogo; limites específicos continuam nos schemas, `resourceDuration`, compiladores gráfico/sonoro e validadores.

| Recurso | Relógio | Altera duração | Escopos |
| --- | --- | --- | --- |
| CUT | ORIGINAL_SOURCE_WITH_EXECUTABLE_LIMIT | Sim | SOURCE_INTERVAL |
| CONCAT | CURRENT_INPUT_CLIPS | Sim | COMPOSITION |
| SPEED_CHANGE | CURRENT_PROCESSED_CLIP | Sim | CLIP, CLIP_INTERVAL |
| FREEZE_FRAME | CURRENT_PROCESSED_CLIP | Sim | CLIP |
| REPEAT_SEGMENT | CURRENT_PROCESSED_CLIP | Sim | CLIP, CLIP_INTERVAL |
| RESIZE | CURRENT_PROCESSED_CLIP | Não | COMPOSITION |
| CROP | CURRENT_PROCESSED_CLIP | Não | COMPOSITION |
| POSITION | CURRENT_PROCESSED_CLIP | Não | COMPOSITION |
| FIT | CURRENT_PROCESSED_CLIP | Não | COMPOSITION |
| FILL | CURRENT_PROCESSED_CLIP | Não | COMPOSITION |
| SOLID_BACKGROUND | CURRENT_PROCESSED_CLIP | Não | COMPOSITION |
| BLUR_BACKGROUND | CURRENT_PROCESSED_CLIP | Não | COMPOSITION |
| STATIC_ZOOM | CURRENT_PROCESSED_CLIP | Não | CLIP, CLIP_INTERVAL |
| DYNAMIC_ZOOM | CURRENT_PROCESSED_CLIP | Não | CLIP, CLIP_INTERVAL |
| CAMERA_SHAKE | CURRENT_PROCESSED_CLIP | Não | CLIP, CLIP_INTERVAL |
| MOTION_BLUR | CURRENT_PROCESSED_CLIP | Não | CLIP, CLIP_INTERVAL |
| GAUSSIAN_BLUR | CURRENT_PROCESSED_CLIP | Não | CLIP, CLIP_INTERVAL |
| VIGNETTE | CURRENT_PROCESSED_CLIP | Não | CLIP, CLIP_INTERVAL |
| FILM_GRAIN | CURRENT_PROCESSED_CLIP | Não | CLIP, CLIP_INTERVAL |
| GLITCH | CURRENT_PROCESSED_CLIP | Não | CLIP, CLIP_INTERVAL |
| HARD_CUT | CURRENT_INPUT_CLIPS | Sim | BETWEEN_CLIPS |
| FADE_IN | CURRENT_PROCESSED_CLIP | Não | CLIP, CLIP_INTERVAL |
| FADE_OUT | CURRENT_PROCESSED_CLIP | Não | CLIP, CLIP_INTERVAL |
| CROSSFADE | CURRENT_INPUT_CLIPS | Sim | BETWEEN_CLIPS |
| ZOOM_TRANSITION | CURRENT_INPUT_CLIPS | Sim | BETWEEN_CLIPS |
| SLIDE_TRANSITION | CURRENT_INPUT_CLIPS | Sim | BETWEEN_CLIPS |
| BRIGHTNESS | CURRENT_PROCESSED_CLIP | Não | CLIP, CLIP_INTERVAL |
| CONTRAST | CURRENT_PROCESSED_CLIP | Não | CLIP, CLIP_INTERVAL |
| SATURATION | CURRENT_PROCESSED_CLIP | Não | CLIP, CLIP_INTERVAL |
| GAMMA | CURRENT_PROCESSED_CLIP | Não | CLIP, CLIP_INTERVAL |
| COLOR_TEMPERATURE | CURRENT_PROCESSED_CLIP | Não | CLIP, CLIP_INTERVAL |
| GRAYSCALE | CURRENT_PROCESSED_CLIP | Não | CLIP, CLIP_INTERVAL |
| SEPIA | CURRENT_PROCESSED_CLIP | Não | CLIP, CLIP_INTERVAL |
| FIXED_TITLE | FINAL_COMPOSITION | Não | COMPOSITION |
| TEMPORARY_TEXT | FINAL_COMPOSITION | Não | COMPOSITION |
| STYLED_TEXT | FINAL_COMPOSITION | Não | COMPOSITION |
| CAPTIONS | FINAL_COMPOSITION | Não | COMPOSITION |
| WORD_HIGHLIGHT | FINAL_COMPOSITION | Não | COMPOSITION |
| EMOJI | FINAL_COMPOSITION | Não | COMPOSITION |
| IMAGE_OVERLAY | FINAL_COMPOSITION | Não | COMPOSITION |
| LOGO | FINAL_COMPOSITION | Não | COMPOSITION |
| WATERMARK | FINAL_COMPOSITION | Não | COMPOSITION |
| RANKING_PANEL | FINAL_COMPOSITION | Não | COMPOSITION |
| RANKING_REVEAL | FINAL_COMPOSITION | Não | COMPOSITION |
| TEXT_ANIMATION | FINAL_COMPOSITION | Não | COMPOSITION |
| ORIGINAL_AUDIO | AUDIO_SOURCE_AND_COMPOSITION | Não | COMPOSITION |
| BACKGROUND_MUSIC | AUDIO_SOURCE_AND_COMPOSITION | Não | COMPOSITION |
| SOUND_EFFECT | AUDIO_SOURCE_AND_COMPOSITION | Não | COMPOSITION |
| NARRATION | AUDIO_SOURCE_AND_COMPOSITION | Não | COMPOSITION |
| AUDIO_VOLUME | AUDIO_SOURCE_AND_COMPOSITION | Não | COMPOSITION |
| AUDIO_FADE_IN | AUDIO_SOURCE_AND_COMPOSITION | Não | COMPOSITION |
| AUDIO_FADE_OUT | AUDIO_SOURCE_AND_COMPOSITION | Não | COMPOSITION |
| AUDIO_DUCKING | AUDIO_SOURCE_AND_COMPOSITION | Não | COMPOSITION |
| AUDIO_LOOP | AUDIO_SOURCE_AND_COMPOSITION | Sim | COMPOSITION |
| AUDIO_MIX | AUDIO_SOURCE_AND_COMPOSITION | Não | COMPOSITION |

Dependências e endpoints por família:

- CUT exige intervalo positivo autorizado e executável; quantiza início/fim separadamente e produz a diferença de frames. Um segundo CUT usa a semântica existente, sem reinterpretar automaticamente coordenadas.
- CONCAT/HARD_CUT consomem os aliases de entrada; usam durações correntes, não metadados originais. CROSSFADE/ZOOM_TRANSITION/SLIDE_TRANSITION exigem sobreposição positiva menor que ambos os clipes e produzem soma menos sobreposição.
- SPEED_CHANGE transforma somente o intervalo indicado; FREEZE_FRAME exige instante dentro do clipe e substitui a duração pela duração explicitamente escolhida; REPEAT_SEGMENT exige contagem explícita e reposiciona o sufixo. A viabilidade não presume autorização para nenhum deles.
- Efeitos, cor e enquadramento preservam a duração; CLIP acompanha o clipe inteiro, CLIP_INTERVAL exige intervalo dentro do estado atual. Fades também precisam caber no intervalo. O executor continua limitando saída visual a 90 s.
- Gráficos usam a composição final. Painel deve conter os itens/rótulos fornecidos; revelações dependem de painel anterior, posições válidas e instantes dentro de sua janela. Textos sincronizados dependem dos timestamps autorizados e de narração com relógio compatível. Texto estático precisa corresponder literalmente a conteúdo autorizado.
- Áudio original usa fonte original e posição final explícitas, incluindo rate, repeat, freeze e comportamento de fim. Narração exige modo WITH_NARRATION e faixa autorizada. Música/SFX exigem fontes com papéis corretos. Recursos posteriores de áudio dependem de faixas previamente declaradas; áudio não altera a duração visual por si só.

## Soluções e responsabilidade do backend

`planning-temporal-contract.ts` adiciona uma projeção contextual compacta dos relógios e das evidências obrigatórias. `planning-wire-context.ts` a envia ao modelo. O registro de 55 recursos, as 63 orientações da configuração TOP_X/HUMOR/DYNAMIC, a projeção de elegibilidade, o schema e as identidades da Etapa 14.6 permanecem.

Cálculos determinísticos reutilizados no backend: quantização, duração de cortes, duração de clipes processados, sobreposições, posições acumuladas, spans de origem/composição, duração final e comprovação da correspondência audiovisual. Não se pede ao modelo que invente a fonte de verdade desses cálculos; os tempos absolutos que ele propõe são conferidos contra esses resultados.

Permanecem decisões da IA: momentos selecionados, ordem, efeitos, intensidade, ritmo, posicionamento e estratégia editorial. Nenhuma operação, texto, repetição, extensão, áudio ou corte é inserido automaticamente para aprovar um plano.

Foram avaliadas referências relativas adicionais. O contrato existente já oferece CLIP para efeito no clipe inteiro e tempos padrão em recursos específicos. Não se introduziu outro dialeto para substituir intervalos absolutos nem um resolvedor de porcentagens/âncoras: seria necessário eliminar campos redundantes no schema e definir precedência para transformações antes de poder preservá-los com segurança. Frames inteiros também não foram impostos ao provider: os limites vêm dos frames, mas a representação em segundos mantém planos antigos e os contratos sonoros. Essa escolha não elimina a possibilidade de a IA produzir intervalos inválidos; eles continuam rejeitados.

Referências tipadas de texto foram avaliadas, mas não adicionadas: o schema contextual já restringe textos autorizados e o verificador exige o critério literal. A IA ainda precisa escolher apresentar o critério, recurso, estilo e momento. A ausência não é reparada pelo backend. O fragmento “Copiar critério”, se presente no projeto real, não foi removido.

## Viabilidade antes do consumo

`temporalFeasibility` retorna status, código, frames disponíveis e alvo. `preflightMaterials` o executa antes da análise/enriquecimento na preparação; `preflightPlanningContext` repete o preflight com as evidências já resolvidas, antes do adaptador do modelo.

| Resultado | Prova e consequência |
| --- | --- |
| VIABLE | Testemunha de duração: um intervalo contínuo autorizado cobre o alvo, sem ranking ou voz obrigatória pendentes; não significa plano editorial aprovado |
| INFEASIBLE | Nenhum frame selecionável, alvo acima do teto do executor ou nenhuma alternativa de observação obrigatória cabe na fonte executável; lança diagnóstico específico antes do provider |
| CONDITIONAL | Decisões de seleção, combinação, voz, evidência ou extensão ainda precisam ser resolvidas; não bloqueia somente por faltar timeline |

É uma análise conservadora de condições necessárias e testemunhas simples, não um solucionador completo de restrições. Soma de fontes abaixo do alvo **não** aprova loops/freeze/velocidade/reuso; retorna `DURATION_REQUIRES_EXPLICIT_AUTHORIZED_EXTENSION_OR_REUSE`. Soma suficiente com ranking também não prova a composição: retorna `EDITORIAL_TIMELINE_DECISIONS_REQUIRED`. O contrato anterior admite múltiplos aliases para diferentes cortes; o sistema não possui uma autorização temporal estruturada que permita provar genericamente todos os casos de extensão/reuso a partir de preferências ou prosa. Não se interpreta texto livre como permissão.

Limitação explícita: não foram implementadas provas completas de inviabilidade envolvendo combinações de transições, orçamento de operações e autorizações editoriais de extensão. Esses casos permanecem CONDITIONAL e podem consumir uma tentativa autorizada que posteriormente seja rejeitada. Não se afirma que todo plano previsivelmente inválido ficou impedido por preflight.

## Composição, critério, evidências e diagnóstico

`validatePlanningResponse` continua verificando recursos, orçamento 12 visual+gráfico/64 sonoro, timeline, gráficos, áudio, eventos e editorial. SATISFIED sem critério gera `RANKING_CRITERION_NOT_PRESENTED`; evidência parcial gera `RANKING_SOURCE_MISSING`. A cobertura exige ao menos uma observação completa em um span PLAY por item, conforme a política existente; não basta interseção parcial. Transformações são avaliadas pelos spans derivados dos compiladores reais. A seleção nunca é ampliada.

`planning-composition-diagnostics.ts` reutiliza os verificadores reais, agora exportados, e reúne erros independentes mesmo se outra família falhar. Se a timeline é inválida, gráficos dependentes do alias final, sincronização audiovisual, eventos e editorial por spans ficam BLOCKED. As verificações necessárias independentes da Etapa 14.6 continuam disponíveis. O replay incorpora os diagnósticos e a lista de bloqueios, depois das verificações obrigatórias de captura. Nenhum diagnóstico retorna plano reparado, persistido, aprovado ou renderizado.

## Fixtures e pipeline integral disponível offline

A fixture nova usa três fontes sintéticas de 10 s, alvo de 30 s, TOP_X/HUMOR/DYNAMIC, WITHOUT_NARRATION, ranking subjetivo de três itens, observações em 1–9 s e três faixas de áudio original. Os tempos sintéticos permitem uma composição válida sem inventar extensão dos materiais reais de 5,148/7,148 s. Nenhum conteúdo integral da captura foi incorporado.

O caminho atravessa schema contextual real do provider, parser, normalização, compilação de identidades, resolução de referências, compilação temporal real, validação de recursos, editorial, evidências, ranking, composição e áudio. `compileExecutionVisual` produz os mesmos 900 frames/30 s e posições 0/10/20. `compareVideoMetadata` é exercitado com metadados sintéticos consistentes; não é um probe físico nem um mock de aprovação incondicional do validador.

| Fixture inválida | Resultado verificado |
| --- | --- |
| Endpoint bruto acima do quantizado | Rejeição pelo cálculo real do recurso; endpoint permitido aceita |
| Endpoint exato, inferior e superior | Tolerância existente preservada; excesso de 2e-6 s rejeita |
| CUT seguido de efeito inteiro | Aceita no relógio processado e preserva entrada imutável |
| Zoom 6–12,3 num clipe de 10 s | Rejeita, sem clamp |
| Duração selecionada menor que alvo | Rejeita; diagnóstico independente de insuficiência e dependências bloqueadas |
| Gráfico além da composição | Rejeita |
| Critério ausente com SATISFIED | Diagnóstico ERROR, sem inserção do texto |
| Evidência parcialmente coberta | Diagnóstico ERROR |
| Referência de evento inexistente | Rejeita |
| Áudio original deslocado | Rejeita |
| Gráfico, áudio e critério inválidos juntos | Três famílias de falha reportadas, sem plano reparado |

Há testes novos de FPS de origem 23,976 com executor a 30, endpoints fracionários, transições, velocidade, repetição, freeze, CONCAT, viabilidade, clocks, imutabilidade e retenção. A regressão preserva cenários de formatos/temas/estilos, narração, recursos, limites, cache-only, isolamento, identidades, captura/replay e motores LEGACY/INTELLIGENT.

Bloqueios deliberados: probes, integridade física, codecs reais, medição de glyphs/layout rasterizado e qualidade de mídia após execução não podem ser aprovados com metadados sintéticos sem render/probe de materiais. Permanecem os avisos `EXECUTION_PREFLIGHT_REQUIRED` e `GRAPHIC_LAYOUT_PREFLIGHT`. Não se apresentou a fixture como vídeo renderizável já aprovado para um projeto real.

## Retenção configurável

Nova configuração em `.env.example`: `SHORT_PLANNING_CAPTURE_RETENTION_HOURS=24`. Inteiro positivo finito entre 1 e 720; ausente usa 24. Strings vazias, expoentes, frações, NaN, infinito, null, zero, negativos e valores acima de 720 são rejeitados. O construtor do store valida a configuração; o serviço fornece o valor do ConfigService, sem editar `.env`.

`expiresAt` é definido na criação. Cleanup passou a consultar esse prazo, em vez de recalcular 24 h pelo mtime. Configurar 720 h não prolonga um arquivo antigo, e voltar para 24 h não encurta um arquivo já criado com 168/720 h. Artefatos antigos já possuíam expiresAt e são compatíveis com essa política, sujeitos aos mesmos checks de build/contrato. Artefatos expirados não voltam a ser carregáveis.

Preservados: 32 arquivos, 2 MiB, arquivo 0600, diretório 0700, O_NOFOLLOW, criação exclusiva, verificação de proprietário, contexto, build e contrato. O teste antigo de cleanup foi atualizado para avançar o relógio até a expiração persistida; mudar somente mtime não representa mais expiração. Nenhuma captura real foi modificada ou limpa nesta etapa.

## Medição do contexto

Referência histórica da Etapa 14.6: System 5.031, User 69.863, structured output 123.577, total 198.471 bytes. Não foi reconstruído o contexto privado real nesta etapa: snapshots indisponíveis e banco real não iniciado. Portanto, **não há novo total exato para aquele projeto**.

Comparação reproduzida offline com a fixture sintética de três fontes, mesmas funções de prompt e `zodTextFormat` do SDK instalado. O antes remove somente a nova propriedade `context.temporal`; nenhum outro campo muda. Bytes UTF-8, não tokens ou cobrança:

| Parcela | Antes sintético | Depois sintético | Diferença |
| --- | ---: | ---: | ---: |
| System | 5,031 | 5,031 | +0 |
| User | 58,830 | 60,764 | +1,934 |
| Structured output | 106,823 | 106,823 | +0 |
| Total | 170,684 | 172,618 | +1,934 |

Aumento total sintético: **1.934 bytes / 1,1331%**. Schema e sistema não cresceram. Não foram removidos campos técnicos/editoriais, evidências, ranking, preferências ou regras. Adicionados: relógios por fonte, limites autorizados executáveis, orientações de clocks, referências explícitas das alternativas obrigatórias de evidência e status de viabilidade. O mapa completo de 55 recursos está neste relatório e disponível offline; não foi duplicado integralmente no prompt.

Evidência local de medição: `/tmp/stage147-measure.json` (0600). O script temporário `/tmp/stage147-measure.cjs` não utiliza dotenv, banco ou rede. Arquivos em /tmp podem não persistir.

## Arquivos da Etapa 14.7

Criados:

- `api/src/short-creation/planning/planning-temporal-contract.ts`
- `api/src/short-creation/planning/planning-composition-diagnostics.ts`
- `api/src/short-creation/planning/planning-temporal-editorial.spec.ts`
- Este relatório.

Modificados nesta etapa: `planning-wire-context.ts`, `planning-preflight.ts`, `planning-validator.ts`, `planning-replay.ts`, `planning-rejections.ts`, `planning-recovery.spec.ts`, `short-intelligent.service.ts` e `api/.env.example`. Outros arquivos já modificados no workspace pertencem às etapas anteriores; não foram revertidos.

## Validação e classificação

Build completo `npm run build --prefix api`: aprovado, saída 0. Regressão completa final: **1.371 testes / 92 suítes aprovados**, 28,178 s, com `npm test --prefix api -- --config jest.ai-cache.config.cjs --runInBand`. A suíte nova contém 39 testes; os 1.332 anteriores continuam aprovados. `git diff --check`: aprovado.

A primeira execução restrita encontrou uma expectativa antiga baseada em mtime e quatro falhas de permissões em testes de socket/subprocessos. A expectativa foi atualizada para a expiração persistida, e a execução final com permissão local passou integralmente. Falhas simuladas de provedor/banco nos logs são fixtures da regressão, não chamadas reais.

Logs locais: `/tmp/stage147-build-final.log`, `/tmp/stage147-regression-final.log`. A medição de contexto usa o build compilado atual. Nenhum teste novo usa aprovação incondicional de validador, banco real ou provedor remoto.

| Dimensão | Classificação | Alcance |
| --- | --- | --- |
| Consistência temporal | APROVADO | Limites derivados das funções do executor; fixtures e rejeições locais; não garante saída válida da IA |
| Consistência editorial | APROVADO | Critério, ranking e PLAY verificados por operações efetivas; regras existentes preservadas |
| Viabilidade da duração | INCONCLUSIVO para o projeto real | Provas conservadoras e estados implementados; não existe prova geral para toda combinação editorial/recursos |
| Pipeline integral offline | APROVADO no caminho disponível | Schema até compilação de execução/checagem de metadados; preflight físico e layout continuam pendentes |
| Compatibilidade | APROVADO nos testes | Contrato persistido, segundos, IDs antigos válidos, biblioteca e motores mantidos; captura antiga não recebe bypass de build |
| Retenção | APROVADO | Configuração, permissões, expiração imutável, cleanup e regressão |
| Prontidão para chamada paga | INCONCLUSIVO | Não há autorização nova nem garantia de viabilidade/saída para o projeto real |

A etapa não deve ser interpretada como prova universal de viabilidade nem aprovação operacional do projeto real. Uma futura tentativa só deve ser considerada depois de revisar as escolhas temporais autorizadas e as evidências atuais em preflight. Se for necessário bloquear integralmente composições inviáveis por orçamento/operações/extensão, a próxima alteração deverá introduzir autorização temporal estruturada e um solucionador conservador específico desses contratos, com testes; não inferir permissões de preferências ou texto livre.

Não executar outra chamada para diagnosticar as falhas já reproduzidas offline. A próxima chamada paga continua dependendo de autorização específica e isolamento de uma única tentativa. O timeout, modelo, pools, renderizadores, limites e streaming não foram alterados.
