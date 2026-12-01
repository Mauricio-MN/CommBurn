export const TOOLS = Object.freeze([
  { id: "select", label: "Selecionar", labelKey: "ui.tools.select.label", descriptionKey: "ui.tools.select.description", key: "V", icon: "↖" },
  { id: "move", label: "Mover", labelKey: "ui.tools.move.label", descriptionKey: "ui.tools.move.description", key: "M", icon: "✥" },
  { id: "size", label: "Tamanho", labelKey: "ui.tools.size.label", descriptionKey: "ui.tools.size.description", key: "S", icon: "⤢" },
  { id: "edit", label: "Editar", labelKey: "ui.tools.edit.label", descriptionKey: "ui.tools.edit.description", key: "E", icon: "✎" },
  { id: "rotate", label: "Rotacionar", labelKey: "ui.tools.rotate.label", descriptionKey: "ui.tools.rotate.description", key: "R", icon: "⟳" },
  { id: "warp", label: "Distorcer", labelKey: "ui.tools.warp.label", descriptionKey: "ui.tools.warp.description", key: "W", icon: "◇" }
]);

// Move, size, rotate and warp share one "Transform" button; its mode row appears while one of them is active.
export const TRANSFORM_MODES = Object.freeze(["move", "size", "rotate", "warp"]);
export const TRANSFORM_GROUP = Object.freeze({ id: "transform", labelKey: "ui.tools.transform.label", descriptionKey: "ui.tools.transform.description", key: "M", icon: "✥" });

export function connectToolbar(root, onChange, { t = (key) => key } = {}) {
  let buttons = [];
  let groupButton = null;
  let modesRow = null;
  let lastTransformMode = "move";

  function createButton(tool) {
    const button = document.createElement("button");
    button.className = "tool-button";
    button.type = "button";
    button.dataset.tooltip = `${t(tool.descriptionKey)} ${t("ui.tools.shortcut", { key: tool.key })}`;
    button.setAttribute("aria-keyshortcuts", tool.key);

    const icon = document.createElement("span");
    icon.setAttribute("aria-hidden", "true");
    icon.textContent = tool.icon;
    const label = document.createElement("span");
    label.textContent = t(tool.labelKey);
    const shortcut = document.createElement("kbd");
    shortcut.textContent = tool.key;
    button.append(icon, label, shortcut);
    return button;
  }

  function buildButtons() {
    const toolButtons = new Map(TOOLS.map((tool) => {
      const button = createButton(tool);
      button.dataset.tool = tool.id;
      return [tool.id, button];
    }));
    buttons = [...toolButtons.values()];

    groupButton = createButton(TRANSFORM_GROUP);
    groupButton.dataset.toolGroup = TRANSFORM_GROUP.id;
    modesRow = document.createElement("div");
    modesRow.className = "transform-modes";
    modesRow.setAttribute("role", "group");
    modesRow.setAttribute("aria-label", t(TRANSFORM_GROUP.labelKey));
    modesRow.append(...TRANSFORM_MODES.map((id) => toolButtons.get(id)));

    root.replaceChildren(toolButtons.get("select"), groupButton, toolButtons.get("edit"), modesRow);
  }

  let activeTool = "select";

  function setTool(requestedTool) {
    const toolId = requestedTool === TRANSFORM_GROUP.id ? lastTransformMode : requestedTool;
    if (!TOOLS.some((tool) => tool.id === toolId)) throw new RangeError(`Unknown tool: ${toolId}`);
    activeTool = toolId;
    if (TRANSFORM_MODES.includes(activeTool)) lastTransformMode = activeTool;
    for (const button of buttons) {
      const active = button.dataset.tool === activeTool;
      button.setAttribute("aria-pressed", String(active));
      button.classList.toggle("is-active", active);
    }
    const inGroup = TRANSFORM_MODES.includes(activeTool);
    groupButton.setAttribute("aria-pressed", String(inGroup));
    groupButton.classList.toggle("is-active", inGroup);
    modesRow.hidden = !inGroup;
    root.dataset.activeTool = activeTool;
    onChange(activeTool);
  }

  root.addEventListener("click", (event) => {
    if (event.target.closest("[data-tool-group]") && root.contains(event.target)) {
      setTool(TRANSFORM_GROUP.id);
      return;
    }
    const button = event.target.closest("[data-tool]");
    if (button && root.contains(button)) setTool(button.dataset.tool);
  });

  buildButtons();
  setTool(activeTool);
  return {
    getActiveTool: () => activeTool,
    setTool,
    setTranslator(nextTranslator) {
      t = nextTranslator;
      buildButtons();
      setTool(activeTool);
    },
    tools: TOOLS
  };
}
