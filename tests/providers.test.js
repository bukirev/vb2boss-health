import test from "node:test";
import assert from "node:assert/strict";

import { collect as collectTr } from "../lib/providers/vb2tr.js";
import { collect as collectLiq } from "../lib/providers/vb2liq.js";
import { collect as collectP2P } from "../lib/providers/peer2per.js";
import { collect as collectRadar } from "../lib/providers/radar.js";
import { collect as collectMap } from "../lib/providers/vb2map.js";
import { collectAll } from "../lib/providers/index.js";
import { parseRadarHtml, statusFromRadarText } from "../lib/radar-html.js";
import { fixture, createCtx, response, failure, NOW } from "./helpers.js";

const TR = "https://api.vb2tr.ru/vb2tr/api/v1/vps-health.php";
const LIQ = "https://map.vb2tr.ru/vps-health/status";
const INC = "https://map.vb2tr.ru/vps-health/incidents";
const P2P = "https://stream.vb2tr.ru/health-data/status.json";
const RADAR_HTML = "https://radar.vb2tr.ru/status";
const RADAR_API = "https://radar.vb2tr.ru/api/v1/vps-health?events_limit=100";
const MAP_SITE = "https://map.vb2tr.ru/";
const MAP_HEALTH = "https://map.vb2tr.ru/backend-api/v1/health.php";

const SITE_HTML = "<html><head><title>VB2Map</title></head><body>VB2Map</body></html>";

function parse(text) {
  return JSON.parse(text);
}

function checkByKey(service, key) {
  return service.checks.find((check) => check.key === key) || null;
}

function metricByLabel(service, label) {
  return service.metrics.find((metric) => metric.label === label) || null;
}

test("vb2tr: живой снимок разбирается в проверки, метрики и события", async () => {
  const service = await collectTr(
    createCtx({ routes: { [TR]: response(fixture("vb2tr.json")) } }),
  );

  assert.equal(service.id, "vb2tr");
  assert.equal(service.status, "ok");
  assert.equal(service.reportedStatus, "ok");
  assert.equal(service.httpStatus, 200);
  assert.equal(service.stale, false);
  assert.equal(service.ageSec, 53);
  assert.equal(service.maxAgeSec, 180);
  assert.equal(service.error, null);
  assert.equal(service.checks.length, 15);
  assert.equal(service.events.length, 8);

  const nginx = checkByKey(service, "unit:nginx");
  assert.equal(nginx.label, "Nginx");
  assert.equal(nginx.group, "Службы");

  const memory = checkByKey(service, "memory");
  assert.equal(memory.group, "Ресурсы");
  assert.match(memory.display, /доступно 31,1%/);
  assert.match(memory.display, /swap/);

  assert.equal(service.metrics.length, 3);
  assert.deepEqual(
    service.metrics.map((metric) => [metric.label, metric.value, metric.tone]),
    [
      ["Память", "31,1%", "ok"],
      ["Диск", "31,3%", "ok"],
      ["Нагрузка", "1,13", "ok"],
    ],
  );

  const firstEvent = service.events[0];
  assert.equal(firstEvent.check, "http:scanner");
  assert.equal(firstEvent.label, "Сканер");
  assert.equal(firstEvent.from, "warning");
  assert.equal(firstEvent.to, "ok");
  assert.equal(firstEvent.at, "2026-12-09T17:45:01.000Z");
});

test("vb2tr: устаревший снимок становится unknown и получает пояснение", async () => {
  const payload = parse(fixture("vb2tr.json"));
  payload.age_seconds = 500;

  const service = await collectTr(createCtx({ routes: { [TR]: response(JSON.stringify(payload)) } }));

  assert.equal(service.stale, true);
  assert.equal(service.status, "unknown");
  assert.match(service.note, /Снимок устарел/);
});

test("vb2tr: HTTP 503 с разбираемым JSON не считается потерей связи", async () => {
  const payload = parse(fixture("vb2tr.json"));
  payload.age_seconds = 10;

  const service = await collectTr(
    createCtx({ routes: { [TR]: response(JSON.stringify(payload), { status: 503 }) } }),
  );

  assert.equal(service.status, "ok");
  assert.equal(service.httpStatus, 503);
  assert.match(service.note, /HTTP 503/);
});

test("vb2tr: не-JSON и сетевой сбой дают offline с кодом ошибки", async () => {
  const broken = await collectTr(
    createCtx({ routes: { [TR]: response("<html>not json</html>", { contentType: "text/html" }) } }),
  );
  assert.equal(broken.status, "offline");
  assert.equal(broken.error.code, "parse");
  assert.equal(broken.checks.length, 0);

  const down = await collectTr(
    createCtx({ routes: { [TR]: () => Promise.reject(failure("connect ECONNREFUSED", "network")) } }),
  );
  assert.equal(down.status, "offline");
  assert.equal(down.error.code, "network");
  assert.match(down.note, /Источник недоступен/);
});

test("vb2liq: снимок и журнал отклонений объединяются", async () => {
  const service = await collectLiq(
    createCtx({
      routes: {
        [LIQ]: response(fixture("vb2liq-status.json")),
        [INC]: response(fixture("vb2liq-incidents.json")),
      },
    }),
  );

  assert.equal(service.status, "ok");
  assert.equal(service.checks.length, 8);
  assert.equal(service.events.length, 2);
  assert.equal(service.note, null);

  const postgres = checkByKey(service, "postgresql.service");
  assert.equal(postgres.label, "PostgreSQL");
  assert.match(postgres.display, /active \/ exited/);

  assert.deepEqual(
    service.metrics.map((metric) => [metric.label, metric.value]),
    [
      ["CPU", "7,6%"],
      ["RAM", "69,3%"],
      ["Диск", "79,3%"],
    ],
  );

  // Журнал отдаётся от старых к новым, в интерфейсе — новые сверху.
  assert.equal(service.events[0].check, "cpu");
  assert.equal(service.events[0].from, "unknown");
  assert.equal(service.events[0].to, "ok");
  assert.equal(service.events[0].at, "2026-12-09T17:44:48.000Z");
});

test("vb2liq: недоступный журнал не ломает основной снимок", async () => {
  const service = await collectLiq(
    createCtx({
      routes: {
        [LIQ]: response(fixture("vb2liq-status.json")),
        [INC]: () => Promise.reject(failure("timeout", "timeout")),
      },
    }),
  );

  assert.equal(service.status, "ok");
  assert.equal(service.events.length, 0);
  assert.match(service.note, /Журнал отклонений не получен/);
});

test("vb2liq: устаревший снимок становится unknown", async () => {
  const payload = parse(fixture("vb2liq-status.json"));
  payload.age_sec = 500;

  const service = await collectLiq(
    createCtx({
      routes: {
        [LIQ]: response(JSON.stringify(payload)),
        [INC]: response(fixture("vb2liq-incidents.json")),
      },
    }),
  );

  assert.equal(service.stale, true);
  assert.equal(service.status, "unknown");
});

test("peer2per: публичный снимок без эфира остаётся ok, поток помечается unknown", async () => {
  const service = await collectP2P(
    createCtx({ routes: { [P2P]: response(fixture("peer2per-public.json")) } }),
  );

  assert.equal(service.status, "ok");
  assert.equal(service.reportedStatus, "ok");
  assert.equal(service.ageSec, 57);
  assert.equal(service.checks.length, 15);
  assert.equal(service.events.length, 12);
  assert.equal(service.extra.stream.mode, "idle_or_no_input");
  assert.equal(service.extra.stream.label, "Эфира нет");
  assert.equal(service.extra.stream.tone, "unknown");

  const streamMetric = metricByLabel(service, "Поток");
  assert.equal(streamMetric.value, "Эфира нет");
  assert.equal(streamMetric.tone, "unknown");

  const checksMetric = metricByLabel(service, "Проверки");
  assert.equal(checksMetric.value, "15/15");
  assert.equal(checksMetric.tone, "ok");

  const hls = checkByKey(service, "hls_delivery");
  assert.equal(hls.label, "Доставка HLS");
  assert.equal(hls.display, "Эфира нет");
});

test("peer2per: устаревший публичный снимок становится unknown", async () => {
  const payload = parse(fixture("peer2per-public.json"));
  payload.sampled_at = "2026-12-09T18:05:00+00:00";

  const service = await collectP2P(
    createCtx({ routes: { [P2P]: response(JSON.stringify(payload)) } }),
  );

  assert.equal(service.stale, true);
  assert.equal(service.status, "unknown");
});

test("peer2per: туннель добавляет величины, даже если публичный снимок недоступен", async () => {
  const tunnelBase = "http://127.0.0.1:9101";
  const ctx = createCtx({
    config: { peer2perTunnelUrl: tunnelBase },
    routes: {
      [P2P]: () => Promise.reject(failure("connect ECONNREFUSED", "network")),
      [`${tunnelBase}/v1/health`]: response(
        JSON.stringify({
          status: "ok",
          sample_age_s: 12,
          stream: { mode: "live", manifest_age_s: 3 },
          checks: {
            memory: { status: "ok", used_pct: 42.5 },
            disk_root: { status: "ok", used_pct: 61.2 },
            load: { status: "ok", load15_per_cpu: 0.4 },
          },
        }),
      ),
      [`${tunnelBase}/v1/health/events`]: response(
        JSON.stringify({
          events: [
            {
              at: "2026-12-09T18:10:00Z",
              check: "hls_delivery",
              from: "ok",
              to: "warning",
              kind: "transition",
            },
          ],
        }),
      ),
    },
  });

  const service = await collectP2P(ctx);

  assert.equal(service.status, "ok");
  assert.equal(service.source, "Публичный JSON + туннель");
  assert.equal(service.ageSec, 12);
  assert.equal(service.extra.stream.mode, "live");
  assert.equal(service.extra.stream.label, "Эфир идёт");
  assert.equal(service.extra.stream.manifestAgeSec, 3);
  assert.equal(service.events.length, 1);
  assert.equal(metricByLabel(service, "RAM").value, "42,5%");
  assert.equal(metricByLabel(service, "Диск").value, "61,2%");
});

test("radar: публичная HTML-страница парсится без токена", async () => {
  const service = await collectRadar(
    createCtx({
      routes: { [RADAR_HTML]: response(fixture("radar-status.html"), { contentType: "text/html" }) },
    }),
  );

  assert.equal(service.status, "critical");
  assert.equal(service.reportedStatus, "Критично");
  assert.equal(service.ageSec, 41);
  assert.equal(service.checks.length, 12);
  assert.equal(service.events.length, 30);
  assert.equal(service.extra.radarAuth, "none");
  assert.match(service.note, /Показана публичная страница/);
  assert.equal(metricByLabel(service, "Проверки").tone, "critical");
});

test("radar: JSON API без токена даёт полные проверки и величины", async () => {
  const ctx = createCtx({
    routes: { [RADAR_API]: response(fixture("radar-api.json")) },
  });

  const service = await collectRadar(ctx);

  assert.equal(service.status, "critical");
  assert.equal(service.source, "JSON API");
  assert.equal(service.extra.radarAuth, "none");
  assert.equal(service.checks.length, 10);
  assert.equal(service.events.length, 2);
  assert.ok(!ctx.calls[0].options.headers?.authorization);

  const nginx = checkByKey(service, "unit:nginx.service");
  assert.equal(nginx.label, "Nginx");
  assert.match(nginx.display, /active/);

  const listener = checkByKey(service, "listener:8090");
  assert.equal(listener.label, "Порт 8090");
  assert.equal(listener.status, "warning");
  assert.match(listener.display, /лишние: 0\.0\.0\.0:8090/);

  assert.deepEqual(
    service.metrics.map((metric) => [metric.label, metric.value]),
    [
      ["Память", "50%"],
      ["Диск", "40%"],
      ["CPU", "12,5%"],
    ],
  );

  assert.equal(service.events[0].label, "DeltaPulse · служба");
  assert.equal(service.events[0].from, "ok");
  assert.equal(service.events[0].to, "critical");
});

test("radar: устаревший JSON-снимок становится unknown с пояснением", async () => {
  const payload = parse(fixture("radar-api.json"));
  payload.age_seconds = 300;

  const service = await collectRadar(
    createCtx({
      routes: { [RADAR_API]: response(JSON.stringify(payload)) },
    }),
  );

  assert.equal(service.stale, true);
  assert.equal(service.status, "unknown");
  assert.match(service.note, /Снимок устарел/);
  assert.match(service.note, /Критично/);
});

test("radar: API вернул 401 без токена приводит к публичной странице", async () => {
  const service = await collectRadar(
    createCtx({
      routes: {
        [RADAR_API]: response("{}", { status: 401 }),
        [RADAR_HTML]: response(fixture("radar-status.html"), { contentType: "text/html" }),
      },
    }),
  );

  assert.equal(service.extra.radarAuth, "none");
  assert.equal(service.checks.length, 12);
  assert.match(service.note, /JSON API недоступен/);
});

test("radar: недоступный API приводит к публичной странице", async () => {
  const service = await collectRadar(
    createCtx({
      routes: {
        [RADAR_API]: () => Promise.reject(failure("timeout", "timeout")),
        [RADAR_HTML]: response(fixture("radar-status.html"), { contentType: "text/html" }),
      },
    }),
  );

  assert.equal(service.extra.radarAuth, "none");
  assert.match(service.note, /JSON API недоступен/);
});

test("radar: полная недоступность даёт offline", async () => {
  const service = await collectRadar(
    createCtx({
      routes: {
        [RADAR_HTML]: () => Promise.reject(failure("connect ECONNREFUSED", "network")),
      },
    }),
  );

  assert.equal(service.status, "offline");
  assert.equal(service.error.code, "network");
});

test("radar-html: устойчивый парсер не падает на пустой разметке", () => {
  assert.deepEqual(parseRadarHtml("<html></html>"), {
    headline: "",
    status: "unknown",
    ageSec: null,
    checks: [],
    events: [],
  });

  assert.equal(statusFromRadarText("Критично"), "critical");
  assert.equal(statusFromRadarText("В норме"), "ok");
  assert.equal(statusFromRadarText("Отклонение"), "warning");
  assert.equal(statusFromRadarText("Нет актуальных данных"), "unknown");
  assert.equal(statusFromRadarText("Нет связи"), "offline");
  assert.equal(statusFromRadarText(""), "unknown");
  assert.equal(statusFromRadarText("посторонний текст"), "unknown");
});

test("radar-html: возраст и события разбираются из публичной страницы", () => {
  const html = `
    <h2>Критично</h2>
    <p>Возраст снимка: 42,5 сек.</p>
    <ul>
      <li><span>Диск</span><strong>В норме</strong></li>
      <li><span>Порт 8090</span><strong>Отклонение</strong></li>
    </ul>
    <ul>
      <li><span>09.12 18:09 UTC · Radar · данные</span><strong>Отклонение</strong></li>
    </ul>`;

  const parsed = parseRadarHtml(html, NOW);
  assert.equal(parsed.headline, "Критично");
  assert.equal(parsed.status, "critical");
  assert.equal(parsed.ageSec, 42.5);
  assert.equal(parsed.checks.length, 2);
  assert.equal(parsed.checks[0].status, "ok");
  assert.equal(parsed.checks[1].status, "warning");
  assert.equal(parsed.events.length, 1);
  assert.equal(parsed.events[0].check, "Radar · данные");
  assert.equal(parsed.events[0].to, "warning");
  assert.equal(parsed.events[0].at, "2026-12-09T18:09:00.000Z");
});

test("vb2map: публичные проверки без туннеля", async () => {
  const service = await collectMap(
    createCtx({
      routes: {
        [MAP_SITE]: response(SITE_HTML, { contentType: "text/html" }),
        [MAP_HEALTH]: response(fixture("vb2map-health.json")),
      },
    }),
  );

  assert.equal(service.status, "ok");
  assert.equal(service.checks.length, 3);
  assert.equal(service.error, null);
  assert.equal(service.extra.tunnel, false);
  assert.equal(service.extra.version, "2.10.34");
  assert.match(service.note, /Публичный health\.php/);

  assert.equal(checkByKey(service, "frontend_https").status, "ok");
  assert.equal(checkByKey(service, "backend_api").status, "ok");
  assert.equal(checkByKey(service, "database").status, "ok");

  assert.deepEqual(
    service.metrics.map((metric) => [metric.label, metric.value, metric.tone]),
    [
      ["API", "В норме", "ok"],
      ["БД", "ok", "ok"],
      ["Проверки", "3/3", "ok"],
    ],
  );
});

test("vb2map: сайт доступен, health.php нет — сервис не падает", async () => {
  const service = await collectMap(
    createCtx({
      routes: {
        [MAP_SITE]: response(SITE_HTML, { contentType: "text/html" }),
        [MAP_HEALTH]: () => Promise.reject(failure("timeout", "timeout")),
      },
    }),
  );

  assert.equal(service.status, "critical");
  assert.equal(service.error, null);
  assert.equal(service.checks.length, 3);
  assert.equal(checkByKey(service, "frontend_https").status, "ok");
  assert.equal(checkByKey(service, "backend_api").status, "critical");
  assert.equal(checkByKey(service, "database").status, "unknown");
});

test("vb2map: здоровье БД не ok делает проверку критичной", async () => {
  const payload = { status: "ok", version: "2.10.34", timestamp: "2026-12-09T18:11:31Z", db: "down" };
  const service = await collectMap(
    createCtx({
      routes: {
        [MAP_SITE]: response(SITE_HTML, { contentType: "text/html" }),
        [MAP_HEALTH]: response(JSON.stringify(payload)),
      },
    }),
  );

  assert.equal(service.status, "critical");
  assert.equal(checkByKey(service, "database").status, "critical");
});

test("vb2map: внутренний туннель даёт ресурсы, службы и события", async () => {
  const tunnelBase = "http://127.0.0.1:9102";
  const service = await collectMap(
    createCtx({
      config: { vb2mapTunnelUrl: tunnelBase },
      routes: {
        [MAP_SITE]: response(SITE_HTML, { contentType: "text/html" }),
        [MAP_HEALTH]: response(fixture("vb2map-health.json")),
        [`${tunnelBase}/v1/health`]: response(
          JSON.stringify({
            status: "warning",
            age_seconds: 42,
            stale: false,
            sample_at: 1796839860,
            checks: {
              disk: { status: "ok", free_pct: 72.5, free_bytes: 64 * 1024 ** 3 },
              memory: { status: "ok", available_pct: 55.1, swap_used_kib: 0 },
              frontend_https: { status: "ok", curl_exit: 0 },
              "nginx.service": { status: "ok", state: "active" },
            },
          }),
        ),
        [`${tunnelBase}/v1/events`]: response(
          JSON.stringify({
            events: [
              {
                at: "2026-12-09T18:10:00Z",
                check: "memory",
                from: "ok",
                to: "warning",
              },
            ],
          }),
        ),
      },
    }),
  );

  assert.equal(service.status, "warning");
  assert.equal(service.source, "Внутренний монитор · туннель");
  assert.equal(service.checks.length, 4);
  assert.equal(service.extra.tunnel, true);
  assert.equal(service.extra.version, "2.10.34");
  assert.equal(checkByKey(service, "disk").group, "Ресурсы");
  assert.equal(checkByKey(service, "nginx.service").group, "Службы");
  assert.equal(service.events.length, 1);
  assert.equal(service.events[0].label, "Память");
  assert.equal(metricByLabel(service, "Диск").value, "72,5%");
  assert.equal(metricByLabel(service, "Версия").value, "2.10.34");
  assert.match(metricByLabel(service, "Версия").sub, /служб 1\/1/);
});

test("vb2map: устаревший туннель становится unknown", async () => {
  const tunnelBase = "http://127.0.0.1:9103";
  const service = await collectMap(
    createCtx({
      config: { vb2mapTunnelUrl: tunnelBase },
      routes: {
        [MAP_SITE]: response(SITE_HTML, { contentType: "text/html" }),
        [MAP_HEALTH]: response(fixture("vb2map-health.json")),
        [`${tunnelBase}/v1/health`]: response(
          JSON.stringify({
            status: "ok",
            age_seconds: 600,
            stale: true,
            checks: { disk: { status: "ok", free_pct: 50 } },
          }),
        ),
        [`${tunnelBase}/v1/events`]: response(JSON.stringify({ events: [] })),
      },
    }),
  );

  assert.equal(service.stale, true);
  assert.equal(service.status, "unknown");
  assert.match(service.note, /устарел/);
});

test("vb2map: полная недоступность даёт offline", async () => {
  const service = await collectMap(
    createCtx({
      routes: {
        [MAP_SITE]: () => Promise.reject(failure("connect ECONNREFUSED", "network")),
        [MAP_HEALTH]: () => Promise.reject(failure("connect ECONNREFUSED", "network")),
      },
    }),
  );

  assert.equal(service.status, "offline");
  assert.equal(service.error.code, "network");
});

test("collectAll: сбой одного провайдера не мешает остальным", async () => {
  const services = await collectAll(createCtx({}));
  assert.equal(services.length, 5);
  assert.deepEqual(
    services.map((service) => service.id),
    ["vb2tr", "radar", "vb2liq", "vb2map", "peer2per"],
  );
  for (const service of services) {
    assert.equal(service.status, "offline");
    assert.equal(service.error.code, "network");
  }
});
