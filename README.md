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
- Node.js 22 ou superior.
- yt-dlp obtido de uma distribuição oficial.
- FFmpeg compatível com o sistema.

O host procura primeiro os executáveis em `host/bin/` e depois no `PATH`. No Linux, os executáveis locais precisam ter permissão de execução. Os arquivos de Node.js, yt-dlp e FFmpeg não são incluídos no pacote.

## Instalação

### 1. Obtenha as dependências

No Windows, o WinGet pode instalar os pacotes:

```powershell
winget install --id yt-dlp.yt-dlp -e
winget install --id yt-dlp.FFmpeg -e
```

Instale Node.js 22 ou superior pela distribuição oficial e confirme no PowerShell:

```powershell
node --version
yt-dlp --version
ffmpeg -version
```

No Fedora/Nobara, instale Node.js e FFmpeg pelos repositórios habilitados da distribuição:

```sh
sudo dnf install nodejs ffmpeg
```

Em outras distribuições, use o gerenciador de pacotes equivalente para instalar Node.js 22+ e FFmpeg.

Se o repositório oferecer Node.js anterior à versão 22, instale a versão atual pela página oficial:

<https://nodejs.org/en/download>

Obtenha yt-dlp pela página oficial de releases:

<https://github.com/yt-dlp/yt-dlp/releases>

Confirme que `node --version` informa v22 ou superior e que `yt-dlp --version` e `ffmpeg -version` executam com sucesso. Se os comandos não estiverem no `PATH`, coloque os executáveis compatíveis em `host/bin/`. No Windows, os nomes esperados são `host\bin\yt-dlp.exe` e `host\bin\ffmpeg.exe`. No Linux, torne os arquivos executáveis:

```sh
chmod +x host/bin/yt-dlp host/bin/ffmpeg
```

Se um executável existir em `host/bin/`, ele tem precedência sobre a cópia encontrada no `PATH`. Substitua ou remova a cópia local ao atualizar para evitar continuar usando uma versão antiga.

### Atualizar o yt-dlp

No Windows, atualize uma instalação WinGet com:

```powershell
winget upgrade --id yt-dlp.yt-dlp -e
```

No Linux, obtenha a versão atual pela página oficial de releases. Atualize o arquivo em `host/bin/` ou atualize a instalação encontrada no `PATH`. Uma cópia antiga em `host/bin/` continua tendo precedência sobre o `PATH`.

### 2. Prepare a extensão

Para usar o pacote de release, extraia o ZIP em uma pasta permanente. Para usar o código-fonte, gere o popup:

```sh
cd frontend
npm ci
npm run build
```

No Chrome, abra `chrome://extensions`, habilite o modo de desenvolvedor e selecione **Carregar sem compactação**. Escolha a pasta `extension/` extraída ou presente no repositório.

Copie o ID mostrado no cartão da extensão. Mantenha a pasta da extensão no mesmo local depois do registro do host.

### 3. Registre o host local

No Linux, aponte o script para o ID copiado:

```sh
./scripts/register-linux.sh "ID_DA_EXTENSAO"
```

O script registra o host do Chrome no perfil do usuário e informa as dependências encontradas. Para remover esse registro:

```sh
./scripts/unregister-linux.sh
```

No Windows, execute os comandos em PowerShell:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\register-win.ps1 -ExtensionId "ID_DA_EXTENSAO"
```

Para desregistrar:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\unregister-win.ps1
```

O desregistro remove somente o manifesto e a chave do host DownFrame. No Windows, o registro fica em `HKCU` e não requer privilégios de administrador. Depois, remova a extensão manualmente em `chrome://extensions`. Os scripts não apagam a pasta do projeto, `host/bin/`, arquivos baixados nem Node.js, yt-dlp ou FFmpeg.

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

- **Host desconectado:** confirme que o ID usado no registro corresponde ao ID exibido em `chrome://extensions`.
- **Componente ausente:** execute `node --version`, `yt-dlp --version` e `ffmpeg -version`. O host exige Node.js 22+.
- **Versão antiga sendo usada:** arquivos presentes em `host/bin/` têm precedência sobre o `PATH`.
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
