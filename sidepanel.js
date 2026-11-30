// Painel lateral do Zaraz Monitor: configurações, resumo com contagens e linha do tempo.

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

let log = [];
let state = { active: false };
let filtro = "tudo";
const abertos = new Set();
let renderAgendado = false;

const FILTROS = [
  ["tudo", "Tudo"], ["envios", "Envios"], ["meta", "Meta"], ["ga4", "GA4"], ["google-ads", "Google Ads"],
  ["form", "Formulário"], ["eventos", "Eventos"], ["gatilhos", "Gatilhos"], ["alertas", "Alertas"],
];

const NOME_PLAT = { meta: "Meta", ga4: "GA4" };
// Parâmetros que a Meta deve receber num evento de conversão (fora o PageView)
const META_ESSENCIAIS = ["em", "ph", "fn", "ln", "ct", "st", "zp", "country", "external_id"];

// ---------- agrupamento: ação + envio + resposta = uma linha ----------

function plataforma(e) {
  if (e.platform) return e.platform;
  if (/Facebook/i.test(e.tool || "")) return "meta";
  if (/Analytics 4/i.test(e.tool || "")) return "ga4";
  return "";
}

function alertasEnvio(s) {
  const out = [];
  const nome = `${NOME_PLAT[s.platform] || s.tool} ${s.name || ""}`.trim();
  if (s.resp && !s.ok) out.push(`${nome}: resposta ${s.status || "com erro"}`);
  const d = s.req.data || {};
  if (Array.isArray(d.alertas)) out.push(...d.alertas);
  if (s.platform === "meta" && s.name && s.name !== "PageView") {
    const faltando = (d.cobertura || []).filter((c) => META_ESSENCIAIS.includes(c.key) && !c.present).map((c) => c.label);
    if (faltando.length) out.push(`${nome} sem: ${faltando.join(", ")}`);
  }
  return out;
}

// O Zaraz registra cada disparo em 3 entradas (ação, envio, resposta) com a mesma chave de ferramenta
// e no mesmo lote. Aqui elas viram um único item "send"; o resto do histórico passa como está.
function montarVisao(lista) {
  const grupos = new Map();
  for (const e of lista) {
    if (!e.key || !["action", "server-request", "server-response"].includes(e.kind)) continue;
    const gk = `${e.batch || "t" + e.time}|${e.key}`;
    if (!grupos.has(gk)) grupos.set(gk, { acoes: [], reqs: [], resps: [] });
    const g = grupos.get(gk);
    (e.kind === "action" ? g.acoes : e.kind === "server-request" ? g.reqs : g.resps).push(e);
  }
  const porReq = new Map();
  const usados = new Set();
  for (const g of grupos.values()) {
    g.reqs.forEach((req, i) => {
      const resp = g.resps[i];
      const acao = g.acoes[i];
      const s = {
        id: req.id, kind: "send", platform: plataforma(req), tool: req.tool, name: req.name,
        acao: acao ? acao.name : "", status: resp ? resp.status : "", ok: resp ? resp.ok : null,
        time: req.time, pageUrl: req.pageUrl, zarazTs: req.zarazTs,
        internal: !!(req.internal || (acao && acao.internal)), req, resp, acaoEntry: acao,
      };
      s.alertas = alertasEnvio(s);
      porReq.set(req.id, s);
      for (const x of [req, resp, acao]) if (x) usados.add(x.id);
    });
  }
  const out = [];
  for (const e of lista) {
    if (porReq.has(e.id)) out.push(porReq.get(e.id));
    else if (!usados.has(e.id)) out.push(e);
  }
  return out;
}

// ---------- classificação ----------

function ehAlerta(e) {
  if (e.kind === "send") return e.alertas.length > 0;
  return (e.kind === "server-response" && !e.ok) || (e.kind === "warning" && !e.internal) || e.kind === "error"
    || (e.kind === "form" && e.ok === false);
}

function titulosAlerta(e) {
  if (e.kind === "send") return e.alertas;
  if (e.kind === "warning" && e.data && e.data.variaveis) return [`Variável vazia: ${[...new Set(e.data.variaveis)].join(", ")}`];
  if (e.kind === "server-response") return [`${e.tool} respondeu ${e.status}`];
  return [e.title];
}

function statusTexto(s) {
  if (!s.resp) return "aguardando resposta";
  return `${s.ok ? "✓" : "✗"} ${s.status}`;
}

function nomeItem(e) {
  if (e.kind === "send") return `${e.name || e.tool} → ${statusTexto(e)}`;
  if (e.kind === "action") return `${e.name} — ${e.tool}`;
  if (e.kind === "server-request") return `${e.tool}: ${e.name || ""}`;
  if (e.kind === "server-response") return e.data && e.data.resposta ? e.data.resposta.slice(0, 90) : e.tool;
  if (e.kind === "warning") return titulosAlerta(e)[0];
  if (e.name && e.kind !== "system" && e.kind !== "navigation") return e.name;
  return e.title;
}

function ehInterno(e) {
  return e.internal || e.kind === "trigger-skip" || e.kind === "debug";
}

function passaFiltro(e) {
  switch (filtro) {
    case "envios": return e.kind === "send" || e.kind === "google-ads";
    case "eventos": return e.kind === "pageview" || e.kind === "event";
    case "gatilhos": return e.kind === "trigger" || e.kind === "trigger-skip";
    case "meta": return plataforma(e) === "meta";
    case "ga4": return plataforma(e) === "ga4";
    case "google-ads": return e.kind === "google-ads";
    case "form": return e.kind === "form";
    case "alertas": return ehAlerta(e);
    default: return true;
  }
}

function badge(e) {
  const mapa = {
    pageview: ["b-pageview", "ZARAZ · PAGEVIEW"], event: ["b-event", "ZARAZ · EVENTO"], trigger: ["b-trigger", "GATILHO"],
    "trigger-skip": ["b-trigger-skip", "NÃO DISPAROU"], action: ["b-action", "AÇÃO"],
    "google-ads": ["b-google-ads", "GOOGLE ADS"], form: ["b-form", "FORMULÁRIO"], warning: ["b-warning", "AVISO"],
    error: ["b-error", "ERRO"], system: ["b-system", "MONITOR"], navigation: ["b-navigation", "PÁGINA"], debug: ["b-system", "DEBUG"],
  };
  const plat = (NOME_PLAT[plataforma(e)] || e.tool || "").toUpperCase();
  if (e.kind === "send") return [e.ok === false ? "b-erro" : `b-${e.platform || "action"}`, plat];
  if (e.kind === "server-request") return [`b-${e.platform || "action"}`, `${plat} · ENVIO`];
  if (e.kind === "server-response") return [e.ok ? `b-${e.platform || "action"}` : "b-erro", `${plat} · RESPOSTA ${e.status || ""}`.trim()];
  return mapa[e.kind] || ["b-system", e.kind.toUpperCase()];
}

// ---------- resumo ----------

function contar(lista, chave) {
  const m = new Map();
  for (const e of lista) { const k = chave(e); if (k) m.set(k, (m.get(k) || 0) + 1); }
  return [...m.entries()].sort((a, b) => b[1] - a[1]);
}

function card(titulo, linhas, largo = false) {
  const corpo = linhas.length
    ? `<ul>${linhas.map(([k, v, cls]) => `<li class="${cls || ""}"><span title="${esc(k)}">${esc(k)}</span><b>${esc(v)}</b></li>`).join("")}</ul>`
    : `<div class="vazio">Nada ainda</div>`;
  return `<div class="card${largo ? " largo" : ""}"><h3>${esc(titulo)}</h3>${corpo}</div>`;
}

// Uma linha por evento enviado: quantas vezes e quantas com erro
function linhasEnvios(envios) {
  const m = new Map();
  for (const s of envios) {
    const k = s.name || s.tool;
    const c = m.get(k) || { total: 0, erros: 0, pendentes: 0 };
    c.total++;
    if (s.ok === false) c.erros++;
    if (s.ok === null) c.pendentes++;
    m.set(k, c);
  }
  return [...m.entries()].sort((a, b) => b[1].total - a[1].total).map(([k, c]) => {
    const extra = [c.erros ? `${c.erros} com erro` : "", c.pendentes ? `${c.pendentes} sem resposta` : ""].filter(Boolean).join(", ");
    return [k, extra ? `${c.total} (${extra})` : `${c.total}×`, c.erros ? "alerta" : "ok"];
  });
}

function renderResumo(visao) {
  const mostrarTudo = $("mostrarTudo").checked;
  const visivel = (e) => mostrarTudo || !e.internal;
  const envios = visao.filter((e) => e.kind === "send" && visivel(e));

  const ads = visao.filter((e) => e.kind === "google-ads");
  const conversoesUnicas = new Set(ads.filter((e) => e.data.tipo === "conversion").map((e) => e.data.transaction_id || e.id)).size;
  const comEC = ads.filter((e) => e.data.tipo === "conversion" && e.data.enhanced_conversions.length).length;
  const forms = visao.filter((e) => e.kind === "form");
  const outros = [
    ["Google Ads · conversões", conversoesUnicas],
    ["Google Ads · com Enhanced Conversions", comEC],
    ["Formulários enviados", forms.length],
    ["Formulários com erro", forms.filter((e) => !e.ok).length, forms.some((e) => !e.ok) ? "alerta" : ""],
  ];
  const linhasAlerta = contar(visao.filter((e) => ehAlerta(e) && visivel(e)).flatMap((e) => titulosAlerta(e).map((t) => ({ t }))), (x) => x.t)
    .map(([k, v]) => [k, v, "alerta"]);

  let h = card("Enviado à Meta (API de Conversões)", linhasEnvios(envios.filter((s) => s.platform === "meta")))
    + card("Enviado ao GA4", linhasEnvios(envios.filter((s) => s.platform === "ga4")))
    + card("Google Ads e formulário", outros) + card("Alertas", linhasAlerta);
  if (mostrarTudo) {
    const eventos = contar(visao.filter((e) => e.kind === "pageview" || e.kind === "event"), (e) => e.name);
    const gatilhos = contar(visao.filter((e) => e.kind === "trigger"), (e) => e.name);
    const acoes = contar(visao.filter((e) => e.kind === "send" || e.kind === "action"),
      (e) => e.kind === "send" ? `${e.tool} → ${e.acao || e.name}` : `${e.tool} → ${e.name}`);
    h += card("Eventos recebidos pelo Zaraz", eventos) + card("Gatilhos disparados", gatilhos) + card("Ações executadas", acoes, true);
  }
  $("resumo").innerHTML = h;
}

// ---------- detalhes ----------

function tabela(obj) {
  const linhas = Object.entries(obj || {});
  if (!linhas.length) return `<div class="vazio">—</div>`;
  return `<table>${linhas.map(([k, v]) => `<tr><th>${esc(k)}</th><td>${esc(typeof v === "object" ? JSON.stringify(v) : v)}</td></tr>`).join("")}</table>`;
}

function detalhesEnvio(s) {
  const d = s.req.data || {};
  let h = "";
  if (s.alertas.length) h += `<div class="alerta">⚠ ${s.alertas.map(esc).join("<br>⚠ ")}</div>`;
  if (s.platform === "meta") {
    h += `<h4>Evento</h4>${tabela(d.evento)}`;
    h += `<h4>Correspondência avançada enviada à Meta</h4><div class="cobertura">${(d.cobertura || []).map((c) => `<span class="${c.present ? "sim" : "nao"}">${c.present ? "✓" : "✗"} ${esc(c.label)}</span>`).join("")}</div>`;
    h += `<h4>user_data (com hash SHA-256)</h4>${tabela(d.user_data)}<h4>custom_data</h4>${tabela(d.custom_data)}`;
  } else if (s.platform === "ga4") {
    h += `<h4>Parâmetros enviados ao GA4</h4>${tabela(d.parametros)}`;
  } else {
    h += `<pre>${esc(JSON.stringify(d, null, 2))}</pre>`;
  }
  h += `<h4>Resposta do servidor</h4>`;
  if (s.resp) {
    h += tabela({ status: s.resp.status });
    if (s.resp.data && s.resp.data.resposta) h += `<pre>${esc(s.resp.data.resposta)}</pre>`;
  } else {
    h += `<div class="vazio">Ainda sem resposta registrada.</div>`;
  }
  if (s.acaoEntry) {
    h += `<h4>Ação do Zaraz que fez o envio</h4>${tabela({ ação: s.acao, ferramenta: s.tool })}`;
    const campos = s.acaoEntry.data && s.acaoEntry.data.campos;
    if (campos && Object.keys(campos).length) h += tabela(campos);
  }
  return h;
}

function detalhes(e) {
  const d = e.data || {};
  let h = "";
  if (e.kind === "send") {
    h += detalhesEnvio(e);
  } else if (e.kind === "event") {
    h += `<h4>Propriedades (valores antes do hash)</h4>${tabela(d.propriedades)}`;
  } else if (e.kind === "pageview") {
    h += tabela({ url: d.url, titulo: d.titulo, referrer: d.referrer, tela: d.tela });
    if (d.fila && d.fila.length) h += `<h4>Chamadas em fila</h4><pre>${esc(JSON.stringify(d.fila, null, 2))}</pre>`;
  } else if (e.kind === "trigger" || e.kind === "trigger-skip") {
    h += `<h4>Regras avaliadas</h4><ul>${(d.regras || []).map((r) => `<li>${esc(r)}</li>`).join("") || "<li>—</li>"}</ul>`;
  } else if (e.kind === "action") {
    h += `<h4>Campos da ação</h4>${tabela(d.campos)}`;
  } else if (e.kind === "server-request") {
    h += `<pre>${esc(JSON.stringify(d, null, 2))}</pre>`;
  } else if (e.kind === "server-response") {
    h += tabela({ url: d.url, status: d.status });
    if (d.resposta) h += `<h4>Resposta</h4><pre>${esc(d.resposta)}</pre>`;
  } else if (e.kind === "google-ads") {
    h += tabela({ ...d, enhanced_conversions: d.enhanced_conversions.length ? d.enhanced_conversions.join(", ") : "não" });
  } else if (e.kind === "form") {
    h += `<h4>Campos enviados</h4>${tabela(d.campos)}<h4>Resposta</h4>${typeof d.resposta === "object" ? tabela(d.resposta) : `<pre>${esc(d.resposta)}</pre>`}`;
  } else if (e.kind === "warning") {
    h += `<ul>${(d.variaveis || []).map((v) => `<li>${esc(v)}</li>`).join("")}</ul>`;
  } else {
    h += `<pre>${esc(JSON.stringify(d, null, 2))}</pre>`;
  }
  if (e.zarazTs) h += `<div class="hora">Zaraz: ${esc(e.zarazTs)}</div>`;
  return h;
}

// ---------- lista ----------

function hora(t) {
  const d = new Date(t);
  return d.toLocaleTimeString("pt-BR", { hour12: false }) + "." + String(d.getMilliseconds()).padStart(3, "0");
}

function caminho(url) {
  try { const u = new URL(url); return u.pathname + (u.search ? u.search : ""); } catch { return url || ""; }
}

function renderLista(visao) {
  const mostrarTudo = $("mostrarTudo").checked;
  const q = $("busca").value.trim().toLowerCase();
  const itens = visao
    .filter((e) => mostrarTudo || !ehInterno(e))
    .filter(passaFiltro)
    .filter((e) => !q || JSON.stringify(e).toLowerCase().includes(q))
    // Em ordem de horário: o formulário é gravado quando a resposta chega, mas vale a hora do envio
    .slice().sort((a, b) => (a.time || 0) - (b.time || 0) || a.id - b.id).reverse();

  if (!itens.length) {
    $("lista").innerHTML = `<div class="vazio-lista">${log.length ? "Nenhum item com esse filtro." : "Clique em <b>Iniciar</b> numa aba do site e execute as ações. Tudo o que o Zaraz disparar aparece aqui."}</div>`;
    return;
  }
  $("lista").innerHTML = itens.slice(0, 1500).map((e) => {
    const [cls, txt] = badge(e);
    const nome = nomeItem(e);
    const sub = e.kind === "send" && e.acao ? `<span class="sub">ação “${esc(e.acao)}”</span>` : "";
    const aberto = abertos.has(e.id);
    return `<div class="item${e.kind === "system" ? " sistema" : ""}" data-id="${e.id}">
      <div class="cab"><span class="hora">${hora(e.time)}</span>
        <span class="tit"><span class="badge ${cls}">${esc(txt)}</span><span class="nome">${esc(nome)}</span>${sub}
        ${e.pageUrl && e.kind !== "system" ? `<span class="pag">${esc(caminho(e.pageUrl))}</span>` : ""}</span></div>
      ${aberto ? `<div class="det">${detalhes(e)}</div>` : ""}
    </div>`;
  }).join("");
}

function render() {
  renderAgendado = false;
  const st = $("status");
  st.textContent = state.active ? `Monitorando${state.mode === "preview" ? " (rascunho)" : ""}` : "Parado";
  st.className = "status " + (state.active ? "ativo" : "parado");
  $("chips").innerHTML = FILTROS.map(([k, t]) => `<button class="chip${k === filtro ? " ativo" : ""}" data-f="${k}">${t}</button>`).join("");
  const visao = montarVisao(log);
  renderResumo(visao);
  renderLista(visao);
}

function agendarRender() {
  if (renderAgendado) return;
  renderAgendado = true;
  setTimeout(render, 150);
}

// ---------- ações ----------

function aviso(msg) {
  const el = $("aviso");
  el.textContent = msg || "";
  el.hidden = !msg;
}

async function tabAtiva() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function enviar(msg) {
  const r = await chrome.runtime.sendMessage(msg);
  if (!r || !r.ok) aviso((r && r.error) || "Não foi possível concluir a ação.");
  else aviso("");
  return r;
}

function baixar(nome, conteudo, tipo) {
  const url = URL.createObjectURL(new Blob([conteudo], { type: tipo }));
  const a = document.createElement("a");
  a.href = url; a.download = nome; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

function carimbo() {
  return new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
}

function exportarCsv() {
  const cols = ["hora", "tipo", "plataforma", "ferramenta", "nome", "titulo", "status", "pagina", "dados"];
  const linhas = log.map((e) => [
    new Date(e.time).toISOString(), e.kind, e.platform || "", e.tool || "", e.name || "", e.title || "",
    e.status || "", e.pageUrl || "", JSON.stringify(e.data || {}),
  ]);
  const csv = [cols, ...linhas].map((l) => l.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\n");
  baixar(`zaraz-monitor-${carimbo()}.csv`, "﻿" + csv, "text/csv;charset=utf-8");
}

async function carregarConfig() {
  const { zmSettings = {} } = await chrome.storage.local.get("zmSettings");
  $("debugKey").value = zmSettings.debugKey || "";
  $("reloadOnStart").checked = zmSettings.reloadOnStart !== false;
  $("leadPath").value = zmSettings.leadPath || "/api/lead";
  const modo = zmSettings.mode || "debug";
  document.querySelectorAll("input[name=modo]").forEach((r) => { r.checked = r.value === modo; });
  if (!zmSettings.debugKey) $("config").open = true;
}

async function salvarConfig() {
  const modo = document.querySelector("input[name=modo]:checked").value;
  await chrome.storage.local.set({ zmSettings: {
    debugKey: $("debugKey").value.trim(), mode: modo,
    reloadOnStart: $("reloadOnStart").checked, leadPath: $("leadPath").value.trim() || "/api/lead",
  } });
  aviso("");
}

// ---------- eventos da interface ----------

$("btnIniciar").addEventListener("click", async () => {
  await salvarConfig();
  const tab = await tabAtiva();
  if (!tab || !/^https?:/.test(tab.url || "")) { aviso("Abra a página do site numa aba antes de iniciar."); return; }
  await enviar({ type: "start", tabId: tab.id });
});
$("btnParar").addEventListener("click", () => enviar({ type: "stop" }));
$("btnLimpar").addEventListener("click", () => { if (confirm("Apagar todo o histórico?")) enviar({ type: "clear" }); });
$("btnJson").addEventListener("click", () => baixar(`zaraz-monitor-${carimbo()}.json`, JSON.stringify(log, null, 2), "application/json"));
$("btnCsv").addEventListener("click", exportarCsv);
$("btnSalvar").addEventListener("click", async () => { await salvarConfig(); $("config").open = false; });
$("btnVerChave").addEventListener("click", () => {
  const el = $("debugKey");
  el.type = el.type === "password" ? "text" : "password";
  $("btnVerChave").textContent = el.type === "password" ? "Mostrar" : "Ocultar";
});
$("btnMarcador").addEventListener("click", async () => {
  const t = $("txtMarcador").value.trim();
  if (!t) return;
  await enviar({ type: "note", text: `Marcador: ${t}` });
  $("txtMarcador").value = "";
});
$("txtMarcador").addEventListener("keydown", (ev) => { if (ev.key === "Enter") $("btnMarcador").click(); });
$("chips").addEventListener("click", (ev) => {
  const f = ev.target.closest("[data-f]");
  if (f) { filtro = f.dataset.f; render(); }
});
$("busca").addEventListener("input", agendarRender);
$("mostrarTudo").addEventListener("change", render);
$("lista").addEventListener("click", (ev) => {
  if (ev.target.closest(".det")) return;
  const item = ev.target.closest(".item");
  if (!item) return;
  const id = Number(item.dataset.id);
  if (abertos.has(id)) abertos.delete(id); else abertos.add(id);
  renderLista(montarVisao(log));
});

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  if (changes.zmLog) log = changes.zmLog.newValue || [];
  if (changes.zmState) state = changes.zmState.newValue || { active: false };
  if (changes.zmLog || changes.zmState) agendarRender();
});

(async () => {
  const s = await chrome.storage.local.get(["zmLog", "zmState"]);
  log = s.zmLog || [];
  state = s.zmState || { active: false };
  await carregarConfig();
  render();
})();
