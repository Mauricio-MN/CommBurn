// Android shell: reuses the shared editor modules and arranges them into a phone layout.
// Desktop never loads this file; the Android template (scripts/build-www.mjs) points at it instead.
import { setBoardReserve } from "../app.js";

const workspace = document.querySelector(".workspace");
const topbar = document.querySelector(".topbar");
const topbarEnd = topbar.querySelector(".topbar-end");
const canvasArea = document.querySelector(".canvas-area");
const canvasToolbar = canvasArea.querySelector(".canvas-toolbar");
const toolPanel = document.querySelector(".tool-panel");
const toolGrid = document.getElementById("action-toolbar");
const documentName = canvasToolbar.querySelector(".document-name");
const zoomControls = canvasToolbar.querySelector(".zoom-controls");
const mobileMoreSlot = document.getElementById("mobile-more-slot");
const localeControl = document.querySelector(".locale-control");
const presentationButton = document.getElementById("start-presentation");
const exportButton = topbarEnd.querySelector('[data-action="export"]');

// Left rail: the object tools move out of the bottom panel.
const rail = document.createElement("nav");
rail.className = "android-rail";
rail.setAttribute("aria-label", "Ferramentas");
rail.append(toolGrid);
workspace.prepend(rail);
toolPanel.hidden = true;

// Top bar: document name sits between the menu and Save.
topbar.insertBefore(documentName, topbarEnd);
// Zoom floats over the canvas instead of living in a header row; the magnet and grid toggles join it.
canvasArea.append(zoomControls);
zoomControls.append(
  document.getElementById("checkerboard-toggle"),
  document.getElementById("snap-toggle"),
  document.getElementById("grid-toggle")
);

// Configuration actions move into the bottom panel and show only with the Machine tab, not above every tab.
mobileMoreSlot.append(localeControl, presentationButton, exportButton);
mobileMoreSlot.dataset.androidTab = "machine";

// Rail and bottom panel fill the phone; the board is sized against the rail width.
setBoardReserve({ stageHorizontal: 64 + 16, drawingInset: 34, stageVertical: 4 + 12 });

// Bottom sheet tabs: one section at a time, so the panel stops reading as a single long strip.
const workspaceSidebar = document.getElementById("workspace-sidebar");
const sectionTabs = [
  ["#sidebar-layers", "layers"],
  ["#sidebar-create", "create"],
  ['[data-ui-module="svg-import"]', "create"],
  ['[data-ui-module="text-creation"]', "create"],
  ['[data-ui-module="shape-creation"]', "create"],
  ["#sidebar-area", "area"],
  ['[data-ui-module="coordinate-settings"]', "machine"],
  ["#machine-panel", "machine"],
  ["#object-inspector", "object"]
];
for (const [selector, tab] of sectionTabs) document.querySelector(selector).dataset.androidTab = tab;

const tabLinks = [...workspaceSidebar.querySelectorAll(".sidebar-nav a[href]")];
const tabOf = (link) => document.querySelector(link.getAttribute("href"))?.dataset.androidTab;
const inspector = document.getElementById("object-inspector");
const objectLink = workspaceSidebar.querySelector('.sidebar-nav a[href="#object-inspector"]');
let activeTab = "layers";

function showTab(tab) {
  activeTab = tab;
  for (const section of workspaceSidebar.querySelectorAll("[data-android-tab]")) {
    section.classList.toggle("is-tab-active", section.dataset.androidTab === tab);
  }
  for (const link of tabLinks) link.classList.toggle("is-active", tabOf(link) === tab);
}

for (const link of tabLinks) {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    showTab(tabOf(link));
  });
}

// The object tab exists only while an object is selected; leaving it falls back to layers.
function syncObjectTab() {
  objectLink.hidden = inspector.hidden;
  if (inspector.hidden && activeTab === "object") showTab("layers");
}
new MutationObserver(syncObjectTab).observe(inspector, { attributes: true, attributeFilter: ["hidden"] });
syncObjectTab();
showTab(activeTab);
