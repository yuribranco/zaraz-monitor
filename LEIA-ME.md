# Zaraz Monitor

Extensão do Chrome para testar o rastreamento feito pelo Cloudflare Zaraz. Ela liga o modo depuração com a sua Debug Key, mantém o histórico mesmo quando a página muda e mostra:

- **Envios** para a Meta (CAPI) e para o GA4 numa linha só, por exemplo `META Lead → ✓ 200 OK · ação "Lead MQL"`. Clicando, aparecem os parâmetros enviados, a resposta do servidor e a ação do Zaraz que fez o envio.
- **Eventos** que a página enviou ao Zaraz (Pageview, Lead…), com os valores antes do hash.
- **Gatilhos** que dispararam, com as regras avaliadas.
- **Correspondência avançada da Meta**: lista ✓/✗ de cada parâmetro (e-mail, telefone, nome, sobrenome, cidade, estado, CEP, país, ID externo, IP, user agent, fbp, fbc).
- **Google Ads**: conversões disparadas pelo gtag e se foram com Enhanced Conversions.
- **Formulário**: o que foi enviado para `/api/lead` e a resposta.
- **Contadores** só do que foi de fato enviado (Meta e GA4, por evento) e **alertas**: resposta com erro, GA4 sem Measurement ID, evento da Meta (fora o PageView) sem e-mail, telefone, nome, cidade etc.

Por padrão o painel esconde o que o Zaraz faz sozinho: `visibilityChange` (o GA4 mede tempo de engajamento quando a aba muda de visibilidade), Cloudflare Analytics, gatilhos que não dispararam e "valores vazios". Marque **Internos** para ver tudo, inclusive os contadores de eventos, gatilhos e ações.

**Com o kit do tracking-magnus:** o Zaraz envia só o PageView (Meta e GA4); o lead, o InitiateCheckout e a compra saem do Worker, pelo servidor. No painel, o PageView aparece em **Envios** e o lead aparece em **Formulário** (`/api/lead`, com a resposta `ok`, `lead_id` e `qualificacao`). Para ver se o lead chegou na Meta, use **Testar eventos** no Gerenciador de Eventos e a tabela `envios` do banco.

## Instalar

1. Abra `chrome://extensions` no Chrome.
2. Ligue o **Modo do desenvolvedor** (canto superior direito).
3. Clique em **Carregar sem compactação** e escolha esta pasta (`zaraz-monitor`).
4. Fixe a extensão na barra (ícone de quebra-cabeça → alfinete).

## Usar

1. Abra a página do site (ex.: `https://lp.seudominio.com.br/pagina/`).
2. Clique no ícone do **Zaraz Monitor**: abre o painel lateral.
3. Em **Configurações**, cole a **Debug Key** (Cloudflare → Gerenciamento de tags da Web → Configuração de tags → Configurações → Chave de depuração) e escolha:
   - **Configuração publicada**: testa o que está no ar.
   - **Rascunho não publicado**: testa as alterações ainda não publicadas (só no seu navegador).
4. Clique em **Iniciar**. A página recarrega já em modo depuração. O Chrome mostra um aviso "Zaraz Monitor começou a depurar este navegador": é esperado. Se você fechar esse aviso, o monitoramento para.
5. Use o site normalmente (navegar, enviar o formulário…). Tudo aparece no painel, em ordem, inclusive depois do redirecionamento para a página de obrigado.
6. Use **Marcador** para separar os testes (ex.: "Teste 2 – lead não-MQL").
7. Clique num item para ver os detalhes. Use os filtros (Envios, Meta, GA4, Google Ads, Alertas…) e a busca.
8. **Parar** desliga o modo depuração. **JSON**/**CSV** exportam o histórico. **Limpar** apaga.

## Segurança

- Trate a Debug Key como senha: no modo depuração o Zaraz mostra o token da API de Conversões da Meta. O monitor **oculta o token** antes de gravar qualquer coisa.
- O histórico fica só no seu navegador (armazenamento local da extensão) e guarda até 5.000 itens.
- O lead de teste é real: vai para o seu CRM (ou Zapier) e conta conversão na Meta e no Google Ads.
