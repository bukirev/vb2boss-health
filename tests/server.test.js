import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";

import {
  PUBLIC_DIR,
  ROOT,
  createHealthServer,
  resolveStaticPath,
} from "../server.js";
import { createService, finalizeService } from "../lib/service.js";

const SILENT = { info() {}, warn() {}, error() {} };

function fakeServices() {
  return [
    finalizeService(
      createService({
        id: "alpha",
        name: "Alpha",
        subtitle: "alpha.test",
        order: 10,
        status: "ok",
        checks: [{ key: "a", label: "A", status: "ok", display: "ok" }],
      }),
    ),
    finalizeService(
      createService({
        id: "beta",
        name: "Beta",
        subtitle: "beta.test",
        order: 20,
        status: "warning",
        checks: [{ key: "b", label: "B", status: "warning", display: "warn" }],
      }),
    ),
  ];
}

async function startApp(options = {}) {
  const collect = options.collect || (async () => fakeServices());
  const app = createHealthServer({
    config: {
      port: 0,
      cacheSeconds: 60,
      requestTimeoutMs: 5_000,
      radarToken: "",
      radarTokenSource: null,
      vb2mapTunnelUrl: "",
      peer2perTunnelUrl: "",
      warnings: [],
      ...options.config,
    },
    rootDir: PUBLIC_DIR,
    logger: SILENT,
    collect,
    now: options.now,
    validateToken: options.validateToken,
  });

  await new Promise((resolve, reject) => {
    app.server.once("error", reject);
    app.server.listen(0, "127.0.0.1", resolve);
  });

  const port = app.server.address().port;
  return {
    app,
    port,
    close: () => new Promise((resolve) => app.server.close(resolve)),
  };
}

function request(port, { method = "GET", path: urlPath = "/", headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, method, path: urlPath, headers },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            json = null;
          }
          resolve({ status: res.statusCode, headers: res.headers, text, json });
        });
      },
    );
    req.on("error", reject);
    if (body != null) req.write(typeof body === "string" ? body : JSON.stringify(body));
    req.end();
  });
}

function jsonHeaders() {
  return { "content-type": "application/json" };
}

test("resolveStaticPath отдаёт файлы внутри public и блокирует обход", () => {
  assert.equal(resolveStaticPath(PUBLIC_DIR, "/"), path.join(PUBLIC_DIR, "index.html"));
  assert.equal(
    resolveStaticPath(PUBLIC_DIR, "/js/app.js"),
    path.join(PUBLIC_DIR, "js", "app.js"),
  );
  assert.equal(resolveStaticPath(PUBLIC_DIR, "/js/./app.js"), path.join(PUBLIC_DIR, "js", "app.js"));

  for (const bad of ["/%00", "/js\\app.js", "/.hidden", "/%E0%A4%A"]) {
    assert.equal(resolveStaticPath(PUBLIC_DIR, bad), null, `должен быть отклонён: ${bad}`);
  }

  // Обход каталога не должен выводить за пределы public: безопаснее вернуть
  // путь внутри каталога (файла там нет) либо null, но никогда — наружу.
  const rootPrefix = `${path.resolve(PUBLIC_DIR)}${path.sep}`.toLowerCase();
  for (const hostile of [
    "/../server.js",
    "/%2e%2e/server.js",
    "/..%2fserver.js",
    "/js/..%2f..%2fserver.js",
    "/js/../server.js",
    "/../../../../Windows/win.ini",
    "/%2e%2e/%2e%2e/package.json",
  ]) {
    const resolved = resolveStaticPath(PUBLIC_DIR, hostile);
    if (resolved == null) continue;
    assert.ok(
      resolved.toLowerCase().startsWith(rootPrefix),
      `путь вышел за пределы public: ${hostile} -> ${resolved}`,
    );
  }
});

test("статика отдаётся с CSP и корректным типом", async () => {
  const app = await startApp();
  try {
    const index = await request(app.port, { path: "/" });
    assert.equal(index.status, 200);
    assert.match(index.headers["content-type"], /^text\/html/);
    assert.match(index.headers["content-security-policy"], /script-src 'self'/);
    assert.match(index.headers["content-security-policy"], /style-src 'self'/);
    assert.equal(index.headers["x-content-type-options"], "nosniff");
    assert.equal(index.headers["x-frame-options"], "DENY");
    assert.match(index.text, /VB2BOSS Health/);

    const js = await request(app.port, { path: "/js/app.js" });
    assert.equal(js.status, 200);
    assert.match(js.headers["content-type"], /^text\/javascript/);
    assert.match(js.headers["cache-control"], /no-cache/);

    const sw = await request(app.port, { path: "/sw.js" });
    assert.equal(sw.status, 200);
    assert.equal(sw.headers["service-worker-allowed"], "/");

    const missing = await request(app.port, { path: "/no-such-file.js" });
    assert.equal(missing.status, 404);
    assert.equal(missing.json.error, "not_found");

    const traversal = await request(app.port, { path: "/%2e%2e/server.js" });
    assert.equal(traversal.status, 404);
  } finally {
    await app.close();
  }
});

test("/api/summary кэшируется, а refresh=1 запускает новый сбор", async () => {
  let calls = 0;
  const app = await startApp({
    collect: async () => {
      calls += 1;
      return fakeServices();
    },
  });

  try {
    const first = await request(app.port, { path: "/api/summary" });
    assert.equal(first.status, 200);
    assert.equal(first.headers["cache-control"], "no-store");
    assert.equal(first.json.app, "vb2boss-health");
    assert.equal(first.json.services.length, 2);
    assert.equal(first.json.overall.status, "warning");
    assert.equal(first.json.cached, false);
    assert.ok(Number.isFinite(Date.parse(first.json.serverTime)));
    assert.equal(calls, 1);

    const second = await request(app.port, { path: "/api/summary" });
    assert.equal(second.json.cached, true);
    assert.ok(second.json.cacheAgeMs >= 0);
    assert.equal(calls, 1);

    const forced = await request(app.port, { path: "/api/summary?refresh=1" });
    assert.equal(forced.json.cached, false);
    assert.equal(calls, 2);

    const head = await request(app.port, { method: "HEAD", path: "/api/summary" });
    assert.equal(head.status, 200);
    assert.equal(head.text, "");
  } finally {
    await app.close();
  }
});

test("/api/config описывает настройки без секретов", async () => {
  const app = await startApp({
    config: { cacheSeconds: 8 },
  });

  try {
    const response = await request(app.port, { path: "/api/config" });
    assert.equal(response.status, 200);
    assert.deepEqual(response.json.tunnels, { vb2map: false, peer2per: false });
    assert.equal(response.json.cacheSeconds, 8);
    assert.equal(response.json.poll.defaultSec, 30);
    assert.equal(response.json.poll.minSec, 15);
    assert.equal(response.json.poll.maxSec, 300);
  } finally {
    await app.close();
  }
});

test("POST /api/refresh требует POST и JSON", async () => {
  const app = await startApp();
  try {
    const wrongMethod = await request(app.port, { path: "/api/refresh" });
    assert.equal(wrongMethod.status, 405);
    assert.equal(wrongMethod.json.error, "method_not_allowed");

    const noType = await request(app.port, {
      method: "POST",
      path: "/api/refresh",
      body: "{}",
    });
    assert.equal(noType.status, 415);
    assert.equal(noType.json.error, "unsupported_media_type");

    const ok = await request(app.port, {
      method: "POST",
      path: "/api/refresh",
      headers: jsonHeaders(),
      body: {},
    });
    assert.equal(ok.status, 200);
    assert.equal(ok.json.app, "vb2boss-health");
    assert.equal(ok.json.cached, false);
  } finally {
    await app.close();
  }
});

test("сервер принимает только localhost и тот же origin", async () => {
  const app = await startApp();
  try {
    const badHost = await request(app.port, {
      path: "/api/config",
      headers: { host: "evil.example" },
    });
    assert.equal(badHost.status, 403);
    assert.equal(badHost.json.error, "forbidden_host");

    const badOrigin = await request(app.port, {
      path: "/api/config",
      headers: { origin: "http://evil.example" },
    });
    assert.equal(badOrigin.status, 403);
    assert.equal(badOrigin.json.error, "forbidden_origin");

    const goodOrigin = await request(app.port, {
      path: "/api/config",
      headers: { origin: `http://127.0.0.1:${app.port}` },
    });
    assert.equal(goodOrigin.status, 200);
  } finally {
    await app.close();
  }
});

test("неизвестный API и сбой сбора обрабатываются предсказуемо", async () => {
  const app = await startApp({
    collect: async () => {
      throw new Error("внутренняя поломка");
    },
  });

  try {
    const unknown = await request(app.port, { path: "/api/nope" });
    assert.equal(unknown.status, 404);
    assert.equal(unknown.json.error, "not_found");

    const failed = await request(app.port, { path: "/api/summary" });
    assert.equal(failed.status, 500);
    assert.equal(failed.json.error, "internal");
    assert.equal(failed.json.message, "Внутренняя ошибка локального сервера");
  } finally {
    await app.close();
  }
});

test("корень проекта доступен для импорта", () => {
  assert.equal(typeof ROOT, "string");
  assert.ok(ROOT.length > 0);
});
