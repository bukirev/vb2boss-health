/**
 * Единая модель состояний. Все источники приводятся к пяти состояниям:
 * ok | warning | critical | unknown | offline.
 *
 * Приоритет для итогового состояния: critical/offline > warning > unknown > ok.
 * Это совпадает с контрактами мониторов (critical > warning > unknown > ok).
 */

export const STATUS_RANK = Object.freeze({
  ok: 0,
  unknown: 1,
  warning: 2,
  critical: 3,
  offline: 3,
});

export const STATUS_LABELS = Object.freeze({
  ok: "В норме",
  warning: "Отклонение",
  critical: "Критично",
  unknown: "Нет данных",
  offline: "Нет связи",
});

const TOKENS = new Map([
  ["ok", "ok"],
  ["active", "ok"],
  ["running", "ok"],
  ["healthy", "ok"],
  ["up", "ok"],
  ["ready", "ok"],
  ["success", "ok"],
  ["good", "ok"],
  ["normal", "ok"],
  ["alive", "ok"],
  ["passing", "ok"],
  ["в норме", "ok"],
  ["норма", "ok"],

  ["warning", "warning"],
  ["warn", "warning"],
  ["degraded", "warning"],
  ["attention", "warning"],
  ["partial", "warning"],
  ["отклонение", "warning"],
  ["внимание", "warning"],
  ["предупреждение", "warning"],

  ["critical", "critical"],
  ["crit", "critical"],
  ["failed", "critical"],
  ["failure", "critical"],
  ["down", "critical"],
  ["error", "critical"],
  ["unhealthy", "critical"],
  ["dead", "critical"],
  ["критично", "critical"],
  ["авария", "critical"],
  ["сбой", "critical"],
  ["недоступен", "critical"],
  ["недоступно", "critical"],

  ["unknown", "unknown"],
  ["stale", "unknown"],
  ["warming_up", "unknown"],
  ["неизвестно", "unknown"],
  ["нет данных", "unknown"],
  ["нет актуальных данных", "unknown"],

  ["offline", "offline"],
  ["unreachable", "offline"],
  ["timeout", "offline"],
  ["no_connection", "offline"],
  ["нет связи", "offline"],
]);

export function normalizeStatus(raw) {
  if (raw == null) return "unknown";
  const token = String(raw).trim().toLowerCase();
  return TOKENS.get(token) || "unknown";
}

export function statusRank(status) {
  return STATUS_RANK[status] ?? STATUS_RANK.unknown;
}

export function worstStatus(...values) {
  const flat = values.flat().filter(Boolean);
  if (flat.length === 0) return "unknown";
  let worst = "ok";
  for (const value of flat) {
    if (statusRank(value) > statusRank(worst)) worst = value;
  }
  return worst;
}

export function aggregateStatus(services) {
  const statuses = services.map((service) => service.status);
  if (statuses.some((status) => status === "critical" || status === "offline")) {
    return "critical";
  }
  if (statuses.some((status) => status === "warning")) return "warning";
  if (statuses.some((status) => status === "unknown")) return "unknown";
  return "ok";
}

export function summarizeChecks(checks) {
  const summary = {
    ok: 0,
    warning: 0,
    critical: 0,
    unknown: 0,
    offline: 0,
    total: checks.length,
  };
  for (const check of checks) {
    summary[check.status] = (summary[check.status] || 0) + 1;
  }
  return summary;
}
