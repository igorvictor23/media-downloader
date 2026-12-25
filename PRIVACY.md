# Política de privacidade do DownFrame

Última atualização: 24 de dezembro de 2026

## Dados usados

Para operar, a extensão mantém no dispositivo o link e o formato do download ativo, o progresso e até 50 itens de histórico. Os itens podem conter o link informado, o resultado, o nome e o caminho do arquivo e uma mensagem de erro. A preferência de tema também é armazenada localmente.

Ao abrir o popup, a extensão pode ler o endereço da aba ativa para preencher o campo de URL. Esse preenchimento não inicia um download. O link só é entregue ao host local quando a pessoa confirma a ação.

## Armazenamento e retenção

O estado e o histórico ficam em `chrome.storage.local`; a preferência de tema fica no armazenamento local da página da extensão. Esses dados não são enviados a um servidor do DownFrame. O histórico é limitado aos 50 itens mais recentes e pode ser apagado pelo botão de limpeza no popup.

Os arquivos baixados ficam na pasta Downloads escolhida pelo sistema. A pessoa pode removê-los pelo gerenciador de arquivos.

## Sites externos

Quando um download é iniciado, o yt-dlp instalado localmente acessa diretamente o site indicado pelo link. Esse site recebe as solicitações de rede necessárias para a operação. O DownFrame não lê nem transmite cookies do navegador e não envia os links ou o histórico a um servidor próprio.

O DownFrame não usa analytics, publicidade ou serviços de telemetria.

## Compartilhamento

O DownFrame não vende nem compartilha dados com o desenvolvedor ou com serviços de analytics. As solicitações necessárias ao download são feitas diretamente ao site de origem pelo yt-dlp.

## Alterações nesta política

Esta política será atualizada se o comportamento de dados da extensão mudar. A data no início do documento indica a revisão mais recente.

## Contato

Para dúvidas ou solicitações relacionadas à privacidade, use a página de suporte do projeto:

<https://github.com/igorvictor23/media-downloader/issues>
