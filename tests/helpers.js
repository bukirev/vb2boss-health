import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const FIXTURES = path.join(HERE, "fixtures");

/** Epoch used by provider tests; fixtures were captured around 18:11 UTC. */
export const NOW = Date.parse("2026-12-09T18:12:00Z");

export function fixture(name) {
  return fs.readFileSync(path.join(FIXTURES, name), "utf8");
}

export function response(text, { status = 200, latencyMs = 12, contentType = "application/json" } = {}) {
  return {
    url: "mock://fixture",
    status,
    ok: status >= 200 && status < 400,
    contentType,
    text,
    latencyMs,
  };
}

export function jsonResponse(data, options = {}) {
  return response(JSON.stringify(data), options);
}

export function failure(message = "mock network failure", code = "network") {
  return Object.assign(new Error(message), { code });
}

/**
 * Minimal provider context. Routes map an exact URL to either a response
 * object or a function returning one (which may throw).
 */
export function createCtx({ routes = {}, config = {}, radarToken = "", now = NOW } = {}) {
  const calls = [];

  const requestText = async (url, options = {}) => {
    calls.push({ url, options });
    if (!Object.hasOwn(routes, url)) throw failure(`unexpected URL: ${url}`);
    const route = routes[url];
    if (typeof route === "function") return await route(url, options);
    return route;
  };

  return {
    calls,
    config,
    radarToken,
    now: () => now,
    requestText,
    parseJson(text) {
      try {
        return JSON.parse(text);
      } catch {
        return null;
      }
    },
  };
}
