import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../src/styles.css", import.meta.url), "utf8");

test("ruler tick marks are positioned without a transform so the tick line stays on the grid position", () => {
  const markRules = css.match(/\.ruler-(top|left) \.ruler-mark(?:\.is-(?:start|end))?\s*\{[^}]*\}/g) ?? [];
  assert.ok(markRules.length > 0);
  for (const rule of markRules) {
    assert.doesNotMatch(rule, /transform/, rule);
  }
});

test("ruler labels carry the centring transform", () => {
  assert.match(css, /\.ruler-top \.ruler-label \{ transform: translateX\(-50%\); \}/);
  assert.match(css, /\.ruler-left \.ruler-label \{ transform: translateY\(-50%\); \}/);
});
