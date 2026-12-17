import { jobReferencePoints } from "../core/document.js";
import { registerSystemOutlineFontPayload } from "../core/text-to-path.js";

// Messages sent before the module finishes loading are lost, so the page waits for this signal.
self.postMessage({ ready: true });

self.addEventListener("message", ({ data }) => {
  try {
    registerSystemOutlineFontPayload(data.systemFonts ?? []);
    const reference = jobReferencePoints(data.documentModel, data.settings);
    self.postMessage({ id: data.id, reference });
  } catch (error) {
    self.postMessage({ id: data.id, error: error?.message ?? String(error) });
  }
});
