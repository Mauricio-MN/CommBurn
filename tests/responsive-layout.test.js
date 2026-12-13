import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { declarationsFor, elementsById, parseCssRules, parseElements } from "./helpers/structure.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(resolve(root, path), "utf8").replace(/\r\n/g, "\n");

test("the PC build loads only the desktop stylesheet and has no phone markup", () => {
  const elements = parseElements(read("index.html"));
  const stylesheets = elements
    .filter((element) => element.tag === "link" && element.attributes.rel === "stylesheet")
    .map((element) => element.attributes.href);
  assert.deepEqual(stylesheets, ["./src/styles.css"]);
  const ids = new Set(elements.map((element) => element.attributes.id).filter(Boolean));
  for (const id of ["mobile-panels-toggle", "mobile-scrim", "mobile-more-slot", "pan-toggle"]) {
    assert.equal(ids.has(id), false, `desktop markup must not contain #${id}`);
  }
  const classes = elements.flatMap((element) => (element.attributes.class ?? "").split(/\s+/));
  assert.equal(classes.some((name) => name.startsWith("mobile-")), false);
});

test("the PC stylesheet has no media queries, so vertical desktop screens keep the desktop template", () => {
  const rules = parseCssRules(read("src/styles.css"));
  assert.ok(rules.length > 0);
  assert.deepEqual([...new Set(rules.map((rule) => rule.media))], [null]);
});

test("the mobile stylesheet holds the small-screen, tablet and touch-dialog rules", () => {
  const rules = parseCssRules(read("src/mobile.css"));
  const mediaQueries = new Set(rules.map((rule) => rule.media).filter(Boolean));
  for (const query of [
    "(max-width: 820px)",
    "(min-width: 621px) and (pointer: coarse)",
    "(max-width: 620px)",
    "(max-width: 620px), (hover: none) and (pointer: coarse)"
  ]) {
    assert.ok(mediaQueries.has(query), `mobile.css is missing @media ${query}`);
  }
  assert.deepEqual(
    declarationsFor(rules, ".workspace", "(min-width: 621px) and (pointer: coarse)"),
    { "grid-template-columns": "minmax(0, 1fr)" }
  );
  const sidebar = declarationsFor(rules, ".sidebar.is-open", "(max-width: 820px)")
    ?? rules.find((rule) => rule.selectors.includes(".sidebar.is-open"))?.declarations;
  assert.equal(sidebar.transform, "translateX(0)");
  assert.equal(sidebar.visibility, "visible");
  // The later smartphone block in the same media query wins the cascade for
  // html/body (full-height app shell), overriding the earlier generic rule.
  const html = declarationsFor(rules, "html", "(max-width: 620px)");
  assert.equal(html.height, "100%");
  assert.equal(html["min-height"], "100%");
  assert.equal(html.overflow, "hidden");
  const workspace = declarationsFor(rules, ".workspace", "(max-width: 620px)");
  assert.equal(workspace.display, "flex");
  assert.equal(workspace["flex-direction"], "column");
  const dialog = declarationsFor(
    rules,
    "dialog.image-edit-dialog",
    "(max-width: 620px), (hover: none) and (pointer: coarse)"
  );
  assert.equal(dialog.height, "100dvh");
});

test("the Android build output adds the phone layer and native save hook, but not android.css", () => {
  execFileSync(process.execPath, ["scripts/build-www.mjs"], { cwd: root, stdio: "pipe" });
  const elements = parseElements(read("www/index.html"));
  const stylesheets = elements
    .filter((element) => element.tag === "link" && element.attributes.rel === "stylesheet")
    .map((element) => element.attributes.href);
  assert.deepEqual(stylesheets, ["./src/styles.css", "./src/mobile.css"]);
  const byId = elementsById(elements);
  for (const id of ["mobile-panels-toggle", "mobile-scrim", "mobile-more-slot", "pan-toggle"]) {
    assert.equal(byId.get(id)?.length, 1, `Android markup must contain #${id} exactly once`);
  }
  const scripts = elements
    .filter((element) => element.tag === "script" && element.attributes.src)
    .map((element) => element.attributes.src);
  assert.ok(scripts.includes("./src/app.js"));
  assert.ok(scripts.includes("./src/android/app-android.js"));
  assert.equal(scripts.some((src) => src.includes("android.css")), false);
  // The desktop source the build started from stays free of the phone layer,
  // so the editor's guarded mobile wiring stays off there.
  const desktopIds = new Set(parseElements(read("index.html")).map((element) => element.attributes.id));
  assert.equal(desktopIds.has("mobile-panels-toggle"), false);
  assert.equal(desktopIds.has("mobile-scrim"), false);
});

test("the Android entry writes through Capacitor Filesystem and shares the saved file", async () => {
  const calls = [];
  globalThis.Capacitor = {
    nativePromise: async (plugin, method, options) => {
      calls.push([plugin, method, options]);
      return plugin === "Filesystem" ? { uri: "file:///cache/trabalho.json" } : {};
    }
  };
  try {
    await import(`../src/android/app-android.js?test=${Date.now()}`);
    assert.equal(typeof globalThis.commburnNativeShare, "function");
    await globalThis.commburnNativeShare("{\"ok\":true}", "trabalho.json");
    assert.deepEqual(calls, [
      ["Filesystem", "writeFile", {
        path: "trabalho.json",
        data: "{\"ok\":true}",
        directory: "CACHE",
        encoding: "utf8"
      }],
      ["Share", "share", { title: "trabalho.json", files: ["file:///cache/trabalho.json"] }]
    ]);
  } finally {
    delete globalThis.Capacitor;
    delete globalThis.commburnNativeShare;
  }
});
