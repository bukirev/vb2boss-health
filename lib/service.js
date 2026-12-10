import { normalizeStatus, summarizeChecks, worstStatus } from "./status.js";

/**
 * Общий конструктор сервиса и финализация: считает сводку проверок,
 * выставляет итоговый статус и правило «устаревший снимок = unknown».
 */

export function createService(meta) {
  return {
    id: "",
    name: "",
    subtitle: "",
    icon: "pulse",
    order: 100,
    source: "JSON API",
    live: false,
    status: null,
    reportedStatus: null,
    stale: false,
    ageSec: null,
    maxAgeSec: 180,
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
    ...meta,
  };
}

export function makeCheck({ key, label, status, display, value = null, group = null }) {
  return {
    key: String(key),
    label: label || String(key),
    status: normalizeStatus(status),
    display: display || "—",
    value,
    group,
  };
}

export function finalizeService(service) {
  service.summary = summarizeChecks(service.checks);

  if (!service.status) {
    service.status = service.checks.length
      ? worstStatus(service.checks.map((check) => check.status))
      : "unknown";
  }
  if (!service.status) service.status = "unknown";

  if (service.error) {
    service.status = "offline";
  } else if (service.stale && service.status !== "offline") {
    service.status = "unknown";
  }

  return service;
}

export function offlineService(meta, error, extra = {}) {
  const service = createService({
    ...meta,
    ...extra,
    sampledAt: null,
    ageSec: null,
    stale: false,
    checks: [],
    metrics: [],
    events: [],
    status: "offline",
    error: {
      code: error?.code || "error",
      message: error?.message || "Источник недоступен",
    },
  });

  service.note = "Источник недоступен. Показаны последние данные, если они есть.";
  return finalizeService(service);
}

export function buildMetric(label, value, tone = "unknown", sub = null) {
  return { label, value, tone: normalizeStatus(tone), sub };
}

export function checkByKey(checks, key) {
  return checks.find((check) => check.key === key) || null;
}
