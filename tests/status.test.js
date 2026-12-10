import test from "node:test";
import assert from "node:assert/strict";

import {
  STATUS_LABELS,
  STATUS_RANK,
  aggregateStatus,
  normalizeStatus,
  statusRank,
  summarizeChecks,
  worstStatus,
} from "../lib/status.js";

test("normalizeStatus приводит известные токены к пяти состояниям", () => {
  const cases = [
    ["ok", "ok"],
    ["OK", "ok"],
    ["active", "ok"],
    ["running", "ok"],
    ["healthy", "ok"],
    ["ready", "ok"],
    ["В норме", "ok"],
    ["warning", "warning"],
    ["degraded", "warning"],
    ["Отклонение", "warning"],
    ["critical", "critical"],
    ["failed", "critical"],
    ["down", "critical"],
    ["Критично", "critical"],
    ["недоступен", "critical"],
    ["unknown", "unknown"],
    ["stale", "unknown"],
    ["нет данных", "unknown"],
    ["offline", "offline"],
    ["timeout", "offline"],
    ["нет связи", "offline"],
  ];

  for (const [raw, expected] of cases) {
    assert.equal(normalizeStatus(raw), expected, `normalizeStatus(${JSON.stringify(raw)})`);
  }
});

test("normalizeStatus не падает на мусоре", () => {
  assert.equal(normalizeStatus(null), "unknown");
  assert.equal(normalizeStatus(undefined), "unknown");
  assert.equal(normalizeStatus(""), "unknown");
  assert.equal(normalizeStatus("  "), "unknown");
  assert.equal(normalizeStatus("что-то новое"), "unknown");
  assert.equal(normalizeStatus(42), "unknown");
});

test("statusRank задаёт приоритет состояний", () => {
  assert.equal(statusRank("ok"), 0);
  assert.equal(statusRank("unknown"), 1);
  assert.equal(statusRank("warning"), 2);
  assert.equal(statusRank("critical"), 3);
  assert.equal(statusRank("offline"), 3);
  assert.equal(statusRank("несуществующее"), STATUS_RANK.unknown);
});

test("worstStatus выбирает худшее состояние", () => {
  assert.equal(worstStatus(), "unknown");
  assert.equal(worstStatus([]), "unknown");
  assert.equal(worstStatus(["ok", "unknown", "warning"]), "warning");
  assert.equal(worstStatus(["ok", "critical", "warning"]), "critical");
  assert.equal(worstStatus(["ok", "warning"], ["unknown"]), "warning");
  assert.equal(worstStatus(["ok", "ok"]), "ok");
});

test("aggregateStatus переводит offline в critical и соблюдает приоритет", () => {
  assert.equal(aggregateStatus([]), "ok");
  assert.equal(aggregateStatus([{ status: "ok" }, { status: "ok" }]), "ok");
  assert.equal(aggregateStatus([{ status: "ok" }, { status: "unknown" }]), "unknown");
  assert.equal(aggregateStatus([{ status: "unknown" }, { status: "warning" }]), "warning");
  assert.equal(aggregateStatus([{ status: "warning" }, { status: "critical" }]), "critical");
  assert.equal(aggregateStatus([{ status: "ok" }, { status: "offline" }]), "critical");
});

test("summarizeChecks считает проверки по состояниям", () => {
  const summary = summarizeChecks([
    { status: "ok" },
    { status: "ok" },
    { status: "warning" },
    { status: "critical" },
    { status: "unknown" },
    { status: "offline" },
  ]);

  assert.deepEqual(summary, {
    ok: 2,
    warning: 1,
    critical: 1,
    unknown: 1,
    offline: 1,
    total: 6,
  });
  assert.deepEqual(summarizeChecks([]), {
    ok: 0,
    warning: 0,
    critical: 0,
    unknown: 0,
    offline: 0,
    total: 0,
  });
});

test("STATUS_LABELS содержит русские подписи для всех состояний", () => {
  assert.deepEqual(Object.keys(STATUS_LABELS).sort(), [
    "critical",
    "offline",
    "ok",
    "unknown",
    "warning",
  ]);
  for (const label of Object.values(STATUS_LABELS)) {
    assert.equal(typeof label, "string");
    assert.ok(label.length > 0);
  }
});
