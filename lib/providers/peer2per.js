import {
  buildMetric,
  createService,
  finalizeService,
  makeCheck,
  offlineService,
} from "../service.js";
import { normalizeStatus, summarizeChecks } from "../status.js";
import { PEER2PER_LABELS, STREAM_MODES } from "../labels.js";
import {
  fmtAge,
  fmtBytes,
  fmtNumber,
  fmtPercent,
  jsonSummary,
  prettifyKey,
} from "../format.js";

const PUBLIC_URL = "https://stream.vb2tr.ru/health-data/status.json";
const HEALTH_PAGE = "https://stream.vb2tr.ru/health.html";
const MAX_AGE_SEC = 100;

const PUBLIC_CHECKS = [
  "memory",
  "load",
  "disk_root",
  "disk_hls",
  "nginx",
  "rtmp-to-hls",
  "webtorrent-tracker",
  "stream-admin-api",
  "stream-telemetry",
  "certbot.timer",
  "nginx_https",
  "tracker_http",
  "admin_http",
  "telemetry_http",
  "hls_delivery",
];

const GROUPS = {
  memory: "Ресурсы",
  load: "Ресурсы",
  disk_root: "Ресурсы",
  disk_hls: "Ресурсы",
  nginx: "Службы",
  "rtmp-to-hls": "Службы",
  "webtorrent-tracker": "Службы",
  "stream-admin-api": "Службы",
  "stream-telemetry": "Службы",
  "certbot.timer": "Службы",
  nginx_https: "HTTP",
  tracker_http: "HTTP",
  admin_http: "HTTP",
  telemetry_http: "HTTP",
  hls_delivery: "Поток",
};

export const meta = {
  id: "peer2per",
  name: "peer2per",
  subtitle: "stream.vb2tr.ru · эфир и HLS",
  icon: "broadcast",
  order: 50,
  source: "Публичный JSON",
  links: [
    { label: "Публичный снимок", url: PUBLIC_URL },
    { label: "Страница здоровья", url: HEALTH_PAGE },
  ],
};

export async function collect(ctx) {
  const tunnelBase = String(ctx.config?.peer2perTunnelUrl || "").replace(/\/+$/, "");

  const [publicResult, tunnelResult, tunnelEventsResult] = await Promise.allSettled([
    ctx.requestText(PUBLIC_URL, {
      timeoutMs: 8_000,
      headers: { accept: "application/json" },
    }),
    tunnelBase
      ? ctx.requestText(`${tunnelBase}/v1/health`, {
          timeoutMs: 2_500,
          headers: { accept: "application/json" },
        })
      : Promise.resolve(null),
    tunnelBase
      ? ctx.requestText(`${tunnelBase}/v1/health/events`, {
          timeoutMs: 2_500,
          headers: { accept: "application/json" },
        })
      : Promise.resolve(null),
  ]);

  const publicData =
    publicResult.status === "fulfilled"
      ? ctx.parseJson(publicResult.value.text)
      : null;
  const tunnelData =
    tunnelResult.status === "fulfilled" && tunnelResult.value
      ? ctx.parseJson(tunnelResult.value.text)
      : null;

  if (!publicData && !tunnelData) {
    const error =
      publicResult.status === "rejected"
        ? publicResult.reason
        : Object.assign(new Error("Публичный снимок не разобран"), { code: "parse" });
    return offlineService(meta, error, {
      checkedAt: new Date(ctx.now()).toISOString(),
    });
  }

  const sourceData = publicData || tunnelData;
  const response =
    publicResult.status === "fulfilled" ? publicResult.value : tunnelResult.value;
  const usedTunnel = Boolean(tunnelData);
  const tunnelChecks = tunnelData?.checks || {};

  const service = createService({
    ...meta,
    source: usedTunnel ? "Публичный JSON + туннель" : "Публичный JSON",
    live: true,
    checkedAt: new Date(ctx.now()).toISOString(),
    latencyMs: response?.latencyMs ?? null,
    httpStatus: response?.status ?? null,
    reportedStatus: sourceData.status || null,
  });

  const sampled = Date.parse(sourceData.sampled_at);
  service.sampledAt = Number.isFinite(sampled) ? new Date(sampled).toISOString() : null;
  service.maxAgeSec = MAX_AGE_SEC;
  service.ageSec = Number.isFinite(sampled)
    ? Math.max(0, Math.round((ctx.now() - sampled) / 1000))
    : finiteNumber(tunnelData?.sample_age_s, null);
  service.stale =
    (service.ageSec != null && service.ageSec > MAX_AGE_SEC) ||
    (!publicData && tunnelData?.status === "unknown");

  const streamMode =
    (typeof sourceData.stream === "string" && sourceData.stream) ||
    tunnelData?.stream?.mode ||
    "unknown";
  const streamInfo = STREAM_MODES[streamMode] || STREAM_MODES.unknown;

  service.checks = PUBLIC_CHECKS.map((key) => {
    const publicStatus =
      typeof sourceData.checks?.[key] === "string"
        ? sourceData.checks[key]
        : sourceData.checks?.[key]?.status;
    const tunnelCheck = tunnelChecks[key] || {};
    const status = normalizeStatus(publicStatus || tunnelCheck.status || "unknown");
    return makeCheck({
      key,
      label: PEER2PER_LABELS[key] || prettifyKey(key),
      status,
      display: describeCheck(key, tunnelCheck, streamMode),
      group: GROUPS[key] || "Прочее",
    });
  });

  // Внутренний монитор знает причины и величины; добавляем их в события.
  const tunnelEvents =
    tunnelEventsResult.status === "fulfilled" && tunnelEventsResult.value
      ? ctx.parseJson(tunnelEventsResult.value.text)
      : null;
  const eventSource = Array.isArray(tunnelEvents?.events)
    ? tunnelEvents.events
    : Array.isArray(sourceData.events)
      ? sourceData.events
      : [];

  service.events = eventSource.slice(0, 30).map((event) => {
    const from = event.from ? normalizeStatus(event.from) : null;
    const to = normalizeStatus(event.to);
    const kind = event.kind || event.reason || "";
    let note = null;
    if (kind === "restart" || event.restart_detected) note = "перезапуск";
    else if (kind === "program_ended_or_missing") note = "эфир завершён";
    else if (kind && !["transition", "http_ok", "memory_pressure", "load_per_cpu", "disk_pressure"].includes(kind)) {
      note = prettifyKey(kind);
    }
    return {
      at: normalizeIso(event.at),
      check: event.check || null,
      label: PEER2PER_LABELS[event.check] || prettifyKey(event.check || "событие"),
      from,
      to,
      note,
    };
  });

  service.status = normalizeStatus(sourceData.status);
  if (service.stale) service.status = "unknown";

  service.metrics = metrics(service, streamInfo, tunnelChecks);

  if (tunnelBase && !usedTunnel) {
    service.note =
      "Локальный туннель монитора недоступен — показан публичный снимок без причин и величин.";
  } else if (sourceData.status === "unknown") {
    service.note = "Монитор сообщает «нет данных»: снимок устарел или ещё не готов.";
  } else if (streamMode === "stale") {
    service.note = "Манифест HLS устарел: эфир числится в состоянии stale.";
  }

  service.extra = {
    stream: {
      mode: streamMode,
      label: streamInfo.label,
      tone: normalizeStatus(streamInfo.tone),
      manifestAgeSec: finiteNumber(tunnelData?.stream?.manifest_age_s, null),
    },
  };

  return finalizeService(service);
}

function describeCheck(key, check, streamMode) {
  if (!check || !check.status) {
    if (key === "hls_delivery") {
      return STREAM_MODES[streamMode]?.label || "Поток неизвестен";
    }
    return "—";
  }

  try {
    if (key === "memory") {
      return [
        check.used_pct != null ? `использовано ${fmtPercent(check.used_pct)}` : null,
        check.available_mb != null ? `свободно ${fmtBytes(check.available_mb * 1024 * 1024)}` : null,
        check.swap_used_mb != null ? `swap ${fmtBytes(check.swap_used_mb * 1024 * 1024)}` : null,
      ]
        .filter(Boolean)
        .join(" · ");
    }
    if (key === "load") {
      return check.load15_per_cpu != null
        ? `load15 на vCPU ${fmtNumber(check.load15_per_cpu, 2)}`
        : "—";
    }
    if (key === "disk_root" || key === "disk_hls") {
      return [
        check.used_pct != null ? `занято ${fmtPercent(check.used_pct)}` : null,
        check.inode_used_pct != null ? `inode ${fmtPercent(check.inode_used_pct)}` : null,
        check.free_mb != null ? `свободно ${fmtBytes(check.free_mb * 1024 * 1024)}` : null,
      ]
        .filter(Boolean)
        .join(" · ");
    }
    if (key === "hls_delivery") {
      return [
        STREAM_MODES[streamMode]?.label || "Поток неизвестен",
        check.reason && check.reason !== "http_ok" ? prettifyKey(check.reason) : null,
      ]
        .filter(Boolean)
        .join(" · ");
    }
    if (check.code != null || check.tls_days_left != null) {
      return [
        check.code != null ? `HTTP ${check.code}` : null,
        check.tls_days_left != null ? `TLS ещё ${fmtNumber(check.tls_days_left, 1)} дн` : null,
      ]
        .filter(Boolean)
        .join(" · ");
    }
    if (check.reason) {
      const parts = [String(check.reason)];
      if (check.load_state) parts.push(`load ${check.load_state}`);
      if (check.restarts != null) parts.push(`перезапусков ${check.restarts}`);
      return parts.join(" · ");
    }
    return jsonSummary(check);
  } catch {
    return "—";
  }
}

function metrics(service, streamInfo, tunnelChecks) {
  const memory = tunnelChecks.memory || {};
  const disk = tunnelChecks.disk_root || {};
  const load = tunnelChecks.load || {};
  const summary = summarizeChecks(service.checks);

  if (memory.used_pct != null) {
    return [
      buildMetric(
        "RAM",
        fmtPercent(memory.used_pct),
        memory.status || "unknown",
        "использовано",
      ),
      buildMetric(
        "Диск",
        disk.used_pct != null ? fmtPercent(disk.used_pct) : "—",
        disk.status || "unknown",
        "занято",
      ),
      buildMetric(
        "Поток",
        streamInfo.label,
        streamInfo.tone,
        load.load15_per_cpu != null
          ? `load15 ${fmtNumber(load.load15_per_cpu, 2)}`
          : null,
      ),
    ];
  }

  return [
    buildMetric("Поток", streamInfo.label, streamInfo.tone),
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
      "Снимок",
      fmtAge(service.ageSec),
      service.stale ? "unknown" : "ok",
      service.maxAgeSec ? `порог ${fmtAge(service.maxAgeSec)}` : null,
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
