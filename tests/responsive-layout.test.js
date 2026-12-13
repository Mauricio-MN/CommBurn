import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const read = (path) => readFileSync(resolve(root, path), "utf8").replace(/\r\n/g, "\n");

test("the PC build loads only the desktop stylesheet and has no phone markup", () => {
  const index = read("index.html");
  assert.match(index, /<link rel="stylesheet" href="\.\/src\/styles\.css">/);
  assert.doesNotMatch(index, /mobile\.css|android\.css|mobile-panels-toggle|mobile-scrim|mobile-more-slot/);
});

test("the PC stylesheet has no media queries, so vertical desktop screens keep the desktop template", () => {
  assert.doesNotMatch(read("src/styles.css"), /@media/);
});

test("the mobile stylesheet holds the small-screen, tablet and touch-dialog rules", () => {
  const mobile = read("src/mobile.css");
  assert.match(mobile, /@media \(max-width: 820px\) \{/);
  assert.match(mobile, /@media \(min-width: 621px\) and \(pointer: coarse\) \{\n {2}\.workspace \{ grid-template-columns: minmax\(0, 1fr\); \}/);
  assert.match(mobile, /\.sidebar\.is-open \{ transform: translateX\(0\); visibility: visible; \}/);
  assert.match(mobile, /@media \(max-width: 620px\) \{\n {2}html \{ height: auto; min-height: 100%; overflow: visible; \}[\s\S]*\.workspace \{ display: flex; height: auto;/);
  assert.match(mobile, /@media \(max-width: 620px\), \(hover: none\) and \(pointer: coarse\) \{\s*dialog\.image-edit-dialog, dialog\.svg-import-dialog, dialog\.image-layer-dialog \{[\s\S]*?height: 100dvh;/);
});

test("the editor wires the phone tools sheet only when the mobile build provides its elements", () => {
  const app = read("src/app.js");
  assert.match(app, /if \(toolsSheetToggle && toolsSheetScrim\) \{/);
  assert.match(app, /if \(globalThis\.commburnNativeShare\) \{/);
});

test("the Android entry defines the native save hook through Capacitor Filesystem and Share", () => {
  const entry = read("src/android/app-android.js");
  assert.match(entry, /globalThis\.commburnNativeShare = async/);
  assert.match(entry, /nativePromise\("Filesystem", "writeFile"/);
  assert.match(entry, /nativePromise\("Share", "share"/);
});

test("the Android template adds the phone layer and native save hook, but not android.css", () => {
  const build = read("scripts/build-www.mjs");
  assert.match(build, /src\/android\/app-android\.js/);
  assert.match(build, /src\/mobile\.css/);
  assert.match(build, /mobile-panels-toggle/);
  assert.doesNotMatch(build, /src\/android\.css|@media all|native-share/);
});
