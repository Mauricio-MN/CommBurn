export const SYSTEM_FONT_CACHE_KEY = "commburn.systemFontFamilies.v1";

const PREVIEW_TEXT = "Aa Bb 123";
const previewLoads = new WeakMap();

function sortedFamilies(families) {
  return [...new Set(families.filter((family) => typeof family === "string" && family.trim()).map((family) => family.trim()))]
    .sort((a, b) => a.localeCompare(b));
}

export function readCachedSystemFontFamilies(storage) {
  try {
    const cached = JSON.parse(storage?.getItem(SYSTEM_FONT_CACHE_KEY) ?? "[]");
    return Array.isArray(cached) ? sortedFamilies(cached) : [];
  } catch {
    return [];
  }
}

export function cacheSystemFontFamilies(storage, families) {
  const sorted = sortedFamilies(families);
  try {
    storage?.setItem(SYSTEM_FONT_CACHE_KEY, JSON.stringify(sorted));
  } catch {
    return false;
  }
  return true;
}

// Local Font Access exists only in Chromium-based browsers and requires user permission.
export async function listSystemFontFamilies(api) {
  if (typeof api?.queryLocalFonts !== "function") return { status: "unsupported", families: [] };
  try {
    const fonts = await api.queryLocalFonts();
    return { status: "loaded", families: sortedFamilies(fonts.map((font) => font.family)) };
  } catch {
    return { status: "failed", families: [] };
  }
}

function quotedFamily(family) {
  return `"${family.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

export function createFontPicker(input, { getFonts, fontFaceSet, emptyText }) {
  const ownerDocument = input.ownerDocument;
  const wrapper = ownerDocument.createElement("div");
  wrapper.className = "font-picker";
  input.parentNode.insertBefore(wrapper, input);
  wrapper.append(input);

  const listbox = ownerDocument.createElement("div");
  listbox.id = `${input.id}-options`;
  listbox.className = "font-picker-options";
  listbox.setAttribute("role", "listbox");
  listbox.hidden = true;
  wrapper.append(listbox);
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-autocomplete", "list");
  input.setAttribute("aria-haspopup", "listbox");
  input.setAttribute("aria-controls", listbox.id);
  input.setAttribute("aria-expanded", "false");

  let open = false;
  let activeIndex = -1;
  let observer = null;
  const warmCache = fontFaceSet && typeof fontFaceSet.load === "function"
    ? previewLoads.get(fontFaceSet) ?? new Map()
    : null;
  if (warmCache) previewLoads.set(fontFaceSet, warmCache);

  function close() {
    open = false;
    activeIndex = -1;
    listbox.hidden = true;
    input.setAttribute("aria-expanded", "false");
    input.removeAttribute("aria-activedescendant");
    observer?.disconnect();
  }

  function setActive(index) {
    const options = listbox.querySelectorAll('[role="option"]');
    if (!options.length) return;
    activeIndex = ((index % options.length) + options.length) % options.length;
    options.forEach((option, optionIndex) => {
      option.setAttribute("aria-selected", String(optionIndex === activeIndex));
    });
    const active = options[activeIndex];
    input.setAttribute("aria-activedescendant", active.id);
    active.scrollIntoView({ block: "nearest" });
  }

  function warmOption(option, family) {
    const preview = option.querySelector(".font-picker-preview");
    if (!preview || preview.dataset.warming === "true" || preview.dataset.warmed === "true") return;
    preview.dataset.warming = "true";
    const load = warmCache?.get(family) ?? Promise.resolve().then(() =>
      warmCache && fontFaceSet
        ? fontFaceSet.load(`16px ${quotedFamily(family)}`, PREVIEW_TEXT)
        : undefined
    );
    if (warmCache && !warmCache.has(family)) warmCache.set(family, load);
    void load.then(() => {
      if (!preview.isConnected) return;
      preview.style.fontFamily = quotedFamily(family);
      preview.dataset.warmed = "true";
      delete preview.dataset.warming;
    }).catch(() => {
      if (!preview.isConnected) return;
      preview.style.fontFamily = quotedFamily(family);
      preview.dataset.warmed = "true";
      preview.dataset.fallback = "true";
      delete preview.dataset.warming;
    });
  }

  function watchVisibleOptions() {
    observer?.disconnect();
    if (!fontFaceSet || typeof IntersectionObserver !== "function") {
      for (const option of listbox.querySelectorAll('[role="option"]')) {
        const bounds = option.getBoundingClientRect();
        const listBounds = listbox.getBoundingClientRect();
        if (bounds.bottom >= listBounds.top && bounds.top <= listBounds.bottom) {
          warmOption(option, option.dataset.fontFamily);
        }
      }
      return;
    }
    observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        const option = entry.target;
        warmOption(option, option.dataset.fontFamily);
        observer.unobserve(option);
      }
    }, { root: listbox, rootMargin: "48px 0px" });
    for (const option of listbox.querySelectorAll('[role="option"]')) observer.observe(option);
  }

  function render(query = "") {
    observer?.disconnect();
    const normalizedQuery = query.trim().toLocaleLowerCase();
    const fonts = getFonts().filter((font) =>
      !normalizedQuery || font.family.toLocaleLowerCase().includes(normalizedQuery)
    );
    listbox.replaceChildren();
    activeIndex = -1;
    input.removeAttribute("aria-activedescendant");
    if (!fonts.length) {
      const empty = ownerDocument.createElement("div");
      empty.className = "font-picker-empty";
      empty.textContent = emptyText;
      listbox.append(empty);
      return;
    }
    fonts.forEach(({ family, label }, index) => {
      const option = ownerDocument.createElement("button");
      option.type = "button";
      option.id = `${listbox.id}-${index}`;
      option.className = "font-picker-option";
      option.dataset.fontFamily = family;
      option.setAttribute("role", "option");
      option.setAttribute("aria-selected", "false");
      const name = ownerDocument.createElement("span");
      name.className = "font-picker-name";
      name.textContent = label ?? family;
      const preview = ownerDocument.createElement("span");
      preview.className = "font-picker-preview";
      preview.textContent = PREVIEW_TEXT;
      preview.setAttribute("aria-hidden", "true");
      option.append(name, preview);
      option.addEventListener("mousedown", (event) => event.preventDefault());
      option.addEventListener("click", () => {
        input.value = family;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        input.dispatchEvent(new Event("change", { bubbles: true }));
        close();
        // Leave the field so tool shortcuts (V, T, M...) are not typed into the font name.
        input.blur();
      });
      listbox.append(option);
    });
    watchVisibleOptions();
  }

  function show(query = "") {
    open = true;
    listbox.hidden = false;
    input.setAttribute("aria-expanded", "true");
    render(query);
  }

  input.addEventListener("focus", () => show());
  input.addEventListener("input", () => {
    if (open) render(input.value);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!open) show(input.value);
      const count = listbox.querySelectorAll('[role="option"]').length;
      if (count) setActive(activeIndex + (event.key === "ArrowDown" ? 1 : -1));
    } else if (event.key === "Enter" && open && activeIndex >= 0) {
      event.preventDefault();
      listbox.querySelectorAll('[role="option"]')[activeIndex]?.click();
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      close();
    }
  });
  listbox.addEventListener("scroll", watchVisibleOptions, { passive: true });
  input.addEventListener("blur", () => {
    setTimeout(() => {
      if (!wrapper.contains(ownerDocument.activeElement)) close();
    }, 0);
  });
  ownerDocument.addEventListener("pointerdown", (event) => {
    if (wrapper.contains(event.target)) return;
    close();
    // Canvas pointer handlers can cancel focus changes, so release the field explicitly.
    if (ownerDocument.activeElement === input) input.blur();
  });

  return {
    refresh() {
      if (open) show(input.value);
    }
  };
}
