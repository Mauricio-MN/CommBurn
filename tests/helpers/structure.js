// Structural parsing helpers for contract tests.
//
// These helpers turn index.html and the stylesheets into data (elements,
// attributes, CSS rules) so tests can assert on structure and drive real
// behaviour (for example translateDom) instead of matching literal source
// text, which breaks on harmless reformatting and reordering.

const ATTRIBUTE_PATTERN = /([\w-]+)(?:\s*=\s*"([^"]*)")?/g;
const TAG_PATTERN = /<([a-zA-Z][\w-]*)\b([^>]*)>/g;

export function parseElements(html) {
  const elements = [];
  for (const match of html.matchAll(TAG_PATTERN)) {
    const [, tag, attributeSource] = match;
    const attributes = {};
    for (const attribute of attributeSource.matchAll(ATTRIBUTE_PATTERN)) {
      attributes[attribute[1]] = attribute[2] ?? "";
    }
    const afterTag = html.slice(match.index + match[0].length);
    const text = afterTag.startsWith("<") ? "" : afterTag.slice(0, afterTag.indexOf("<"));
    elements.push({ tag: tag.toLowerCase(), attributes, text, index: match.index });
  }
  return elements;
}

export function elementsById(elements) {
  const byId = new Map();
  for (const element of elements) {
    if (!element.attributes.id) continue;
    const list = byId.get(element.attributes.id) ?? [];
    list.push(element);
    byId.set(element.attributes.id, list);
  }
  return byId;
}

// Builds the smallest DOM that translateDom and friends can run against,
// seeded from the real index.html markup: every element carrying a
// data-i18n* attribute becomes a fake element with that dataset/attributes
// and a text node holding its current label.
export function fakeDomFromHtml(html) {
  const elements = parseElements(html)
    .filter((element) =>
      Object.keys(element.attributes).some((name) => name === "data-i18n" || name.startsWith("data-i18n-"))
    )
    .map((element) => {
      const attributes = new Map(Object.entries(element.attributes));
      const dataset = {};
      if (element.attributes["data-i18n"]) dataset.i18n = element.attributes["data-i18n"];
      const textNode = { nodeType: 3, nodeValue: element.text || " label " };
      return {
        tag: element.tag,
        id: element.attributes.id ?? null,
        dataset,
        childNodes: [textNode],
        textNode,
        getAttribute: (name) => attributes.get(name) ?? null,
        setAttribute: (name, value) => attributes.set(name, value),
        attributes
      };
    });
  return {
    elements,
    byId: (id) => elements.find((element) => element.id === id) ?? null,
    querySelectorAll(selector) {
      const attribute = selector.match(/^\[([\w-]+)\]$/)?.[1];
      if (!attribute) return [];
      return elements.filter((element) => element.attributes.has(attribute));
    }
  };
}

function parseDeclarations(body) {
  const declarations = {};
  for (const part of body.split(";")) {
    const colon = part.indexOf(":");
    if (colon === -1) continue;
    const property = part.slice(0, colon).trim();
    const value = part
      .slice(colon + 1)
      .trim()
      .replace(/\s+/g, " ");
    if (property) declarations[property] = value;
  }
  return declarations;
}

// Parses a stylesheet into rules: { selectors, declarations, media }.
// @media blocks are flattened with their query recorded on each inner rule,
// so tests assert on declarations instead of literal formatting.
export function parseCssRules(css) {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, "");
  const rules = [];

  function walk(text, media) {
    let cursor = 0;
    while (cursor < text.length) {
      const open = text.indexOf("{", cursor);
      if (open === -1) return;
      const prelude = text.slice(cursor, open).trim();
      let depth = 1;
      let close = open + 1;
      while (close < text.length && depth > 0) {
        if (text[close] === "{") depth += 1;
        else if (text[close] === "}") depth -= 1;
        close += 1;
      }
      const body = text.slice(open + 1, close - 1);
      if (prelude.startsWith("@media")) {
        walk(body, prelude.replace(/^@media\s*/, "").replace(/\s+/g, " "));
      } else if (prelude && !prelude.startsWith("@")) {
        rules.push({
          selectors: prelude.split(",").map((selector) => selector.trim().replace(/\s+/g, " ")),
          declarations: parseDeclarations(body),
          media
        });
      }
      cursor = close;
    }
  }

  walk(source, null);
  return rules;
}

// Merged declarations for one exact selector, optionally inside one media
// query (pass undefined for top-level rules only, or a string to match it).
export function declarationsFor(rules, selector, media = undefined) {
  const merged = {};
  let found = false;
  for (const rule of rules) {
    if (media === undefined ? rule.media !== null : rule.media !== media) continue;
    if (!rule.selectors.includes(selector)) continue;
    Object.assign(merged, rule.declarations);
    found = true;
  }
  return found ? merged : null;
}
