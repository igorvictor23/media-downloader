# Plano: Fase 1B — Motor Real de Download (Linux Nobara)

## Objetivo
Integrar o download local com `yt-dlp` e `ffmpeg`, preservando o protocolo validado na Fase 1A. Permitir iniciar, acompanhar e cancelar downloads pelo popup, com estado e histórico persistidos em `chrome.storage.local`, sem dependências npm.

## Contexto encontrado
- [SPEC.md](./SPEC.md) define o contrato `ping/start/cancel`, as mensagens de progresso e conclusão, os limites Native Messaging, os presets, o uso de `spawn` e a execução Linux sem órfãos.
- A Fase 1A foi validada no Chrome pelo usuário: `Host 0.1.0`, `Node v26.15.1`.
- [host/host.js](./host/host.js) já implementa framing, acumulador e resposta `ping`; `createPongMessage()` ainda usa `ytDlpVersion: null` e `ffmpegOk: false`, e `routeMessage()` só aceita `ping`.
- [host/host.test.js](./host/host.test.js) contém os seis testes de framing que devem permanecer passando.
- [extension/background.js](./extension/background.js) atualmente mantém o fluxo de ping; o popup em `extension/popup/` tem apenas o botão de teste. O manifest já declara `nativeMessaging` e `storage`.
- `.gitignore` já exclui `host/bin/`, mas o diretório e os binários não aparecem no conteúdo atual do workspace. São pré-requisitos para a verificação real de versões e para download; não devem ser versionados.

## Decisões e premissas
- Implementar apenas Linux Nobara, JavaScript puro e APIs nativas do Node.js; não alterar manifesto, scripts de registro ou launcher, salvo se a integração revelar necessidade direta.
- Os testes unitários usarão o runner nativo `node:test`; não criar `package.json`, instalar npm ou exigir binários reais para testar validação e parser.
- `ytDlpVersion` deve vir de `host/bin/yt-dlp --version`; `ffmpegOk` deve refletir uma execução bem-sucedida de `host/bin/ffmpeg -version`. Ausência/falha deve aparecer explicitamente, sem versão inventada nem sucesso silencioso.
- Presets são mapeados internamente para argumentos fixos; nenhum argumento arbitrário da extensão chega ao subprocesso. O processo recebe `host/bin` no início do seu próprio `PATH`, sem alterar o ambiente global.
- Um download ativo por vez, conforme confirmado pelo usuário; manter vários itens no histórico. Isso resolve a diferença entre a referência a outros jobs no SPEC e a interface desta fase, que tem uma única barra de progresso e um botão de cancelamento.

## Arquivos a modificar ou criar
**Modificar**
1. `host/host.js` — probes do ping e roteamento de `start`/`cancel`/respostas do downloader.
2. `extension/background.js` — conexão Native Messaging, ciclo de vida do job e persistência.
3. `extension/popup/popup.html` — campo URL, seletor, progresso, cancelamento e histórico.
4. `extension/popup/popup.css` — estilos dos novos controles e estados.
5. `extension/popup/popup.js` — interação e renderização do estado/histórico.

**Criar**
6. `host/downloader.js` — validação, `spawn`, parsing de saída, progresso, conclusão e cancelamento.
7. `host/downloader.test.js` — testes nativos para validação de entrada, parser e throttle.

`host/host.test.js` permanece intacto. Não alterar `extension/manifest.json`, pois as permissões necessárias já existem. Binários necessários, fora do Git: `host/bin/node`, `host/bin/yt-dlp` e `host/bin/ffmpeg`.

## Passos de implementação
- [x] Preparar os três binários oficiais em `host/bin/` e confirmar que o Node empacotado atende ao requisito 22+; manter a pasta ignorada pelo Git.
- [x] Atualizar o ping em `host/host.js` para consultar versões/estado dos executáveis em `host/bin/`, sem bloquear ou poluir `stdout`; manter o framing e a resposta `pong` compatíveis.
- [x] Implementar em `host/downloader.js` validação de URL `http:`/`https:` e allowlist `mp4_best`, `mp4_1080`, `mp4_720`, `mp3` antes de iniciar qualquer processo.
- [x] Construir os argumentos de `yt-dlp` em array e executar com `spawn(..., { shell: false, env })`; incluir `host/bin` no início do `PATH` do filho e as flags `--js-runtimes node`, `--newline`, os templates `download:PROG:%(progress)j` / `postprocess:POST:%(progress)j` e `--no-simulate --print after_move:DONE_PATH:%(filepath)s`.
- [x] Interpretar linhas `PROG:` e `POST:` como JSON de progresso (`downloading`/`merging`), capturar `DONE_PATH:` e emitir `progress`, `done` ou `error` conforme o contrato. Aplicar throttle de 300 ms por job, sem perder a atualização final.
- [x] Implementar cancelamento no Linux encerrando o grupo de processos com `SIGTERM` e fallback temporizado para `SIGKILL`, incluindo descendentes `ffmpeg`; emitir `CANCELLED` e limpar o registro do job.
- [x] Integrar roteamento de mensagens em `host.js` e `background.js`; manter `connectNative` exclusivamente no service worker, persistir job ativo/progresso/histórico em `chrome.storage.local` e restaurar/renderizar o estado ao reabrir o popup.
- [x] Atualizar o popup para aceitar URL e preset, iniciar/cancelar, exibir estágio/percentual/progresso e apresentar o histórico; mostrar erros de host/binários sem estado de sucesso falso.

## Testes e critérios de verificação
- Executar `node --test host/host.test.js host/downloader.test.js`; os seis testes existentes de framing devem continuar passando.
- Em `host/downloader.test.js`, testar URLs HTTP/HTTPS aceitas; URL inválida e outros protocolos rejeitados; os quatro presets aceitos e presets desconhecidos rejeitados antes de `spawn`.
- Testar parsing de `PROG:`, `POST:` e `DONE_PATH:`, incluindo linhas não relacionadas/malformadas; verificar que progresso não é emitido mais frequentemente que o throttle configurado e que a atualização final não se perde.
- Com os binários reais em `host/bin/`, verificar `ping` com versão real do yt-dlp e resultado real de `ffmpeg`; confirmar que a barra Native Messaging continua válida e `stdout` contém somente frames.
- No Chrome, testar URL pública sem DRM: iniciar download HD com merge via ffmpeg e download MP3; fechar/reabrir o popup e confirmar restauração do progresso/histórico; cancelar e confirmar que não restam processos `yt-dlp`/`ffmpeg`.
- Confirmar zero `console.log()` em `host/`, nenhum uso de `shell: true`, nenhum processo órfão e nenhuma dependência npm adicionada.

## Riscos e pontos de atenção
- Sem os binários ignorados em `host/bin/`, não é possível validar versões nem executar o aceite ponta a ponta; o plano não inclui baixá-los ou versioná-los.
- O encerramento precisa atingir o grupo de processos para evitar `ffmpeg` órfão; matar apenas o processo `yt-dlp` não satisfaz o aceite.
- O service worker pode ser reiniciado; `chrome.storage.local` deve ser a fonte de recuperação da interface, não apenas variáveis em memória.

## Fora do escopo
Windows, instalação/distribuição, alterações ao manifesto/registro, novos frameworks ou dependências npm, múltiplos downloads simultâneos e suporte a conteúdo com DRM.
