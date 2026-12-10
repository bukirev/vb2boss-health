import test from "node:test";
import assert from "node:assert/strict";

import { buildSummary, toPublicService } from "../lib/summary.js";
import { createService, finalizeService } from "../lib/service.js";

function service(overrides = {}) {
  return finalizeService(
    createService({
      id: "svc",
      name: "Сервис",
      subtitle: "sub",
      icon: "pulse",
      order: 10,
      status: "ok",
      ...overrides,
    }),
  );
}

test("buildSummary сортирует сервисы по order и считает состояния", () => {
  const summary = buildSummary(
    [
      service({ id: "third", name: "Третий", order: 30, status: "warning" }),
      service({ id: "first", name: "Первый", order: 10, status: "ok" }),
      service({ id: "second", name: "Второй", order: 20, status: "ok" }),
    ],
    { durationMs: 123, settings: { cacheSeconds: 8 } },
  );

  assert.equal(summary.app, "vb2boss-health");
  assert.equal(summary.durationMs, 123);
  assert.deepEqual(summary.settings, { cacheSeconds: 8 });
  assert.deepEqual(
    summary.services.map((item) => item.id),
    ["first", "second", "third"],
  );
  assert.deepEqual(summary.overall.counts, {
    ok: 2,
    warning: 1,
    critical: 0,
    unknown: 0,
    offline: 0,
    total: 3,
  });
  assert.equal(summary.overall.status, "warning");
  assert.equal(summary.overall.label, "Есть отклонения");
  assert.equal(summary.overall.total, 3);
  assert.ok(Number.isFinite(Date.parse(summary.generatedAt)));
});

test("buildSummary: offline считается критической ситуацией", () => {
  const summary = buildSummary([
    service({ id: "a", order: 10, status: "ok" }),
    service({
      id: "b",
      order: 20,
      status: "offline",
      error: { code: "network", message: "нет связи" },
    }),
  ]);

  assert.equal(summary.overall.status, "critical");
  assert.equal(summary.overall.label, "Критическая ситуация");
  assert.equal(summary.overall.counts.offline, 1);

  const offline = summary.services.find((item) => item.id === "b");
  assert.equal(offline.status, "offline");
  assert.deepEqual(offline.error, { code: "network", message: "нет связи" });
});

test("buildSummary: unknown попадает в счётчики и общий статус только без худших", () => {
  const unknownOnly = buildSummary([
    service({ id: "a", status: "unknown" }),
    service({ id: "b", status: "ok" }),
  ]);
  assert.equal(unknownOnly.overall.status, "unknown");
  assert.equal(unknownOnly.overall.label, "Недостаточно данных");

  const withWarning = buildSummary([
    service({ id: "a", status: "unknown" }),
    service({ id: "b", status: "warning" }),
  ]);
  assert.equal(withWarning.overall.status, "warning");
});

test("toPublicService нормализует поля и не раскрывает внутренние данные", () => {
  const internal = service({
    id: "vb2tr",
    name: "VB2TR",
    order: 10,
    status: "ok",
    source: "JSON API",
    live: true,
    reportedStatus: "OK",
    ageSec: "53.4",
    maxAgeSec: "180",
    latencyMs: "12.6",
    httpStatus: "200",
    checks: [
      { key: "memory", label: "Память", status: "ok", display: "доступно 31,1%" },
    ],
    metrics: [{ label: "Память", value: "31,1%", tone: "ok", sub: "доступно" }],
    events: [],
    links: [{ label: "API", url: "https://example.test/" }],
    raw: { secret: "не должно попасть в ответ" },
    internal: { secret: true },
  });

  const publicService = toPublicService(internal);

  assert.equal(publicService.reportedStatus, "ok");
  assert.equal(publicService.ageSec, 53.4);
  assert.equal(publicService.maxAgeSec, 180);
  assert.equal(publicService.latencyMs, 12.6);
  assert.equal(publicService.httpStatus, 200);
  assert.equal(publicService.checks[0].group, "Прочее");
  assert.deepEqual(publicService.links, [{ label: "API", url: "https://example.test/" }]);

  assert.equal("raw" in publicService, false);
  assert.equal("internal" in publicService, false);

  const keys = Object.keys(publicService).sort();
  assert.deepEqual(keys, [
    "ageSec",
    "checkedAt",
    "checks",
    "error",
    "events",
    "extra",
    "httpStatus",
    "icon",
    "id",
    "latencyMs",
    "links",
    "live",
    "maxAgeSec",
    "metrics",
    "name",
    "note",
    "order",
    "reportedStatus",
    "sampledAt",
    "source",
    "stale",
    "status",
    "subtitle",
    "summary",
  ]);
});

test("toPublicService не падает на отсутствующих полях", () => {
  const publicService = toPublicService({
    id: "x",
    name: "X",
    status: null,
    checks: null,
    metrics: null,
    events: null,
    links: null,
  });

  assert.equal(publicService.status, "unknown");
  assert.equal(publicService.reportedStatus, null);
  assert.equal(publicService.ageSec, null);
  assert.equal(publicService.maxAgeSec, null);
  assert.deepEqual(publicService.checks, []);
  assert.deepEqual(publicService.metrics, []);
  assert.deepEqual(publicService.events, []);
  assert.deepEqual(publicService.links, []);
  assert.equal(publicService.note, null);
  assert.equal(publicService.error, null);
});
