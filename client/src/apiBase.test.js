import { test } from "node:test";
import assert from "node:assert/strict";
import { apiBase, DEFAULT_API_URL } from "./apiBase.js";

test("falls back to the local API", () => {
  assert.equal(apiBase(undefined), "http://localhost:4000");
  assert.equal(apiBase(""), DEFAULT_API_URL);
  assert.equal(apiBase("   "), DEFAULT_API_URL);
});

test("uses VITE_API_URL without a trailing slash", () => {
  assert.equal(apiBase("https://api.example.com"), "https://api.example.com");
  assert.equal(apiBase("https://api.example.com/"), "https://api.example.com");
  assert.equal(
    apiBase(" https://api.example.com// "),
    "https://api.example.com",
  );
});
