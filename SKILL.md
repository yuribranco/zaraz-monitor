---
name: zaraz-monitor
description: Instala e usa a extensão Zaraz Monitor para depurar os eventos, gatilhos e envios do Cloudflare Zaraz em uma página.
---

# Zaraz Monitor

Use esta skill quando o usuário quiser instalar ou diagnosticar o tracking visível do Cloudflare Zaraz com a extensão Zaraz Monitor.

## Instalação

1. No Chrome, abra `chrome://extensions` e ative o Modo do desenvolvedor.
2. Selecione **Carregar sem compactação** e escolha a pasta desta skill.
3. Abra a página a testar, abra o painel lateral pela extensão, informe a Debug Key e inicie a depuração.

Para a configuração e o uso detalhados da extensão, leia [LEIA-ME.md](LEIA-ME.md).

## Diagnóstico

Explique o que os registros mostram: eventos enviados ao Zaraz, gatilhos avaliados, ações do Zaraz, envios da Meta ou GA4, conversões do Google Ads e resposta do formulário. Use marcadores para separar cenários e exporte JSON ou CSV se o usuário pedir evidência.

A extensão observa a atividade do navegador e do Zaraz. Ela não comprova sozinha o processamento do Worker, a entrega final no banco ou a aceitação de conversões enviadas pelo servidor. Para esses eventos, confira a resposta da API, o banco e as ferramentas oficiais das plataformas.

## Segurança

Trate a Debug Key como segredo. Não peça nem reproduza tokens, chaves ou senhas. O histórico fica no armazenamento local do navegador; explique que ele pode conter dados pessoais e peça consentimento antes de limpá-lo, preservando ou exportando as evidências que o usuário precisar.
