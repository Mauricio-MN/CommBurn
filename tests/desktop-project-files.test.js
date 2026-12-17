import assert from "node:assert/strict";
import test from "node:test";
import { projectFilePathsFromArgs } from "../src/core/desktop-project-files.mjs";

test("only .cbj paths from the command line are opened", () => {
  assert.deepEqual(
    projectFilePathsFromArgs(["C:\\Program Files\\CommBurn\\CommBurn.exe", "--inspect", ".", "C:\\obra\\peca.CBJ", "C:\\obra\\antigo.json"]),
    ["C:\\obra\\peca.CBJ"]
  );
});