import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const standardBuild = require("../package.json").build;
const testInstallerBuild = require("../electron-builder.installer.cjs");
const msixBuild = require("../electron-builder.msix.cjs");
const themeResource = "plugins-proprietary/editor-theme";
const includesTheme = (build) => build.extraResources.some(({ from }) => from === themeResource);

test("the proprietary editor theme is bundled only in MSIX and Windows test builds", () => {
  assert.equal(includesTheme(standardBuild), false);
  assert.equal(includesTheme(testInstallerBuild), true);
  assert.equal(includesTheme(msixBuild), true);
});
