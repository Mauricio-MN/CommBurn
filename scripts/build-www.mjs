import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const www = join(root, "www");

// Same files the desktop server exposes, so the mobile build loads the editor unchanged.
const files = [
  "index.html",
  "commburn-icon.svg",
  "mouse-cursor-presentation.svg",
  ["node_modules/svgson/dist/svgson.umd.js", "vendor/svgson.js"],
  ["node_modules/opentype.js/dist/opentype.mjs", "node_modules/opentype.js/dist/opentype.mjs"],
  ["node_modules/clipper2-ts/dist/clipper2.min.mjs", "node_modules/clipper2-ts/dist/clipper2.min.mjs"],
  ["node_modules/clipper2-ts/LICENSE", "node_modules/clipper2-ts/LICENSE"],
  ["node_modules/@jodit/image-editor/dist/jodit-image-editor.js", "node_modules/@jodit/image-editor/dist/jodit-image-editor.js"],
  ["node_modules/imagetracerjs/imagetracer_v1.2.6.js", "node_modules/imagetracerjs/imagetracer_v1.2.6.js"]
];

rmSync(www, { recursive: true, force: true });
mkdirSync(www, { recursive: true });

for (const entry of files) {
  const [from, to = entry] = Array.isArray(entry) ? entry : [entry];
  const target = join(www, to);
  mkdirSync(dirname(target), { recursive: true });
  cpSync(join(root, from), target);
}

cpSync(join(root, "src"), join(www, "src"), { recursive: true });

// The Android template is the same index.html with platform hooks, so the DOM and modules stay shared.
const indexPath = join(www, "index.html");
const androidReplacements = [
  ['<html lang="pt-BR">', '<html lang="pt-BR" class="platform-android">'],
  ['content="width=device-width, initial-scale=1"', 'content="width=device-width, initial-scale=1, viewport-fit=cover"'],
  ['<link rel="stylesheet" href="./src/mobile.css">', '<link rel="stylesheet" href="./src/android.css">'],
  ['<script type="module" src="./src/app.js"></script>', '<script type="module" src="./src/android/app-android.js"></script>']
];
let androidHtml = readFileSync(indexPath, "utf8");
for (const [from, to] of androidReplacements) {
  if (!androidHtml.includes(from)) throw new Error(`Android template anchor not found: ${from}`);
  androidHtml = androidHtml.replace(from, to);
}
writeFileSync(indexPath, androidHtml);

// The Android build always uses the phone layout, whatever the window width.
const compactMediaQuery = /@media \(max-width: 620px\)[^{]*\{/g;
for (const name of ["styles.css"]) {
  const file = join(www, "src", name);
  const css = readFileSync(file, "utf8");
  const forced = css.replace(compactMediaQuery, "@media all {");
  if (forced === css) throw new Error(`Compact media query not found in ${name}`);
  writeFileSync(file, forced);
}

const pathdataDir = join(root, "node_modules/svg-pathdata/lib");
if (existsSync(pathdataDir)) {
  const target = join(www, "node_modules/svg-pathdata/lib");
  mkdirSync(target, { recursive: true });
  for (const name of readdirSync(pathdataDir).filter((file) => file.endsWith(".js"))) {
    cpSync(join(pathdataDir, name), join(target, name));
  }
}

console.log(`Built ${www}`);
