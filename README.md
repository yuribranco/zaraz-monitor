# Zaraz Monitor

Extensão Chrome e skill para depurar o tracking feito pelo Cloudflare Zaraz. O painel mostra eventos, gatilhos, ações e envios visíveis à Meta, GA4 e Google Ads.

## Baixar

```bash
mkdir -p ~/.codex/skills
git clone https://github.com/yuribranco/zaraz-monitor.git ~/.codex/skills/zaraz-monitor
```

No Claude Code, troque `~/.codex/skills` por `~/.claude/skills`.

## Usar como extensão

No Chrome, abra `chrome://extensions`, ative o Modo do desenvolvedor e use **Carregar sem compactação**. Escolha a pasta clonada `~/.codex/skills/zaraz-monitor` (ou a pasta equivalente do Claude Code). Depois, abra o painel da extensão na página que deseja testar.

O guia detalhado está em [LEIA-ME.md](LEIA-ME.md).

## Usar como skill

Reinicie a sessão. No Codex, invoque `$zaraz-monitor`; no Claude Code, use `/zaraz-monitor`.
