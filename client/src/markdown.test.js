// Run with: node --test src/*.test.js
// Renders the same markdown setup the app uses (react-markdown + GFM).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";

const render = (md) =>
  renderToStaticMarkup(
    createElement(ReactMarkdown, { remarkPlugins: [remarkGfm] }, md),
  );

test("renders Claude's tables as real tables", () => {
  const html = render("| Day | Park |\n| --- | --- |\n| 1 | Efteling |");
  assert.match(html, /<table>/);
  assert.match(html, /<th>Day<\/th>/);
  assert.match(html, /<td>Efteling<\/td>/);
  assert.ok(!html.includes("| Day |"));
});

test("renders bold and lists", () => {
  const html = render("- **Day 1:** Walibi\n- **Day 2:** Efteling");
  assert.match(html, /<ul>/);
  assert.match(html, /<strong>Day 1:<\/strong>/);
});

test("does not render raw HTML from the text", () => {
  const html = render('Hello <img src=x onerror="alert(1)"> there');
  assert.ok(!html.includes("<img"));
});
