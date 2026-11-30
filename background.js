// Zaraz Monitor: conecta na aba via chrome.debugger, liga o modo depuração do Zaraz
// e grava num histórico persistente tudo o que foi disparado.
import {
  parseZarazResponse, parseZarazTrack, parseZarazLoad, isGoogleAdsConversion,
  parseGoogleAds, parseLeadForm, redactSecrets,
} from "./parse.js";

const MAX_ENTRIES = 5000;
const DEFAULT_SETTINGS = { debugKey: "", mode: "debug", reloadOnStart: true, leadPath: "/api/lead" };

let log = [];
let nextId = 1;
let state = { active: false, tabId: null, mode: "debug", startedAt: null };
let settings = { ...DEFAULT_SETTINGS };
const pending = new Map();
let saveTimer = null;
let ready = loadAll();

async function loadAll() {
  const s = await chrome.storage.local.get(["zmLog", "zmState", "zmSettings"]);
  log = Array.isArray(s.zmLog) ? s.zmLog : [];
  nextId = log.reduce((m, e) => Math.max(m, e.id || 0), 0) + 1;
  state = { ...state, ...(s.zmState || {}) };
  settings = { ...DEFAULT_SETTINGS, ...(s.zmSettings || {}) };
}

function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(async () => {
    saveTimer = null;
    await chrome.storage.local.set({ zmLog: log });
  }, 250);
}

async function saveState(patch) {
  state = { ...state, ...patch };
  await chrome.storage.local.set({ zmState: state });
}

function addEntries(entries) {
  for (const e of entries) {
    if (!e) continue;
    e.id = nextId++;
    e.time = e.time || Date.now();
    log.push(e);
  }
  if (log.length > MAX_ENTRIES) log = log.slice(log.length - MAX_ENTRIES);
  scheduleSave();
}

function sysEntry(title, extra = {}) {
  return { source: "monitor", kind: "system", title, time: Date.now(), data: extra };
}

// ---------- iniciar / parar ----------

async function start(tabId) {
  await ready;
  const s = await chrome.storage.local.get("zmSettings");
  settings = { ...DEFAULT_SETTINGS, ...(s.zmSettings || {}) };
  if (!settings.debugKey) throw new Error("Informe a Debug Key do Zaraz nas configurações.");

  const tab = await chrome.tabs.get(tabId);
  const origin = new URL(tab.url).origin;

  if (state.active && state.tabId !== tabId) await stop("Trocou de aba");
  if (!(state.active && state.tabId === tabId)) {
    await chrome.debugger.attach({ tabId }, "1.3");
    await chrome.debugger.sendCommand({ tabId }, "Network.enable", { maxPostDataSize: 262144 });
  }

  // Liga o modo depuração (cookie zarazDebug) — funciona mesmo antes do Zaraz carregar
  await chrome.cookies.set({ url: origin + "/", name: "zarazDebug", value: settings.debugKey, path: "/" });

  await saveState({ active: true, tabId, mode: settings.mode, startedAt: Date.now(), origin });
  addEntries([sysEntry(`Monitoramento iniciado (${settings.mode === "preview" ? "rascunho / preview" : "configuração publicada"})`, { url: tab.url })]);

  if (settings.mode === "preview") {
    // zaraz.preview usa o rascunho só neste navegador e recarrega a página
    await chrome.scripting.executeScript({
      target: { tabId }, world: "MAIN",
      func: (key) => { if (window.zaraz && typeof zaraz.preview === "function") zaraz.preview(key); else location.reload(); },
      args: [settings.debugKey],
    });
  } else if (settings.reloadOnStart) {
    await chrome.tabs.reload(tabId);
  }
}

async function stop(reason = "Parado pelo usuário") {
  await ready;
  const { tabId, origin } = state;
  if (tabId != null) {
    try { await chrome.debugger.detach({ tabId }); } catch { /* já desconectado */ }
  }
  if (origin) {
    for (const name of ["zarazDebug", "zarazPreview"]) {
      try { await chrome.cookies.remove({ url: origin + "/", name }); } catch { /* ignora */ }
    }
  }
  pending.clear();
  addEntries([sysEntry(`Monitoramento parado: ${reason}`)]);
  await saveState({ active: false });
}

// ---------- captura de rede ----------

function classify(url, method) {
  if (url.includes("/cdn-cgi/zaraz/s.js")) return "zaraz-load";
  if (url.includes("/cdn-cgi/zaraz/t")) return "zaraz-track";
  if (isGoogleAdsConversion(url)) return "google-ads";
  try {
    if (method === "POST" && new URL(url).pathname === settings.leadPath) return "lead-form";
  } catch { /* ignora */ }
  return null;
}

async function getPostData(tabId, requestId, request) {
  if (request.postData) return request.postData;
  if (!request.hasPostData) return "";
  try {
    const r = await chrome.debugger.sendCommand({ tabId }, "Network.getRequestPostData", { requestId });
    return r.postData || "";
  } catch {
    return "";
  }
}

chrome.debugger.onEvent.addListener(async (source, method, params) => {
  await ready;
  if (!state.active || source.tabId !== state.tabId) return;
  const tabId = source.tabId;

  if (method === "Network.requestWillBeSent") {
    const { requestId, request, documentURL, type } = params;
    if (type === "Document" && request.method === "GET") {
      addEntries([{ source: "browser", kind: "navigation", title: `Página carregada: ${request.url}`, pageUrl: request.url, data: { url: request.url } }]);
      return;
    }
    const kind = classify(request.url, request.method);
    if (!kind) return;
    const ctx = { pageUrl: documentURL, time: Date.now(), batch: requestId };

    if (kind === "zaraz-load") {
      addEntries([parseZarazLoad(request.url, ctx)]);
      pending.set(requestId, { kind, ctx });
    } else if (kind === "zaraz-track") {
      const post = await getPostData(tabId, requestId, request);
      const evento = parseZarazTrack(post, ctx);
      addEntries([evento]);
      // O que o Zaraz responder a um evento interno (visibilityChange) também é interno
      pending.set(requestId, { kind, ctx: { ...ctx, internal: !!(evento && evento.internal) } });
    } else if (kind === "google-ads") {
      addEntries([parseGoogleAds(request.url, ctx)]);
    } else if (kind === "lead-form") {
      const post = await getPostData(tabId, requestId, request);
      pending.set(requestId, { kind, ctx, post });
    }
    return;
  }

  if (method === "Network.responseReceived") {
    const p = pending.get(params.requestId);
    if (p) p.status = params.response.status;
    return;
  }

  if (method === "Network.loadingFinished") {
    const p = pending.get(params.requestId);
    if (!p) return;
    pending.delete(params.requestId);
    let body = "";
    try {
      const r = await chrome.debugger.sendCommand({ tabId }, "Network.getResponseBody", { requestId: params.requestId });
      body = r.base64Encoded ? atob(r.body) : r.body;
    } catch { /* corpo indisponível */ }
    if (p.kind === "lead-form") {
      addEntries([parseLeadForm(p.post, body, p.status, p.ctx)]);
    } else {
      addEntries(parseZarazResponse(body, { ...p.ctx, time: Date.now() }));
    }
    return;
  }

  if (method === "Network.loadingFailed") {
    const p = pending.get(params.requestId);
    if (!p) return;
    pending.delete(params.requestId);
    addEntries([{ source: "browser", kind: "error", title: `Falha de rede (${p.kind}): ${params.errorText}`, pageUrl: p.ctx.pageUrl, data: { erro: params.errorText } }]);
  }
});

chrome.debugger.onDetach.addListener(async (source, reason) => {
  await ready;
  if (source.tabId !== state.tabId || !state.active) return;
  const motivo = reason === "canceled_by_user" ? "você fechou o aviso de depuração do Chrome" : reason;
  addEntries([sysEntry(`Monitoramento interrompido: ${motivo}`)]);
  await saveState({ active: false });
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await ready;
  if (state.active && tabId === state.tabId) {
    addEntries([sysEntry("Monitoramento interrompido: a aba foi fechada")]);
    await saveState({ active: false });
  }
});

// ---------- mensagens do painel ----------

chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
  (async () => {
    try {
      if (msg.type === "start") await start(msg.tabId);
      else if (msg.type === "stop") await stop();
      else if (msg.type === "clear") { await ready; log = []; nextId = 1; await chrome.storage.local.set({ zmLog: [] }); }
      else if (msg.type === "note") addEntries([sysEntry(redactSecrets(msg.text || "Marcador"))]);
      sendResponse({ ok: true });
    } catch (e) {
      sendResponse({ ok: false, error: String(e && e.message || e) });
    }
  })();
  return true;
});

chrome.runtime.onInstalled.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});
chrome.runtime.onStartup.addListener(() => {
  chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true });
});
