# Preparação para a Chrome Web Store

> Revisão: 24 de dezembro de 2026. Este documento é um checklist interno. Nenhuma submissão foi feita.

## Ficha preliminar

- **Nome:** DownFrame
- **Descrição curta:** Baixe mídia compatível a partir de links e salve no dispositivo.
- **Finalidade única:** Baixar mídia compatível a partir de um link informado pela pessoa usuária.
- **Categoria sugerida:** Productivity
- **Idioma principal:** Português (Brasil)
- **Versão atual do manifesto:** 0.2.0
- **Status:** Não preparado para submissão.

## Permissões

| Permissão | Justificativa |
| --- | --- |
| `nativeMessaging` | Envia ao host local os comandos de iniciar, consultar e cancelar downloads solicitados pela pessoa usuária. |
| `storage` | Mantém localmente o estado do download e o histórico para que o popup possa recuperá-los. |
| `activeTab` | Lê o endereço da aba ativa para preencher o campo de URL quando o popup é aberto. A pessoa confirma antes de iniciar um download. |
| `host_permissions` | Nenhuma. |

## Dados e privacidade

- A extensão mantém localmente URLs de downloads, formatos escolhidos, progresso, resultados, caminhos de arquivo, mensagens de erro, histórico recente e preferência de tema.
- Não há envio desses dados a um servidor do DownFrame, analytics ou publicidade.
- Ao iniciar um download, yt-dlp acessa diretamente o site indicado pela pessoa usuária.
- A extensão não lê nem envia cookies do navegador.
- A política de privacidade está em [PRIVACY.md](PRIVACY.md). Uma URL pública estável deve ser confirmada antes de uma submissão.
- A declaração de dados do painel deve refletir o armazenamento local e as solicitações de rede realizadas pelo yt-dlp.

## Imagens

| Item | Estado | Arquivo ou ação pendente |
| --- | --- | --- |
| Ícone 128×128 PNG | Pronto | `extension/icons/icon-128.png` |
| Captura de tela obrigatória, 1280×800 ou 640×400 | Pendente | Preparar captura no tamanho aceito pela loja. |
| Capturas adicionais | Pendente | Usar capturas atuais do popup e não simular avaliações, usuários ou métricas. |
| Tile promocional | Não criado | Opcional. |

As capturas de documentação em `docs/screenshots/` têm o tamanho real do popup e não atendem às dimensões exigidas pela loja.

## Pendências antes de avaliar uma submissão

- Confirmar uma URL pública e estável para `PRIVACY.md`.
- Definir um e-mail de contato monitorado.
- Revisar as políticas da Chrome Web Store aplicáveis a downloads de mídia e a exigência de instalação do host nativo.
- Produzir capturas no tamanho aceito, mostrando somente recursos existentes.
- Validar todas as permissões e declarações no formulário da loja.
- Não fixar um ID de extensão de produção nesta versão.

## Histórico

| Versão | Data | Estado |
| --- | --- | --- |
| 0.1.0 | 24 de dezembro de 2026 | Preparação do primeiro release pelo GitHub. Não enviado à loja. |
| 0.2.0 | 25 de dezembro de 2026 | Release v0.2.0 preparado com instaladores automáticos, ID fixo e empacotamento separado (GitHub Releases e Chrome Web Store). |
