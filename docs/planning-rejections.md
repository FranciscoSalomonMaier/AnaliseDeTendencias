# Diagnóstico e revalidação de planos rejeitados

O job `c16c7879-123d-49cd-805c-956a2fb2cbec` perdeu o detalhe da exceção e sua resposta não foi preservada. Esta correção não recupera retroativamente esse plano nem confirma qual recurso o modelo utilizou. Nenhum job real foi repetido.

## Alterações

O planejador agora preserva códigos específicos e localização das falhas: fase, caminho sanitizado do campo, operação/recurso quando identificáveis e identificador do job. Erros inesperados retornam `UNEXPECTED_VALIDATION_ERROR`, sem copiar mensagens, stack traces ou caminhos privados. O campo de severidade existente é `level`.

Os validadores compartilhados, o executor, os 55 recursos e as 63 orientações não foram alterados. Uma fronteira exclusiva do planejamento traduz falhas dos recursos e dos compiladores. Códigos existentes continuam sendo usados para fontes, referências, ranking, áudio, duração, limites e regras editoriais. As falhas de schema e recurso usam `SCHEMA_INVALID`, `VERSION_INCOMPATIBLE`, `RESOURCE_UNKNOWN`, `RESOURCE_UNAVAILABLE`, `RESOURCE_SCOPE_INVALID`, `RESOURCE_TARGET_INVALID` e `RESOURCE_PARAMETERS_INVALID`. Sobreposição incompatível usa `OVERLAP_INVALID`.

O schema estruturado deriva os alvos dos escopos do próprio catálogo. `CONCAT` recebe somente `clipIds`; composições individuais recebem somente `clipId`. Não é mais permitido escolher livremente qualquer escopo para qualquer recurso. O domínio continua aplicando todas as validações, inclusive relações que não cabem no JSON Schema do provedor.

O status de um job inválido continua sendo FAILED; planos rejeitados não recebem aprovação e não seguem para renderização. Não há retentativa paga automática. Uma falha de captura adiciona `REJECTED_CAPTURE_FAILED`, sem aprovar o plano ou ocultar a causa principal.

## Captura privada opcional

Nenhum valor foi alterado no `.env` e a captura não foi habilitada nesta implementação.

Para uma futura sessão de diagnóstico, configurar explicitamente no processo do backend:

- `SHORT_PLANNING_CAPTURE_REJECTED=true` habilita captura em desenvolvimento/diagnóstico.
- Em `NODE_ENV=production`, também é necessário `SHORT_PLANNING_DIAGNOSTIC_MODE=true`. Sem ambos, a captura permanece desabilitada.

Local: subdiretório `planning-rejections` do `SHORT_CREATION_TEMP_DIR` (padrão `api/storage/short-tmp/planning-rejections`, ao iniciar pela pasta api). Esse armazenamento não usa o StorageProvider público e não possui endpoint HTTP.

Características:

- Diretório 0700, arquivos 0600, proprietário igual ao usuário do processo.
- IDs de projeto/job validados; arquivo criado com exclusividade, sem seguir links simbólicos.
- Máximo de 2 MiB por arquivo e 32 artefatos por diretório; excedentes são recusados.
- Retenção de 24 horas, limpeza no início do serviço e a cada minuto enquanto a API estiver ativa. Arquivos expirados são recusados pelo harness. Se a API estiver parada, a remoção física ocorre na próxima inicialização.
- A limpeza continua ativa mesmo se a captura tiver sido desabilitada posteriormente.
- Sem JSON completo nos logs comuns, prompts, configuração do servidor ou credenciais. O conteúdo privado inclui o plano e os dados editoriais necessários à reprodução; deve ser tratado como material privado do projeto.
- Preserva resposta estruturada do provedor quando disponível, projeção usada no domínio, entrada versionada, autorizações, capacidades, diagnósticos e identificador da requisição/modelo.
- Hashes do contrato, contexto reconstruído e implementação dos validadores/bibliotecas impedem replay inadvertido com versões diferentes. Use o mesmo build da captura; não edite o artefato.

O acesso é de operador local, pelo usuário do sistema operacional que executa a API. Não é uma função de download pelo navegador nem uma autorização para outro usuário do produto acessar o conteúdo.

## Revalidação offline

Depois de existir um artefato capturado, a partir da pasta `api` e usando o mesmo build:

```bash
node dist/src/short-creation/planning/planning-replay.cli.js \
  --directory storage/short-tmp/planning-rejections \
  --project ID_DO_PROJETO \
  --job ID_DO_JOB_CAPTURADO
```

O comando não carrega a aplicação Nest, `.env`, serviços de IA, banco ou executor. Não agenda jobs, não faz análise visual, transcrição, TTS, chamadas de rede ou renderização. Não modifica o projeto nem o artefato.

O relatório contém a primeira falha e, quando a estrutura permite, outros erros independentes dos recursos/referências. Não continua um compilador temporal depois de falhar seu estado. Saídas: 0 para plano válido na revalidação; 2 para rejeitado; 1 para impossibilidade de carregar/revalidar o artefato. Um resultado válido no harness não aprova o plano no produto.

## Schema do provedor e limites locais

Continuam obrigatórias no backend: autorização e existência de IDs, disponibilidade de recursos, coerência do ranking, cobertura de evidências pelos cortes, decisões REQUIRED/FORBIDDEN, intervalos autorizados, ordem do grafo, relógios original/processado/final, duração após sobreposições, sincronização audiovisual e proibição de narração. Refinamentos entre campos e conteúdo variável do projeto não são integralmente representáveis no schema estático do provedor. A validação local não foi flexibilizada e nenhuma correção silenciosa foi adicionada.

## Tamanho do contexto

Medição local na mesma fixture sintética TOP_X/HUMOR/DYNAMIC, sem chamar modelo:

| Item                           |         Antes |        Depois |
| ------------------------------ | ------------: | ------------: |
| Schema estruturado do provedor | 192.118 bytes | 123.133 bytes |
| Prompt do usuário              | 187.902 bytes | 187.902 bytes |

Redução de 35,9% no schema do provedor, mantendo os 55 recursos. Isso não é uma estimativa de tokens faturáveis. O prompt do projeto real anterior tinha 194.658 bytes; não foi reenviado.

Principais parcelas do contexto da fixture: catálogo 124.753 bytes, conhecimento 33.119, correspondências editoriais 17.700, capacidades 8.376, entrada 1.769 e preferências 1.569. O schema também é enviado separadamente pelo SDK; portanto, bytes do prompt textual não representam toda a entrada faturável.

Possíveis otimizações futuras, ainda não aplicadas: omitir contratos de recursos indisponíveis na projeção enviada ao modelo; referenciar parâmetros já presentes no structured output para eliminar duplicação no catálogo textual; compactar correspondências editoriais preservando IDs, níveis e versões. Cada uma exige testes de equivalência, mantendo catálogo e autorização completos no backend. Evidências, regras aplicáveis e limites de segurança não devem ser removidos para reduzir custo.

## Retomada do projeto atual

O projeto e o job original permanecem inalterados. O plano descartado não pode ser revalidado. Para a próxima tentativa, ainda dependente de autorização separada: preparar a captura privada, reiniciar a API, confirmar cache e ranking existentes e realizar uma única tentativa manual. Se houver rejeição, usar o artefato para diagnosticar e testar a correção offline antes de considerar qualquer nova chamada paga.

## Arquivos desta correção

Em `api/src/short-creation/planning/`:

- `planning-diagnostics.ts`, `planning-resource-validation.ts`: classificação, sanitização e localização dos erros.
- `planning-validator.ts`, `planning-temporal.ts`: integração dos diagnósticos, preservando as regras de validação.
- `planning.schema.ts`: campos opcionais adicionais nos diagnósticos; sem alteração das versões dos contratos de planos.
- `planning-model.schema.ts`: alvos derivados dos escopos oficiais dos recursos.
- `planning-ai.adapter.ts`, `planning.service.ts`: preservação de falhas de parsing/domínio, resposta rejeitada, request ID e consumo; sem novas tentativas.
- `planning-rejections.ts`: configuração de captura, armazenamento privado, retenção e verificação dos hashes.
- `planning-replay.ts`, `planning-replay.cli.ts`: harness e comando offline.
- `planning-recovery.spec.ts`, `planning-deadline.spec.ts`: cobertura nova e atualização da expectativa do código específico no parsing.

`api/src/short-creation/short-intelligent.service.ts` conecta a captura opcional e o ciclo de limpeza ao serviço existente. Este documento registra configuração, limites e procedimento de operação.

## Validação executada

- Regressão completa: **1.131 testes, 78 suítes aprovadas**, incluindo planejamento, worker, executor, recursos e fluxo LEGACY.
- A nova suíte de recuperação cobre **40 casos**, incluindo escopos, disponibilidade, versões, parâmetros, fontes/evidências, ranking, narração proibida, regras obrigatórias/proibidas, erros inesperados, sanitização, captura, retenção, permissões, links simbólicos, compatibilidade e replay.
- Integração do executor com mídia sintética: **34 vídeos válidos e 17 rejeições esperadas**, incluindo demos de ranking, curiosidade, gameplay e horror. Nenhum material do projeto real foi utilizado.
- Smoke test do CLI em processo separado, com rede e execução de subprocessos bloqueadas dentro do harness: primeira falha `RESOURCE_SCOPE_INVALID`, saída 2, artefato original inalterado.
- Build do backend, formatação dos arquivos alterados e `git diff --check` aprovados.
- Nenhuma chamada paga, alteração de `.env`, migração, escrita no banco, repetição de job real ou commit.
