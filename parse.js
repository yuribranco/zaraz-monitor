// Interpreta o tráfego do Zaraz (s.js, /t), do Google Ads e da /api/lead em entradas de log.
// Roda no service worker (sem DOM), por isso o HTML do depurador é lido com regex.

export const META_PARAMS = [
  ["em", "E-mail"], ["ph", "Telefone"], ["fn", "Nome"], ["ln", "Sobrenome"],
  ["ct", "Cidade"], ["st", "Estado"], ["zp", "CEP"], ["country", "País"],
  ["external_id", "ID externo"], ["client_ip_address", "IP"],
  ["client_user_agent", "User agent"], ["fbp", "fbp"], ["fbc", "fbc"],
];

const ADS_EC_KEYS = {
  em: "E-mail", pn: "Telefone", fn0: "Nome", ln0: "Sobrenome", ct0: "Cidade",
  rg0: "Estado", pc0: "CEP", co0: "País", sa0: "Endereço",
};

const INTERNAL_EVENTS = new Set(["visibilityChange"]);

// ---------- utilidades ----------

function decodeEntities(s) {
  return String(s)
    .replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

function stripTags(s) {
  return decodeEntities(String(s).replace(/<[^>]*>/g, "")).trim();
}

function tryJson(s) {
  try { return JSON.parse(s); } catch { return null; }
}

// Nunca guardar o token da API de Conversões que o depurador expõe
export function redactSecrets(text) {
  return String(text)
    .replace(/(\\*"access_token\\*"\s*:\s*\\*")[^"\\]+/g, "$1[oculto]")
    .replace(/([?&]access_token=)[^&"\s]+/g, "$1[oculto]");
}

function redactObject(obj) {
  if (!obj || typeof obj !== "object") return obj;
  if ("access_token" in obj) obj.access_token = "[oculto]";
  return obj;
}

export function queryParams(url) {
  try {
    const u = new URL(url);
    const out = {};
    u.searchParams.forEach((v, k) => { out[k] = v; });
    return out;
  } catch {
    return {};
  }
}

// Lê o objeto {...} que começa em `start` (respeitando strings) e devolve [texto, fim] ou null
function balancedObject(js, start) {
  let depth = 0, inStr = false, esc = false;
  for (let k = start; k < js.length; k++) {
    const c = js[k];
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth++;
    else if (c === "}") { depth--; if (depth === 0) return [js.slice(start, k + 1), k]; }
  }
  return null;
}

// Objetos JSON passados para `marker(` (ex.: zaraz._l( ou zaraz._p() dentro de um trecho de JavaScript
function objectsAfter(js, marker) {
  const found = [];
  let i = 0;
  while ((i = js.indexOf(marker, i)) !== -1) {
    const start = js.indexOf("{", i + marker.length);
    if (start === -1) break;
    const r = balancedObject(js, start);
    if (!r) break;
    const obj = tryJson(r[0]);
    if (obj) found.push(obj);
    i = r[1] + 1;
  }
  return found;
}

// Extrai os objetos passados para zaraz._l({...}) dentro de um trecho de JavaScript
export function extractDebugObjects(js) {
  return objectsAfter(js, "zaraz._l(");
}

// Corpo de resposta do Zaraz -> lista de trechos JS.
// O /t devolve {"e":[...]}; o s.js é JS puro que chama zaraz._p({"e":[...]}) com o mesmo JSON dentro.
export function responseToScripts(body) {
  const asJson = tryJson(body);
  if (asJson && Array.isArray(asJson.e)) return asJson.e.map(String);
  const text = String(body);
  const scripts = [text];
  for (const obj of objectsAfter(text, "zaraz._p(")) {
    if (Array.isArray(obj.e)) scripts.push(...obj.e.map(String));
  }
  return scripts;
}

function parseDl(html) {
  const pairs = {};
  const re = /<dt>([\s\S]*?)<\/dt>\s*<dd>([\s\S]*?)<\/dd>/g;
  let m;
  while ((m = re.exec(html))) pairs[stripTags(m[1])] = m[2];
  return pairs;
}

function parseListItems(html) {
  const items = [];
  const re = /<li>([\s\S]*?)<\/li>/g;
  let m;
  while ((m = re.exec(html))) items.push(stripTags(m[1]).replace(/\s+/g, " "));
  return items;
}

function parseTable(html) {
  const rows = {};
  const re = /<tr>\s*<th>([\s\S]*?)<\/th>\s*<td>([\s\S]*?)<\/td>\s*<\/tr>/g;
  let m;
  while ((m = re.exec(html))) rows[stripTags(m[1])] = stripTags(m[2]);
  return rows;
}

export function metaCoverage(userData) {
  const ud = userData || {};
  return META_PARAMS.map(([key, label]) => ({ key, label, present: ud[key] != null && ud[key] !== "" }));
}

// ---------- entradas do depurador do Zaraz ----------

export function debugObjectToEntry(obj, ctx) {
  const msg = String(obj.message || "");
  const details = String(obj.details || "");
  const base = {
    source: "zaraz-debug",
    title: msg,
    zarazTs: obj.tsFull || obj.ts || "",
    key: obj.key || "",
    // Mesmo lote = mesma resposta do Zaraz; o painel agrupa ação, envio e resposta por lote + ferramenta
    batch: ctx.batch || "",
    // Lote disparado por evento interno (ex.: visibilityChange) fica escondido por padrão
    internal: !!ctx.internal,
    pageUrl: ctx.pageUrl || "",
    time: ctx.time || Date.now(),
  };
  let m;

  if ((m = msg.match(/^Trigger fired: (.+)$/))) {
    // "All Tracks" é gatilho de sistema que dispara em todo evento
    return { ...base, kind: "trigger", name: m[1], internal: base.internal || m[1] === "All Tracks", data: { regras: parseListItems(details) } };
  }
  if ((m = msg.match(/^Trigger was not fired: (.+)$/))) {
    return { ...base, kind: "trigger-skip", name: m[1], data: { regras: parseListItems(details) } };
  }
  if ((m = msg.match(/^Action called: (.+) from (.+)$/))) {
    const campos = parseTable(details);
    delete campos.__includeClient;
    // "Cloudflare Analytics" é o registro interno dos relatórios avançados do Zaraz
    return { ...base, kind: "action", name: m[1], tool: m[2], internal: base.internal || m[2] === "Cloudflare Analytics", data: { campos } };
  }
  if ((m = msg.match(/^Server-side network request: (.+)$/))) {
    const dl = parseDl(details);
    const resource = stripTags(dl.resource || "");
    const payloadText = dl.payload != null ? redactSecrets(decodeEntities(dl.payload.replace(/<[^>]*>/g, ""))) : "";
    const payload = redactObject(tryJson(payloadText));
    const entry = { ...base, kind: "server-request", tool: m[1], data: { url: resource, metodo: stripTags(dl.method || "GET") } };
    if (/graph\.facebook\.com/.test(resource) && payload && Array.isArray(payload.data)) {
      const ev = payload.data[0] || {};
      entry.platform = "meta";
      entry.name = ev.event_name || "";
      entry.data.evento = {
        event_name: ev.event_name, event_id: ev.event_id, event_time: ev.event_time,
        event_source_url: ev.event_source_url, action_source: ev.action_source,
      };
      entry.data.user_data = ev.user_data || {};
      entry.data.custom_data = ev.custom_data || {};
      entry.data.cobertura = metaCoverage(ev.user_data);
    } else if (/google-analytics\.com/.test(resource)) {
      const q = queryParams(resource);
      entry.platform = "ga4";
      entry.name = q.en || "";
      entry.data.parametros = q;
      entry.data.alertas = (!q.tid || q.tid === "undefined") ? ["Measurement ID ausente (tid=undefined): o GA4 não recebe este evento"] : [];
    } else if (payload) {
      entry.data.payload = payload;
    }
    return entry;
  }
  if ((m = msg.match(/^Server-side network response: (.+)$/))) {
    const dl = parseDl(details);
    const status = stripTags(dl.status || "");
    const code = parseInt(status, 10) || 0;
    return {
      ...base, kind: "server-response", tool: m[1],
      platform: /Facebook/i.test(m[1]) ? "meta" : /Analytics/i.test(m[1]) ? "ga4" : "",
      status, ok: code >= 200 && code < 300,
      data: { url: stripTags(dl.resource || ""), status, resposta: redactSecrets(stripTags(dl.response || "")) },
    };
  }
  if (msg === "Empty values") {
    // Aparece em quase todo evento (regras de gatilho que leem variáveis ausentes); fica nos internos
    return { ...base, kind: "warning", internal: true, name: "Valores vazios", data: { variaveis: parseListItems(details) } };
  }
  return { ...base, kind: "debug", data: { detalhes: stripTags(details) } };
}

export function parseZarazResponse(body, ctx) {
  const entries = [];
  for (const js of responseToScripts(redactSecrets(body))) {
    for (const obj of extractDebugObjects(js)) entries.push(debugObjectToEntry(obj, ctx));
  }
  return entries;
}

// ---------- o que a página envia ao Zaraz ----------

// POST /cdn-cgi/zaraz/t  -> {name, data, zarazData}
export function parseZarazTrack(postData, ctx) {
  const body = tryJson(postData);
  if (!body || !body.name) return null;
  const data = { ...(body.data || {}) };
  for (const k of Object.keys(data)) if (k.startsWith("__z")) delete data[k];
  delete data.__zarazMCListeners;
  return {
    source: "page", kind: "event", name: String(body.name),
    internal: INTERNAL_EVENTS.has(body.name) || String(body.name).startsWith("__"),
    title: `Evento enviado ao Zaraz: ${body.name}`,
    batch: ctx.batch || "",
    pageUrl: ctx.pageUrl || "", time: ctx.time || Date.now(),
    data: { propriedades: data },
  };
}

// GET /cdn-cgi/zaraz/s.js?z=...  -> carregamento da página (pageview) e chamadas em fila
export function parseZarazLoad(url, ctx) {
  const z = queryParams(url).z;
  if (!z) return null;
  let ctxData = null;
  try {
    const bin = atob(z);
    ctxData = tryJson(decodeURIComponent(bin));
  } catch { /* ignora */ }
  const fila = (ctxData && Array.isArray(ctxData.q)) ? ctxData.q.map(c => ({ metodo: c.m, args: c.a })) : [];
  return {
    source: "page", kind: "pageview", name: "Pageview",
    title: "Carregamento do Zaraz (Pageview)",
    pageUrl: (ctxData && ctxData.l) || ctx.pageUrl || "", time: ctx.time || Date.now(),
    data: {
      url: ctxData && ctxData.l, titulo: ctxData && ctxData.t, referrer: ctxData && ctxData.r,
      tela: ctxData ? `${ctxData.w}x${ctxData.h}` : "", fila,
    },
  };
}

// ---------- Google Ads (gtag) ----------

export function isGoogleAdsConversion(url) {
  return /(googleadservices\.com\/pagead\/conversion\/|google\.[a-z.]+\/pagead\/1p-conversion\/|googleads\.g\.doubleclick\.net\/pagead\/viewthroughconversion\/)/.test(url);
}

export function parseGoogleAds(url, ctx) {
  const q = queryParams(url);
  const idMatch = url.match(/\/(\d{6,})\/?\?/);
  const tipo = /viewthroughconversion/.test(url) ? "view-through" : /1p-conversion/.test(url) ? "1p-conversion" : "conversion";
  const ec = {};
  if (q.em) {
    for (const part of q.em.split("~")) {
      const dot = part.indexOf(".");
      const k = dot === -1 ? part : part.slice(0, dot);
      if (ADS_EC_KEYS[k]) ec[ADS_EC_KEYS[k]] = true;
    }
  }
  return {
    source: "page", kind: "google-ads", platform: "google-ads",
    name: q.label ? `Conversão ${q.label}` : "Conversão",
    title: `Google Ads (${tipo})`,
    pageUrl: ctx.pageUrl || "", time: ctx.time || Date.now(),
    data: {
      conversion_id: idMatch ? idMatch[1] : "", label: q.label || "", tipo,
      transaction_id: q.oid || q.transaction_id || "", valor: q.value || "", moeda: q.currency_code || "",
      enhanced_conversions: Object.keys(ec).length ? Object.keys(ec) : [],
      gclid: q.gclid || q.gclaw || "",
    },
  };
}

// ---------- formulário (/api/lead) ----------

export function parseLeadForm(postData, responseBody, status, ctx) {
  const campos = {};
  try { new URLSearchParams(postData || "").forEach((v, k) => { campos[k] = v; }); } catch { /* ignora */ }
  const resposta = tryJson(responseBody) || (responseBody ? String(responseBody).slice(0, 300) : "");
  return {
    source: "page", kind: "form", name: "Envio do formulário (/api/lead)",
    title: `Formulário enviado → /api/lead (${status || "?"})`,
    ok: status >= 200 && status < 300, status: String(status || ""),
    pageUrl: ctx.pageUrl || "", time: ctx.time || Date.now(),
    data: { campos, resposta },
  };
}
