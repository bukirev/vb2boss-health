#!/usr/bin/env node
/**
 * Сбор здоровья VB2BOSS контуров для GitHub Actions.
 * Пишет public/data/summary.json
 */

import fetch from "node-fetch";

const ENDPOINTS = {
  vb2tr: {
    id: "vb2tr",
    name: "VB2TR",
    subtitle: "Торговый контур",
    icon: "pulse",
    order: 10,
    source: "https://api.vb2tr.ru/vb2tr/api/v1/vps-health.php",
    maxAgeSec: 180,
    url: "https://api.vb2tr.ru/vb2tr/api/v1/vps-health.php",
  },
  radar: {
    id: "radar",
    name: "VB2MarketRadar",
    subtitle: "Радар рынков",
    icon: "radar",
    order: 20,
    source: "https://radar.vb2tr.ru/api/v1/vps-health?events_limit=100",
    maxAgeSec: 180,
    apiUrl: "https://radar.vb2tr.ru/api/v1/vps-health?events_limit=100",
    publicUrl: "https://radar.vb2tr.ru/status",
  },
  vb2liq: {
    id: "vb2liq",
    name: "VB2LIQ",
    subtitle: "Ликвидность",
    icon: "drop",
    order: 30,
    source: "https://map.vb2tr.ru/vps-health/status",
    maxAgeSec: 180,
    statusUrl: "https://map.vb2tr.ru/vps-health/status",
    incidentsUrl: "https://map.vb2tr.ru/vps-health/incidents",
  },
  vb2map: {
    id: "vb2map",
    name: "VB2Map",
    subtitle: "Карта нод",
    icon: "map",
    order: 40,
    source: "https://map.vb2tr.ru/backend-api/v1/health.php",
    maxAgeSec: 180,
    siteUrl: "https://map.vb2tr.ru/",
    healthUrl: "https://map.vb2tr.ru/backend-api/v1/health.php",
  },
  peer2per: {
    id: "peer2per",
    name: "peer2per",
    subtitle: "P2P стриминг",
    icon: "broadcast",
    order: 50,
    source: "https://stream.vb2tr.ru/health-data/status.json",
    maxAgeSec: 100,
    publicUrl: "https://stream.vb2tr.ru/health-data/status.json",
    healthPage: "https://stream.vb2tr.ru/health-data/health.html",
  },
};

function normalizeStatus(raw) {
  if (!raw) return "unknown";
  const s = String(raw).toLowerCase();
  if (["ok", "healthy", "up", "success", "online", "green", "normal", "pass", "active", "running"].includes(s)) return "ok";
  if (["warning", "warn", "degraded", "degrading", "slow", "yellow", "caution", "attention"].includes(s)) return "warning";
  if (["critical", "down", "error", "fail", "failed", "offline", "red", "unhealthy", "dead", "unreachable"].includes(s)) return "critical";
  return "unknown";
}

function worstStatus(statuses) {
  const rank = { critical: 4, warning: 3, unknown: 2, ok: 1, offline: 5 };
  return statuses.reduce((worst, s) => rank[s] > rank[worst] ? s : worst, "ok");
}

function summarizeChecks(checks) {
  const counts = { ok: 0, warning: 0, critical: 0, unknown: 0, offline: 0, total: 0 };
  for (const c of checks) counts[c.status]++; counts.total = checks.length; return counts;
}

async function fetchJson(url, timeoutMs = 15000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { "User-Agent": "VB2BOSS-Health-GA/1.0" } });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text, json: res.ok ? JSON.parse(text) : null };
  } catch (e) {
    return { ok: false, status: 0, text: "", json: null, error: e.message };
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchText(url, timeoutMs = 15000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { "User-Agent": "VB2BOSS-Health-GA/1.0" } });
    const text = await res.text();
    return { ok: res.ok, status: res.status, text };
  } catch (e) {
    return { ok: false, status: 0, text: "", error: e.message };
  } finally {
    clearTimeout(timeout);
  }
}

function makeCheck(key, label, status, display, value = null, group = null) {
  return { key: String(key), label: label || String(key), status: normalizeStatus(status), display: display || "—", value, group };
}

function createService(meta) {
  return {
    id: meta.id,
    name: meta.name,
    subtitle: meta.subtitle,
    icon: meta.icon,
    order: meta.order,
    source: meta.source,
    live: false,
    status: null,
    reportedStatus: null,
    stale: false,
    ageSec: null,
    maxAgeSec: meta.maxAgeSec,
    sampledAt: null,
    checkedAt: new Date().toISOString(),
    latencyMs: null,
    httpStatus: null,
    checks: [],
    metrics: [],
    events: [],
    internal: null,
    links: [],
    note: null,
    error: null,
    raw: null,
    summary: { ok: 0, warning: 0, critical: 0, unknown: 0, offline: 0, total: 0 },
    extra: meta.extra,
  };
}

function finalizeService(svc) {
  svc.summary = summarizeChecks(svc.checks);
  if (!svc.status) {
    svc.status = svc.checks.length ? worstStatus(svc.checks.map(c => c.status)) : "unknown";
  }
  if (svc.error) svc.status = "offline";
  else if (svc.stale && svc.status !== "offline") svc.status = "unknown";
  return svc;
}

async function collectVb2tr(meta) {
  const svc = createService(meta);
  const start = Date.now();
  const res = await fetchJson(meta.url);
  svc.latencyMs = Date.now() - start;
  svc.httpStatus = res.status;
  svc.checkedAt = new Date().toISOString();

  if (!res.ok || !res.json) {
    svc.error = { code: res.status ? "http_error" : "network_error", message: res.error || `HTTP ${res.status}` };
    return finalizeService(svc);
  }

  const data = res.json;
  svc.raw = data;
  svc.sampledAt = data.timestamp || data.collected_at || new Date().toISOString();
  const ageSec = data.timestamp ? Math.floor((Date.now() - new Date(data.timestamp).getTime()) / 1000) : null;
  svc.ageSec = ageSec;
  svc.stale = ageSec !== null && ageSec > meta.maxAgeSec;

  const checks = [];
  if (data.checks && Array.isArray(data.checks)) {
    for (const c of data.checks) {
      checks.push(makeCheck(c.key || c.name, c.label || c.name, c.status, c.display, c.value, c.group));
    }
  }
  if (data.services && Array.isArray(data.services)) {
    for (const s of data.services) {
      checks.push(makeCheck(s.key || s.name, s.label || s.name, s.status, s.display, s.value, s.group));
    }
  }
  svc.checks = checks.length ? checks : [makeCheck("health", "Health endpoint", data.ok === true || data.status === "ok" ? "ok" : "critical", data.message || "OK")];
  svc.metrics = data.metrics ? [{ label: "latency", value: svc.latencyMs + "ms", tone: "ok" }] : [];
  return finalizeService(svc);
}

async function collectRadar(meta) {
  const svc = createService(meta);
  const start = Date.now();
  // Сначала пробуем JSON API (теперь публичный)
  const apiRes = await fetchJson(meta.apiUrl);
  svc.latencyMs = Date.now() - start;
  svc.httpStatus = apiRes.status;
  svc.checkedAt = new Date().toISOString();

  if (apiRes.ok && apiRes.json) {
    const data = apiRes.json;
    svc.raw = data;
    svc.sampledAt = data.timestamp || data.collected_at || new Date().toISOString();
    const ageSec = data.timestamp ? Math.floor((Date.now() - new Date(data.timestamp).getTime()) / 1000) : null;
    svc.ageSec = ageSec;
    svc.stale = ageSec !== null && ageSec > meta.maxAgeSec;
    svc.extra = { radarAuth: "none" };

    const checks = [];
    if (data.checks && Array.isArray(data.checks)) {
      for (const c of data.checks) checks.push(makeCheck(c.key, c.label, c.status, c.display, c.value, c.group));
    }
    if (data.services && Array.isArray(data.services)) {
      for (const s of data.services) checks.push(makeCheck(s.key, s.label, s.status, s.display, s.value, s.group));
    }
    svc.checks = checks.length ? checks : [makeCheck("health", "Health endpoint", data.ok ? "ok" : "critical", data.message || "OK")];
    svc.events = data.events || [];
    return finalizeService(svc);
  }

  // Фоллбэк: публичная HTML страница
  const htmlRes = await fetchText(meta.publicUrl);
  if (!htmlRes.ok) {
    svc.error = { code: "network_error", message: htmlRes.error || `HTTP ${htmlRes.status}` };
    return finalizeService(svc);
  }

  // Простой парсинг HTML (как в radar-html.js)
  const html = htmlRes.text;
  const statusMatch = html.match(/class="status-([a-z]+)"/i) || html.match(/status["\s:]+([a-z]+)/i);
  const status = statusMatch ? statusMatch[1] : "unknown";
  svc.sampledAt = new Date().toISOString();
  svc.ageSec = 0;
  svc.stale = false;
  svc.extra = { radarAuth: "none" };
  svc.checks = [makeCheck("health", "Public page", status, status)];
  return finalizeService(svc);
}

async function collectVb2liq(meta) {
  const svc = createService(meta);
  const start = Date.now();
  const [statusRes, incRes] = await Promise.all([
    fetchJson(meta.statusUrl),
    fetchJson(meta.incidentsUrl).catch(() => ({ ok: false, json: null })),
  ]);
  svc.latencyMs = Date.now() - start;
  svc.httpStatus = statusRes.status;
  svc.checkedAt = new Date().toISOString();

  if (!statusRes.ok || !statusRes.json) {
    svc.error = { code: statusRes.status ? "http_error" : "network_error", message: statusRes.error || `HTTP ${statusRes.status}` };
    return finalizeService(svc);
  }

  const data = statusRes.json;
  svc.raw = data;
  svc.sampledAt = data.timestamp || data.collected_at || new Date().toISOString();
  const ageSec = data.timestamp ? Math.floor((Date.now() - new Date(data.timestamp).getTime()) / 1000) : null;
  svc.ageSec = ageSec;
  svc.stale = ageSec !== null && ageSec > meta.maxAgeSec;

  const checks = [];
  if (data.checks && Array.isArray(data.checks)) {
    for (const c of data.checks) checks.push(makeCheck(c.key, c.label, c.status, c.display, c.value, c.group));
  }
  if (data.services && Array.isArray(data.services)) {
    for (const s of data.services) checks.push(makeCheck(s.key, s.label, s.status, s.display, s.value, s.group));
  }
  if (!checks.length && data.status) checks.push(makeCheck("health", "Status", data.status, data.status));
  svc.checks = checks.length ? checks : [makeCheck("health", "Health endpoint", data.ok ? "ok" : "critical", "OK")];

  // Incidents
  if (incRes.ok && incRes.json && incRes.json.incidents) {
    svc.events = incRes.json.incidents.slice(0, 10).map(e => ({
      ts: e.timestamp || e.time || new Date().toISOString(),
      component: e.component || e.service || "system",
      status: e.status || e.level || "warning",
      message: e.message || e.description || "Incident",
    }));
  }
  return finalizeService(svc);
}

async function collectVb2map(meta) {
  const svc = createService(meta);
  const start = Date.now();
  const [siteRes, healthRes] = await Promise.all([
    fetchText(meta.siteUrl),
    fetchJson(meta.healthUrl),
  ]);
  svc.latencyMs = Date.now() - start;
  svc.httpStatus = healthRes.status;
  svc.checkedAt = new Date().toISOString();

  if (!healthRes.ok || !healthRes.json) {
    svc.error = { code: healthRes.status ? "http_error" : "network_error", message: healthRes.error || `HTTP ${healthRes.status}` };
    return finalizeService(svc);
  }

  const data = healthRes.json;
  svc.raw = data;
  svc.sampledAt = data.timestamp || data.collected_at || new Date().toISOString();
  const ageSec = data.timestamp ? Math.floor((Date.now() - new Date(data.timestamp).getTime()) / 1000) : null;
  svc.ageSec = ageSec;
  svc.stale = ageSec !== null && ageSec > meta.maxAgeSec;

  const checks = [];
  if (data.checks && Array.isArray(data.checks)) {
    for (const c of data.checks) checks.push(makeCheck(c.key, c.label, c.status, c.display, c.value, c.group));
  }
  if (data.services && Array.isArray(data.services)) {
    for (const s of data.services) checks.push(makeCheck(s.key, s.label, s.status, s.display, s.value, s.group));
  }
  if (data.db) checks.push(makeCheck("db", "Database", data.db.status, data.db.status));
  if (data.redis) checks.push(makeCheck("redis", "Redis", data.redis.status, data.redis.status));
  svc.checks = checks.length ? checks : [makeCheck("health", "Health API", data.ok ? "ok" : "critical", data.message || "OK")];
  svc.metrics = data.metrics ? Object.entries(data.metrics).map(([k, v]) => ({ label: k, value: String(v), tone: "ok" })) : [];
  return finalizeService(svc);
}

async function collectPeer2per(meta) {
  const svc = createService(meta);
  const start = Date.now();
  const res = await fetchJson(meta.publicUrl);
  svc.latencyMs = Date.now() - start;
  svc.httpStatus = res.status;
  svc.checkedAt = new Date().toISOString();

  if (!res.ok || !res.json) {
    svc.error = { code: res.status ? "http_error" : "network_error", message: res.error || `HTTP ${res.status}` };
    return finalizeService(svc);
  }

  const data = res.json;
  svc.raw = data;
  svc.sampledAt = data.timestamp || data.collected_at || new Date().toISOString();
  const ageSec = data.timestamp ? Math.floor((Date.now() - new Date(data.timestamp).getTime()) / 1000) : null;
  svc.ageSec = ageSec;
  svc.stale = ageSec !== null && ageSec > meta.maxAgeSec;

  const checks = [];
  if (data.checks && Array.isArray(data.checks)) {
    for (const c of data.checks) checks.push(makeCheck(c.key, c.label, c.status, c.display, c.value, c.group));
  }
  if (data.services && Array.isArray(data.services)) {
    for (const s of data.services) checks.push(makeCheck(s.key, s.label, s.status, s.display, s.value, s.group));
  }
  if (data.healthy !== undefined) checks.push(makeCheck("healthy", "Healthy", data.healthy ? "ok" : "critical", data.healthy ? "yes" : "no"));
  svc.checks = checks.length ? checks : [makeCheck("health", "Health endpoint", data.healthy ? "ok" : "critical", "OK")];

  if (data.stream) {
    svc.extra = { stream: { label: "public", manifestAgeSec: data.stream.manifest_age_sec || null } };
  }
  return finalizeService(svc);
}

async function main() {
  const collectors = {
    vb2tr: collectVb2tr,
    radar: collectRadar,
    vb2liq: collectVb2liq,
    vb2map: collectVb2map,
    peer2per: collectPeer2per,
  };

  const results = await Promise.all(
    Object.entries(ENDPOINTS).map(async ([key, meta]) => {
      try {
        return await collectors[key](meta);
      } catch (e) {
        const svc = createService(meta);
        svc.error = { code: "exception", message: e.message };
        svc.checkedAt = new Date().toISOString();
        return finalizeService(svc);
      }
    })
  );

  results.sort((a, b) => a.order - b.order);

  // Overall status
  const overall = results.reduce((acc, s) => {
    acc[s.status]++;
    return acc;
  }, { ok: 0, warning: 0, critical: 0, unknown: 0, offline: 0 });

  let overallStatus = "ok";
  if (overall.critical > 0 || overall.offline > 0) overallStatus = "critical";
  else if (overall.warning > 0) overallStatus = "warning";
  else if (overall.unknown > 0) overallStatus = "unknown";

  const summary = {
    generatedAt: new Date().toISOString(),
    overall: { status: overallStatus, counts: overall },
    services: results.map(s => ({
      id: s.id,
      name: s.name,
      subtitle: s.subtitle,
      icon: s.icon,
      order: s.order,
      source: s.source,
      status: s.status,
      stale: s.stale,
      ageSec: s.ageSec,
      maxAgeSec: s.maxAgeSec,
      checkedAt: s.checkedAt,
      latencyMs: s.latencyMs,
      httpStatus: s.httpStatus,
      checks: s.checks,
      metrics: s.metrics,
      events: s.events,
      extra: s.extra,
      note: s.note,
      error: s.error,
      summary: s.summary,
    })),
  };

  // Write to public/data/summary.json
  const fs = await import("fs");
  const path = await import("path");
  const outDir = path.join(process.cwd(), "public", "data");
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, "summary.json");
  fs.writeFileSync(outFile, JSON.stringify(summary, null, 2));

  console.log(`✅ Written ${outFile}`);
  console.log(`   Overall: ${overallStatus}`);
  console.log(`   Services: ${results.map(s => `${s.id}=${s.status}`).join(", ")}`);
}

main().catch(e => {
  console.error("❌ Failed:", e);
  process.exit(1);
});