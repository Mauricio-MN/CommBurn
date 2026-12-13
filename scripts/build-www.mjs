import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

// TypeScript sources in src/core and src/machine compile to the .js beside
// them; only the .js ships, so the inert .ts files stay out of www/Android.
cpSync(join(root, "src"), join(www, "src"), {
  recursive: true,
  filter: (source) => !source.endsWith(".ts")
});

// The Android template is the desktop index.html plus the phone layer, its hooks, and the native save hook.
const indexPath = join(www, "index.html");
const androidReplacements = [
  ['<link rel="stylesheet" href="./src/styles.css">', '<link rel="stylesheet" href="./src/styles.css">\n    <link rel="stylesheet" href="./src/mobile.css">'],
  ['<section class="panel tool-panel" data-ui-module="action-toolbar"', '<div class="mobile-more-slot" id="mobile-more-slot"></div>\n        <section class="panel tool-panel" data-ui-module="action-toolbar"'],
  ['<div id="notice" class="notice" role="status" aria-live="polite"></div>', '<div id="notice" class="notice" role="status" aria-live="polite"></div>\n        <button class="mobile-panels-toggle" id="mobile-panels-toggle" type="button" aria-controls="workspace-sidebar" aria-expanded="false" data-i18n-aria-label="ui.canvas.panelsToggle" data-i18n-title="ui.canvas.panelsToggleTooltip" title="Mostrar ou ocultar o painel de ferramentas"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2"/><circle cx="9" cy="17" r="2"/></svg></button>'],
  ['data-i18n-title="ui.canvas.zoomIn">+</button>', 'data-i18n-title="ui.canvas.zoomIn">+</button><button class="button button-secondary zoom-button zoom-pan" id="pan-toggle" type="button" aria-pressed="false" aria-label="Mover a visualização" data-i18n-aria-label="ui.canvas.panView" title="Mover a visualização" data-i18n-title="ui.canvas.panView"><svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/></svg></button>'],
  ['<input id="svg-file-input"', '<div class="mobile-scrim" id="mobile-scrim" hidden></div>\n    <input id="svg-file-input"'],
  ['<script type="module" src="./src/app.js"></script>', '<script type="module" src="./src/app.js"></script>\n    <script type="module" src="./src/android/app-android.js"></script>']
];
let androidHtml = readFileSync(indexPath, "utf8");
for (const [from, to] of androidReplacements) {
  if (!androidHtml.includes(from)) throw new Error(`Android template anchor not found: ${from}`);
  androidHtml = androidHtml.replace(from, to);
}
writeFileSync(indexPath, androidHtml);

// svg-pathdata 9 ships ESM under dist/, including a transformers/ subfolder
// that SVGPathDataTransformer imports, so copy the .js files recursively.
const pathdataDir = join(root, "node_modules/svg-pathdata/dist");
if (existsSync(pathdataDir)) {
  cpSync(pathdataDir, join(www, "node_modules/svg-pathdata/dist"), {
    recursive: true,
    filter: (source) => !source.endsWith(".d.ts") && !source.endsWith(".js.map") && !source.includes("/dist/tests")
  });
}

console.log(`Built ${www}`);
