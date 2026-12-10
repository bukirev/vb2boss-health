import {
  STATUS_LABELS,
  aggregateStatus,
  normalizeStatus,
  summarizeChecks,
} from "./status.js";

const OVERALL_LABELS = Object.freeze({
  ok: "Все контуры в норме",
  warning: "Есть отклонения",
  critical: "Критическая ситуация",
  unknown: "Недостаточно данных",
});

const OVERALL_HINTS = Object.freeze({
  ok: "Проверки обновляются автоматически.",
  warning: "Один или несколько контуров требуют внимания.",
  critical: "Есть критичная проверка или потеря связи с источником.",
  unknown: "Часть источников не отдала актуальные данные.",
});

export function buildSummary(services, options = {}) {
  const sorted = [...services].sort(
    (left, right) => (left.order ?? 100) - (right.order ?? 100),
  );
  const counts = { ok: 0, warning: 0, critical: 0, unknown: 0, offline: 0, total: sorted.length };
  for (const service of sorted) {
    const status = normalizeStatus(service.status);
    counts[status] = (counts[status] || 0) + 1;
  }

  const overallStatus = aggregateStatus(sorted);
  const generatedAt = new Date().toISOString();

  return {
    app: "vb2boss-health",
    generatedAt,
    overall: {
      status: overallStatus,
      label: OVERALL_LABELS[overallStatus] || STATUS_LABELS[overallStatus] || "Неизвестно",
      hint: OVERALL_HINTS[overallStatus] || "",
      counts,
      total: sorted.length,
    },
    settings: options.settings || {},
    durationMs: options.durationMs ?? null,
    services: sorted.map(toPublicService),
  };
}

export function toPublicService(service) {
  return {
    id: service.id,
    name: service.name,
    subtitle: service.subtitle,
    icon: service.icon,
    order: service.order,
    source: service.source,
    live: service.live,
    status: normalizeStatus(service.status),
    reportedStatus: service.reportedStatus ? normalizeStatus(service.reportedStatus) : null,
    stale: Boolean(service.stale),
    ageSec: numberOrNull(service.ageSec),
    maxAgeSec: numberOrNull(service.maxAgeSec),
    sampledAt: service.sampledAt || null,
    checkedAt: service.checkedAt || null,
    latencyMs: numberOrNull(service.latencyMs),
    httpStatus: numberOrNull(service.httpStatus),
    summary: service.summary || summarizeChecks(service.checks || []),
    checks: (service.checks || []).map((check) => ({
      key: check.key,
      label: check.label,
      status: normalizeStatus(check.status),
      display: check.display || "—",
      group: check.group || "Прочее",
    })),
    metrics: service.metrics || [],
    events: service.events || [],
    links: service.links || [],
    note: service.note || null,
    error: service.error || null,
    extra: service.extra || null,
  };
}

export { OVERALL_LABELS, OVERALL_HINTS };

function numberOrNull(value) {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}
