# API NestJS — modo de diagnóstico seguro

## Estado e escopo

Implementado em 26/11/2026. **APROVADO nos testes de implementação e nas fixtures isoladas.** O bootstrap com o banco existente permanece **PENDENTE de autorização** e não foi executado nesta etapa. Os testes não equivalem à aprovação da infraestrutura real com os dados do projeto.

Não houve chamadas externas/pagas, migrations, execução de jobs reais, renderizações, publicação, alteração de `.env`, dados de projetos/rankings ou commits. O PostgreSQL utilizado na integração foi um container descartável com dados em tmpfs, banco `diagnostic_fixture`, porta aleatória e sem volumes do projeto.

## Configuração e proteções

- `API_DIAGNOSTIC_MODE` desativado por padrão. Somente o texto exato `true` ativa. `TRUE`, `1` e `true ` não ativam.
- A função central `diagnosticMode` valida a configuração. `ConfigModule.forRoot` rejeita explicitamente a ativação em `NODE_ENV=production`, antes da criação dos providers. O serviço PostgreSQL também verifica essa condição.
- O bootstrap registra aviso explícito e, neste modo, o HTTP escuta somente em `127.0.0.1`.
- `DiagnosticHttpGuard` é global e executa antes dos interceptors de upload e handlers. Bloqueia métodos de escrita e GETs não revisados com HTTP 403.
- Allowlist: `GET /status`, `GET /shorts/options`, `GET /shorts`, `GET /shorts/:uuid`. Os três últimos preservam as verificações de acesso/proprietário existentes. `ranking-evidence`, OAuth callback, pesquisa de YouTube/Reddit, downloads e demais rotas não estão liberados. A consulta de evidências não foi presumida livre de efeitos apenas por usar GET.
- `guardedFetch` é a fronteira central dos transportes HTTP atuais: YouTube, Reddit, OAuth/publicação e todos os SDKs OpenAI. Os providers também rejeitam chamadas antes de construir o cliente. A proteção funciona independentemente do bloqueio dos agendamentos.
- `MediaProcess` bloqueia execução de FFmpeg/FFprobe. O storage local bloqueia `save`, `saveFile`, `copyTo` e `delete` antes de acessar o disco.
- Os dois pools mantêm máximos **4/6**, timeout de aquisição **5 segundos** e instrumentação existente. Cada conexão recebe `default_transaction_read_only=on`, inclusive substituindo `options` conflitantes na URL PostgreSQL. A inicialização executa apenas `SELECT 1` e pula o DDL/atualização de schema normalmente presente no hook.
- As factories Multer não criam diretórios. O destino usa callback protegido, pois passar uma string ao `diskStorage` faz o próprio Multer criar a pasta.

O modo normal conserva seus agendamentos e regras. As mudanças de proteção retornam imediatamente quando o modo diagnóstico não está ativo; a regressão normal foi executada.

## Inventário de processos automáticos bloqueados

| Componente | Entrada impedida no modo diagnóstico |
| --- | --- |
| YoutubeCollector | Coleta imediata e timer de coleta, refresh externo e evento de atualização |
| SemanticTopicsProcessor | Processamento inicial, timer e listener de atualização da coleta |
| ContentAssetsService | Recuperação da fila de imagens, lock, retry e alterações de estado |
| ContentNarrationService | Recuperação/consumo da fila e timer de narração |
| SubtitleService | Recuperação/consumo de legendas e timer |
| VideoRenderService | Recuperação/consumo da fila e renderizações |
| RemixAnalysisWorker | Polling, recuperação, claim e análise de fontes |
| RemixStoryWorker | Polling, recuperação, claim, roteiro e voz |
| RemixAssemblyWorker | Polling, recuperação, claim e montagem |
| RemixReviewWorker | Polling, recuperação, claim e finalização/exportação |
| ShortWorker | Polling, atualização de jobs interrompidos, limpeza e jobs Criar Short |
| EditingAnalysisWorker | Polling, recuperação, claim e planejamento inteligente |
| YoutubePublicationWorker | Liderança, polling, recuperação e publicação |
| RemixFilesService | Timer e limpeza inicial de arquivos |
| ShortIntelligentService | Inicialização do RejectedPlanStore: limpeza e expiração de capturas |
| PostgresDatabaseService | CREATE/ALTER/INDEX automáticos; mantém conexão, métricas e Event Loop |
| Factories de upload Short/Remix | Criação de diretórios temporários |

Também foram revisados timers/listeners internos de jobs, processos de mídia e captura de rejeições. Eles ficam atrás dos hooks bloqueados e das rotas negadas. A instrumentação `postgres-pools`, `postgres-acquire-failed`, contagens de aquisição e histogramas do Event Loop permanece ativa.

## Ativação futura — não executada com o banco existente

Depois da autorização para a validação final, na pasta `api`, com uma única instância e sem watcher:

```bash
umask 077
API_DIAGNOSTIC_MODE=true npm run start > /tmp/trends-api-diagnostic.log 2>&1
```

O valor é passado apenas ao processo; não altera `.env`. O log privado informa o caminho do socket Unix. A instância não inicia nenhum teste sintético automaticamente.

Para desativar, encerre a instância e remova o opt-in do comando. Iniciar normalmente volta a habilitar os processos automáticos; isso deve ocorrer apenas quando desejado. Não é necessário alterar limites de pools.

## Controle local e testes explícitos no processo da API

No diagnóstico, o serviço cria uma pasta aleatória em `/tmp` com permissão **0700** e um socket `control.sock` com **0600**. Não existe endpoint HTTP para acionar testes. Somente processos com acesso local à pasta privada podem conectar. O CLI verifica socket, permissões e proprietário.

Substitua o caminho abaixo pelo emitido pela instância autorizada. Execute os cenários sequencialmente:

```bash
node scripts/diagnostic-control.cjs /tmp/trends-diagnostic-XXXX/control.sock metrics
node scripts/diagnostic-control.cjs /tmp/trends-diagnostic-XXXX/control.sock workers4
node scripts/diagnostic-control.cjs /tmp/trends-diagnostic-XXXX/control.sock workers5
node scripts/diagnostic-control.cjs /tmp/trends-diagnostic-XXXX/control.sock semantic350
node scripts/diagnostic-control.cjs /tmp/trends-diagnostic-XXXX/control.sock semantic757
```

`metrics` pode ser consultado durante um teste. Para cancelar, use outro terminal:

```bash
node scripts/diagnostic-control.cjs /tmp/trends-diagnostic-XXXX/control.sock cancel
```

Um teste por vez; comandos concorrentes de trabalho são rejeitados. No shutdown, o controle cancela e aguarda o trabalho ativo, fecha clientes/socket e remove a pasta privada.

### Workers sintéticos

Usam as conexões reais do pool de workers e a mesma classe `WorkerAdmission`. Cada cenário possui admissão isolada de capacidade 2 (quatro líderes) ou 1 (cinco líderes), sem alterar a admissão de produção nem os limites dos pools. O campo `admission` do resultado descreve essa admissão sintética; o `admission` das métricas globais continua descrevendo a instância normal, cujos workers reais estão desativados.

Há seis consumidores, polling de permissão antes da aquisição e somente SELECTs. Líderes utilizam advisory locks de namespace `diagnostic:<UUID>:<posição>`, sem usar chaves de locks da aplicação. O resultado informa espera de admissão, tempo por consumidor, aquisição, ocupação máxima e métricas antes/depois da liberação. Não há consulta/claim de tabelas de jobs. Falha ou cancelamento libera reservas e permissões.

### Pipeline semântico sintético

Instancia o mesmo `SemanticTopicsProcessor` cooperativo, com fixtures de 350/757 vídeos e embeddings de 1536 dimensões em memória. O repositório de memória passa pelas fases de preparação, associação, agrupamento, consolidação, publicação e serialização de produção. A publicação usa o método real do repositório com um cliente em memória: os comandos SQL são interceptados, nunca enviados ao PostgreSQL.

Naming é fallback determinístico de fixture, explicitamente sem modelo; um provider proibitivo contabiliza qualquer tentativa indevida. Nenhum cache persistido é carregado ou modificado. O resultado contém duração e fases, quantidade de associações/publicações, bytes serializados e histogramas máximo/p99. O cancelamento é verificado na preparação e nas fronteiras das fases; não promete interrupção instantânea de uma fase em andamento.

## Resultados obtidos

- Build NestJS: aprovado.
- Regressão: **86 suítes, 1.227 testes aprovados** (incluindo 45 testes novos de diagnóstico).
- Testes NestJS com banco simulado: guard real rejeitou POST e GET OAuth antes dos handlers; GET status respondeu; socket 0600/pasta 0700; nenhum trabalho automático; pasta removida no fechamento.
- Integração PostgreSQL descartável: ambos os pools somente leitura; tentativa de CREATE rejeitada com código `25006`; schema público permaneceu vazio; nenhum schema da aplicação criado.
- Quatro líderes + seis consumidores: máximo 6 conexões ocupadas; 0 espera no pool, 0 timeouts; seis consumidores atendidos; 0 leases ao concluir; maior espera de admissão 47 ms.
- Cinco líderes + seis consumidores: máximo 6 conexões ocupadas; 0 espera no pool, 0 timeouts; seis consumidores atendidos; 0 leases ao concluir; maior espera de admissão 107 ms.
- Reconexão após término de sessão exclusivamente sintética: aprovada; nenhum PostgreSQL ou serviço do projeto foi reiniciado.
- Cancelamento e liberação de recursos: aprovados. Nenhum advisory lock residual e socket removido.
- Chamadas externas: **0**; nenhum dado existente consultado/modificado pela integração.

| Fixture | Duração do pipeline | Event Loop máximo | Event Loop p99 | Associações | Tentativas externas |
| --- | ---: | ---: | ---: | ---: | ---: |
| 350 vídeos | 2.341 ms | 104 ms | 32 ms | 350 | 0 |
| 757 vídeos | 10.338 ms | 73 ms | 27 ms | 757 | 0 |

Valores são das fixtures desta execução, não do bootstrap com os dados reais. A preparação das fixtures ocorre antes da medição do pipeline; o campo persistence mede serialização/interceptação em memória, não latência de gravação real.

Reprodução dos testes, na pasta `api`:

```bash
npm run build
npm test -- --config jest.ai-cache.config.cjs --runInBand
# Exclusivamente com banco descartável vazio diagnostic_fixture, em porta diferente de 5433:
DIAGNOSTIC_TEST_DATABASE_URL=postgresql://USUARIO:SENHA@127.0.0.1:PORTA/diagnostic_fixture node test/diagnostic/safe-mode.integration.cjs
```

O harness recusa banco diferente de `diagnostic_fixture`, host remoto ou porta 5433. Não carrega `.env` nem inicia AppModule; testa os serviços de diagnóstico, conexões reais e socket. O teste NestJS usa um módulo de fixture e banco simulado. Não representa a inicialização completa com o banco existente.

## Arquivos desta implementação

- Novos: `api/src/diagnostic/diagnostic-policy.ts`, `diagnostic.module.ts`, `diagnostic-workers.ts`, `diagnostic-semantic.ts`, `diagnostic.spec.ts`, `diagnostic-database.spec.ts`.
- Novos: `api/scripts/diagnostic-control.cjs`, `api/test/diagnostic/safe-mode.integration.cjs`, este relatório.
- Integração: `api/src/app.module.ts`, `api/src/main.ts`, `api/src/database/postgres-database.service.ts`, `api/.env.example`.
- Hooks: `api/src/sources/youtube/youtube-collector.ts`, `api/trends/semantic/semantic-topics.processor.ts`, `api/src/content-assets/content-assets.service.ts`, `api/src/content-narration/content-narration.service.ts`, `api/src/content-subtitles/subtitle.service.ts`, `api/src/video-render/video-render.service.ts`.
- Hooks: `api/src/video-remix/remix-{analysis,story,assembly,review}.worker.ts`, `remix-files.service.ts`, `api/src/short-creation/short.worker.ts`, `short-intelligent.service.ts`, `api/src/content-intelligent-editing/editing-analysis.worker.ts`, `api/src/youtube-publishing/youtube-publication.worker.ts`.
- Transportes: `api/src/sources/youtube/youtube.service.ts`, `api/src/sources/reddit/reddit.service.ts`, `api/src/youtube-publishing/youtube-http.ts`, `api/src/ai/openai-llm.provider.ts`, `api/src/content-assets/openai-image.provider.ts`, `api/src/content-narration/openai-tts.provider.ts`, `api/src/content-subtitles/openai-speech-alignment.provider.ts`.
- Disco/mídia: `api/src/content-assets/local-storage.provider.ts`, `api/src/video-render/media-process.ts`, `api/src/short-creation/short.module.ts`, `api/src/video-remix/video-remix.module.ts`, `api/src/video-remix/multer.d.ts`.
- Expectativas do SDK ajustadas para exigir o transporte protegido: os três specs de imagem, TTS e transcrição.

Outras alterações já existentes no working tree não pertencem automaticamente a esta etapa e foram preservadas.

## Limites e próximo passo

A proteção de transportes cobre as integrações atuais inventariadas; novos transportes devem passar pela mesma fronteira e novos GETs precisam de revisão antes da allowlist. O modo não substitui sandbox de rede do sistema operacional ou uma conta PostgreSQL com privilégios mínimos: `default_transaction_read_only` protege as operações normais, mas não é uma barreira contra código malicioso que deliberadamente reconfigure a sessão.

Os testes exercitam conexão perdida e recuperação de infraestrutura, não recuperação de jobs reais: esses workers ficam intencionalmente parados no diagnóstico. Da mesma forma, sem processar dados existentes não se comprova o desempenho de toda a carga real.

O próximo passo é a validação autorizada de uma única inicialização em diagnóstico com o banco existente, observando métricas e executando somente os testes explícitos. Nenhum bootstrap desse tipo foi executado aqui.
