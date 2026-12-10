import {
  buildMetric,
  createService,
  finalizeService,
  makeCheck,
  offlineService,
} from "../service.js";
import { normalizeStatus, summarizeChecks } from "../status.js";
import { VB2MAP_INTERNAL_LABELS } from "../labels.js";
import {
  fmtAge,
  fmtBytes,
  fmtNumber,
  fmtPercent,
  jsonSummary,
  prettifyKey,
} from "../format.js";

const SITE_URL = "https://map.vb2tr.ru/";
const HEALTH_URL = "https://map.vb2tr.ru/backend-api/v1/health.php";
const TUNNEL_MAX_AGE_SEC = 150;

const GROUPS = {
  disk: "Ресурсы",
  memory: "Ресурсы",
  frontend_https: "HTTP",
  backend_via_proxy: "HTTP",
  host: "Монитор",
  collector: "Монитор",
};

export const meta = {
  id: "vb2map",
  name: "VB2Map",
  subtitle: "map.vb2tr.ru · карта",
  icon: "map",
  order: 40,
  source: "Публичные проверки",
  links: [
    { label: "Сайт", url: SITE_URL },
    { label: "Health API", url: HEALTH_URL },
  ],
};

export async function collect(ctx) {
  const tunnelBase = String(ctx.config?.vb2mapTunnelUrl || "").replace(/\/+$/, "");

  const [siteResult, healthResult, tunnelResult, tunnelEventsResult] =
    await Promise.allSettled([
      ctx.requestText(SITE_URL, {
        timeoutMs: 9_000,
        headers: { accept: "text/html" },
      }),
      ctx.requestText(HEALTH_URL, {
        timeoutMs: 9_000,
        headers: { accept: "application/json" },
      }),
      tunnelBase
        ? ctx.requestText(`${tunnelBase}/v1/health`, {
            timeoutMs: 2_500,
            headers: { accept: "application/json" },
          })
        : Promise.resolve(null),
      tunnelBase
        ? ctx.requestText(`${tunnelBase}/v1/events`, {
            timeoutMs: 2_500,
            headers: { accept: "application/json" },
          })
        : Promise.resolve(null),
    ]);

  const site = siteResult.status === "fulfilled" ? siteResult.value : null;
  const health = healthResult.status === "fulfilled" ? healthResult.value : null;
  const healthJson = health ? ctx.parseJson(health.text) : null;
  const tunnel =
    tunnelResult.status === "fulfilled" && tunnelResult.value
      ? ctx.parseJson(tunnelResult.value.text)
      : null;
  const tunnelEvents =
    tunnelEventsResult.status === "fulfilled" && tunnelEventsResult.value
      ? ctx.parseJson(tunnelEventsResult.value.text)
      : null;

  if (!site && !health && !tunnel) {
    const error =
      siteResult.status === "rejected"
        ? siteResult.reason
        : healthResult.status === "rejected"
          ? healthResult.reason
          : tunnelResult.reason;
    return offlineService(meta, error, {
      checkedAt: new Date(ctx.now()).toISOString(),
    });
  }

  const service = createService({
    ...meta,
    live: true,
    checkedAt: new Date(ctx.now()).toISOString(),
    httpStatus: health?.status ?? null,
    latencyMs: health?.latencyMs ?? null,
    reportedStatus: healthJson?.status || tunnel?.status || null,
  });

  if (Array.isArray(tunnel?.checks) || (tunnel?.checks && typeof tunnel.checks === "object")) {
    service.source = "Внутренний монитор · туннель";
    service.ageSec = finiteNumber(tunnel.age_seconds, null);
    service.maxAgeSec = TUNNEL_MAX_AGE_SEC;
    service.stale = tunnel.stale === true;
    service.sampledAt = Number.isFinite(Number(tunnel.sample_at))
      ? new Date(Number(tunnel.sample_at) * 1000).toISOString()
      : null;

    service.checks = Object.entries(tunnel.checks || {}).map(([key, check]) => {
      const status = normalizeStatus(check?.status);
      return makeCheck({
        key,
        label: VB2MAP_INTERNAL_LABELS[key] || prettifyKey(key),
        status,
        display: describeInternal(key, check, status),
        value: check ?? null,
        group: GROUPS[key] || (key.endsWith(".service") || key.endsWith(".timer") ? "Службы" : "Прочее"),
      });
    });

    service.status = normalizeStatus(tunnel.status);
    if (service.stale) service.status = "unknown";

    service.events = (Array.isArray(tunnelEvents?.events) ? tunnelEvents.events : [])
      .slice(-30)
      .reverse()
      .map((event) => {
        const to = normalizeStatus(event.to);
        return {
          at: normalizeIso(event.at),
          check: event.check || null,
          label:
            VB2MAP_INTERNAL_LABELS[event.check] ||
            prettifyKey(event.check || "событие"),
          from: event.from ? normalizeStatus(event.from) : null,
          to,
          note:
            event.to && to === "unknown" && event.to !== "unknown"
              ? String(event.to)
              : null,
        };
      });

    service.metrics = tunnelMetrics(service, healthJson);
    service.note = service.stale
      ? `Снимок внутреннего монитора устарел (возраст ${fmtAge(
          service.ageSec,
        )}, порог ${fmtAge(TUNNEL_MAX_AGE_SEC)}).`
      : null;
    service.extra = {
      version: healthJson?.version || null,
      tunnel: true,
      publicStatus: healthJson?.status || null,
    };
  } else {
    service.source = tunnelBase
      ? "Публичные проверки · туннель недоступен"
      : "Публичные проверки";

    service.checks = publicChecks(site, health, healthJson, siteResult, healthResult);
    service.status = null;
    service.ageSec = healthJson?.timestamp
      ? Math.max(0, Math.round((ctx.now() - Date.parse(healthJson.timestamp)) / 1000))
      : null;
    service.maxAgeSec = 180;
    service.sampledAt = healthJson?.timestamp
      ? normalizeIso(healthJson.timestamp)
      : null;
    service.stale = service.ageSec != null && service.ageSec > service.maxAgeSec;
    service.metrics = publicMetrics(service, healthJson);
    service.events = [];

    service.note = tunnelBase
      ? "Локальный туннель монитора недоступен — показаны только публичные проверки."
      : "Публичный health.php не содержит проверок диска, памяти и служб. Подключите локальный туннель для подробностей.";
    service.extra = {
      version: healthJson?.version || null,
      tunnel: false,
      publicStatus: healthJson?.status || null,
    };
  }

  return finalizeService(service);
}

function publicChecks(site, health, healthJson, siteResult, healthResult) {
  const checks = [];

  if (site) {
    const hasPage = site.status === 200 && /VB2Map/i.test(site.text);
    checks.push(
      makeCheck({
        key: "frontend_https",
        label: "Сайт по HTTPS",
        status: hasPage ? "ok" : "critical",
        display:
          site.status === 200
            ? hasPage
              ? `HTTP ${site.status} · страница распознана`
              : `HTTP ${site.status} · страница без подписи VB2Map`
            : `HTTP ${site.status}`,
        group: "HTTP",
      }),
    );
  } else {
    checks.push(
      makeCheck({
        key: "frontend_https",
        label: "Сайт по HTTPS",
        status: "critical",
        display: shortError(siteResult),
        group: "HTTP",
      }),
    );
  }

  if (health && healthJson) {
    checks.push(
      makeCheck({
        key: "backend_api",
        label: "Backend API",
        status: normalizeStatus(healthJson.status),
        display: [
          `HTTP ${health.status}`,
          healthJson.version ? `версия ${healthJson.version}` : null,
          Number.isFinite(health.latencyMs) ? fmtNumber(health.latencyMs, 0) + " мс" : null,
        ]
          .filter(Boolean)
          .join(" · "),
        group: "HTTP",
      }),
    );
    checks.push(
      makeCheck({
        key: "database",
        label: "База данных",
        status: String(healthJson.db || "").toLowerCase() === "ok" ? "ok" : "critical",
        display: healthJson.db != null ? `состояние ${healthJson.db}` : "нет данных",
        group: "Службы",
      }),
    );
  } else {
    checks.push(
      makeCheck({
        key: "backend_api",
        label: "Backend API",
        status: "critical",
        display: health ? "ответ не является JSON" : shortError(healthResult),
        group: "HTTP",
      }),
    );
    checks.push(
      makeCheck({
        key: "database",
        label: "База данных",
        status: "unknown",
        display: "нет данных",
        group: "Службы",
      }),
    );
  }

  return checks;
}

function describeInternal(key, check, status) {
  if (!check) return status === "unknown" ? "Нет данных" : "—";
  try {
    if (key === "disk") {
      return [
        check.free_pct != null ? `свободно ${fmtPercent(check.free_pct)}` : null,
        Number.isFinite(Number(check.free_bytes))
          ? `(${fmtBytes(check.free_bytes)})`
          : null,
      ]
        .filter(Boolean)
        .join(" ");
    }
    if (key === "memory") {
      return [
        check.available_pct != null
          ? `доступно ${fmtPercent(check.available_pct)}`
          : null,
        Number.isFinite(Number(check.swap_used_kib))
          ? `swap ${fmtBytes(Number(check.swap_used_kib) * 1024)}`
          : null,
      ]
        .filter(Boolean)
        .join(" · ");
    }
    if (key === "frontend_https" || key === "backend_via_proxy") {
      return check.curl_exit != null
        ? `curl exit ${check.curl_exit}`
        : status === "ok"
          ? "проверка пройдена"
          : "проверка не пройдена";
    }
    if (check.state) return `состояние ${check.state}`;
    if (check.reason) return prettifyKey(check.reason);
    return jsonSummary(check);
  } catch {
    return "—";
  }
}

function tunnelMetrics(service, healthJson) {
  const byKey = (key) => service.checks.find((check) => check.key === key);
  const disk = byKey("disk");
  const memory = byKey("memory");
  const unitChecks = service.checks.filter(
    (check) => check.key.endsWith(".service") || check.key.endsWith(".timer"),
  );
  const unitsOk = unitChecks.filter((check) => check.status === "ok").length;

  return [
    buildMetric(
      "Диск",
      disk?.value?.free_pct != null ? fmtPercent(disk.value.free_pct) : "—",
      disk?.status || "unknown",
      "свободно",
    ),
    buildMetric(
      "RAM",
      memory?.value?.available_pct != null
        ? fmtPercent(memory.value.available_pct)
        : "—",
      memory?.status || "unknown",
      "доступно",
    ),
    buildMetric(
      "Версия",
      healthJson?.version || "—",
      healthJson?.status ? normalizeStatus(healthJson.status) : "unknown",
      unitChecks.length ? `служб ${unitsOk}/${unitChecks.length}` : null,
    ),
  ];
}

function publicMetrics(service, healthJson) {
  const summary = summarizeChecks(service.checks);
  return [
    buildMetric(
      "API",
      healthJson?.status
        ? healthJson.status === "ok"
          ? "В норме"
          : healthJson.status
        : "—",
      healthJson?.status ? normalizeStatus(healthJson.status) : "unknown",
      healthJson?.version ? `версия ${healthJson.version}` : null,
    ),
    buildMetric(
      "БД",
      healthJson?.db != null ? String(healthJson.db) : "—",
      String(healthJson?.db || "").toLowerCase() === "ok" ? "ok" : "unknown",
    ),
    buildMetric(
      "Проверки",
      `${summary.ok}/${summary.total}`,
      summary.critical > 0 ? "critical" : summary.warning > 0 ? "warning" : "ok",
      "в норме",
    ),
  ];
}

function shortError(result) {
  if (!result || result.status !== "rejected") return "—";
  return result.reason?.message || "недоступно";
}

function normalizeIso(value) {
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? new Date(parsed).toISOString() : null;
}

function finiteNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}
