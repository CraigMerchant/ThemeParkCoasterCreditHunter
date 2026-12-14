import "./helpers/env.ts";
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { isAllowedOrigin, allowedOrigins } from "../src/lib/cors.ts";
import { startApp } from "./helpers/server.ts";
import { closePool } from "./helpers/db.ts";

let api;
before(async () => {
  api = await startApp();
});
after(async () => {
  await api.stop();
  await closePool();
});

const preflight = (origin) =>
  fetch(`${api.base}/api/trips/plan/stream`, {
    method: "OPTIONS",
    headers: {
      Origin: origin,
      "Access-Control-Request-Method": "POST",
      "Access-Control-Request-Headers": "content-type",
    },
  });

describe("CORS origins", () => {
  it("allows localhost on any port, and the two sites", () => {
    for (const origin of [
      "http://localhost:5174",
      "http://localhost:3000",
      "http://127.0.0.1:5174",
      "http://[::1]:5174",
      "http://localhost",
      "https://coastercredithunter.netlify.app",
      "https://hunter.themeparkatlas.app",
      "https://hunter.themeparkatlas.app/",
    ]) {
      assert.ok(isAllowedOrigin(origin), origin);
    }
  });

  it("blocks everything else, including look-alikes", () => {
    for (const origin of [
      "https://evil.example",
      "https://themeparkatlas.app",
      "http://hunter.themeparkatlas.app",
      "https://hunter.themeparkatlas.app.evil.example",
      "https://coastercredithunter.netlify.app.evil.example",
      "http://localhost.evil.example",
      "https://evil-coastercredithunter.netlify.app",
    ]) {
      assert.equal(isAllowedOrigin(origin), false, origin);
    }
  });

  it("adds extra origins from CORS_ORIGINS", () => {
    const allowed = allowedOrigins({
      CORS_ORIGINS: " https://preview.example/ , https://two.example",
    });
    assert.ok(isAllowedOrigin("https://preview.example", allowed));
    assert.ok(isAllowedOrigin("https://two.example", allowed));
    assert.equal(
      isAllowedOrigin("https://preview.example", allowedOrigins({})),
      false,
    );
  });
});

describe("CORS headers", () => {
  it("answers preflight from an allowed site", async () => {
    const res = await preflight("https://hunter.themeparkatlas.app");
    assert.equal(res.status, 204);
    assert.equal(
      res.headers.get("access-control-allow-origin"),
      "https://hunter.themeparkatlas.app",
    );
    assert.match(res.headers.get("access-control-allow-methods"), /POST/);
    assert.match(
      res.headers.get("access-control-allow-headers"),
      /Content-Type/i,
    );
  });

  it("sends no allow-origin header to other sites", async () => {
    const res = await preflight("https://evil.example");
    assert.equal(res.headers.get("access-control-allow-origin"), null);
  });

  it("adds the header to normal and error responses for allowed origins", async () => {
    const ok = await fetch(`${api.base}/health`, {
      headers: { Origin: "http://localhost:5174" },
    });
    assert.equal(
      ok.headers.get("access-control-allow-origin"),
      "http://localhost:5174",
    );
    const bad = await fetch(`${api.base}/api/trips/plan`, {
      method: "POST",
      headers: {
        Origin: "https://coastercredithunter.netlify.app",
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    assert.equal(bad.status, 400);
    assert.equal(
      bad.headers.get("access-control-allow-origin"),
      "https://coastercredithunter.netlify.app",
    );
  });

  it("leaves requests without an Origin alone", async () => {
    const res = await fetch(`${api.base}/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), null);
  });
});
