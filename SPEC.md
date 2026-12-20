# SPEC.md — Extensão de Download de Vídeos (MV3 + Native Messaging Node.js)

## 1. Visão Geral e Princípios

Aplicação local em **3 camadas isoladas**, sem servidor HTTP (`localhost`), sem custos de nuvem e seguindo **KISS**:

1. **Extensão do Navegador (Frontend — Manifest V3):** interface (URL, preset, progresso, cancelamento e histórico). Não acessa disco arbitrário nem executa binários do sistema.
2. **Host Local (Ponte — Node.js 22+ puro):** processo sob demanda acordado pelo navegador via **Native Messaging** (`stdin`/`stdout`). Valida comandos, dispara subprocessos CLI e devolve progresso. **Zero `node_modules` e zero frameworks.**
3. **Binários CLI (`host/bin/`):** `yt-dlp` (motor de download) e `ffmpeg` (merge de áudio/vídeo e conversão). O mesmo binário `node` 22+ é reaproveitado pelo `yt-dlp` via `--js-runtimes node`.

**Escopo e restrições:**
- Suporta apenas fluxos públicos **sem DRM** (não implementar contorno de DRM/conteúdo protegido).
- Não substituir `yt-dlp` por libs JS/npm de download. Manter `yt-dlp` como binário oficial separado em `bin/` (já inclui `yt-dlp-ejs`).
- Não rodar servidor HTTP nem deixar processos zumbis residentes em memória.

---

## 2. Stack e Requisitos

- **Extensão:** Manifest V3, HTML/CSS/JS puro na Fase 1 (sem bundler obrigatório no MVP; migração futura para React + TypeScript + Vite é opcional). Permissões mínimas: `["nativeMessaging", "storage"]` (adicionar `"activeTab"` apenas se capturar URL da aba automaticamente).
- **Host:** Node.js 22+ usando apenas módulos nativos (`child_process`, `fs`, `path`, `os`, `Buffer`, `process.stdin`, `process.stdout`).
- **Binários externos:**
  - `yt-dlp` oficial (GitHub Releases — não usar pacotes de distro ou `pip` padrão que omitam componentes auxiliares).
  - `ffmpeg` compatível com o SO alvo.
  - `node` 22+ (no Windows, `node.exe` oficial assinado digitalmente; evita falsos positivos de antivírus como ocorre com executáveis PyInstaller).
- **Ambiente de desenvolvimento:**
  - **Fase 1:** Linux **Nobara** (usar **Chrome/Chromium nativo RPM** — **NÃO** usar versão Flatpak, pois a sandbox isola `NativeMessagingHosts/` e impede execução direta de binários do host).
  - **Fase 2:** Windows (portabilidade dos scripts, launcher e registro em `HKCU`, sem necessidade de Administrador/UAC).

---

## 3. Estrutura de Pastas do Repositório

```text
video-downloader-ext/
├── .gitattributes              # *.sh eol=lf | *.bat eol=crlf
├── SPEC.md
├── extension/                  # Carregada no navegador (MV3)
│   ├── manifest.json           # permissions: ["nativeMessaging", "storage"]
│   ├── background.js           # Service worker: único dono do connectNative
│   └── popup/
│       ├── popup.html
│       ├── popup.css
│       └── popup.js
├── host/                       # Node.js puro (sem package.json de deps)
│   ├── host.js                 # Framing 4 bytes + JSON, roteamento e ciclo de vida
│   ├── downloader.js           # Wrapper child_process.spawn para yt-dlp / ffmpeg
│   ├── bin/                    # Binários isolados (fora do git via .gitignore)
│   │   ├── node                # (Windows: node.exe)
│   │   ├── yt-dlp              # (Windows: yt-dlp.exe)
│   │   └── ffmpeg              # (Windows: ffmpeg.exe)
│   └── launchers/
│       ├── host-linux.sh       # #!/usr/bin/env bash + exec node host.js "$@" (chmod +x)
│       └── host-win.bat        # @echo off + chamada ao node.exe host.js %*
└── scripts/
    ├── register-linux.sh       # Gera manifest com path absoluto em NativeMessagingHosts/
    └── register-win.ps1        # Gera manifest e registra em HKCU (sem UAC)
```

---

## 4. Invariantes do Protocolo Native Messaging

Todas as implementações em `host/host.js` e `extension/background.js` **devem** obedecer:

1. **Framing binário (`stdin` e `stdout`):**
   ```text
   [ 4 bytes: uint32 little-endian (tamanho em bytes) ] [ N bytes: JSON UTF-8 ]
   ```
   - Sempre medir tamanho com `Buffer.byteLength(jsonStr, "utf8")`, **nunca** `jsonStr.length` (acentos e emojis ocupam mais de 1 byte).
   - Na escrita, enviar `header` (`writeUInt32LE(payload.length, 0)`) + `payload` via `process.stdout.write`.
2. **Buffer acumulador no `process.stdin`:**
   - **Nunca** assumir que 1 evento `'data'` equivale a 1 mensagem.
   - Chunks podem chegar fragmentados (menos de 4 bytes ou corpo incompleto) ou concatenados (várias mensagens no mesmo chunk).
   - Acumular chunks em um `Buffer`, ler em loop enquanto houver `>= 4` bytes para o cabeçalho e `>= 4 + msgLen` bytes para o corpo completo, e fatiar o restante.
3. **O `stdout` é sagrado:**
   - Proibido `console.log()` ou qualquer saída extra em `host.js`.
   - `host-win.bat` **deve** iniciar com `@echo off`; `host-linux.sh` não pode imprimir nada antes do `exec`.
   - Qualquer log de debug vai exclusivamente para `console.error()` (`stderr`) ou arquivo `.log`.
4. **Limites de payload:**
   - Host → Navegador: máximo **1 MB** (`1048576` bytes).
   - Navegador → Host: máximo **64 MB**.
5. **Conexão e ciclo de vida na extensão (MV3):**
   - **Popup nunca chama `connectNative` diretamente** (fechar o popup mataria o download). O popup envia `chrome.runtime.sendMessage` para `background.js`.
   - `background.js` usa `chrome.runtime.connectNative("com.seuprojeto.downloader")` (não usar `sendNativeMessage` para downloads, pois ele descarta respostas após a primeira).
   - O Service Worker MV3 é efêmero (~30s ocioso): persistir job ativo, progresso e histórico em **`chrome.storage.local`** para recuperação ao reabrir o popup.
   - Ao concluir/errar sem outros jobs ativos, chamar `port.disconnect()` para encerrar o processo Node.js imediatamente.
6. **Argumentos de inicialização do host:**
   - O Chrome envia a origem da extensão em `process.argv[2]` (e no Windows adiciona `--parent-window=...`, que pode ser `0` quando acionado por Service Worker).

---

## 5. Contrato de Mensagens JSON

Troca de mensagens entre `background.js` e `host.js` (todas contêm `type`; jobs usam `id` gerado via `crypto.randomUUID()` na extensão):

### Extensão → Host

| `type` | Payload | Descrição |
| :--- | :--- | :--- |
| `ping` | `{ "type": "ping" }` | Verifica se o host está instalado e checa disponibilidade/versão de `yt-dlp` e `ffmpeg`. |
| `start` | `{ "type": "start", "id": "<uuid>", "url": "https://...", "preset": "mp4_best" }` | Inicia um download. Presets permitidos (allowlist): `"mp4_best"`, `"mp4_1080"`, `"mp4_720"`, `"mp3"`. |
| `cancel` | `{ "type": "cancel", "id": "<uuid>" }` | Cancela o download ativo correspondente ao `id` e encerra o subprocesso. |

### Host → Extensão

| `type` | Payload | Descrição |
| :--- | :--- | :--- |
| `pong` | `{ "type": "pong", "hostVersion": "0.1.0", "ytDlpVersion": "...", "ffmpegOk": true, "nodeVersion": "..." }` | Resposta ao `ping`. |
| `progress` | `{ "type": "progress", "id": "<uuid>", "stage": "downloading", "percent": 42.5, "speed": "3.2MiB/s", "eta": "00:18" }` | `stage`: `"downloading"` ou `"merging"`. Aplicar *throttle* de **250–500 ms** por `id` antes de enviar (evita flood no pipe). |
| `done` | `{ "type": "done", "id": "<uuid>", "filename": "video.mp4", "savedPath": "/abs/path/video.mp4" }` | Download e pós-processamento concluídos (exit code `0`). |
| `error` | `{ "type": "error", "id": "<uuid>", "code": "ERROR_CODE", "message": "Descrição legível" }` | `id` opcional para erros globais/protocolo. |

**Códigos de erro padronizados (`code`):**
- `INVALID_URL` — falha no `new URL()` ou protocolo diferente de `http:` / `https:`.
- `INVALID_PRESET` — preset fora da allowlist.
- `BINARY_MISSING` — `yt-dlp`, `ffmpeg` ou `node` não encontrado no caminho configurado.
- `UNSUPPORTED_OR_DRM` — site não suportado ou vídeo protegido/indisponível.
- `DOWNLOAD_FAILED` — erro de rede ou exit code diferente de `0` no `yt-dlp`/`ffmpeg`.
- `CANCELLED` — encerrado via mensagem `cancel`.
- `INTERNAL_ERROR` — exceção inesperada no host.

---

## 6. Regras de Execução do Subprocesso (`host/downloader.js`)

1. **Segurança e invocação:**
   - Usar exclusivamente `child_process.spawn(ytDlpPath, args, { shell: false, env })`. Nunca concatenar strings em shell.
   - Validar URL (`new URL(url)` com `protocol === "http:" || protocol === "https:"`) e `preset` via allowlist antes do `spawn`.
2. **Isolamento de ambiente (`PATH`):**
   - Clonar `process.env` e adicionar `host/bin` **no início** do `PATH` usando `path.delimiter` (`:` no Linux, `;` no Windows) apenas no processo filho. Não alterar o `PATH` global do SO.
   - Resolver nomes de executáveis por `process.platform` (sufixo `.exe` apenas em `win32`).
   - Tratar caminhos com espaços corretamente (array de args no `spawn` + aspas no `.sh`/`.bat`).
3. **Flags base do `yt-dlp`:**
   - `--js-runtimes node` (ativa o runtime Node.js 22+ para extração).
   - `--newline` (evita `\r` sobrescrevendo linhas no buffer).
   - `--no-playlist` é obrigatório em todo download iniciado pela extensão. URLs de vídeo podem conter `list=`/Mix, mas devem baixar somente o identificador individual informado por `v=`; URLs puras de `/playlist?list=...` sem identificador individual são rejeitadas com `INVALID_URL`.
   - `--progress-template "download:PROG:%(progress)j"` e `--progress-template "postprocess:POST:%(progress)j"` (prefixos permitem filtrar JSON com segurança e distinguir `"downloading"` de `"merging"`).
   - `--no-simulate` sempre que combinar com `--print "after_move:DONE_PATH:%(filepath)s"` para capturar o caminho final exato.
   - `-P <pasta_downloads>` (Windows: `path.join(os.homedir(), "Downloads")`; Linux: ler `XDG_DOWNLOAD_DIR` se disponível ou usar `path.join(os.homedir(), "Downloads")`).
   - Mapear `preset` em flags concretas no host (nunca aceitar flags cruas vindas da extensão).
4. **Cancelamento limpo:**
   - Linux: encerrar o grupo/processo (`SIGTERM`, fallback `SIGKILL` após timeout curto) para não deixar `ffmpeg` órfão.
   - Windows: encerrar árvore de processos (`taskkill /PID <pid> /T /F` via `spawn` com `shell: false`) para matar `yt-dlp.exe` e `ffmpeg.exe` filhos.

---

## 7. Manifest do Native Host e Registro por SO

Arquivo `<name>.json` (o `name` aceita apenas `[a-z0-9_.]`, sem `.` inicial/final nem `..`; nome do arquivo no Linux deve bater exatamente com `name`):

```json
{
  "name": "com.seuprojeto.downloader",
  "description": "Host local para downloads de video via yt-dlp",
  "path": "/caminho/absoluto/para/host/launchers/host-linux.sh",
  "type": "stdio",
  "allowed_origins": [
    "chrome-extension://ID_DA_SUA_EXTENSAO/"
  ]
}
```

- `allowed_origins` **não** aceita wildcards (`*`). Em desenvolvimento, copiar o ID em `chrome://extensions` (ou fixar `"key"` no `extension/manifest.json`). No Firefox, o campo equivalente é `allowed_extensions`.

### Matriz de diferenças Linux (Nobara) vs Windows

| Aspecto | Linux (Nobara — Fase 1) | Windows (Fase 2) |
| :--- | :--- | :--- |
| **Launcher** | `host-linux.sh` (`#!/usr/bin/env bash`, `chmod +x`, `exec node "$DIR/../host.js" "$@"`) | `host-win.bat` (`@echo off` na linha 1, usa `%~dp0` para achar `node.exe` e `host.js` com aspas) |
| **Fim de linha** | `LF` (`\n`) | `CRLF` no `.bat`; pipe `stdin`/`stdout` sempre binário (`Buffer`) |
| **`path` no manifest** | Obrigatoriamente **absoluto** | Absoluto recomendado |
| **Registro (usuário)** | Chrome: `~/.config/google-chrome/NativeMessagingHosts/com.seuprojeto.downloader.json` (Chromium: `~/.config/chromium/...`; Edge: `~/.config/microsoft-edge/...`) | Chave `HKCU\Software\Google\Chrome\NativeMessagingHosts\com.seuprojeto.downloader` com valor `(Default)` = caminho completo do `.json` |
| **Diagnóstico Chrome** | `google-chrome --enable-logging=stderr --log-level=1 2>&1 \| grep -E "native_messag\|launch_context"` | `chrome.exe --enable-logging --log-level=1` → ler `%LOCALAPPDATA%\Google\Chrome\User Data\chrome_debug.log` |

---

## 8. Fases de Implementação e Critérios de Aceite

### Fase 1A — Marco Zero do Protocolo (Linux Nobara)
- Criar `.gitattributes`, estrutura de pastas, `host/host.js` (somente framing 4 bytes, buffer acumulador e resposta `ping` → `pong`), `host/launchers/host-linux.sh` e `scripts/register-linux.sh`.
- Criar extensão mínima (`extension/manifest.json`, `background.js`, `popup/`) com botão "Testar conexão" enviando `ping`.
- **Critério de aceite:** clicar em testar retorna `pong` com versões reais no popup, sem erro no console do Service Worker e sem texto espúrio em `stdout`. Incluir teste de mensagens fragmentadas/concatenadas no buffer.

### Fase 1B — Motor Real de Download (Linux Nobara)
- Implementar `host/downloader.js` com `spawn` (`shell: false`), isolamento de `PATH`, flags do `yt-dlp`, parser de `PROG:` / `POST:` / `DONE_PATH:`, *throttle* de progresso (250–500 ms) e cancelamento.
- Integrar `start` e `cancel` no `background.js` e `popup/`, salvando job ativo e histórico em `chrome.storage.local`.
- **Critério de aceite:** baixar vídeo público HD (merge via `ffmpeg`) e áudio `mp3`, fechar o popup no meio do download e reabrir vendo o progresso atualizado, cancelar um download sem deixar processos `yt-dlp`/`ffmpeg` órfãos.

### Fase 2 — Portabilidade (Windows)
- Implementar `host/launchers/host-win.bat` e `scripts/register-win.ps1` (registro em `HKCU`, sem UAC).
- Posicionar `node.exe`, `yt-dlp.exe` e `ffmpeg.exe` em `host/bin/`.
- Ajustar resolução de executáveis `.exe` e árvore de `kill` (`taskkill /T /F /PID`).
- **Critério de aceite:** fluxo completo (`ping`, `start`, merge `ffmpeg`, fechar/reabrir popup, `cancel`) funcionando em caminho com espaços (ex.: `C:\Users\Nome Completo\...`) sem bloquear `stdout` e sem erro de CRLF/encoding.

### Fase 3 — Distribuição (Fora do Escopo Inicial)
- Instalador no espaço do usuário (`%LocalAppData%` + `HKCU`, ex.: Inno Setup no Windows — observar possível aviso do SmartScreen se sem assinatura de código).
- Rotina separada para atualizar apenas `host/bin/yt-dlp` sem reinstalar o app inteiro.
- UI de aviso/link de instalação na extensão caso `connectNative` retorne erro de host não encontrado.
- Se um dia publicar na Chrome Web Store: atenção às políticas restritivas contra menção a download de vídeos do YouTube.

---

## 9. Guardrails (O que o agente NÃO deve fazer)

- **NÃO** usar `console.log()` em `host/` nem omitir `@echo off` em `host-win.bat`.
- **NÃO** usar `shell: true` nem interpolar URL/preset em string de comando.
- **NÃO** instalar dependências npm no `host/` nem subir servidor HTTP/WebSocket local.
- **NÃO** chamar `connectNative` diretamente de `popup.js` nem manter estado só em variáveis de memória do Service Worker.
- **NÃO** alterar `PATH` global do sistema do usuário.
- **NÃO** usar scripts inline nem `eval` na extensão (CSP do Manifest V3).
- **NÃO** versionar binários de `host/bin/` no Git (adicionar ao `.gitignore`).
