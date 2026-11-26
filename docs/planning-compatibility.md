# Compatibilidade do planejador INTELLIGENT com os contratos existentes

## Diagnóstico confirmado

O job `969c9bbb-d13b-4eb1-8c43-440bf7a25fae` produziu 12 operações visuais, 6 gráficas e 3 sonoras. O schema anterior limitava cada lista visual/gráfica a 12, enquanto o validador e a entrada do executor exigiam soma máxima de 12. A restrição aparecia genericamente no catálogo, sem fórmula explícita no prompt ou no objeto de limites.

A resposta também confundiu IDs de arquivos com aliases de vídeo, referenciou aliases não declarados, manteve áudio até 31,424 s para alvo de 30 s, alterou textos/rótulos e omitiu o critério. A decisão `COMEDIC_FABRICATION` estava ausente. Essa última falha comprova omissão de uma decisão vinculante, não comprova por si só que houve fabricação de um acontecimento.

A orientação original continua sendo FORBIDDEN: não inventar acontecimentos ou informações ausentes do material original nem atribuir reações a fatos inexistentes. Nenhuma das 63 orientações foi editada ou reclassificada.

## Alterações aplicadas

| Área                   | Correção                                                                                                                                                                                                                                                                                           |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Orçamento              | `RESOURCE_COMPOSITION_MAX_OPERATIONS = 12`, no contrato oficial de composição, passou a alimentar schema do compilador, catálogo, limites do planejador, schema do modelo e validador. O orçamento sonoro permanece separado.                                                                      |
| Contexto               | `plannerContract` projeta orçamento, namespaces, relógios, textos exatos e decisões vinculantes a partir das entradas, capacidades e regras existentes. Não contém outro catálogo ou resolvedor editorial.                                                                                         |
| Prompt                 | Explicita a soma visual + gráfica, reserva orçamento para cortes/composição/ranking/critério antes dos efeitos opcionais e distingue PREFER de obrigação. Não impõe um template de montagem.                                                                                                       |
| Schema por solicitação | Restringe fontes, aliases candidatos, evidências, duração alvo, textos estáticos, rótulos/posições do painel e tempos finais. Exclui recursos indisponíveis, fontes sonoras de papéis ausentes e NARRATION em WITHOUT_NARRATION.                                                                   |
| Aliases                | O produtor escolhe entre `clip1`…`clip8`, declarando cada alias utilizado em `plan.clips`. Um arquivo pode alimentar vários aliases declarados. A validação local identifica referências a aliases inexistentes antes de compilar o grafo. IDs de faixas de áudio continuam em namespace separado. |
| Timeline               | Mantém CUT no relógio original, transformações no trecho processado e gráficos na composição final. CONCAT/transições consomem entradas e preservam o primeiro alias. Não cria aliases ou reordena operações após a resposta.                                                                      |
| Áudio                  | Continua validando fonte, intervalo, sincronização com os spans e duração final. O schema limita tempos explícitos ao alvo. Não aplica truncamento para corrigir um plano inválido. Silêncio e áudio original permanecem permitidos sem TTS.                                                       |
| Textos                 | O schema restringe texto estático ao conjunto exato já aceito pelo domínio. Rótulos de ranking pertencem ao painel e não são automaticamente autorizados como textos arbitrários independentes. Não são corrigidos, abreviados ou parafraseados.                                                   |
| Ranking                | Critério, posições, rótulos e evidências permanecem integrais. A apresentação literal do critério continua sendo obrigatória quando a regra exigir.                                                                                                                                                |
| Regras                 | O contexto enumera decisões REQUIRED/FORBIDDEN; o prompt explica que SATISFIED em uma proibição significa ausência do comportamento proibido. UNSATISFIED continua causando rejeição.                                                                                                              |

As mudanças no contrato central do executor apenas substituem o literal 12 por uma constante de mesmo valor. A semântica dos 55 recursos, o renderer LEGACY e as versões dos contratos não foram alterados.

## Limites que continuam no domínio

Dois `maxItems` independentes não expressam uma soma entre arrays. O formato de resposta versionado continua com listas separadas; não foi substituído por uma união de respostas, não houve partição arbitrária de orçamento entre categorias e não se usa um refinamento local como se fosse uma garantia do provedor. A fórmula está explícita no contexto e no prompt e é validada no backend. O modelo ainda pode produzir uma soma inválida, que será rejeitada.

Outras condições continuam contextuais: todos os aliases usados devem estar efetivamente declarados; referências não podem usar trechos consumidos; a duração depende de cortes, repetições, velocidade e sobreposição; áudio original deve corresponder aos spans; itens não podem ser duplicados; evidências devem aparecer na timeline; decisões vinculantes devem existir e ser satisfeitas. Os limites globais de gráficos e as verificações de layout/codec permanecem vigentes.

Enums no schema reduzem escolhas inválidas, mas não substituem autorização de fontes, validação editorial ou a aprovação explícita no produto. O conjunto de aliases candidatos não é uma declaração automática de oito clipes.

## Captura original

O CLI do build anterior foi executado antes da recompilação e reproduziu LIMIT_EXCEEDED. O artefato continuava disponível e não expirado nesta implementação.

Após as mudanças, uma comparação offline somente de leitura submeteu o plano original ao validador atual: permaneceu rejeitado com LIMIT_EXCEEDED, fase BUDGET e caminho `visualOperations + graphicOperations`. O schema contextual atual também rejeitou a resposta antiga. Nenhum campo foi alterado e o SHA-256 continuou:

`a725139d6684fc514d8dee4ffecf223ede1cc58fa99691048f1711b51df72d03`

O CLI normal continua exigindo o build/contrato/contexto da captura. Ele não ignora fingerprints para aceitar artefatos antigos. A comparação entre versões não aprovou, persistiu ou renderizou o plano antigo.

## Tamanho e custo

Reconstrução offline usando os dados da captura, sem chamada ao provedor:

- Prompt do usuário anterior: 194.658 bytes.
- Prompt atual: 201.842 bytes, com contratos explícitos e decisões vinculantes.
- Schema contextual atual: 137.328 bytes.

As instruções adicionais aumentam o prompt textual em cerca de 3,7%. O objetivo desta correção é reduzir saídas inválidas, não prometer redução de tokens ou custo. Não foi estimado faturamento de uma chamada futura.

## Arquivos envolvidos

Em `api/src/short-creation/planning/`:

- `planning-contract.ts`: projeção das entradas e contratos existentes.
- `planning-context.ts`, `planning-prompt.ts`: contexto, decisões e instruções explícitas.
- `planning.schema.ts`, `planning-model.schema.ts`: limite central e schema contextual.
- `planning-ai.adapter.ts`: envia e usa no parsing o mesmo schema por solicitação; o contexto auxiliar não é um campo extra enviado ao SDK.
- `planning-temporal.ts`, `planning-validator.ts`: referências explícitas e diagnóstico do orçamento.
- `planning-replay.ts`: usa a mesma projeção contextual no parsing offline.
- `planning-compatibility.spec.ts`, `planning.spec.ts`: casos novos e expectativa do schema contextual.

Em `api/src/short-creation/resources/`, `editing-resource.schema.ts` e `editing-resource.registry.ts` reutilizam a constante oficial de composição.

## Condições para outra tentativa paga

A implementação não executa nem autoriza uma tentativa real. Antes de considerar uma nova chamada manual: usar o novo build, verificar que a captura privada está habilitada explicitamente para diagnóstico, manter fontes/cache/ranking revisados e autorizar a tentativa separadamente. Qualquer nova rejeição deve ser analisada offline antes de repetir consumo. Uma resposta estruturalmente válida ainda exige revisão e aprovação explícitas antes da execução.

## Validação executada

- Nova suíte: **17 testes offline**, incluindo fixture TOP_X/HUMOR/DYNAMIC completa com três fontes e 30 segundos, com/sem áudio original, fronteira 12/13, áudio fora da contagem, aliases, CONCAT, intervalos, duração, textos, ranking, critério, COMEDIC_FABRICATION e schema contextual.
- A fixture válida passa pelo schema contextual, parsing, validadores de timeline/áudio/gráficos/editoriais e compilação visual usada pelo executor. Não foi feita renderização do projeto real.
- Regressão completa: **1.148 testes em 79 suítes aprovadas**, incluindo recursos, executor e LEGACY.
- Integração do executor: **34 vídeos sintéticos válidos e 17 rejeições esperadas**, sem materiais do projeto atual.
- Build do backend, Prettier dos arquivos envolvidos e `git diff --check` aprovados.
- Captura original reavaliada somente em memória; conteúdo e SHA-256 inalterados. O job permaneceu rejeitado.
- Nenhuma chamada à IA, análise visual, TTS, alteração de `.env`, escrita no banco, migration, aprovação do plano original ou commit.
