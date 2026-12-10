import {
  buildMetric,
  checkByKey,
  createService,
  finalizeService,
  makeCheck,
  offlineService,
} from "../service.js";
import { normalizeStatus } from "../status.js";
import { VB2TR_LABELS, groupForKey } from "../labels.js";
import {
  fmtAge,
  fmtBytes,
  fmtDuration,
  fmtNumber,
  fmtPercent,
  jsonSummary,
  prettifyKey,
} from "../format.js";

const URL = "https://api.vb2tr.ru/vb2tr/api/v1/vps-health.php";

export const meta = {
  id: "vb2tr",
  name: "VB2TR",
  subtitle: "api.vb2tr.ru · trV2",
  icon: "pulse",
  order: 10,
  source: "JSON API",
  links: [
    { label: "JSON API", url: URL },
    { label: "Сайт API", url: "https://api.vb2tr.ru/" },
  ],
};

export async function collect(ctx) {
  try {
    const response = await ctx.requestText(URL, {
      timeoutMs: 10_000,
      headers: { accept: "application/json" },
    });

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

    const generatedAt = Number(data.generated_at);
    service.sampledAt = Number.isFinite(generatedAt)
      ? new Date(generatedAt * 1000).toISOString()
      : null;
    service.maxAgeSec = finiteNumber(data.max_age_seconds, 180);
    service.ageSec = finiteNumber(
      data.age_seconds,
      service.sampledAt
        ? Math.max(0, Math.round((ctx.now() - Date.parse(service.sampledAt)) / 1000))
        : null,
    );
    service.stale =
      data.stale === true ||
      (service.ageSec != null && service.ageSec > service.maxAgeSec);

    service.checks = Object.entries(data.checks || {}).map(([key, check]) => {
      const status = normalizeStatus(check?.status);
      return makeCheck({
        key,
        label: VB2TR_LABELS[key] || prettifyKey(key),
        status,
        display: describeValue(key, check?.value, status),
        value: check?.value ?? null,
        group: groupForKey(key),
      });
    });

    service.events = (Array.isArray(data.events) ? data.events : [])
      .slice(0, 30)
      .map((event) => ({
        at: Number.isFinite(Number(event.timestamp))
          ? new Date(Number(event.timestamp) * 1000).toISOString()
          : null,
        check: event.check || null,
        label: VB2TR_LABELS[event.check] || prettifyKey(event.check || "событие"),
        from: event.previous ? normalizeStatus(event.previous) : null,
        to: normalizeStatus(event.status),
      }));

    service.status = normalizeStatus(data.status);
    service.metrics = metrics(service.checks);

    if (service.stale) {
      service.note = `Снимок устарел: возраст ${fmtAge(service.ageSec)} при пороге ${fmtAge(service.maxAgeSec)}.`;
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

    switch (key) {
      case "memory": {
        const total = Number(value.MemTotal);
        const available = Number(value.MemAvailable);
        const swapTotal = Number(value.SwapTotal) || 0;
        const swapFree = Number(value.SwapFree) || 0;
        const swapUsed = Math.max(0, swapTotal - swapFree);
        const availablePct = total > 0 ? (available / total) * 100 : null;
        const parts = [];
        if (availablePct != null) parts.push(`доступно ${fmtPercent(availablePct)}`);
        parts.push(
          swapTotal > 0
            ? `swap ${fmtBytes(swapUsed)} из ${fmtBytes(swapTotal)}`
            : "swap не используется",
        );
        return parts.join(" · ");
      }
      case "disk": {
        const total = Number(value.total_bytes);
        const free = Number(value.free_bytes);
        const inodeTotal = Number(value.inode_total);
        const inodeFree = Number(value.inode_free);
        const usedPct = total > 0 ? (1 - free / total) * 100 : null;
        const inodePct =
          inodeTotal > 0 ? (1 - inodeFree / inodeTotal) * 100 : null;
        return [
          usedPct != null ? `занято ${fmtPercent(usedPct)}` : "—",
          `свободно ${fmtBytes(free)}`,
          `inode ${inodePct != null ? fmtPercent(inodePct) : "—"}`,
        ].join(" · ");
      }
      case "load": {
        const load = Array.isArray(value.load) ? value.load.slice(0, 3) : [];
        return [
          load.length ? load.map((item) => fmtNumber(item, 2)).join(" / ") : "—",
          `${value.vcpu ?? "—"} vCPU`,
          `uptime ${fmtDuration(value.uptime_seconds)}`,
        ].join(" · ");
      }
      case "http:vb2tr":
        return [
          `${fmtNumber(value.seconds, 2)} с`,
          `API ${value.status ?? "—"}`,
          `БД ${value.db ?? "—"}`,
        ].join(" · ");
      case "http:scanner":
        return [
          `${value.live ?? "—"}/${value.total ?? "—"} символов`,
          `${value.groups ?? "—"}/${value.expected_groups ?? "—"} групп`,
          `${fmtNumber(value.seconds, 2)} с`,
        ].join(" · ");
      case "http:history":
        return [
          `${value.symbols ?? "—"} символов`,
          `${fmtNumber(value.seconds, 2)} с`,
        ].join(" · ");
      case "pipeline_watchdog": {
        const codes =
          Array.isArray(value.codes) && value.codes.length
            ? `коды: ${value.codes.join(", ")}`
            : "без кодов";
        return `возраст ${fmtAge(value.age_seconds)} · ${codes}`;
      }
      default:
        return jsonSummary(value);
    }
  } catch {
    return "—";
  }
}

function metrics(checks) {
  const byKey = (key) => checkByKey(checks, key);
  const memory = byKey("memory");
  const disk = byKey("disk");
  const load = byKey("load");

  const total = Number(memory?.value?.MemTotal);
  const available = Number(memory?.value?.MemAvailable);
  const availablePct = total > 0 ? (available / total) * 100 : null;

  const diskTotal = Number(disk?.value?.total_bytes);
  const diskFree = Number(disk?.value?.free_bytes);
  const diskUsedPct = diskTotal > 0 ? (1 - diskFree / diskTotal) * 100 : null;

  const load1 = Number(load?.value?.load?.[0]);
  const vcpu = Number(load?.value?.vcpu);

  return [
    buildMetric(
      "Память",
      availablePct != null ? fmtPercent(availablePct) : "—",
      memory?.status ?? "unknown",
      "доступно",
    ),
    buildMetric(
      "Диск",
      diskUsedPct != null ? fmtPercent(diskUsedPct) : "—",
      disk?.status ?? "unknown",
      "занято",
    ),
    buildMetric(
      "Нагрузка",
      Number.isFinite(load1) ? fmtNumber(load1, 2) : "—",
      load?.status ?? "unknown",
      Number.isFinite(vcpu) ? `${vcpu} vCPU` : null,
    ),
  ];
}

function finiteNumber(value, fallback) {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}
