import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const jsPath = resolve(here, "../public/typing-guard.js");
const source = readFileSync(jsPath, "utf8");
const require = createRequire(import.meta.url);
const guard = require(jsPath);

// ---------------------------------------------------------------------------
// Tiny DOM. Only the parts the guard touches: element tree, attributes,
// activeElement, focus, selection and the selectors pathFor() generates.
// ---------------------------------------------------------------------------

class FakeNode {
  constructor(tag, props = {}) {
    this.nodeType = 1;
    this.tagName = tag.toUpperCase();
    this.ownerDocument = null;
    this.children = [];
    this.parentNode = null;
    this.parentElement = null;
    this.attributes = {};
    this.value = typeof props.value === "string" ? props.value : "";
    this.selectionStart = props.start ?? 0;
    this.selectionEnd = props.end ?? props.start ?? 0;
    this.selectionDirection = props.direction || "none";
    this.scrollTop = props.scrollTop ?? 0;
    this.scrollLeft = props.scrollLeft ?? 0;
    this.disabled = Boolean(props.disabled);
    this.readOnly = Boolean(props.readOnly);
    this.isContentEditable = Boolean(props.contentEditable);
    this.isConnected = false;
    this.id = props.id || "";
    if (props.id) this.setAttribute("id", props.id);
    if (props.type) this.setAttribute("type", props.type);
    if (props.contentEditable) this.setAttribute("contenteditable", "true");
    Object.entries(props.attributes || {}).forEach(([name, value]) => this.setAttribute(name, value));
  }

  getAttribute(name) {
    return Object.prototype.hasOwnProperty.call(this.attributes, name) ? this.attributes[name] : null;
  }

  setAttribute(name, value) {
    this.attributes[name] = String(value);
  }

  appendChild(child) {
    child.parentNode = this;
    child.parentElement = this;
    this.children.push(child);
    const attach = (node) => {
      node.ownerDocument = this.ownerDocument;
      node.isConnected = this.isConnected;
      node.children.forEach(attach);
    };
    attach(child);
    return child;
  }

  removeChildren() {
    this.children.forEach((child) => markConnected(child, false));
    this.children = [];
  }

  focus() {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }

  setSelectionRange(start, end, direction) {
    this.selectionStart = start;
    this.selectionEnd = end;
    this.selectionDirection = direction || "none";
  }

  get previousElementSibling() {
    if (!this.parentNode) return null;
    const index = this.parentNode.children.indexOf(this);
    return index > 0 ? this.parentNode.children[index - 1] : null;
  }
}

function markConnected(node, connected) {
  node.isConnected = connected;
  node.children.forEach((child) => markConnected(child, connected));
}

function unescapeAttribute(value) {
  return String(value).replace(/\\(.)/g, "$1");
}

function byTagIndex(node) {
  if (!node.parentNode) return 1;
  const sameTag = node.parentNode.children.filter((child) => child.tagName === node.tagName);
  return sameTag.indexOf(node) + 1;
}

function matchesSimple(node, part) {
  let spec = part.trim();
  if (!spec) return false;
  const idMatch = spec.match(/^#(.+)$/);
  if (idMatch) return node.id === unescapeAttribute(idMatch[1]);
  let tag = spec;
  let nth = null;
  const nthMatch = spec.match(/:nth-of-type\((\d+)\)$/);
  if (nthMatch) {
    nth = Number(nthMatch[1]);
    tag = spec.slice(0, nthMatch.index);
  }
  const attributes = [];
  const attrRe = /\[([^\]=]+)(?:="((?:\\.|[^"])*)")?\]/g;
  let attrMatch;
  while ((attrMatch = attrRe.exec(tag))) {
    attributes.push({ name: attrMatch[1].trim(), value: attrMatch[2] === undefined ? null : unescapeAttribute(attrMatch[2]) });
  }
  tag = tag.replace(attrRe, "").trim();
  if (tag && tag !== "*" && node.tagName !== tag.toUpperCase()) return false;
  if (nth !== null && byTagIndex(node) !== nth) return false;
  return attributes.every(({ name, value }) => {
    const actual = node.getAttribute(name);
    if (actual === null) return false;
    return value === null || actual === value;
  });
}

function descendants(node) {
  const out = [];
  node.children.forEach((child) => {
    out.push(child);
    out.push(...descendants(child));
  });
  return out;
}

class FakeDocument {
  constructor() {
    this.listeners = {};
    this.documentElement = new FakeNode("html");
    this.documentElement.isConnected = true;
    this.body = new FakeNode("body");
    this.body.isConnected = true;
    this.body.ownerDocument = this;
    this.documentElement.ownerDocument = this;
    this.documentElement.appendChild(this.body);
    this.activeElement = this.body;
    guard.install(this);
  }

  addEventListener(type, handler) {
    (this.listeners[type] ||= []).push(handler);
  }

  dispatch(type, target) {
    (this.listeners[type] || []).forEach((handler) => handler({ type, target }));
  }

  querySelectorAll(selector) {
    const found = [];
    selector.split(",").forEach((group) => {
      const chain = group.trim();
      if (!chain) return;
      if (chain.includes(" > ")) {
        const parts = chain.split(" > ").map((part) => part.trim());
        let current = descendants(this.documentElement).filter((node) => matchesSimple(node, parts[0]));
        for (let index = 1; index < parts.length; index += 1) {
          const next = [];
          current.forEach((parent) => {
            parent.children.forEach((child) => {
              if (matchesSimple(child, parts[index]) && !next.includes(child)) next.push(child);
            });
          });
          current = next;
        }
        found.push(...current);
      } else {
        found.push(...descendants(this.documentElement).filter((node) => matchesSimple(node, chain)));
      }
    });
    return [...new Set(found)];
  }

  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
}

function mount(doc, ...nodes) {
  nodes.forEach((node) => doc.body.appendChild(node));
  return nodes;
}

// ---------------------------------------------------------------------------

test("typing-guard.js parses", () => {
  const result = spawnSync(process.execPath, ["--check", jsPath], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("source is dependency-free ASCII", () => {
  assert.ok(/^[\x00-\x7f]*$/.test(source), "source contains non-ASCII characters");
  assert.doesNotMatch(source, /\bfetch\s*\(|\bimport\s*\(/);
});

test("isTextControl accepts text entry controls only", () => {
  ["textarea", "input"].forEach((tag) => {
    assert.equal(guard.isTextControl(new FakeNode(tag, tag === "input" ? { type: "text" } : {})), true);
  });
  ["search", "url", "email", "tel", "password", "number", "date"].forEach((type) => {
    assert.equal(guard.isTextControl(new FakeNode("input", { type })), true, `${type} inputs hold text`);
  });
  ["checkbox", "radio", "range", "color", "file", "submit", "button", "hidden"].forEach((type) => {
    assert.equal(guard.isTextControl(new FakeNode("input", { type })), false, `${type} inputs do not hold typed text`);
  });
  assert.equal(guard.isTextControl(new FakeNode("div", { contentEditable: true })), true);
  assert.equal(guard.isTextControl(new FakeNode("select")), false);
  assert.equal(guard.isTextControl(null), false);
});

test("isEditing is true only while an editable text control has focus", () => {
  const doc = new FakeDocument();
  const search = new FakeNode("input", { type: "search" });
  const checkbox = new FakeNode("input", { type: "checkbox" });
  const locked = new FakeNode("textarea", { readOnly: true });
  mount(doc, search, checkbox, locked);

  assert.equal(guard.isEditing(doc), false, "body focus is not typing");

  search.focus();
  assert.equal(guard.isEditing(doc), true);

  checkbox.focus();
  assert.equal(guard.isEditing(doc), false);

  locked.focus();
  assert.equal(guard.isEditing(doc), false, "a read-only field is not typing");

  const searchless = new FakeDocument();
  assert.equal(guard.isEditing(searchless), false);
});

test("capture keeps nothing when the focus is not in a text field", () => {
  const doc = new FakeDocument();
  const button = new FakeNode("button");
  mount(doc, button);
  button.focus();
  assert.equal(guard.capture(doc), null);
});

test("a stats rebuild restores typed text, focus, caret and scroll", () => {
  const doc = new FakeDocument();
  const before = new FakeNode("input", {
    id: "modelSearch",
    type: "search",
    value: "deep",
    start: 2,
    end: 4,
    direction: "backward",
    scrollTop: 6,
    attributes: { "aria-label": "Search models" }
  });
  mount(doc, before);
  before.focus();
  doc.dispatch("input", before);

  const snapshot = guard.capture(doc);
  assert.ok(snapshot, "the focused search field must be captured");
  assert.equal(snapshot.value, "deep");
  assert.equal(snapshot.edited, true);
  assert.equal(snapshot.path, "#modelSearch");

  // The stats poll replaced #content: the old field is gone and focus fell to body.
  doc.body.removeChildren();
  doc.activeElement = doc.body;
  const after = new FakeNode("input", { id: "modelSearch", type: "search", value: "" });
  mount(doc, after);

  assert.equal(guard.restore(snapshot, doc), true);
  assert.equal(after.value, "deep", "typed text must survive the rebuild");
  assert.equal(doc.activeElement, after, "focus must return to the field");
  assert.equal(after.selectionStart, 2, "caret start must be restored");
  assert.equal(after.selectionEnd, 4, "selection end must be restored");
  assert.equal(after.selectionDirection, "backward");
  assert.equal(after.scrollTop, 6);
});

test("a rebuilt field keeps a server-refreshed value the user never edited", () => {
  const doc = new FakeDocument();
  const before = new FakeNode("input", { id: "connectionKey", type: "password", value: "old-key" });
  mount(doc, before);
  before.focus();
  const snapshot = guard.capture(doc);
  assert.equal(snapshot.edited, false);

  doc.body.removeChildren();
  doc.activeElement = doc.body;
  const after = new FakeNode("input", { id: "connectionKey", type: "password", value: "new-key" });
  mount(doc, after);

  assert.equal(guard.restore(snapshot, doc), true);
  assert.equal(after.value, "new-key", "restore must not overwrite fresh data in an untouched field");
  assert.equal(doc.activeElement, after);
});

test("restore falls back to field attributes when the selector path changed", () => {
  const doc = new FakeDocument();
  const wrapper = new FakeNode("div");
  const before = new FakeNode("input", {
    type: "text",
    value: "sk-live",
    attributes: { "aria-label": "API key" }
  });
  wrapper.appendChild(before);
  mount(doc, wrapper);
  before.focus();
  doc.dispatch("input", before);
  const snapshot = guard.capture(doc);
  assert.equal(snapshot.key.ariaLabel, "API key");

  // Rebuilt with a different shape: the old path no longer resolves.
  doc.body.removeChildren();
  doc.activeElement = doc.body;
  const section = new FakeNode("section");
  const row = new FakeNode("div");
  const after = new FakeNode("input", {
    type: "text",
    value: "",
    attributes: { "aria-label": "API key" }
  });
  row.appendChild(after);
  section.appendChild(row);
  mount(doc, section);

  assert.equal(guard.restore(snapshot, doc), true);
  assert.equal(after.value, "sk-live");
  assert.equal(doc.activeElement, after);
});

test("restore is a no-op when the field did not come back", () => {
  const doc = new FakeDocument();
  const before = new FakeNode("textarea", { id: "gone", value: "draft" });
  mount(doc, before);
  before.focus();
  doc.dispatch("input", before);
  const snapshot = guard.capture(doc);

  doc.body.removeChildren();
  doc.activeElement = doc.body;
  mount(doc, new FakeNode("p"));

  assert.equal(guard.restore(snapshot, doc), false);
  assert.equal(guard.restore(null, doc), false);
  assert.equal(guard.restore(snapshot, null), false);
});

test("restore does not steal focus that the rebuild placed elsewhere", () => {
  const doc = new FakeDocument();
  const before = new FakeNode("textarea", { id: "draft", value: "half typed" });
  mount(doc, before);
  before.focus();
  doc.dispatch("input", before);
  const snapshot = guard.capture(doc);

  doc.body.removeChildren();
  doc.activeElement = doc.body;
  const after = new FakeNode("textarea", { id: "draft", value: "" });
  const next = new FakeNode("button");
  mount(doc, after, next);
  next.focus();

  assert.equal(guard.restore(snapshot, doc), true);
  assert.equal(doc.activeElement, next, "an explicitly focused control must keep focus");
  assert.equal(after.value, "half typed", "the unsubmitted text is still put back");
});

test("duplicate ids are disambiguated by position", () => {
  const doc = new FakeDocument();
  const first = new FakeNode("div", { id: "content" });
  const second = new FakeNode("div", { id: "content" });
  const field = new FakeNode("textarea", { value: "one" });
  second.appendChild(field);
  mount(doc, first, second);
  field.focus();
  doc.dispatch("input", field);

  const snapshot = guard.capture(doc);
  assert.equal(snapshot.key.id, "", "the field itself has no id");
  assert.match(snapshot.path, /nth-of-type/);

  doc.body.removeChildren();
  doc.activeElement = doc.body;
  const first2 = new FakeNode("div", { id: "content" });
  const second2 = new FakeNode("div", { id: "content" });
  const rebuilt = new FakeNode("textarea", { value: "" });
  second2.appendChild(rebuilt);
  mount(doc, first2, second2);

  assert.equal(guard.restore(snapshot, doc), true);
  assert.equal(doc.activeElement, rebuilt);
  assert.equal(rebuilt.value, "one");
});
