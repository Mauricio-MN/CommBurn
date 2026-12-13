import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// app.js composes UI modules through ctx objects. A shorthand ctx entry
// evaluates the binding immediately, so it must not reference a const/let
// declared later in the file (temporal dead zone at load time). Function
// declarations are hoisted and exempt; getters defer evaluation and are
// always safe. This guards extractions that turn a hoisted function into a
// destructured const from an extracted module.
test("module ctx shorthand entries never reference later const/let bindings", () => {
  const source = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  const lines = source.split("\n");
  const declaredAt = new Map();
  lines.forEach((line, index) => {
    const match = line.match(/^(const|let|class)\s+([A-Za-z_$][\w$]*)/);
    if (match && !declaredAt.has(match[2])) declaredAt.set(match[2], index + 1);
    const destructure = line.match(/^const\s*\{([^}]+)\}\s*=/);
    if (destructure) {
      for (const name of destructure[1].split(",").map((part) => part.trim().split(":").at(-1).trim())) {
        if (name && !declaredAt.has(name)) declaredAt.set(name, index + 1);
      }
    }
  });
  const problems = [];
  let inCtx = false;
  lines.forEach((line, index) => {
    if (/^const \w+ = create\w+\(\{$/.test(line)) inCtx = true;
    else if (inCtx && /^\}\);$/.test(line)) inCtx = false;
    else if (inCtx) {
      const shorthand = line.match(/^ {2}([A-Za-z_$][\w$]*),?$/);
      if (shorthand && declaredAt.get(shorthand[1]) > index + 1) {
        problems.push(`${shorthand[1]} at line ${index + 1}, declared at ${declaredAt.get(shorthand[1])}`);
      }
    }
  });
  assert.deepEqual(problems, []);
});
