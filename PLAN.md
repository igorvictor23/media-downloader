# Plano: Fase 1A — Marco Zero

## Objetivo
Implementar somente o protocolo Native Messaging mínimo no Linux: framing de 4 bytes, acumulador de entrada, `ping` → `pong`, registro do host e popup de teste. Sem downloads e sem dependências npm.

## Contexto encontrado
- [SPEC.md](./SPEC.md) define a estrutura, framing little-endian, limites, host `com.seuprojeto.downloader` e fluxo MV3 via `background.js`.
- Ambiente observado: existe Node em `/usr/local/bin/node`, mas não foi possível executar comandos para confirmar sua versão. Google Chrome está em `/opt/google/chrome` e o atalho aponta para `/usr/bin/google-chrome-stable`; não foi localizado Chrome Flatpak nos diretórios consultados. A instalação parece nativa/RPM, mas a versão e o pacote RPM não puderam ser confirmados sem consulta ao sistema.

## Decisões e premissas
- Escopo restrito à Fase 1A; sem `downloader.js`, binários em `host/bin/`, persistência de jobs ou fluxo de download.
- Usar APIs nativas do Node.js e `node:test`; não criar `package.json` nem instalar pacotes npm.
- O host escreve exclusivamente frames no `stdout`; diagnósticos ficam em `stderr`.
- Confirmar antes da implementação: Node.js instalado é 22+; Chrome é pacote RPM (não Flatpak) e sua versão; ID da extensão para `allowed_origins`; nome definitivo do host para substituir `com.seuprojeto.downloader`.
- A Fase 1A não inclui os binários `yt-dlp`/`ffmpeg`. Definir se `ping` reportará sua indisponibilidade ou se esses binários já estarão instalados para devolver suas versões reais.

## Arquivos a criar
1. `.gitattributes`
2. `.gitignore` (excluir `host/bin/`, conforme o SPEC)
3. `host/host.js`
4. `host/host.test.js` (testes com `node:test`, sem dependências)
5. `host/launchers/host-linux.sh`
6. `scripts/register-linux.sh`
7. `extension/manifest.json`
8. `extension/background.js`
9. `extension/popup/popup.html`
10. `extension/popup/popup.css`
11. `extension/popup/popup.js`

## Passos de implementação
- [x] Criar a estrutura acima e arquivos de suporte Linux (`.gitattributes`, `.gitignore`, launcher e registro); launcher silencioso antes do `exec`, registro com caminho absoluto e origem da extensão.
- [x] Implementar em `host/host.js` framing UTF-8 com tamanho `Buffer.byteLength`, cabeçalho `uint32LE`, acumulador de chunks e loop para processar quadros completos; rotear apenas `ping` para `pong`.
- [x] Criar a extensão MV3 mínima: popup envia pedido ao service worker; somente `background.js` chama `connectNative` e repassa a resposta.
- [x] Implementar `host/host.test.js` com casos de cabeçalho/corpo fragmentados em limites diferentes e múltiplas mensagens concatenadas; confirmar que cada `ping` gera exatamente um `pong`.

## Testes e critérios de verificação
- Executar `node --test host/host.test.js`; os testes devem alimentar o acumulador com chunks controlados (fragmentação) e com dois ou mais frames juntos (concatenação), sem depender da forma como o SO agrupa eventos `data`.
- Verificar instalação: registrar o manifest, carregar a extensão descompactada e clicar em “Testar conexão”; receber `pong` no popup.
- Confirmar que `stdout` contém somente frames Native Messaging e que o host não usa `console.log`; verificar no console do service worker ausência de erros.
- Validar que o tamanho do payload usa bytes UTF-8 e que a origem autorizada e o nome do host correspondem aos valores confirmados.

## Fora do escopo
Downloads, cancelamento, progresso, histórico/storage, interface além do botão de teste, Windows e instalação/empacotamento de `yt-dlp` ou `ffmpeg`.
