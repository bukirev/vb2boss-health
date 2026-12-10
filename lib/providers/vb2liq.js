import {
  buildMetric,
  checkByKey,
  createService,
  finalizeService,
  makeCheck,
  offlineService,
} from "../service.js";
import { normalizeStatus } from "../status.js";
import { VB2LIQ_LABELS, groupForKey } from "../labels.js";
import {
  fmtAge,
  fmtBytes,
  fmtPercent,
  jsonSummary,
  prettifyKey,
} from "../format.js";

const STATUS_URL = "https://map.vb2tr.ru/vps-health/status";
const INCIDENTS_URL = "https://map.vb2tr.ru/vps-health/incidents";
const MAX_AGE_SEC = 180;

export const meta = {
  id: "vb2liq",
  name: "VB2LIQ",
  subtitle: "Коллектор ликвидаций",
  icon: "drop",
  order: 30,
  source: "JSON API",
  links: [
    { label: "Состояние VPS", url: STATUS_URL },
    { label: "Журнал отклонений", url: INCIDENTS_URL },
  ],
};

export async function collect(ctx) {
  try {
    const [statusResult, incidentsResult] = await Promise.allSettled([
      ctx.requestText(STATUS_URL, {
        timeoutMs: 8_000,
        headers: { accept: "application/json" },
      }),
      ctx.requestText(INCIDENTS_URL, {
        timeoutMs: 8_000,
        headers: { accept: "application/json" },
      }),
    ]);

    if (statusResult.status === "rejected") throw statusResult.reason;

    const response = statusResult.value;
    const data = ctx.parseJson(response.text);
    if (!data || typeof data !== "object") {
      throw Object.assign(new Error("Ответ не является JSON"), { code: "parse" });
    }

    const service = createService({
      ...meta,
      checkedAt: new Date(ctx.now()).toISOString(),
      latencyMs: response.latencyMs,
      httpStatus: response.status,
      raw: data,
      reportedStatus: data.status || null,
    });

    const sampled = Date.parse(data.sampled_at);
    service.sampledAt = Number.isFinite(sampled)
      ? new Date(sampled).toISOString()
      : null;
    service.maxAgeSec = MAX_AGE_SEC;
    service.ageSec = finiteNumber(
      data.age_sec,
      service.sampledAt
        ? Math.max(0, Math.round((ctx.now() - sampled) / 1000))
        : null,
    );
    service.stale =
      service.ageSec != null && service.ageSec > service.maxAgeSec;

    service.checks = Object.entries(data.checks || {}).map(([key, check]) => {
      const status = normalizeStatus(check?.status);
      return makeCheck({
        key,
        label: VB2LIQ_LABELS[key] || prettifyKey(key),
        status,
        display: describeValue(key, check, status),
        value: check ?? null,
        group: groupForKey(key),
      });
    });

    let incidentsError = null;
    if (incidentsResult.status === "fulfilled") {
      const incidents = ctx.parseJson(incidentsResult.value.text);
      if (incidents && Array.isArray(incidents.events)) {
        service.events = incidents.events
          .slice(-30)
          .reverse()
          .map((event) => ({
            at: normalizeIso(event.at),
            check: event.check || null,
            label: VB2LIQ_LABELS[event.check] || prettifyKey(event.check || "событие"),
            from: event.from ? normalizeStatus(event.from) : null,
            to: normalizeStatus(event.to),
          }));
      } else {
        incidentsError = "журнал отдал некорректный JSON";
      }
    } else {
      incidentsError = incidentsResult.reason?.message || "журнал недоступен";
    }

    service.status = normalizeStatus(data.status);
    if (service.stale) service.status = "unknown";
    service.metrics = metrics(service.checks);

    if (service.stale) {
      service.note = `Снимок устарел: возраст ${fmtAge(service.ageSec)} при пороге ${fmtAge(service.maxAgeSec)}.`;
    } else if (incidentsError) {
      service.note = `Журнал отклонений не получен: ${incidentsError}.`;
    } else if (response.status === 503) {
      service.note = "Монитор отдал HTTP 503 при разбираемом снимке.";
    }

    return finalizeService(service);
  } catch (error) {
    return offlineService(meta, error, {
      checkedAt: new Date(ctx.now()).toISOString(),
    });
  }
}

function describeValue(key, check, status) {
  const value = check || {};
  try {
    switch (key) {
      case "cpu": {
        if (!Number.isFinite(Number(value.used_pct))) {
          return status === "unknown" ? "Недостаточно замеров" : "—";
        }
        return `загрузка ${fmtPercent(value.used_pct)}`;
      }
      case "memory":
        return [
          Number.isFinite(Number(value.used_pct))
            ? `использовано ${fmtPercent(value.used_pct)}`
            : "—",
          Number.isFinite(Number(value.available_bytes))
            ? `свободно ${fmtBytes(value.available_bytes)}`
            : null,
        ]
          .filter(Boolean)
          .join(" · ");
      case "disk":
        return [
          Number.isFinite(Number(value.used_pct))
            ? `занято ${fmtPercent(value.used_pct)}`
            : "—",
          Number.isFinite(Number(value.available_bytes))
            ? `свободно ${fmtBytes(value.available_bytes)}`
            : null,
        ]
          .filter(Boolean)
          .join(" · ");
      case "inodes":
        return Number.isFinite(Number(value.used_pct))
          ? `занято ${fmtPercent(value.used_pct)}`
          : "—";
      case "postgres_readiness":
        return status === "ok" ? "готов принимать подключения" : "не готов";
      default:
        if (value.active || value.sub) {
          return [
            `${value.active ?? "—"} / ${value.sub ?? "—"}`,
            value.load ? `load ${value.load}` : null,
          ]
            .filter(Boolean)
            .join(" · ");
        }
        return jsonSummary(value);
    }
  } catch {
    return "—";
  }
}

function metrics(checks) {
  const cpu = checkByKey(checks, "cpu");
  const memory = checkByKey(checks, "memory");
  const disk = checkByKey(checks, "disk");
  return [
    buildMetric(
      "CPU",
      Number.isFinite(Number(cpu?.value?.used_pct))
        ? fmtPercent(cpu.value.used_pct)
        : "—",
      cpu?.status ?? "unknown",
    ),
    buildMetric(
      "RAM",
      Number.isFinite(Number(memory?.value?.used_pct))
        ? fmtPercent(memory.value.used_pct)
        : "—",
      memory?.status ?? "unknown",
    ),
    buildMetric(
      "Диск",
      Number.isFinite(Number(disk?.value?.used_pct))
        ? fmtPercent(disk.value.used_pct)
        : "—",
      disk?.status ?? "unknown",
    ),
  ];
}

function normalizeIso(value) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function finiteNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}
