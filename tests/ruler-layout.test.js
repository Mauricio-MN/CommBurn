import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { declarationsFor, parseCssRules } from "./helpers/structure.js";

const rules = parseCssRules(readFileSync(new URL("../src/styles.css", import.meta.url), "utf8"));

test("ruler tick marks are positioned without a transform so the tick line stays on the grid position", () => {
  const markRules = rules.filter((rule) =>
    rule.selectors.some((selector) => /^\.ruler-(top|left) \.ruler-mark(\.is-(start|end))?$/.test(selector))
  );
  assert.ok(markRules.length > 0);
  for (const rule of markRules) {
    assert.equal(rule.declarations.transform, undefined, rule.selectors.join(", "));
  }
});

test("ruler labels carry the centring transform", () => {
  assert.equal(declarationsFor(rules, ".ruler-top .ruler-label").transform, "translateX(-50%)");
  assert.equal(declarationsFor(rules, ".ruler-left .ruler-label").transform, "translateY(-50%)");
});
