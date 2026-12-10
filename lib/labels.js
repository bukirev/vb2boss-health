/**
 * Человеческие подписи проверок для каждого контура.
 * Ключи совпадают с JSON-контрактами источников.
 */

export const VB2TR_LABELS = Object.freeze({
  memory: "Память и swap",
  disk: "Диск и inode",
  load: "Нагрузка",
  "unit:nginx": "Nginx",
  "unit:php8.4-fpm": "PHP-FPM 8.4",
  "unit:mysql": "MySQL",
  "unit:cron": "Cron",
  "unit:density-radar@scanner": "Density Radar · scanner",
  "unit:density-radar@history": "Density Radar · history",
  "unit:density-radar-analysis.timer": "Density Radar · анализ",
  "unit:density-radar-health.timer": "Density Radar · health",
  "http:vb2tr": "HTTP VB2TR",
  "http:scanner": "Сканер",
  "http:history": "История",
  pipeline_watchdog: "Pipeline watchdog",
});

export const VB2LIQ_LABELS = Object.freeze({
  cpu: "Процессор",
  memory: "Память",
  disk: "Диск",
  inodes: "Inode",
  "trading_bot.service": "Торговый бот",
  "postgresql.service": "PostgreSQL",
  "nginx.service": "Nginx",
  postgres_readiness: "PostgreSQL готов",
});

export const PEER2PER_LABELS = Object.freeze({
  memory: "Память",
  load: "Нагрузка",
  disk_root: "Корневой диск",
  disk_hls: "Диск HLS",
  nginx: "Nginx",
  "rtmp-to-hls": "Конвертер RTMP → HLS",
  "webtorrent-tracker": "P2P-трекер",
  "stream-admin-api": "Админ-API",
  "stream-telemetry": "Телеметрия",
  "certbot.timer": "Продление TLS",
  nginx_https: "HTTPS / TLS",
  tracker_http: "HTTP трекера",
  admin_http: "HTTP админки",
  telemetry_http: "HTTP телеметрии",
  hls_delivery: "Доставка HLS",
  host_collection: "Сбор ресурсов",
  systemd_collection: "Сбор systemd",
  history_storage: "Журнал монитора",
});

export const RADAR_LABELS = Object.freeze({
  memory: "Оперативная память и swap",
  "disk:root": "Диск",
  cpu_load: "Процессор",
  "unit:nginx.service": "Nginx",
  "unit:vb2marketradar.service": "Radar · служба",
  "unit:vb2deltapulse.service": "DeltaPulse · служба",
  "http:vb2marketradar": "Radar · данные",
  "http:vb2deltapulse": "DeltaPulse · данные",
  "tls:radar.vb2tr.ru": "TLS · Radar",
  "tls:dp.vb2tr.ru": "TLS · DeltaPulse",
  "unit:vb2-host-health.timer": "Монитор · таймер",
  "unit:vb2-host-health-api.service": "Монитор · API",
  "listener:8090": "Порт 8090",
  "listener:8091": "Порт 8091",
  "listener:8088": "Порт 8088",
  listeners: "Порты прослушивания",
});

export const VB2MAP_INTERNAL_LABELS = Object.freeze({
  disk: "Диск",
  memory: "Память",
  "nginx.service": "Nginx",
  "ssh.service": "SSH",
  "systemd-resolved.service": "systemd-resolved",
  "php8.3-fpm.service": "PHP-FPM 8.3",
  "postgresql@16-main.service": "PostgreSQL 16",
  "trading_bot.service": "Торговый бот",
  "userbot.service": "Userbot",
  "cron.service": "Cron",
  "certbot.timer": "Продление TLS",
  frontend_https: "Сайт по HTTPS",
  backend_via_proxy: "Backend через прокси",
  host: "Хост",
  collector: "Сборщик",
});

export function labelFor(map, key) {
  return map[key] || null;
}

/**
 * Группировка проверок для раскрывающегося списка в карточке.
 * Неизвестные ключи попадают в «Прочее», чтобы ничего не терялось.
 */
export function groupForKey(key) {
  const value = String(key || "");
  if (value.startsWith("unit:") || value.endsWith(".service") || value.endsWith(".timer")) {
    return "Службы";
  }
  if (value.startsWith("http:") || value.endsWith("_http")) return "HTTP";
  if (value.startsWith("tls:") || value === "nginx_https") return "TLS";
  if (value.startsWith("listener")) return "Порты";
  if (
    ["memory", "disk", "disk:root", "disk_root", "disk_hls", "cpu", "load", "cpu_load", "inodes"].includes(
      value,
    )
  ) {
    return "Ресурсы";
  }
  if (["hls_delivery", "stream"].includes(value)) return "Поток";
  if (["host_collection", "systemd_collection", "history_storage", "pipeline_watchdog"].includes(value)) {
    return "Монитор";
  }
  return "Прочее";
}

export const STREAM_MODES = Object.freeze({
  live: { label: "Эфир идёт", tone: "ok" },
  idle_or_no_input: { label: "Эфира нет", tone: "unknown" },
  stale: { label: "Поток устарел", tone: "warning" },
  unknown: { label: "Поток неизвестен", tone: "unknown" },
});
