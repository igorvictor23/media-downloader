# DownFrame

Extensão para Chrome que baixa mídia compatível a partir de um link e salva o arquivo no computador. O DownFrame usa um host local com Node.js, yt-dlp e FFmpeg. Não há servidor próprio.

> Use downloads somente quando tiver autorização e respeite os direitos autorais e os termos do site de origem. O DownFrame não remove DRM nem contorna proteções de conteúdo.

## Capturas

As imagens mostram o popup real executado localmente.

| Tema claro | Tema escuro |
| --- | --- |
| ![Popup DownFrame no tema claro](docs/screenshots/popup-light.png) | ![Popup DownFrame no tema escuro](docs/screenshots/popup-dark.png) |

![Estado de progresso do popup DownFrame](docs/screenshots/download-progress.png)

A captura de progresso mostra o estado indeterminado da interface em uma demonstração local. Ela não representa uma transferência específica.

## Requisitos

- Google Chrome instalado como aplicativo nativo. O Native Messaging pode não funcionar em instalações isoladas em sandbox, como alguns pacotes Flatpak.
- Conexão com a internet na primeira execução do instalador automático para baixar as dependências ausentes e o `yt-dlp` (com verificação SHA-256).

Os instaladores reaproveitam Node.js 22+ e FFmpeg já instalados no sistema (ou em `host/bin/`) e baixam versões portáteis locais apenas quando necessário. O `yt-dlp` é sempre baixado/atualizado localmente na pasta instalada do host:

- **Linux:** `~/.local/share/downframe` (ou `$XDG_DATA_HOME/downframe`, se definido)
- **Windows:** `%LOCALAPPDATA%\DownFrame`

## Instalação

### 1. Instale a extensão no Chrome

Para usar o pacote de release (`downframe-vX.Y.Z.zip`), extraia o ZIP em uma pasta permanente. Se estiver usando o código-fonte, gere o popup antes:

```sh
cd frontend
npm ci
npm run build
```

No Chrome, abra `chrome://extensions`, habilite o **Modo do desenvolvedor** e clique em **Carregar sem compactação**, escolhendo a pasta `extension/`.

O `extension/manifest.json` inclui a chave pública da extensão, então o ID é fixado automaticamente em `gbjdmjjabmbgcekaokdfokleffpnnedm` — **não é necessário copiar nem digitar o ID**. Mantenha a pasta `extension/` no mesmo local.

### 2. Execute o instalador automático do host

#### Linux

Na raiz do repositório ou da pasta extraída do release, execute (sem argumentos):

```sh
./scripts/setup-linux.sh
```

O script copia `host/` e `scripts/` para `~/.local/share/downframe`, verifica ou baixa Node.js 22+, FFmpeg e `yt-dlp` com checksum SHA-256 e registra o host nativo automaticamente para o ID da extensão.

Requisitos do script no Linux: `curl`, `sha256sum`, `awk` e `install` (mais `tar` e `xz` caso precise baixar Node.js ou FFmpeg).

#### Windows

Abra a pasta `scripts\` e dê duplo clique em **`setup-win.bat`** (ou execute no PowerShell):

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\install-host-win.ps1
```

O instalador copia os arquivos para `%LOCALAPPDATA%\DownFrame`, verifica ou baixa Node.js 22+, FFmpeg e `yt-dlp` com checksum SHA-256 e registra o host em `HKCU` (sem exigir administrador).

> Como os scripts não têm assinatura digital, o Windows pode exibir um aviso ao abrir o `.bat`; se confiar no arquivo baixado da release oficial, clique em **Mais informações** e **Executar assim mesmo**.

### Atualizar o yt-dlp

Para atualizar o `yt-dlp` local (e reaplicar o registro se necessário), basta executar novamente `./scripts/setup-linux.sh` no Linux ou `scripts\setup-win.bat` no Windows.

### Registro manual (desenvolvimento)

Se preferir gerenciar Node.js 22+, `yt-dlp` e FFmpeg manualmente e registrar o host direto na pasta atual (sem copiar para a pasta fixa):

```sh
# Linux (usa o ID padrão; passe um argumento ou CHROME_EXTENSION_ID para sobrescrever)
./scripts/register-linux.sh
```

```powershell
# Windows (usa o ID padrão; passe -ExtensionId ou CHROME_EXTENSION_ID para sobrescrever)
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\register-win.ps1
```

## Desinstalação

Execute o script de desregistro a partir da pasta fixa instalada:

```sh
# Linux
"${XDG_DATA_HOME:-$HOME/.local/share}/downframe/scripts/unregister-linux.sh"
```

```powershell
# Windows
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\DownFrame\scripts\unregister-win.ps1"
```

O desregistro remove somente o manifesto do Chrome (e a chave em `HKCU` no Windows). Depois, remova a extensão manualmente em `chrome://extensions`. Os scripts não apagam arquivos baixados nem instalações do sistema. Para remover também os binários locais do DownFrame, exclua `~/.local/share/downframe` (Linux) ou `%LOCALAPPDATA%\DownFrame` (Windows).

## Uso

1. Abra uma página com mídia compatível ou cole um link no popup.
2. Escolha um formato.
3. Selecione **Baixar arquivo**. A captura automática da aba só preenche o campo; o download começa após a confirmação.
4. Acompanhe o progresso, cancele se necessário e consulte os itens recentes.

Os formatos disponíveis são:

- Melhor qualidade em MP4.
- MP4 limitado a 1080p, 720p ou 480p.
- Somente vídeo em MP4.
- Áudio em MP3.

Os arquivos são salvos na pasta Downloads. No Linux, o host respeita `XDG_DOWNLOAD_DIR` quando definido; caso contrário, usa `~/Downloads`. O histórico mantém até 50 itens e pode ser limpo pelo popup. O download continua no host local se o popup for fechado.

## Privacidade

O DownFrame não tem conta, telemetria nem servidor próprio. O estado do download, o histórico e a preferência de tema ficam armazenados localmente no dispositivo.

Quando você inicia um download, o link é processado pelo yt-dlp local e a solicitação é enviada diretamente ao site de origem. O DownFrame não lê nem envia cookies do navegador. Consulte [PRIVACY.md](PRIVACY.md) para detalhes.

## Problemas conhecidos

- **Host desconectado:** confira em `chrome://extensions` se o ID exibido é `gbjdmjjabmbgcekaokdfokleffpnnedm` e execute novamente `./scripts/setup-linux.sh` (Linux) ou `scripts\setup-win.bat` (Windows). Se tiver movido a extensão, recarregue-a no Chrome.
- **Componente ausente ou erro no setup:** confirme a conexão com a internet e execute o instalador novamente. Para checar dependências do sistema, rode `node --version`, `yt-dlp --version` e `ffmpeg -version` (o host exige Node.js 22+).
- **Versão antiga sendo usada:** arquivos em `host/bin/` dentro da pasta instalada (`~/.local/share/downframe/host/bin/` ou `%LOCALAPPDATA%\DownFrame\host\bin\`) têm precedência sobre o `PATH`.
- **HTTP 429 ou verificação anti-robô:** isso é comum em redes com IP compartilhado (CGNAT, 5G ou VPN). O site pode limitar temporariamente a rede; aguarde antes de tentar novamente ou use outra conexão permitida pelo serviço. O DownFrame não contorna essas verificações.
- **Mídia protegida ou incompatível:** conteúdo com DRM, privado ou não suportado não pode ser processado pelo DownFrame.

## Desenvolvimento

O host não usa dependências npm. Execute os testes e as verificações de sintaxe na raiz do repositório:

```sh
node --test host/host.test.js host/downloader.test.js
node --check host/downloader.js
node --check host/host.js
node --check extension/background.js
```

O build do popup usa dependências isoladas em `frontend/`.

## Licença

O DownFrame é distribuído sob a licença [MIT](LICENSE).
