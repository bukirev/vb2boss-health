import {
  buildMetric,
  checkByKey,
  createService,
  finalizeService,
  makeCheck,
  offlineService,
} from "../service.js";
import { STATUS_LABELS, normalizeStatus, summarizeChecks } from "../status.js";
import { RADAR_LABELS } from "../labels.js";
import {
  fmtAge,
  fmtBytes,
  fmtDuration,
  fmtNumber,
  fmtPercent,
  jsonSummary,
  prettifyKey,
} from "../format.js";
import { parseRadarHtml } from "../radar-html.js";

const PUBLIC_URL = "https://radar.vb2tr.ru/status";
const API_URL = "https://radar.vb2tr.ru/api/v1/vps-health?events_limit=100";
const MAX_AGE_SEC = 180;

export const meta = {
  id: "radar",
  name: "VB2MarketRadar",
  subtitle: "Radar · DeltaPulse",
  icon: "radar",
  order: 20,
  source: "JSON API",
  links: [
    { label: "Публичная страница", url: PUBLIC_URL },
    { label: "JSON API", url: API_URL },
  ],
};

export async function collect(ctx) {
  // Try JSON API first (no token needed)
  const cursor = ctx.radarCursor || { instanceId: null, sinceId: null };
  const apiUrl = cursor.sinceId
    ? `${API_URL}&since_id=${encodeURIComponent(String(cursor.sinceId))}`
    : API_URL;

  let jsonError = null;
  try {
    const response = await ctx.requestText(apiUrl, {
      timeoutMs: 9_000,
      headers: { accept: "application/json" },
    });

    if (response.status === 200) {
      const data = ctx.parseJson(response.text);
      if (data && typeof data === "object") {
        return buildFromJson(data, response, ctx);
      }
      jsonError = new Error("API вернул не JSON");
    } else {
      jsonError = new Error(`API вернул HTTP ${response.status}`);
    }
  } catch (error) {
    jsonError = error;
  }

  // Fallback to public HTML page
  try {
    const response = await ctx.requestText(PUBLIC_URL, {
      timeoutMs: 9_000,
      headers: { accept: "text/html" },
    });
    const parsed = parseRadarHtml(response.text, ctx.now());
    if (!parsed.checks.length && !parsed.headline) {
      throw Object.assign(new Error("Публичная страница без распознанных проверок"), {
        code: "parse",
      });
    }
    return buildFromHtml(parsed, response, ctx, jsonError);
  } catch (error) {
    return offlineService(meta, jsonError || error, {
      checkedAt: new Date(ctx.now()).toISOString(),
    });
  }
}

function buildFromJson(data, response, ctx) {
  const service = createService({
    ...meta,
    source: "JSON API",
    live: true,
    checkedAt: new Date(ctx.now()).toISOString(),
    latencyMs: response.latencyMs,
    httpStatus: response.status,
    reportedStatus: data.snapshot_status || data.status || null,
    raw: data,
  });

  const generatedAt = Number(data.generated_at);
  service.sampledAt = Number.isFinite(generatedAt)
    ? new Date(generatedAt * 1000).toISOString()
    : null;
  service.maxAgeSec = finiteNumber(data.max_age_seconds, MAX_AGE_SEC);
  service.ageSec = finiteNumber(
    data.age_seconds,
    Number.isFinite(generatedAt)
      ? Math.max(0, Math.round(ctx.now() - generatedAt * 1000) / 1000)
      : null,
  );
  service.stale =
    data.stale === true ||
    (service.ageSec != null && service.ageSec > service.maxAgeSec);

  service.checks = Object.entries(data.checks || {}).map(([key, check]) => {
    const status = normalizeStatus(check?.status);
    return makeCheck({
      key,
      label: RADAR_LABELS[key] || prettifyKey(key),
      status,
      display: describeValue(key, check?.value, status),
      value: check?.value ?? null,
      group: radarGroup(key),
    });
  });

  service.events = (Array.isArray(data.events) ? data.events : [])
    .slice(0, 30)
    .map((event) => ({
      id: event.id,
      at: Number.isFinite(Number(event.timestamp))
        ? new Date(Number(event.timestamp) * 1000).toISOString()
        : null,
      check: event.check || null,
      label: RADAR_LABELS[event.check] || prettifyKey(event.check || "событие"),
      from: event.previous ? normalizeStatus(event.previous) : null,
      to: normalizeStatus(event.status),
    }));

  service.status = normalizeStatus(data.status);
  service.metrics = metricsFromJson(service.checks, service);

  const lastReported = data.snapshot_status || data.status;
  if (service.stale) {
    service.note = `Снимок устарел: возраст ${fmtAge(service.ageSec)} при пороге ${fmtAge(
      service.maxAgeSec,
    )}. Последнее состояние: ${
      STATUS_LABELS[normalizeStatus(lastReported)] || "неизвестно"
    }.`;
  } else if (response.status === 503) {
    service.note = "API отдал HTTP 503 при разбираемом снимке.";
  }

  service.extra = {
    radarAuth: "none",
    journal: data.journal
      ? {
          totalEvents: finiteNumber(data.journal.total_events, null),
          includedEvents: finiteNumber(data.journal.included_events, null),
          instanceId: data.journal.instance_id || null,
        }
      : null,
  };

  return finalizeService(service);
}

function buildFromHtml(parsed, response, ctx, jsonError) {
  const service = createService({
    ...meta,
    source: "Публичная страница",
    live: true,
    checkedAt: new Date(ctx.now()).toISOString(),
    latencyMs: response.latencyMs,
    httpStatus: response.status,
    reportedStatus: parsed.headline || null,
  });

  service.ageSec = parsed.ageSec;
  service.maxAgeSec = MAX_AGE_SEC;
  service.sampledAt =
    parsed.ageSec != null
      ? new Date(ctx.now() - parsed.ageSec * 1000).toISOString()
      : null;
  service.stale = parsed.ageSec != null && parsed.ageSec > MAX_AGE_SEC;

  service.checks = parsed.checks.map((check) =>
    makeCheck({
      key: check.key,
      label: check.label,
      status: check.status,
      display: "Публичная проверка",
      group: radarGroup(check.key),
    }),
  );

  service.events = parsed.events.map((event) => ({
    at: event.at,
    check: event.check,
    label: event.label || event.check || "событие",
    from: event.from ? normalizeStatus(event.from) : null,
    to: normalizeStatus(event.to),
    note: event.statusText || null,
  }));

  service.status = normalizeStatus(parsed.status);
  service.metrics = metricsFromHtml(service);

  if (jsonError) {
    service.note = `JSON API недоступен${jsonError.message ? ` (${jsonError.message})` : ""}. Показана публичная страница.`;
  } else {
    service.note = "Показана публичная страница (JSON API не дал данных).";
  }

  service.extra = { radarAuth: "none" };
  return finalizeService(service);
}

function describeValue(key, value, status) {
  if (value == null) return status === "unknown" ? "Нет данных" : "—";

  try {
    if (key.startsWith("unit:")) {
      const parts = [value.active_state || "—"];
      if (value.restarts != null) parts.push(`перезапусков ${value.restarts}`);
      if (Number.isFinite(Number(value.memory_current_bytes))) {
        parts.push(`память ${fmtBytes(value.memory_current_bytes)}`);
      }
      return parts.join(" · ");
    }

    if (key.startsWith("listener")) {
      if (value.listening === false) return "не слушает";
      const addresses = Array.isArray(value.addresses) ? value.addresses : [];
      const unexpected = Array.isArray(value.unexpected_addresses)
        ? value.unexpected_addresses
        : [];
      return [
        addresses.length ? `адреса: ${addresses.join(", ")}` : "слушает",
        unexpected.length ? `лишние: ${unexpected.join(", ")}` : null,
      ]
        .filter(Boolean)
        .join(" · ");
    }

    switch (key) {
      case "memory": {
        const total = Number(value.total_bytes);
        const available = Number(value.available_bytes);
        const availablePct =
          Number.isFinite(Number(value.available_ratio)) && Number(value.available_ratio) <= 1
            ? Number(value.available_ratio) * 100
            : total > 0
              ? (available / total) * 100
              : null;
        return [
          availablePct != null ? `доступно ${fmtPercent(availablePct)}` : null,
          value.swap_total_bytes
            ? `swap ${fmtBytes(value.swap_used_bytes)} из ${fmtBytes(value.swap_total_bytes)}`
            : "swap не используется",
        ]
          .filter(Boolean)
          .join(" · ");
      }
      case "disk:root": {
        const usedPct =
          Number.isFinite(Number(value.used_ratio)) && Number(value.used_ratio) <= 1
            ? Number(value.used_ratio) * 100
            : null;
        const inodePct =
          Number.isFinite(Number(value.inode_used_ratio)) &&
          Number(value.inode_used_ratio) <= 1
            ? Number(value.inode_used_ratio) * 100
            : null;
        return [
          usedPct != null ? `занято ${fmtPercent(usedPct)}` : null,
          Number.isFinite(Number(value.free_bytes))
            ? `свободно ${fmtBytes(value.free_bytes)}`
            : null,
          inodePct != null ? `inode ${fmtPercent(inodePct)}` : null,
        ]
          .filter(Boolean)
          .join(" · ");
      }
      case "cpu_load":
        return [
          Number.isFinite(Number(value.cpu_percent))
            ? `CPU ${fmtPercent(value.cpu_percent)}`
            : null,
          Number.isFinite(Number(value.load1))
            ? `load ${fmtNumber(value.load1, 2)} / ${value.vcpu ?? "—"} vCPU`
            : null,
          Number.isFinite(Number(value.uptime_seconds))
            ? `uptime ${fmtDuration(value.uptime_seconds)}`
            : null,
        ]
          .filter(Boolean)
          .join(" · ");
      case "http:vb2marketradar":
        return [
          value.status != null ? `API ${value.status}` : null,
          value.readiness != null ? `готовность ${value.readiness}` : null,
          value.tracked_symbols != null ? `${value.tracked_symbols} символов` : null,
          Number.isFinite(Number(value.seconds)) ? `${fmtNumber(value.seconds, 2)} с` : null,
        ]
          .filter(Boolean)
          .join(" · ");
      case "http:vb2deltapulse":
        return [
          value.status != null ? `API ${value.status}` : null,
          value.bybit_connected != null
            ? `Bybit ${value.bybit_connected ? "подключён" : "нет связи"}`
            : null,
          value.consecutive_failed_ticks != null
            ? `сбоев ${value.consecutive_failed_ticks}`
            : null,
          Number.isFinite(Number(value.last_latency_ms))
            ? `latency ${fmtNumber(value.last_latency_ms, 0)} мс`
            : null,
        ]
          .filter(Boolean)
          .join(" · ");
      default:
        if (key.startsWith("tls:")) {
          return [
            Number.isFinite(Number(value.days_remaining))
              ? `осталось ${fmtNumber(value.days_remaining, 1)} дн`
              : null,
            value.error ? `ошибка ${value.error}` : null,
          ]
            .filter(Boolean)
            .join(" · ");
        }
        if (key.startsWith("http:")) {
          return [
            value.status != null ? `HTTP ${value.status}` : null,
            Number.isFinite(Number(value.seconds)) ? `${fmtNumber(value.seconds, 2)} с` : null,
            value.error ? `ошибка ${value.error}` : null,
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

function metricsFromJson(checks, service) {
  const memory = checkByKey(checks, "memory")?.value;
  const disk = checkByKey(checks, "disk:root")?.value;
  const cpu = checkByKey(checks, "cpu_load")?.value;

  const availablePct = memory
    ? Number.isFinite(Number(memory.available_ratio)) && Number(memory.available_ratio) <= 1
      ? Number(memory.available_ratio) * 100
      : Number(memory.total_bytes) > 0
        ? (Number(memory.available_bytes) / Number(memory.total_bytes)) * 100
        : null
    : null;
  const diskPct = disk
    ? Number.isFinite(Number(disk.used_ratio)) && Number(disk.used_ratio) <= 1
      ? Number(disk.used_ratio) * 100
      : null
    : null;

  if (availablePct == null && diskPct == null && !cpu) {
    return metricsFromHtml(service);
  }

  return [
    buildMetric(
      "Память",
      availablePct != null ? fmtPercent(availablePct) : "—",
      checkByKey(checks, "memory")?.status || "unknown",
      "доступно",
    ),
    buildMetric(
      "Диск",
      diskPct != null ? fmtPercent(diskPct) : "—",
      checkByKey(checks, "disk:root")?.status || "unknown",
      "занято",
    ),
    buildMetric(
      "CPU",
      cpu && Number.isFinite(Number(cpu.cpu_percent))
        ? fmtPercent(cpu.cpu_percent)
        : "—",
      checkByKey(checks, "cpu_load")?.status || "unknown",
      cpu && Number.isFinite(Number(cpu.load1))
        ? `load1 ${fmtNumber(cpu.load1, 2)}`
        : null,
    ),
  ];
}

function metricsFromHtml(service) {
  const summary = summarizeChecks(service.checks);
  return [
    buildMetric(
      "Проверки",
      `${summary.ok}/${summary.total}`,
      summary.critical > 0
        ? "critical"
        : summary.warning > 0
          ? "warning"
          : summary.unknown > 0
            ? "unknown"
            : "ok",
      "в норме",
    ),
    buildMetric(
      "Критичных",
      String(summary.critical),
      summary.critical > 0 ? "critical" : "ok",
      summary.warning ? `отклонений ${summary.warning}` : null,
    ),
    buildMetric(
      "Снимок",
      fmtAge(service.ageSec),
      service.stale ? "unknown" : "ok",
      service.maxAgeSec ? `порог ${fmtAge(service.maxAgeSec)}` : null,
    ),
  ];
}

function radarGroup(key) {
  const value = String(key || "");
  if (value.startsWith("unit:")) return "Службы";
  if (value.startsWith("http:")) return "Данные";
  if (value.startsWith("tls:")) return "TLS";
  if (value.startsWith("listener")) return "Порты";
  if (/Память|Диск|Процессор/.test(value)) return "Ресурсы";
  if (/TLS/.test(value)) return "TLS";
  if (/Порт/.test(value)) return "Порты";
  if (/данные/i.test(value)) return "Данные";
  if (/служба|Nginx|Монитор/.test(value)) return "Службы";
  return "Прочее";
}

function finiteNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}