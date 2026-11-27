# Otimização contextual do planejador inteligente

A Etapa 14.2 reduz o payload textual offline de **344.085 para 197.636 bytes UTF-8**, redução de **42,56%**, sem alterar evidências, ranking, roteiro ou preferências. Dos 55 recursos registrados, **49 permanecem elegíveis** no projeto de referência e seis são excluídos por pré-requisitos ausentes. As 63 orientações resolvidas permanecem integralmente representadas.

A otimização está implementada e validada offline. **Pronto tecnicamente para uma tentativa paga isolada, condicionado à autorização específica, à única instância da API e à nova conferência de estado.** A qualidade editorial da IA e a aceitação remota da resposta não foram comprovadas por testes offline. Não houve chamada à OpenAI, novo plano real, renderização, API normal, migration, alteração de `.env`, projetos, rankings, evidências persistidas, pools, modelo ou timeout, nem commit.

## Arquitetura da projeção

O contexto completo de `buildPlanningContext` continua no servidor, incluindo catálogo com 55 contratos, conhecimento, mapeamentos, capacidades e autorizações. Ele continua sendo usado pelo preflight, validador, fingerprint e captura/replay. A nova projeção `planningWireContext` atua somente na mensagem enviada ao provedor; não substitui o contexto do domínio nem cria uma biblioteca paralela.

`planningResourceInventory` é a decisão comum ao catálogo e ao schema contextual. Ela verifica disponibilidade técnica, proibições explícitas mapeadas pelo domínio e insumos/variantes oficiais. `planning-model.schema.ts` utiliza as variantes filtradas dos mesmos Zod schemas do registro, com restrições adicionais de IDs reais, textos literais e limites temporais. Não transforma parâmetros em objetos livres nem relaxa enums, versões, obrigatoriedade ou limites.

O preflight completo também recusa grupos obrigatórios sem alternativa elegível antes da chamada ao provedor. O preflight inicial de materiais mantém seu fluxo anterior, pois nessa fase o ranking/evidências ainda podem estar sendo preparados. Nenhum executor ou validador de planos foi flexibilizado.

## Critérios de elegibilidade

- **Impossível:** recurso indisponível tecnicamente, fonte/insumo obrigatório ausente ou nenhuma variante oficial possível.
- **Proibido:** regra FORBIDDEN com correspondência explícita para o recurso, exatamente como aplicada pelo validador existente. Não há interpretação por palavras-chave de proibições genéricas. Condições, exceções e conflitos permanecem nas regras completas; não foram reinterpretados para permitir o que o domínio rejeita.
- **Permitido, mas desaconselhado:** DISCOURAGED e AVOID não removem recursos. As justificativas e preferências continuam no contexto e na validação.
- **Recomendado:** RECOMMENDED/PREFER preservam opções criativas sem torná-las obrigatórias. Recomendação e preferência contrária podem coexistir; a regra completa e o campo da preferência permanecem disponíveis.
- **Obrigatório:** CUT e NARRATION quando exigida pelo modo seguem o contrato existente. REQUIRED_OPTION indica uma alternativa de um grupo obrigatório, não obrigação de usar todos os recursos mapeados. A apresentação do ranking e seu critério continuam obrigatórios, conforme o domínio.

Tipo, tema e estilo atuam por meio das orientações resolvidas; nenhuma whitelist fixa foi criada para TOP_X/HUMOR/DYNAMIC. Recursos incomuns ou não recomendados continuam disponíveis. Não se tenta prever a futura seleção de clipes ou todas as relações temporais; nesses casos a opção permanece e os validadores continuam decidindo.

As fontes de áudio original também satisfazem pré-requisitos de transformações de áudio. Ausência de música externa não remove volume, ducking, fades, loop e mix quando houver uma faixa elegível. Logotipo e imagem sobreposta precisam de imagem autorizada; WATERMARK é uma união: a variante TEXT permanece sem imagens. WORD_HIGHLIGHT STATIC não depende de voz; SYNC exige evidência WORD e narração elegível. CAPTIONS exige evidência CAPTION compatível com os limites gráficos e voz correspondente. Dar apenas um texto ou um modo WITH_NARRATION não inventa timestamps.

## Inventário completo no projeto de referência

Projeto `987661bb-7914-4335-9696-b34a5f9a18f4`, revisão 13, TOP_X/HUMOR/DYNAMIC, WITHOUT_NARRATION, 30 s, três vídeos. O snapshot da Etapa 14.1 foi reutilizado offline; a preparação real de materiais e cache foi repetida com acesso ao snapshot somente leitura. Resultado: **três HITs, quatro observações**, nenhuma análise visual/alinhamento/provedor, nenhuma escrita de evidência. Os sete registros correspondem a três agregados e quatro registros granulares, não a sete observações no prompt.

**33 recursos visuais, nove gráficos e sete de áudio elegíveis.** Antes, o schema oferecia 52 recursos, incluindo CAPTIONS/IMAGE_OVERLAY/LOGO sem seus insumos; agora oferece 49. As variantes IMAGE de WATERMARK e SYNC de WORD_HIGHLIGHT também foram retiradas deste projeto sem excluir os recursos inteiros.

| ID | Categoria | Elegibilidade | Motivo no projeto | Pré-requisitos | Contexto/schema |
| --- | --- | --- | --- | --- | --- |
| CUT | VIDEO_MANIPULATION | Obrigatório pelo contrato | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| CONCAT | VIDEO_MANIPULATION | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| SPEED_CHANGE | VIDEO_MANIPULATION | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| FREEZE_FRAME | VIDEO_MANIPULATION | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| REPEAT_SEGMENT | VIDEO_MANIPULATION | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| RESIZE | COMPOSITION | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| CROP | COMPOSITION | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| POSITION | COMPOSITION | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| FIT | COMPOSITION | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| FILL | COMPOSITION | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| SOLID_BACKGROUND | COMPOSITION | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| BLUR_BACKGROUND | COMPOSITION | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| STATIC_ZOOM | VISUAL_EFFECT | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| DYNAMIC_ZOOM | VISUAL_EFFECT | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| CAMERA_SHAKE | VISUAL_EFFECT | Permitido, desaconselhado | Disponível; nenhum impedimento comprovado nos insumos/regras. AVOID (cameraShake) permanece preferência, não proibição. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| MOTION_BLUR | VISUAL_EFFECT | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| GAUSSIAN_BLUR | VISUAL_EFFECT | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| VIGNETTE | VISUAL_EFFECT | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| FILM_GRAIN | VISUAL_EFFECT | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| GLITCH | VISUAL_EFFECT | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| HARD_CUT | TRANSITION | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| FADE_IN | TRANSITION | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| FADE_OUT | TRANSITION | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| CROSSFADE | TRANSITION | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| ZOOM_TRANSITION | TRANSITION | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| SLIDE_TRANSITION | TRANSITION | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| BRIGHTNESS | COLOR_ADJUSTMENT | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| CONTRAST | COLOR_ADJUSTMENT | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| SATURATION | COLOR_ADJUSTMENT | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| GAMMA | COLOR_ADJUSTMENT | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| COLOR_TEMPERATURE | COLOR_ADJUSTMENT | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| GRAYSCALE | COLOR_ADJUSTMENT | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| SEPIA | COLOR_ADJUSTMENT | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| FIXED_TITLE | TEXT_AND_GRAPHICS | Recomendado | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| TEMPORARY_TEXT | TEXT_AND_GRAPHICS | Recomendado | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| STYLED_TEXT | TEXT_AND_GRAPHICS | Recomendado | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| CAPTIONS | TEXT_AND_GRAPHICS | Incompatível | Sem timestamps CAPTION associados a narração elegível. AVOID (captions) permanece preferência, não proibição. | Vídeos autorizados, aliases declarados e composição válida; Timestamps CAPTION de voz NARRATION autorizada | Excluído |
| WORD_HIGHLIGHT | TEXT_AND_GRAPHICS | Permitido, desaconselhado | STATIC permitido; SYNC excluído por ausência de alinhamento/voz. AVOID (captions) permanece preferência, não proibição. | Vídeos autorizados, aliases declarados e composição válida; STATIC: texto autorizado; SYNC: timestamps WORD e voz NARRATION | Incluído |
| EMOJI | TEXT_AND_GRAPHICS | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| IMAGE_OVERLAY | TEXT_AND_GRAPHICS | Incompatível | Sem arquivo de imagem autorizado. | Vídeos autorizados, aliases declarados e composição válida; Imagem autorizada | Excluído |
| LOGO | TEXT_AND_GRAPHICS | Incompatível | Sem arquivo de imagem autorizado. | Vídeos autorizados, aliases declarados e composição válida; Imagem autorizada | Excluído |
| WATERMARK | TEXT_AND_GRAPHICS | Permitido | TEXT permitido com texto literal; IMAGE excluído por ausência de imagem. | Vídeos autorizados, aliases declarados e composição válida; TEXT: texto exato autorizado; IMAGE: imagem autorizada | Incluído |
| RANKING_PANEL | TEXT_AND_GRAPHICS | Recomendado | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida; Ranking fornecido e validado | Incluído |
| RANKING_REVEAL | TEXT_AND_GRAPHICS | Recomendado | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida; Ranking fornecido e validado | Incluído |
| TEXT_ANIMATION | TEXT_AND_GRAPHICS | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeos autorizados, aliases declarados e composição válida | Incluído |
| ORIGINAL_AUDIO | AUDIO | Recomendado | Disponível; nenhum impedimento comprovado nos insumos/regras. | Vídeo autorizado com áudio | Incluído |
| BACKGROUND_MUSIC | AUDIO | Incompatível | Sem fonte MUSIC/AMBIENCE autorizada. | Fonte MUSIC ou AMBIENCE autorizada | Excluído |
| SOUND_EFFECT | AUDIO | Incompatível | Sem fonte EFFECT autorizada. | Fonte EFFECT autorizada | Excluído |
| NARRATION | AUDIO | Incompatível | WITHOUT_NARRATION e ausência de fonte NARRATION. | WITH_NARRATION e fonte NARRATION autorizada | Excluído |
| AUDIO_VOLUME | AUDIO | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Faixa de áudio elegível, inclusive áudio original | Incluído |
| AUDIO_FADE_IN | AUDIO | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Faixa de áudio elegível, inclusive áudio original | Incluído |
| AUDIO_FADE_OUT | AUDIO | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Faixa de áudio elegível, inclusive áudio original | Incluído |
| AUDIO_DUCKING | AUDIO | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Faixa de áudio elegível, inclusive áudio original | Incluído |
| AUDIO_LOOP | AUDIO | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Faixa de áudio elegível, inclusive áudio original | Incluído |
| AUDIO_MIX | AUDIO | Permitido | Disponível; nenhum impedimento comprovado nos insumos/regras. | Faixa de áudio elegível, inclusive áudio original | Incluído |


Nas linhas incluídas, disponibilidade é condição necessária, não garantia de que qualquer combinação futura será válida. Fonte, alias, parâmetros, versão, relógio, posição temporal e referências continuam sendo conferidos localmente. As preferências não alteram a elegibilidade; o inventário conserva os níveis das regras e os valores AUTO/PREFER/AVOID separadamente.

## Contrato canônico e redundâncias eliminadas

1. Os parâmetros estruturais continuam definidos em `editingResourceRegistry.parametersSchema`, que referencia os contratos oficiais visuais/gráficos/áudio. O schema do provedor é derivado desses contratos. A projeção textual do catálogo não repete JSON Schema de parâmetros.
2. Cada recurso elegível mantém ID, versão, nome/finalidade, descrição editorial, scopes, efeito na duração, pré-requisitos e restrições semânticas. whenUse e whenAvoid referenciam orientações completas por ID; preferências referenciam os campos originais do usuário. Não se substituíram orientações criativas por enums de parâmetros.
3. Restrições textuais literalmente idênticas em vários recursos foram internadas em uma lista compartilhada. Cada recurso aponta para as restrições que lhe pertencem; o teste expande os IDs e compara com a lista original.
4. Origem de regra usa `originRef` para `knowledge.profiles`; os dados completos da origem permanecem uma vez. Todas as instruções, conditions, níveis, kinds, targets, soundEffectIntents, conflitos, precedência e soundEffects permanecem.
5. KnowledgeMapping foi consolidado nas regras por `resourceBindings`: intent e IDs resolvidos continuam explícitos, sem repetir origin/level/registered/version/available a cada correspondência. A versão e os contratos dos recursos elegíveis estão no catálogo/schema; exclusões têm motivo explícito.
6. PreferenceMapping deixa de ser um bloco repetido: o catálogo referencia a chave da preferência e o valor original permanece em input.editorialPreferences. PREFER/AVOID continuam intenções editoriais. O contexto interno conserva ambos os mapeamentos completos para o validador.
7. O snapshot técnico de capacidades não é repetido integralmente para o modelo: o catálogo contém somente recursos elegíveis e `unavailableResources` registra exclusões. Todas as capacidades continuam no contexto interno.

`plannerContract`, system prompt e instruções adicionais não foram encurtados nesta etapa. Evidências e ranking também reaparecem nos textos autorizados quando o contrato exige; essa redundância foi preservada para não alterar a autorização literal do domínio.

## Comparação antes e depois

Mesma entrada de referência, mesmo UUID offline, modelo gpt-4.1-mini e SDK instalado. As funções reais de construção do contexto/prompt e `zodTextFormat` foram executadas offline; não houve consulta de tokenizer remota. O JSON Schema efetivamente convertido pelo SDK foi medido, incluindo formato, strict e nome do schema. O script reproduzível é `api/scripts/measure-planning-context.cjs` e exige build atual e snapshot privado de um PlanningContext completo.

Bytes UTF-8:

| Componente | Antes | Depois | Redução percentual |
| --- | ---: | ---: | ---: |
| System | 4.785 | 4.785 | 0.00% |
| Regras editoriais e mapeamentos | 52.388 | 29.700 | 43.31% |
| Catálogo visual | 29.695 | 13.163 | 55.67% |
| Catálogo gráfico | 71.947 | 4.012 | 94.42% |
| Catálogo de áudio | 23.113 | 2.896 | 87.47% |
| Evidências | 4.191 | 4.191 | 0.00% |
| Ranking | 635 | 635 | 0.00% |
| Structured output | 137.458 | 123.414 | 10.22% |
| Restrições do executor e semântica compartilhada | 7.128 | 10.118 | -41.95% |
| Metadados e demais campos | 12.745 | 4.722 | 62.95% |
| Total | 344.085 | 197.636 | 42.56% |

Caracteres Unicode:

| Componente | Antes | Depois | Redução percentual |
| --- | ---: | ---: | ---: |
| System | 4.611 | 4.611 | 0.00% |
| Regras editoriais e mapeamentos | 52.062 | 29.374 | 43.58% |
| Catálogo visual | 28.949 | 12.930 | 55.34% |
| Catálogo gráfico | 71.403 | 3.940 | 94.48% |
| Catálogo de áudio | 22.653 | 2.813 | 87.58% |
| Evidências | 4.119 | 4.119 | 0.00% |
| Ranking | 614 | 614 | 0.00% |
| Structured output | 137.008 | 122.878 | 10.31% |
| Restrições do executor e semântica compartilhada | 7.028 | 9.922 | -41.18% |
| Metadados e demais campos | 12.683 | 4.660 | 63.26% |
| Total | 341.130 | 195.861 | 42.58% |


Regras editoriais inclui os mapeamentos anteriores, consolidados no novo knowledge. Isoladamente, knowledge passou de 33.119 para 29.700 bytes. A linha de restrições cresce porque inclui agora a semântica e as restrições compartilhadas antes repetidas nos catálogos; o plannerContract propriamente dito continua em 7.128 bytes, sem alteração. Metadados inclui capacidades antigas, demais campos do input, preferências, roteiro, envoltórios JSON e ajustes de delimitadores das três projeções de catálogo. Não há contagem duplicada de input completo e suas evidências/ranking nesta tabela.

| Mensagem | Antes bytes | Depois bytes | Redução |
| --- | ---: | ---: | ---: |
| System | 4.785 | 4.785 | 0% |
| User | 201.842 | 69.437 | 65,60% |
| Structured output | 137.458 | 123.414 | 10,22% |
| Total | 344.085 | 197.636 | 42,56% |

Nenhum tokenizer BPE compatível está instalado. Mesma metodologia heurística de 3–5 caracteres/token: **68.226–113.710 antes → 39.173–65.287 depois**. Essa faixa não é consumo faturado nem garantia de cobrança. O limite de saída permanece 16.000 e o prazo do modelo permanece 45 s. Não foi estabelecida meta arbitrária de redução nem estimado custo em dólares com preços ausentes.

A maior redução veio do catálogo gráfico e da remoção dos contratos estruturais repetidos. O structured output ainda é a maior parcela após a otimização, pois continua contendo tipos e variantes oficiais extensos; não foi substituído por JSON livre ou por um contrato reduzido sem validação.

## Garantias e cache preservados

- Biblioteca: 55 recursos continuam registrados, com os mesmos parâmetros e versões. Nenhuma orientação foi excluída da base; 63 orientações resolvidas no projeto foram preservadas e reconstruídas nos testes.
- Limite combinado visual+gráficos ≤12, áudio separado ≤64, aliases/CUT/CONCAT, duração e intervalos, fontes autorizadas, texto literal/critério e decisões REQUIRED/FORBIDDEN permanecem iguais.
- WATERMARK IMAGE agora usa enum de IDs de imagem autorizados, assim como as outras imagens. Variantes impossíveis são retiradas do schema; o modo STATIC torna-se explícito e não nullable quando só ele é elegível, evitando que a normalização de null reative o default SYNC do domínio; ignorar o schema não contorna o validador.
- Sem mudança nas chaves de evidências, ShortSemanticService, modelo, configuração de análise ou versão do cache. A entrada inteira, incluindo evidências, ranking, roteiro, preferências e instruções de referência, é idêntica antes/depois. A preparação recuperou o cache sem reanálise.
- O fragmento `Copiar critério` permanece no critério. Removê-lo exige edição explícita do usuário, incremento da revisão e novo preflight; não foi corrigido automaticamente.
- O build da captura de rejeição muda com os arquivos do planejador; replay exige o build correto e retenção válida. Isso não invalida o cache de evidências nem autoriza reaproveitar uma captura expirada.
- Isolamento da Etapa 14.1 permanece: projeto e UUID autorizados, uma chamada, sem retry/fallback/reparação, auxiliares bloqueados, diagnóstico preservado e pools/admissão/locks intactos.

## Arquivos modificados nesta etapa

| Arquivo | Alteração |
| --- | --- |
| `api/src/short-creation/planning/planning-eligibility.ts` | Inventário e pré-requisitos compartilhados; variantes estruturais derivadas dos contratos oficiais. |
| `api/src/short-creation/planning/planning-wire-context.ts` | Projeção textual compacta, regras e restrições internadas; contexto completo preservado no servidor. |
| `api/src/short-creation/planning/planning-model.schema.ts` | Schema utiliza a mesma elegibilidade e restringe variantes/IDs de imagem. |
| `api/src/short-creation/planning/planning-prompt.ts` | Mensagem user utiliza a projeção; system e retorno do contexto completo mantidos. |
| `api/src/short-creation/planning/planning-preflight.ts` | Rejeita grupos obrigatórios sem pré-requisitos elegíveis na fase completa. |
| `api/src/short-creation/planning/planning-projection.spec.ts` | Generalização, reconstrução semântica, variantes, strict schema e rejeições. |
| `api/src/short-creation/planning/planning-prompt-budget.spec.ts` | Atualiza a expectativa intencional: parâmetros completos no contexto interno e schema; catálogo textual compacto. |
| `api/scripts/measure-planning-context.cjs` | Medição offline de bytes, caracteres, heurística e inventário via SDK real instalado. |
| `docs/intelligent-planning-context-optimization.md` | Relatório desta etapa. |

As alterações anteriores de execução/isolamento já presentes no workspace foram preservadas. Não foram modificados recursos da biblioteca, base editorial, renderizadores, pools, `.env` ou dados dos projetos.

## Testes e evidências

**Build aprovado** (`npm run build --prefix api`). **1.275 testes aprovados em 88 suítes** na regressão completa (`npm test -- --config jest.ai-cache.config.cjs --runInBand`). A execução usou permissões locais para os sockets/subprocessos sintéticos preexistentes, com provedores e banco simulados; nenhuma API real foi iniciada. Os 17 testes novos de projeção passaram, incluindo a exigência de STATIC explícito na fronteira do provedor. `git diff --check` passou.

As fixtures cobrem TOP_X sem voz; TOP_X com voz e timestamps CAPTION/WORD; presença/ausência de imagens; música e SFX autorizados; ausência de fontes adicionais; áudio original e ausência total de faixa; indisponibilidade técnica reversível; preferências AVOID; referência editorial aprovada pelo adaptador existente; recursos permitidos/desaconselhados; proibição explícita e recurso obrigatório impossível. Imagens usam o contrato de planejamento já existente e não habilitam uma nova função de upload na interface.

Os testes expandem as restrições compartilhadas e as regras com originRef, comprovam igualdade com o original e determinismo sem mutar o contexto. Fixtures aceitas de ranking, narrado, gameplay e horror continuam passando por schema contextual e domínio. A regressão existente verifica orçamento 12/13, aliases, CONCAT, timeline, áudio, textos, ranking, captura, cache, diagnóstico, uma chamada/retries e integração com a compilação do executor, sem renderizar.

A fixture antiga de prompt que exigia todos os 55 parâmetros dentro do catálogo foi atualizada: esse era justamente o comportamento redundante removido. O contexto interno ainda possui os 55; o catálogo do provedor e seu schema oferecem só os elegíveis. Nenhuma fixture de plano foi alterada para enfraquecer uma validação.

Reprodução da medição, sem iniciar a API:

```bash
cd api
npm run build
node scripts/measure-planning-context.cjs /caminho/privado/contexto-completo.json /tmp/planning-context-metrics.json
```

O snapshot é privado e não é versionado. Evidências desta sessão: `/tmp/stage142-before-context.json`, `/tmp/stage142-before-measurements.json`, `/tmp/stage142-after.json`, `/tmp/stage142-prepare.log`, `/tmp/stage142-final.log`. O arquivo de métricas produzido pelo CLI usa modo 0600 quando criado. Nenhum prompt integral foi impresso no relatório.

## Próxima tentativa paga isolada

O procedimento da Etapa 14.1 continua válido, com este build otimizado. Não foi executado. Conferir previamente projeto/revisão/cache e uma única instância, sem watcher. Não usar a API normal enquanto houver risco de coleta/filas pagas. A sessão isolada força auxiliares desligados, limita projeto/UUID e não altera `.env`.

```bash
cd api
umask 077
SESSION_REQUEST_ID="$(node -p 'require("node:crypto").randomUUID()')"
# Anotar este UUID privadamente antes de iniciar o comando em primeiro plano.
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

Após autorização específica, confirmar `execution-controls` e GET autenticado do projeto; fazer uma única solicitação autenticada POST `/shorts/987661bb-7914-4335-9696-b34a5f9a18f4/jobs` com os dados:

```json
{
  "revision": 13,
  "requestId": "<mesmo UUID do bootstrap>",
  "kind": "PLAN",
  "confirm": true,
  "semantic": false
}
```

Usar a revisão retornada pelo GET, não presumir que ainda é 13. O botão comum gera outro UUID: nesta sessão usar a requisição explícita. Acompanhar GET/logs, uso/requestId/tempos e eventual captura nova. Não aprovar nem renderizar automaticamente. Falha não autoriza repetição; analisar offline e encerrar a API após a observação. Uma segunda instância normal não recebe o orçamento em memória desta sessão.

## Limitações e prontidão

A redução medida não comprova melhoria artística ou garantia de sucesso. Ainda dependem de validação local relações de grafo/aliases, operações combinadas, sincronização, cobertura de evidências, decisões e composição temporal. Recurso elegível não significa que todos os seus usos ou combinações são válidos.

A conversão real do SDK foi validada offline; aceitação remota e qualidade da resposta do modelo exigem uma chamada autorizada. O schema permanece extenso e o timeout de 45 s não foi aumentado. Cache local não implica desconto de prompt caching remoto. Uma falha pode ter consumo sem resposta de uso; nenhuma reparação automática será realizada.

**Classificação: pronto tecnicamente para uma tentativa isolada autorizada, sem aprovação operacional/remota ou editorial antecipada.** Antes de executar, rever única instância, revisão e cache, escopo/UUID e logs efetivos. A tentativa paga permanece aguardando autorização do usuário.
