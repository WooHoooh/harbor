/* Harbor typing guard
 * Keeps in-progress typing alive while Harbor rebuilds the current view.
 *
 * Browser:
 *   <script src="typing-guard.js"></script>
 *   window.HarborTypingGuard.capture(document)
 *
 * CommonJS:
 *   const typingGuard = require("./public/typing-guard.js");
 *
 * The stats poll replaces #content wholesale. Without a guard the focused field
 * is removed from the document, the browser drops focus to <body>, and the
 * caret, selection and any text that only lived in the DOM are lost mid-word.
 *
 * isEditing(doc)
 *   True while the user's focus sits in a text-entry control (textarea, a
 *   text-like input, or a contenteditable element).
 *
 * capture(doc)
 *   Returns a snapshot of the focused text control or null:
 *   { path, key, value, edited, start, end, direction, scrollTop, scrollLeft }.
 *   `path` is a selector that finds the same control after the view is rebuilt;
 *   `key` holds field attributes used as a fallback when the path is gone.
 *
 * restore(snapshot, doc)
 *   Finds the same control in the rebuilt DOM, puts focus and the caret back
 *   and, when the user actually edited the field, restores the text too. Returns
 *   true when a control was found. Restoring the text only for edited fields
 *   avoids overwriting a value the server refreshed while the field was merely
 *   focused.
 *
 * install(doc)
 *   Starts recording edited fields. Called automatically in the browser and safe
 *   to call more than once.
 */
(function (root, factory) {
  "use strict";

  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.HarborTypingGuard = factory();
  }
})(typeof window !== "undefined" ? window : typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  var TEXT_INPUT_TYPES = {
    text: true,
    search: true,
    url: true,
    email: true,
    tel: true,
    password: true,
    number: true,
    date: true,
    "datetime-local": true,
    month: true,
    week: true,
    time: true
  };
  var KEY_ATTRIBUTES = ["data-keybind", "name", "aria-label", "placeholder"];
  var MAX_PATH_DEPTH = 40;
  var MIN_FALLBACK_SCORE = 6;

  var edited = typeof WeakMap === "function" ? new WeakMap() : null;
  var editedFallback = [];
  var installedDocuments = [];

  function currentDocument() {
    if (typeof document !== "undefined" && document) return document;
    return null;
  }

  function tagOf(node) {
    return String((node && node.tagName) || "").toLowerCase();
  }

  function attribute(node, name) {
    if (!node || typeof node.getAttribute !== "function") return "";
    var value = node.getAttribute(name);
    return value === null || value === undefined ? "" : String(value);
  }

  function inputType(node) {
    var type = attribute(node, "type");
    if (!type && node && typeof node.type === "string") type = node.type;
    type = String(type || "text").toLowerCase();
    return type || "text";
  }

  function isTextControl(node) {
    if (!node || node.nodeType !== 1) return false;
    var tag = tagOf(node);
    if (tag === "textarea") return true;
    if (tag === "input") return TEXT_INPUT_TYPES[inputType(node)] === true;
    return node.isContentEditable === true;
  }

  function isEditable(node) {
    if (!isTextControl(node)) return false;
    if (node.disabled === true || node.readOnly === true) return false;
    if (node.isConnected === false) return false;
    if (attribute(node, "aria-hidden") === "true") return false;
    return true;
  }

  function isEditing(doc) {
    doc = doc || currentDocument();
    if (!doc) return false;
    var active = doc.activeElement;
    if (!active || active === doc.body || active === doc.documentElement) return false;
    return isEditable(active);
  }

  function markEdited(node) {
    if (!isEditable(node)) return;
    if (edited) edited.set(node, true);
    else if (editedFallback.indexOf(node) < 0) editedFallback.push(node);
  }

  function wasEdited(node) {
    if (!node) return false;
    if (edited) return edited.has(node);
    return editedFallback.indexOf(node) >= 0;
  }

  function remember(event) {
    if (!event) return;
    markEdited(event.target);
  }

  function install(doc) {
    doc = doc || currentDocument();
    if (!doc || typeof doc.addEventListener !== "function") return;
    if (installedDocuments.indexOf(doc) >= 0) return;
    installedDocuments.push(doc);
    doc.addEventListener("input", remember, true);
    doc.addEventListener("change", remember, true);
  }

  function escapeIdentifier(value) {
    var text = String(value);
    if (typeof CSS !== "undefined" && CSS && typeof CSS.escape === "function") return CSS.escape(text);
    return text.replace(/[^a-zA-Z0-9_-]/g, "\\$&");
  }

  function escapeAttributeValue(value) {
    return String(value).replace(/["\\]/g, "\\$&");
  }

  function matchCount(doc, selector) {
    if (!doc || typeof doc.querySelectorAll !== "function") return 0;
    try {
      var list = doc.querySelectorAll(selector);
      return list ? list.length : 0;
    } catch (error) {
      return 0;
    }
  }

  function parentNodeOf(node) {
    if (!node) return null;
    if (node.parentElement) return node.parentElement;
    var parent = node.parentNode;
    return parent && parent.nodeType === 1 ? parent : null;
  }

  function pathFor(node, doc) {
    if (!node || node.nodeType !== 1) return "";
    doc = doc || currentDocument();
    var tag = tagOf(node);
    var direct = [];
    var id = node.id ? String(node.id) : "";
    if (id && matchCount(doc, "#" + escapeIdentifier(id)) === 1) direct.push("#" + escapeIdentifier(id));
    if (!direct.length) {
      for (var index = 0; index < KEY_ATTRIBUTES.length; index += 1) {
        var value = attribute(node, KEY_ATTRIBUTES[index]);
        if (!value) continue;
        var selector = tag + "[" + KEY_ATTRIBUTES[index] + "=\"" + escapeAttributeValue(value) + "\"]";
        if (matchCount(doc, selector) === 1) {
          direct.push(selector);
          break;
        }
      }
    }
    if (direct.length) return direct[0];

    // No unique field attribute: walk up to body (or the nearest uniquely named
    // ancestor such as #content) and describe the position with :nth-of-type.
    var parts = [];
    var current = node;
    var depth = 0;
    while (current && current.nodeType === 1 && depth < MAX_PATH_DEPTH) {
      depth += 1;
      var currentId = current.id ? String(current.id) : "";
      if (currentId && matchCount(doc, "#" + escapeIdentifier(currentId)) === 1) {
        parts.unshift("#" + escapeIdentifier(currentId));
        break;
      }
      if (doc && current === doc.body) {
        parts.unshift("body");
        break;
      }
      var parent = parentNodeOf(current);
      if (!parent) {
        parts.unshift(tagOf(current));
        break;
      }
      var position = 1;
      var sibling = current.previousElementSibling;
      while (sibling) {
        if (tagOf(sibling) === tagOf(current)) position += 1;
        sibling = sibling.previousElementSibling;
      }
      parts.unshift(tagOf(current) + ":nth-of-type(" + position + ")");
      current = parent;
    }
    return parts.join(" > ");
  }

  function keyFor(node) {
    return {
      tag: tagOf(node),
      id: node && node.id ? String(node.id) : "",
      type: inputType(node),
      name: attribute(node, "name"),
      keybind: attribute(node, "data-keybind"),
      ariaLabel: attribute(node, "aria-label"),
      placeholder: attribute(node, "placeholder")
    };
  }

  function scoreKey(key, node) {
    if (!isEditable(node)) return -1;
    var score = 0;
    if (key.tag && key.tag === tagOf(node)) score += 2;
    if (key.id && key.id === String(node.id || "")) score += 40;
    if (key.keybind && key.keybind === attribute(node, "data-keybind")) score += 24;
    if (key.name && key.name === attribute(node, "name")) score += 16;
    if (key.ariaLabel && key.ariaLabel === attribute(node, "aria-label")) score += 8;
    if (key.placeholder && key.placeholder === attribute(node, "placeholder")) score += 4;
    if (key.type && key.type === inputType(node)) score += 1;
    return score;
  }

  function findByKey(key, doc) {
    if (!doc || typeof doc.querySelectorAll !== "function") return null;
    var nodes;
    try {
      nodes = doc.querySelectorAll("input, textarea, [contenteditable]");
    } catch (error) {
      return null;
    }
    if (!nodes) return null;
    var best = null;
    var bestScore = 0;
    Array.prototype.forEach.call(nodes, function (node) {
      var score = scoreKey(key, node);
      if (score > bestScore) {
        bestScore = score;
        best = node;
      }
    });
    return bestScore >= MIN_FALLBACK_SCORE ? best : null;
  }

  function resolve(snapshot, doc) {
    var node = null;
    if (snapshot.path && doc && typeof doc.querySelector === "function") {
      try {
        node = doc.querySelector(snapshot.path);
      } catch (error) {
        node = null;
      }
    }
    if (node && isEditable(node)) return node;
    return findByKey(snapshot.key || {}, doc);
  }

  function numberOrNull(value) {
    return typeof value === "number" && isFinite(value) ? value : null;
  }

  function capture(doc) {
    doc = doc || currentDocument();
    if (!doc) return null;
    var active = doc.activeElement;
    if (!isEditable(active)) return null;
    var start = null;
    var end = null;
    var direction = "none";
    try {
      start = numberOrNull(active.selectionStart);
      end = numberOrNull(active.selectionEnd);
      if (active.selectionDirection === "backward" || active.selectionDirection === "forward") direction = active.selectionDirection;
    } catch (error) {
      start = null;
      end = null;
    }
    return {
      path: pathFor(active, doc),
      key: keyFor(active),
      value: typeof active.value === "string" ? active.value : null,
      edited: wasEdited(active),
      start: start,
      end: end,
      direction: direction,
      scrollTop: numberOrNull(active.scrollTop),
      scrollLeft: numberOrNull(active.scrollLeft)
    };
  }

  // Do not steal focus from a control the rebuild deliberately focused. A
  // removed field leaves activeElement on body (or on the detached node), which
  // is the case the guard exists for.
  function canTakeFocus(doc, node) {
    var active = doc.activeElement;
    if (!active || active === doc.body || active === doc.documentElement) return true;
    if (active === node) return true;
    return active.isConnected === false;
  }

  function restore(snapshot, doc) {
    if (!snapshot) return false;
    doc = doc || currentDocument();
    if (!doc) return false;
    var node = resolve(snapshot, doc);
    if (!node) return false;

    if (snapshot.edited && snapshot.value !== null && typeof node.value === "string" && node.value !== snapshot.value) {
      node.value = snapshot.value;
    }

    if (!canTakeFocus(doc, node)) {
      if (snapshot.scrollTop !== null && typeof node.scrollTop === "number") node.scrollTop = snapshot.scrollTop;
      if (snapshot.scrollLeft !== null && typeof node.scrollLeft === "number") node.scrollLeft = snapshot.scrollLeft;
      return true;
    }

    try {
      if (typeof node.focus === "function") node.focus({ preventScroll: true });
    } catch (error) {
      try {
        if (typeof node.focus === "function") node.focus();
      } catch (error2) {
        return false;
      }
    }

    if (snapshot.start !== null && typeof node.setSelectionRange === "function") {
      var length = typeof node.value === "string" ? node.value.length : 0;
      var start = Math.max(0, Math.min(snapshot.start, length));
      var end = snapshot.end === null ? start : Math.max(start, Math.min(snapshot.end, length));
      try {
        node.setSelectionRange(start, end, snapshot.direction);
      } catch (error3) {
        /* Some input types do not support a selection range. */
      }
    }
    if (snapshot.scrollTop !== null && typeof node.scrollTop === "number") node.scrollTop = snapshot.scrollTop;
    if (snapshot.scrollLeft !== null && typeof node.scrollLeft === "number") node.scrollLeft = snapshot.scrollLeft;
    return true;
  }

  var api = {
    isTextControl: isTextControl,
    isEditable: isEditable,
    isEditing: isEditing,
    pathFor: pathFor,
    capture: capture,
    restore: restore,
    install: install
  };

  if (typeof document !== "undefined" && document) install(document);

  return api;
});
