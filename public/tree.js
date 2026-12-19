/* Harbor Tree — standalone orchestration map.
   API: window.HarborTree = { mount(container, state, opts), update(state, opts), destroy() }
   No dependencies. Styles live in tree.css. */
(function () {
  "use strict";

  var SVG_NS = "http://www.w3.org/2000/svg";
  var WIDE_BREAKPOINT = 720;
  var MIN_SCALE = 0.25;
  var MAX_SCALE = 2.4;
  var CARD_SHEET_WIDTH = 760;
  var HINT_DELAY = 220;

  var RUNNING_STATUSES = new Set([
    "running", "active", "live", "working", "busy", "in_progress",
    "streaming", "executing", "thinking"
  ]);
  var STARTING_STATUSES = new Set(["starting", "pending", "queued", "initializing", "configured"]);

  var PROVIDER_NAMES = {
    claude: "Claude",
    codex: "Codex",
    opencode: "OpenCode",
    deepai: "DeepAI",
    freebuff: "Freebuff",
    cursor: "Cursor",
    gemini: "Gemini",
    google: "Google",
    anthropic: "Anthropic",
    openai: "OpenAI",
    mistral: "Mistral",
    xai: "xAI",
    groq: "Groq",
    ollama: "Ollama"
  };

  var PROVIDER_ORDER = {
    claude: 0,
    codex: 1,
    opencode: 2,
    deepai: 3,
    freebuff: 4,
    cursor: 5,
    gemini: 6,
    google: 7,
    anthropic: 8,
    openai: 9,
    mistral: 10,
    xai: 11,
    groq: 12,
    ollama: 13
  };

  var PROVIDER_GLYPHS = {
    claude: [
      ["path", { d: "M12 3v18M3 12h18M6.2 6.2l11.6 11.6M17.8 6.2 6.2 17.8" }]
    ],
    codex: [
      ["path", { d: "M4.5 7.5 9.5 12l-5 4.5M13 16.5h6.5" }]
    ],
    opencode: [
      ["path", { d: "M9 5 3.5 12 9 19M15 5l5.5 7L15 19" }]
    ],
    deepai: [
      ["path", { d: "M12 2.8c1.25 6.2 2.2 7.15 8.4 8.4-6.2 1.25-7.15 2.2-8.4 8.4-1.25-6.2-2.2-7.15-8.4-8.4 6.2-1.25 7.15-2.2 8.4-8.4Z", fill: "currentColor", stroke: "none" }]
    ],
    freebuff: [
      ["path", { d: "M4 7h16M4 12h10M4 17h16" }]
    ],
    cursor: [
      ["path", { d: "M5 3.5 19 12l-6.2 1.8L9.5 20Z" }]
    ]
  };

  var MODEL_GLYPH = [
    ["path", { d: "M12 3.2 19 7.4v9.2L12 20.8 5 16.6V7.4Z" }],
    ["path", { d: "M5 7.4l7 4.2 7-4.2M12 11.6v9.2" }]
  ];

  var PROJECT_GLYPH = [
    ["path", { d: "M3.5 6.5h6l2 2h9v10h-17Z" }]
  ];

  var CHAT_ICON = [
    ["path", { d: "M20.5 14.5a3.5 3.5 0 0 1-3.5 3.5H9l-5.5 3V7.5A3.5 3.5 0 0 1 7 4h10a3.5 3.5 0 0 1 3.5 3.5Z" }]
  ];

  var CODE_ICON = [
    ["path", { d: "M8.5 6 3.5 12l5 6M15.5 6l5 6-5 6" }]
  ];

  var CLOSE_ICON = [
    ["path", { d: "M18 6 6 18M6 6l12 12" }]
  ];

  var MINUS_ICON = [
    ["path", { d: "M5 12h14" }]
  ];

  var PLUS_ICON = [
    ["path", { d: "M12 5v14M5 12h14" }]
  ];

  var FIT_ICON = [
    ["path", { d: "M8 3H4a1 1 0 0 0-1 1v4M16 3h4a1 1 0 0 1 1 1v4M8 21H4a1 1 0 0 1-1-1v-4M16 21h4a1 1 0 0 0 1-1v-4" }]
  ];

  var ARROW_ICON = [
    ["path", { d: "M7 17 17 7M8 7h9v9" }]
  ];

  var PIN_ICON = [
    ["path", { d: "M9 4h6l-1 5 4 3v2H6v-2l4-3-1-5Z" }],
    ["path", { d: "M12 14v6" }]
  ];

  var EDIT_ICON = [
    ["path", { d: "M4 20h4l10-10-4-4L4 16v4Z" }],
    ["path", { d: "M13.5 6.5l4 4" }]
  ];

  var TRASH_ICON = [
    ["path", { d: "M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13" }],
    ["path", { d: "M10 11v5M14 11v5" }]
  ];

  var RESTORE_ICON = [
    ["path", { d: "M3 12a9 9 0 1 0 3-6.7" }],
    ["path", { d: "M3 4v5h5" }]
  ];

  var COPY_ICON = [
    ["rect", { x: "9", y: "9", width: "11", height: "11", rx: "2" }],
    ["path", { d: "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" }]
  ];

  var EYE_ICON = [
    ["path", { d: "M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" }],
    ["circle", { cx: "12", cy: "12", r: "3" }]
  ];

  var MORE_ICON = [
    ["circle", { cx: "5", cy: "12", r: "1.4", fill: "currentColor" }],
    ["circle", { cx: "12", cy: "12", r: "1.4", fill: "currentColor" }],
    ["circle", { cx: "19", cy: "12", r: "1.4", fill: "currentColor" }]
  ];

  var DEFAULT_PRUNE_MINUTES = 45;
  var DEFAULT_STORAGE_KEY = "harbor.tree.v1";
  var activeInstance = null;
  var uid = 0;

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function svgEl(tag, attrs) {
    var node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      Object.keys(attrs).forEach(function (key) {
        node.setAttribute(key, attrs[key]);
      });
    }
    return node;
  }

  function attr(node, name, value) {
    node.setAttribute(name, value);
    return node;
  }

  function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function textValue(value) {
    if (typeof value === "string") return value.trim();
    if (typeof value === "number" && Number.isFinite(value)) return String(value);
    return "";
  }

  function normalizeKey(value) {
    return textValue(value).toLowerCase().replace(/[^a-z0-9]/g, "");
  }

  function normalizeStatusKey(value) {
    return textValue(value).toLowerCase().replace(/[\s-]+/g, "_");
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function toDate(value) {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value === "number" && Number.isFinite(value)) {
      var ms = Math.abs(value) < 100000000000 ? value * 1000 : value;
      var numericDate = new Date(ms);
      return Number.isNaN(numericDate.getTime()) ? null : numericDate;
    }
    if (typeof value === "string" && /^\d+$/.test(value.trim())) {
      return toDate(Number(value.trim()));
    }
    var date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function relativeTime(value) {
    var date = toDate(value);
    if (!date) return "";
    var difference = Date.now() - date.getTime();
    if (difference < 0) return "just now";
    var seconds = Math.floor(difference / 1000);
    if (seconds < 45) return "just now";
    var minutes = Math.floor(seconds / 60);
    if (minutes < 1) return "just now";
    if (minutes < 60) return minutes + "m ago";
    var hours = Math.floor(minutes / 60);
    if (hours < 24) return hours + "h ago";
    var days = Math.floor(hours / 24);
    if (days < 30) return days + "d ago";
    return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  }

  function fullTime(value) {
    var date = toDate(value);
    if (!date) return "";
    return date.toLocaleString(undefined, {
      year: "numeric", month: "short", day: "numeric",
      hour: "numeric", minute: "2-digit"
    });
  }

  function statusTone(status) {
    var key = normalizeStatusKey(status);
    if (/error|fail|offline|unavailable|invalid|denied|disconnected|expired|blocked/.test(key)) return "error";
    if (RUNNING_STATUSES.has(key)) return "live";
    if (STARTING_STATUSES.has(key)) return "starting";
    return "idle";
  }

  function statusLabel(status) {
    var raw = textValue(status);
    if (!raw) return "Not reported";
    var spaced = raw.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
    return spaced.charAt(0).toUpperCase() + spaced.slice(1);
  }

  function countLabel(value) {
    return value + (value === 1 ? " agent" : " agents");
  }

  function providerLabel(id, name) {
    var given = textValue(name);
    var mapped = PROVIDER_NAMES[normalizeKey(id)] || PROVIDER_NAMES[normalizeKey(given)];
    if (given && given.toLowerCase() !== textValue(id).toLowerCase()) return given;
    return mapped || given || textValue(id) || "Unknown provider";
  }

  function effortLabel(value) {
    var effort = textValue(value);
    if (!effort) return "";
    return /effort$/i.test(effort) ? effort : effort + " effort";
  }

  function initialsFor(name) {
    var clean = textValue(name).replace(/[^\p{L}\p{N}\s]/gu, " ").trim();
    if (!clean) return "?";
    var words = clean.split(/\s+/).filter(Boolean);
    var letters = words.length > 1
      ? words[0].slice(0, 1) + words[1].slice(0, 1)
      : clean.slice(0, 2);
    return letters.toLocaleLowerCase();
  }

  function projectName(agent) {
    if (textValue(agent.project)) return textValue(agent.project);
    if (textValue(agent.cwd)) {
      var parts = textValue(agent.cwd).split(/[\\/]/).filter(Boolean);
      if (parts.length) return parts[parts.length - 1];
    }
    return "No project";
  }

  function uniqueJoin(parts, separator) {
    var seen = new Set();
    var output = [];
    parts.forEach(function (part) {
      var value = textValue(part);
      if (!value || seen.has(value)) return;
      seen.add(value);
      output.push(value);
    });
    return output.join(separator);
  }

  function safeHref(value) {
    var raw = textValue(value);
    if (!raw) return null;
    var compact = raw.replace(/[\u0000-\u0020]+/g, "").toLowerCase();
    if (compact.indexOf("javascript:") === 0 || compact.indexOf("vbscript:") === 0 ||
        compact.indexOf("data:") === 0 || compact.indexOf("blob:") === 0) return null;
    var protocol = raw.match(/^([a-z][a-z0-9+.-]*):/i);
    if (protocol) {
      var scheme = protocol[1].toLowerCase();
      if (scheme === "file" && !/^file:\/\//i.test(raw)) return null;
      if (!/^[a-z][a-z0-9+.-]*$/i.test(scheme)) return null;
    }
    try {
      return new URL(raw, window.location.href).href;
    } catch (error) {
      return null;
    }
  }

  function safeImageSrc(value) {
    var raw = textValue(value);
    if (!raw) return null;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(raw)) return null;
    if (/[<>"']/.test(raw)) return null;
    return raw;
  }

  /* ---------- icons ---------- */

  function buildGlyph(parts, viewBox) {
    var svg = svgEl("svg", {
      viewBox: viewBox || "0 0 24 24",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "1.7",
      "stroke-linecap": "round",
      "stroke-linejoin": "round",
      "aria-hidden": "true",
      focusable: "false"
    });
    parts.forEach(function (part) {
      var child = svgEl(part[0], part[1]);
      svg.appendChild(child);
    });
    return svg;
  }

  var ALLOWED_SVG_TAGS = new Set([
    "svg", "g", "path", "circle", "rect", "line", "polyline", "polygon", "ellipse"
  ]);

  function cleanSvgNode(source, isRoot) {
    if (!source || source.nodeType !== 1) return null;
    var tag = source.localName ? source.localName.toLowerCase() : "";
    if (!ALLOWED_SVG_TAGS.has(tag)) return null;
    var out = svgEl(tag);
    var hasFill = false;
    var hasStroke = false;
    Array.from(source.attributes || []).forEach(function (attribute) {
      var name = attribute.name;
      var lower = name.toLowerCase();
      var value = attribute.value;
      if (lower.indexOf("on") === 0) return;
      if (lower === "style" || lower === "class" || lower === "id") return;
      if (lower === "href" || lower === "xlink:href" || lower === "src") return;
      if (isRoot && (lower === "width" || lower === "height")) return;
      if (lower === "fill") hasFill = true;
      if (lower === "stroke") hasStroke = true;
      if (lower === "fill" || lower === "stroke") {
        var colour = textValue(value).toLowerCase();
        if (colour && colour !== "none" && colour !== "currentcolor" &&
            colour !== "transparent" && colour !== "inherit") {
          value = "currentColor";
        }
      }
      out.setAttribute(name, value);
    });
    if (!hasFill && !hasStroke) out.setAttribute("fill", "currentColor");
    if (!hasFill && hasStroke) out.setAttribute("fill", "none");
    Array.from(source.childNodes || []).forEach(function (child) {
      if (child.nodeType === 3) {
        var content = child.nodeValue;
        if (content && content.trim()) out.appendChild(document.createTextNode(content));
        return;
      }
      if (child.nodeType !== 1) return;
      var cleaned = cleanSvgNode(child, false);
      if (cleaned) out.appendChild(cleaned);
    });
    if (isRoot) {
      out.setAttribute("width", "100%");
      out.setAttribute("height", "100%");
      if (!out.getAttribute("preserveAspectRatio")) out.setAttribute("preserveAspectRatio", "xMidYMid meet");
      out.setAttribute("aria-hidden", "true");
      out.setAttribute("focusable", "false");
    }
    return out;
  }

  function svgFromMarkup(markup) {
    var source = textValue(markup);
    if (!source || source.indexOf("<svg") === -1) return null;
    if (/<script|foreignobject|javascript:|vbscript:|data:text\/html/i.test(source)) return null;
    var parsed;
    try {
      parsed = new DOMParser().parseFromString(source, "image/svg+xml");
    } catch (error) {
      return null;
    }
    if (!parsed || parsed.getElementsByTagName("parsererror").length) return null;
    var root = parsed.documentElement;
    if (!root || !root.localName || root.localName.toLowerCase() !== "svg") return null;
    return cleanSvgNode(root, true);
  }

  function coerceIcon(value) {
    if (!value) return null;
    if (typeof Element !== "undefined" && value instanceof Element) {
      if (value.localName && value.localName.toLowerCase() === "svg") {
        return cleanSvgNode(value, true);
      }
      var nested = value.querySelector ? value.querySelector("svg") : null;
      return nested ? cleanSvgNode(nested, true) : null;
    }
    if (Array.isArray(value)) {
      var pairs = value.every(function (part) {
        return Array.isArray(part) && typeof part[0] === "string" && isRecord(part[1]);
      });
      return pairs ? buildGlyph(value) : null;
    }
    if (isRecord(value)) {
      return coerceIcon(value.svg || value.markup || value.html || value.icon || value.paths);
    }
    if (typeof value === "string") {
      var trimmed = value.trim();
      if (trimmed.charAt(0) === "{" || trimmed.charAt(0) === "[") {
        try {
          return coerceIcon(JSON.parse(trimmed));
        } catch (error) {
          return null;
        }
      }
      return svgFromMarkup(trimmed);
    }
    return null;
  }

  function globalIcon(kind, id) {
    if (typeof window === "undefined") return null;
    if (typeof window.harborIconSvg === "function") {
      var markup = null;
      try {
        markup = window.harborIconSvg(kind, id);
      } catch (error0) {
        markup = null;
      }
      var fromMarkup = coerceIcon(markup);
      if (fromMarkup) return fromMarkup;
    }
    if (typeof window.harborIcon === "function") {
      var result = null;
      try {
        result = window.harborIcon(kind, id);
      } catch (error) {
        result = null;
      }
      var node = coerceIcon(result);
      if (node) return node;
      try {
        node = coerceIcon(window.harborIcon(String(id), kind));
      } catch (error2) {
        node = null;
      }
      if (node) return node;
    }
    var registry = window.HARBOR_ICONS;
    if (!registry) return null;
    var keys = [kind, kind + "s", kind === "provider" ? "providers" : null,
      kind === "model" ? "models" : null].filter(Boolean);
    for (var index = 0; index < keys.length; index += 1) {
      var bucket = registry[keys[index]];
      if (!isRecord(bucket) && !Array.isArray(bucket)) continue;
      if (isRecord(bucket)) {
        var candidates = [
          bucket[id],
          bucket[normalizeKey(id)],
          bucket[String(id).toLowerCase()],
          bucket[kind + ":" + id]
        ];
        for (var candidateIndex = 0; candidateIndex < candidates.length; candidateIndex += 1) {
          var icon = coerceIcon(candidates[candidateIndex]);
          if (icon) return icon;
        }
      }
    }
    var directCandidates = [registry[kind + ":" + id], registry[id], registry[normalizeKey(id)]];
    for (var directIndex = 0; directIndex < directCandidates.length; directIndex += 1) {
      var direct = coerceIcon(directCandidates[directIndex]);
      if (direct) return direct;
    }
    return null;
  }

  function providerIcon(id, label) {
    var global = globalIcon("provider", id);
    if (global) return global;
    var key = normalizeKey(id) || normalizeKey(label);
    if (PROVIDER_GLYPHS[key]) return buildGlyph(PROVIDER_GLYPHS[key]);
    var fallback = el("span", "htree-mark-letter", initialsFor(label || id));
    fallback.setAttribute("aria-hidden", "true");
    return fallback;
  }

  function modelIcon(id, label) {
    var global = globalIcon("model", id);
    if (global) return global;
    if (normalizeKey(id) || normalizeKey(label)) return buildGlyph(MODEL_GLYPH);
    return buildGlyph(MODEL_GLYPH);
  }

  function genericIcon(parts) {
    return buildGlyph(parts);
  }

  function harborWave() {
    var svg = svgEl("svg", {
      viewBox: "0 0 32 32",
      fill: "none",
      stroke: "currentColor",
      "stroke-width": "2.2",
      "stroke-linecap": "round",
      "aria-hidden": "true",
      focusable: "false"
    });
    svg.appendChild(svgEl("path", { d: "M9.5 8.5v15M22.5 8.5v15" }));
    svg.appendChild(svgEl("path", { d: "M9.5 16.1c2.15-2 4.35-2 6.5 0s4.35 2 6.5 0" }));
    return svg;
  }

  function rootIconNode(root) {
    var icon = root && root.icon;
    if (icon) {
      if (typeof Element !== "undefined" && icon instanceof Element) {
        var copied = coerceIcon(icon);
        if (copied) return copied;
      }
      if (typeof icon === "string") {
        var markup = coerceIcon(icon);
        if (markup) return markup;
        var source = safeImageSrc(icon);
        if (source) {
          var image = el("img", "htree-root-img");
          image.src = source;
          image.alt = "";
          image.draggable = false;
          return image;
        }
      }
    }
    return harborWave();
  }

  function iconBox(kind, id, label, className) {
    var box = el("span", className || "htree-node-icon");
    box.setAttribute("aria-hidden", "true");
    var icon;
    if (kind === "provider") icon = providerIcon(id, label);
    else if (kind === "model") icon = modelIcon(id, label);
    else icon = genericIcon(MODEL_GLYPH);
    box.appendChild(icon);
    return box;
  }

  function cleanName(value) {
    return textValue(value).replace(/\s+/g, " ").slice(0, 80).trim();
  }

  function readStored(key) {
    try {
      var raw = window.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    } catch (error) {
      return null;
    }
  }

  function writeStored(key, value) {
    try {
      window.localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (error) {
      return false;
    }
  }

  function readStoredIds(key) {
    var stored = readStored(key);
    if (!Array.isArray(stored)) return [];
    return stored.filter(function (id) { return typeof id === "string" && id.trim(); });
  }

  function readStoredNames(key) {
    var stored = readStored(key);
    var names = {};
    if (!isRecord(stored)) return names;
    Object.keys(stored).forEach(function (id) {
      var cleaned = cleanName(stored[id]);
      if (id && cleaned) names[id] = cleaned;
    });
    return names;
  }

  function copyText(value) {
    try {
      var area = el("textarea");
      area.value = value;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.left = "-9999px";
      area.style.top = "0";
      document.body.appendChild(area);
      area.select();
      var copied = document.execCommand("copy");
      area.remove();
      return copied;
    } catch (error) {
      return false;
    }
  }

  /* ---------- data ---------- */

  function normalizeAgents(input, liveOnly) {
    var source = Array.isArray(input)
      ? input
      : (isRecord(input) && Array.isArray(input.agents) ? input.agents : []);
    var seen = new Set();
    var agents = source.filter(isRecord).map(function (raw, index) {
      var providerId = textValue(raw.provider) || normalizeKey(raw.providerName);
      var providerName = providerLabel(providerId, raw.providerName);
      var status = textValue(raw.status) || textValue(raw.state) || "unknown";
      var statusKey = normalizeStatusKey(status);
      var running = RUNNING_STATUSES.has(statusKey);
      var starting = STARTING_STATUSES.has(statusKey);
      var updated = raw.updatedAt || raw.lastActivityAt || raw.lastSeenAt || raw.startedAt || null;
      var updatedDate = toDate(updated);
      var name = textValue(raw.title) || textValue(raw.name) || textValue(raw.task) ||
        (textValue(raw.modelName) || textValue(raw.model) || providerName) + " run";
      var id = textValue(raw.id) || textValue(raw.threadId) || "agent-" + index;
      if (seen.has(id)) id = id + "-" + index;
      seen.add(id);
      return {
        id: id,
        raw: raw,
        name: name,
        originalName: name,
        task: textValue(raw.task),
        providerId: providerId || normalizeKey(providerName) || "unknown",
        providerName: providerName,
        model: textValue(raw.model),
        modelName: textValue(raw.modelName),
        modelLabel: textValue(raw.modelName) || textValue(raw.model),
        effort: textValue(raw.effort),
        status: status,
        statusKey: statusKey,
        tone: statusTone(status),
        running: running,
        starting: starting,
        active: running || starting,
        link: textValue(raw.link) || textValue(raw.url) || textValue(raw.href),
        threadId: textValue(raw.threadId),
        cwd: textValue(raw.cwd),
        project: textValue(raw.project),
        runtime: textValue(raw.runtime) || textValue(raw.host) || textValue(raw.source),
        host: textValue(raw.host),
        source: textValue(raw.source),
        updated: updated,
        updatedDate: updatedDate,
        updatedMs: updatedDate ? updatedDate.getTime() : 0,
        chatUrl: textValue(raw.chatUrl) || textValue(raw.chatLink),
        codeUrl: textValue(raw.codeUrl) || textValue(raw.codeLink) || textValue(raw.worktreeUrl),
        actions: isRecord(raw.actions) ? raw.actions : {},
        role: textValue(raw.role),
        lastMessage: textValue(raw.lastMessage),
        activity: isRecord(raw.activity) ? raw.activity : null,
        changedFiles: Array.isArray(raw.changedFiles) ? raw.changedFiles.filter(function (file) { return typeof file === "string" && file.trim(); }) : [],
        conversationId: textValue(raw.conversationId) || textValue(raw.threadId)
      };
    });
    if (liveOnly) {
      agents = agents.filter(function (agent) { return agent.active; });
    }
    agents.sort(function (left, right) {
      if (left.running !== right.running) return left.running ? -1 : 1;
      if (left.updatedMs !== right.updatedMs) return right.updatedMs - left.updatedMs;
      return left.name.localeCompare(right.name);
    });
    return agents;
  }

  function groupAgents(agents, groupBy) {
    var groups = new Map();
    agents.forEach(function (agent) {
      var key;
      var name;
      var iconKind;
      var iconId;
      if (groupBy === "project") {
        name = projectName(agent);
        key = "project:" + name.toLowerCase();
        iconKind = "project";
      } else if (groupBy === "status") {
        name = statusLabel(agent.status);
        key = "status:" + agent.statusKey;
        iconKind = "status";
      } else if (groupBy === "flat") {
        name = "Agents";
        key = "all";
        iconKind = null;
      } else {
        name = agent.providerName;
        key = "provider:" + (agent.providerId || normalizeKey(name));
        iconKind = "provider";
        iconId = agent.providerId;
      }
      if (!groups.has(key)) {
        groups.set(key, {
          key: key,
          name: name,
          iconKind: iconKind,
          iconId: iconId,
          agents: [],
          live: 0,
          starting: 0
        });
      }
      groups.get(key).agents.push(agent);
    });
    var list = Array.from(groups.values());
    list.forEach(function (group) {
      group.live = group.agents.filter(function (agent) { return agent.running; }).length;
      group.starting = group.agents.filter(function (agent) { return agent.starting; }).length;
    });
    list.sort(function (left, right) {
      if (groupBy === "provider") {
        var leftOrder = PROVIDER_ORDER[normalizeKey(left.iconId || left.name)];
        var rightOrder = PROVIDER_ORDER[normalizeKey(right.iconId || right.name)];
        var leftRank = leftOrder === undefined ? 100 : leftOrder;
        var rightRank = rightOrder === undefined ? 100 : rightOrder;
        if (leftRank !== rightRank) return leftRank - rightRank;
      }
      return left.name.localeCompare(right.name);
    });
    return list;
  }

  /* ---------- options and layout ---------- */

  function defaultOptions() {
    return {
      root: {
        name: "Buffy",
        role: "Orchestrator",
        runtime: "Harbor local runtime",
        host: (typeof window !== "undefined" && window.location.host) || "127.0.0.1",
        cwd: "",
        icon: null,
        chatUrl: "",
        codeUrl: ""
      },
      groupBy: "provider",
      liveOnly: false,
      chatHref: null,
      codeHref: null,
      hrefs: null,
      height: null,
      emptyMessage: "",
      onChat: null,
      onTreeChange: null,
      pruneAfterMinutes: DEFAULT_PRUNE_MINUTES,
      storageKey: DEFAULT_STORAGE_KEY
    };
  }

  function mergeOptions(base, next) {
    var output = Object.assign({}, base);
    if (!isRecord(next)) return output;
    Object.keys(next).forEach(function (key) {
      if (key === "root") {
        output.root = Object.assign({}, base.root || {}, isRecord(next.root) ? next.root : {});
      } else if (key === "hrefs") {
        output.hrefs = Object.assign({}, base.hrefs || {}, isRecord(next.hrefs) ? next.hrefs : {});
      } else {
        output[key] = next[key];
      }
    });
    if (["provider", "project", "status", "flat"].indexOf(output.groupBy) === -1) {
      output.groupBy = "provider";
    }
    output.liveOnly = Boolean(output.liveOnly);
    return output;
  }

  function computeWideLayout(groups, contentHeight, stageHeight) {
    var colW = 320;
    var colGap = 28;
    var nodeW = 300;
    var nodeH = 92;
    var headerH = 40;
    var nodeGap = 124;
    var count = Math.max(1, groups.length);
    var worldW = Math.max(760, count * colW + (count - 1) * colGap + 80);
    var rootWidth = 248;
    var rootTop = 24;
    var rootY = rootTop + 44;
    var rootBottom = rootTop + 88;
    var busY = rootBottom + 26;
    var headerY = busY + 38;
    var firstCenter = headerY + headerH + 30 + nodeH / 2;
    var startX = (worldW - (count * colW + (count - 1) * colGap)) / 2;
    var laidOut = groups.map(function (group, groupIndex) {
      var cx = startX + groupIndex * (colW + colGap) + colW / 2;
      var placed = group.agents.map(function (agent, index) {
        return { agent: agent, x: cx - nodeW / 2, y: firstCenter + index * nodeGap };
      });
      var lastY = placed.length ? placed[placed.length - 1].y : firstCenter;
      return {
        group: group,
        cx: cx,
        x: cx - nodeW / 2,
        width: nodeW,
        headerY: headerY,
        headerHeight: headerH,
        firstY: firstCenter,
        lastY: lastY,
        railTop: headerY + headerH,
        railBottom: lastY + nodeH / 2,
        centerY: (headerY + lastY) / 2,
        agents: placed,
        top: headerY,
        bottom: lastY + nodeH / 2
      };
    });
    var contentBottom = laidOut.length ? laidOut[laidOut.length - 1].bottom : rootBottom + 80;
    var worldH = Math.max(620, stageHeight || 0, contentBottom + 64);
    return {
      compact: false,
      worldW: worldW,
      worldH: worldH,
      rootX: worldW / 2,
      rootY: rootY,
      rootLeft: worldW / 2 - rootWidth / 2,
      rootTop: rootTop,
      rootBottom: rootBottom,
      rootWidth: rootWidth,
      busY: busY,
      nodeHeight: nodeH,
      headerHeight: headerH,
      groups: laidOut,
      contentH: contentBottom
    };
  }

  function computeCompactLayout(groups, stageWidth, stageHeight) {
    var worldW = Math.max(320, stageWidth || 390);
    var rootWidth = worldW - 32;
    var rootTop = 16;
    var rootY = rootTop + 38;
    var rootBottom = rootTop + 76;
    var railX = 22;
    var contentX = 42;
    var contentW = worldW - contentX - 14;
    var nodeH = 92;
    var headerH = 40;
    var nodeGap = 124;
    var groupTop = rootBottom + 58;
    var laidOut = groups.map(function (group) {
      var headerY = groupTop;
      var firstCenter = headerY + headerH + 28 + nodeH / 2;
      var placed = group.agents.map(function (agent, index) {
        return { agent: agent, x: contentX, y: firstCenter + index * nodeGap };
      });
      var lastY = placed.length ? placed[placed.length - 1].y : firstCenter;
      var bottom = lastY + nodeH / 2;
      var item = {
        group: group,
        cx: contentX + contentW / 2,
        x: contentX,
        width: contentW,
        headerY: headerY,
        headerHeight: headerH,
        headerCenterY: headerY + headerH / 2,
        firstY: firstCenter,
        lastY: lastY,
        railTop: headerY,
        railBottom: bottom,
        centerY: (headerY + bottom) / 2,
        agents: placed,
        top: headerY,
        bottom: bottom
      };
      groupTop = bottom + 34;
      return item;
    });
    var contentBottom = laidOut.length ? laidOut[laidOut.length - 1].bottom : rootBottom + 80;
    var worldH = Math.max(stageHeight || 0, 480, contentBottom + 64);
    return {
      compact: true,
      worldW: worldW,
      worldH: worldH,
      rootX: worldW / 2,
      rootY: rootY,
      rootLeft: (worldW - rootWidth) / 2,
      rootTop: rootTop,
      rootBottom: rootBottom,
      rootWidth: rootWidth,
      railX: railX,
      contentX: contentX,
      nodeHeight: nodeH,
      headerHeight: headerH,
      groups: laidOut,
      contentH: contentBottom
    };
  }

  function computeLayout(groups, stageWidth, stageHeight) {
    var compact = stageWidth > 0 && stageWidth < WIDE_BREAKPOINT;
    if (compact) return computeCompactLayout(groups, stageWidth, stageHeight);
    return computeWideLayout(groups, 0, stageHeight);
  }

  /* ---------- tree ---------- */

  function Tree(host, state, opts) {
    uid += 1;
    this.uid = uid;
    this.host = host;
    this.options = mergeOptions(defaultOptions(), opts);
    this.destroyed = false;
    this.renderedOnce = false;
    this.viewReady = false;
    this.autoFit = true;
    this.compact = false;
    this.view = { x: 0, y: 0, s: 1 };
    this.agents = [];
    this.rawCount = 0;
    this.groups = [];
    this.agentById = new Map();
    this.nodeEls = new Map();
    this.edgeMap = new Map();
    this.seenAgentIds = new Set();
    this.seenGroupKeys = new Set();
    this.newAgentIds = new Set();
    this.newGroupKeys = new Set();
    this.pinId = null;
    this.hoverId = null;
    this.focusId = null;
    this.cardActiveId = null;
    this.cardSignature = "";
    this.hideTimer = 0;
    this.cardAnchor = null;
    this.rootCopy = null;
    this.pointers = new Map();
    this.drag = null;
    this.pinch = null;
    this.resizeFrame = 0;
    this.lastStageWidth = null;
    this.cardTitleId = "harbor-tree-title-" + this.uid;
    this.cardId = "harbor-tree-card-" + this.uid;
    this.liveId = "harbor-tree-live-" + this.uid;

    this.storageKey = textValue(this.options.storageKey) || DEFAULT_STORAGE_KEY;
    this.pinnedIds = new Set(readStoredIds(this.storageKey + ".pins"));
    this.pinnedIds.delete("root"); // The root is always shown and cannot be pruned.
    this.removedIds = new Set(readStoredIds(this.storageKey + ".removed"));
    this.renames = readStoredNames(this.storageKey + ".renames");
    this.showRemoved = false;
    this.pruneMinutes = DEFAULT_PRUNE_MINUTES;
    this.hiddenByAge = 0;
    this.hiddenRemoved = 0;
    this.hiddenCount = 0;
    this.allAgents = [];
    this.lastState = state;
    this.lastSignature = "";
    this.pruneTimer = 0;
    this.skipNewAnimation = false;
    this.menu = null;
    this.menuAnchorId = null;
    this.dialog = null;
    this.toastEl = null;
    this.toastTimer = 0;
    this.longPressTimer = 0;
    this.longPressStart = null;
    this.suppressNextClick = 0;
    this.initShell();
    this.bindDocument();
    this.observeSize();
    this.update(state, null);
  }

  Tree.prototype.initShell = function () {
    var self = this;
    this.element = el("div", "htree");
    this.stage = el("div", "htree-stage");
    this.stage.setAttribute("role", "group");
    this.stage.setAttribute("aria-label", "Buffy orchestration tree");
    this.world = el("div", "htree-world");
    this.stage.appendChild(this.world);

    this.controls = el("div", "htree-controls");
    this.controls.setAttribute("role", "group");
    this.controls.setAttribute("aria-label", "Tree view controls");
    this.zoomOutButton = this.makeControl("Zoom out", MINUS_ICON, function () {
      self.zoomBy(1 / 1.22);
    });
    this.zoomLevel = el("span", "htree-zoom-level", "100%");
    this.zoomLevel.setAttribute("aria-live", "polite");
    this.zoomInButton = this.makeControl("Zoom in", PLUS_ICON, function () {
      self.zoomBy(1.22);
    });
    this.fitButton = this.makeControl("Fit tree to view", FIT_ICON, function () {
      self.fit();
    });
    this.controls.appendChild(this.zoomOutButton);
    this.controls.appendChild(this.zoomLevel);
    this.controls.appendChild(this.zoomInButton);
    this.controls.appendChild(el("span", "htree-controls-rule"));
    this.controls.appendChild(this.fitButton);
    this.controls.appendChild(el("span", "htree-controls-rule"));
    this.removedButton = el("button", "htree-removed-toggle");
    this.removedButton.type = "button";
    this.removedButton.hidden = true;
    this.removedButton.appendChild(genericIcon(EYE_ICON));
    this.removedLabel = el("span", "htree-removed-label", "Show removed");
    this.removedCount = el("span", "htree-removed-count", "0");
    this.removedButton.appendChild(this.removedLabel);
    this.removedButton.appendChild(this.removedCount);
    this.removedButton.addEventListener("click", function () {
      self.toggleRemoved();
    });
    this.controls.appendChild(this.removedButton);
    this.stage.appendChild(this.controls);

    var coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
    this.hint = el("p", "htree-hint", coarse ? "Tap for details · Hold a node for actions" : "Drag to pan · Scroll to zoom · Right-click a node for actions");
    this.stage.appendChild(this.hint);

    this.live = el("p", "htree-sr", "");
    this.live.id = this.liveId;
    this.live.setAttribute("aria-live", "polite");
    this.stage.appendChild(this.live);

    this.card = el("aside", "htree-card");
    this.card.id = this.cardId;
    this.card.hidden = true;
    this.card.setAttribute("role", "dialog");
    this.card.setAttribute("aria-labelledby", this.cardTitleId);
    this.bindCard();

    this.element.appendChild(this.stage);
    this.element.appendChild(this.card);
    this.host.classList.add("htree-host");
    this.host.replaceChildren(this.element);
  };

  Tree.prototype.makeControl = function (label, parts, onClick) {
    var button = el("button", "htree-zoom");
    button.type = "button";
    button.setAttribute("aria-label", label);
    button.title = label;
    button.appendChild(genericIcon(parts));
    button.addEventListener("click", onClick);
    return button;
  };

  Tree.prototype.bindCard = function () {
    var self = this;
    this.card.addEventListener("pointerenter", function () { self.cancelHide(); });
    this.card.addEventListener("pointerleave", function () {
      if (!self.pinId) self.scheduleHide();
    });
    this.card.addEventListener("focusin", function () { self.cancelHide(); });
    this.card.addEventListener("focusout", function (event) {
      if (!self.pinId && !self.card.contains(event.relatedTarget)) self.scheduleHide();
    });
  };

  Tree.prototype.bindDocument = function () {
    var self = this;
    this.onDocumentPointerDown = function (event) {
      var target = event.target;
      if (self.menu && !(target && target.closest && target.closest(".htree-menu"))) {
        self.closeMenu(false);
      }
      if (self.dialog) return;
      if (!self.pinId) return;
      if (target && target.closest &&
          target.closest(".htree-node,.htree-root,.htree-card,.htree-controls,.htree-menu,.htree-dialog-backdrop")) return;
      self.clearInteraction(false);
    };
    this.onDocumentKeyDown = function (event) {
      if (event.key !== "Escape") return;
      if (self.dialog) {
        event.preventDefault();
        self.closeDialog(true);
        return;
      }
      if (self.menu) {
        event.preventDefault();
        self.closeMenu(true);
        return;
      }
      if (!self.cardActiveId && !self.pinId && !self.hoverId) return;
      self.clearInteraction(true);
    };
    document.addEventListener("pointerdown", this.onDocumentPointerDown, true);
    document.addEventListener("keydown", this.onDocumentKeyDown);
  };

  Tree.prototype.observeSize = function () {
    var self = this;
    if (typeof ResizeObserver === "function") {
      this.resizeObserver = new ResizeObserver(function () {
        if (self.resizeFrame) cancelAnimationFrame(self.resizeFrame);
        self.resizeFrame = requestAnimationFrame(function () {
          self.resizeFrame = 0;
          self.onResize();
        });
      });
      this.resizeObserver.observe(this.stage);
    }
    this.onWindowResize = function () { self.onResize(); };
    window.addEventListener("resize", this.onWindowResize);
  };

  Tree.prototype.onResize = function () {
    if (this.destroyed) return;
    if (this.menu) this.closeMenu(false);
    var rect = this.stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    var compact = rect.width < WIDE_BREAKPOINT;
    var widthChanged = this.lastStageWidth !== null && Math.abs(rect.width - this.lastStageWidth) > 2;
    this.lastStageWidth = rect.width;
    if (compact !== this.compact || (compact && widthChanged)) {
      var activeId = this.cardActiveId;
      var focusId = this.currentFocusTarget();
      this.newAgentIds = new Set();
      this.newGroupKeys = new Set();
      this.render();
      if (focusId) this.focusQuietly(focusId);
      this.focusId = null;
      if (activeId && this.hasNode(activeId)) this.renderCard(activeId);
      else this.hideCard();
      this.resetView();
      this.viewReady = true;
      return;
    }
    if (!this.viewReady) {
      this.resetView();
      this.viewReady = true;
      return;
    }
    if (this.autoFit) {
      this.fit();
    } else {
      this.applyTransform();
    }
  };

  Tree.prototype.currentFocusTarget = function () {
    var active = document.activeElement;
    if (!active || !this.stage || !this.stage.contains(active)) return null;
    if (this.rootButton && (active === this.rootButton || this.rootButton.contains(active))) return "root";
    if (active.closest) {
      var button = active.closest(".htree-node");
      if (button && this.world && this.world.contains(button)) return button.dataset.nodeId || null;
    }
    return null;
  };

  Tree.prototype.focusTarget = function (id) {
    var button = id === "root" ? this.rootButton : this.nodeEls.get(id);
    if (!button) return;
    try {
      button.focus({ preventScroll: true });
    } catch (error) {
      button.focus();
    }
  };

  Tree.prototype.focusQuietly = function (id) {
    this.suppressFocusOpen = true;
    try {
      this.focusTarget(id);
    } finally {
      this.suppressFocusOpen = false;
    }
  };

  Tree.prototype.hasNode = function (id) {
    return id === "root" || this.nodeEls.has(id);
  };

  Tree.prototype.rootName = function () {
    return cleanName(this.renames["root"]) || textValue(this.options.root && this.options.root.name) || "Buffy";
  };

  Tree.prototype.getSummary = function () {
    var visible = Array.isArray(this.agents) ? this.agents : [];
    var providers = new Set(visible.map(function (agent) { return agent.providerId || "unknown"; }));
    return {
      visible: visible.length,
      running: visible.filter(function (agent) { return agent.running; }).length,
      providers: providers.size,
      hidden: this.showRemoved ? 0 : (this.hiddenCount || 0),
      pinned: this.pinnedIds ? this.pinnedIds.size : 0
    };
  };

  Tree.prototype.writeStore = function (suffix, value) {
    return writeStored(this.storageKey + "." + suffix, value);
  };

  Tree.prototype.storageNote = function (stored) {
    return stored ? "" : " Browser storage is unavailable, so this change lasts for this session only.";
  };

  Tree.prototype.focusControl = function (button) {
    if (!button || typeof button.focus !== "function") return;
    try {
      button.focus({ preventScroll: true });
    } catch (error) {
      try { button.focus(); } catch (error2) { /* Focus is best effort. */ }
    }
  };

  Tree.prototype.announce = function (message) {
    if (this.live) this.live.textContent = message;
  };

  Tree.prototype.toast = function (message) {
    this.announce(message);
    if (!this.element) return;
    if (!this.toastEl) {
      this.toastEl = el("div", "htree-toast");
      this.toastEl.setAttribute("aria-hidden", "true");
      this.element.appendChild(this.toastEl);
    }
    this.toastEl.textContent = message;
    this.toastEl.classList.add("is-visible");
    var self = this;
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(function () {
      self.toastTimer = 0;
      if (self.toastEl) self.toastEl.classList.remove("is-visible");
    }, 2600);
  };

  Tree.prototype.updateRemovedControl = function () {
    if (!this.removedButton) return;
    var count = this.hiddenCount;
    this.removedButton.hidden = count === 0 && !this.showRemoved;
    this.removedButton.classList.toggle("is-active", this.showRemoved);
    this.removedButton.setAttribute("aria-pressed", String(this.showRemoved));
    this.removedLabel.textContent = this.showRemoved ? "Hide removed" : "Show removed";
    this.removedCount.textContent = String(count);
    this.removedCount.hidden = count === 0;
    this.removedButton.title = this.showRemoved
      ? "Hide inactive and deleted nodes"
      : "Show " + count + " inactive or deleted node" + (count === 1 ? "" : "s");
  };

  Tree.prototype.schedulePrune = function () {
    if (this.pruneTimer) {
      clearTimeout(this.pruneTimer);
      this.pruneTimer = 0;
    }
    if (this.destroyed || !this.pruneMinutes) return;
    var ttlMs = this.pruneMinutes * 60000;
    var now = Date.now();
    var nextAt = Infinity;
    this.allAgents.forEach(function (agent) {
      if (agent.active || !agent.updatedMs || this.pinnedIds.has(agent.id)) return;
      if (this.removedIds.has(agent.id) && !this.showRemoved) return;
      var expires = agent.updatedMs + ttlMs;
      if (expires > now && expires < nextAt) nextAt = expires;
    }, this);
    if (nextAt === Infinity) return;
    var self = this;
    var delay = Math.min(2147483647, Math.max(1000, nextAt - now + 250));
    this.pruneTimer = setTimeout(function () {
      self.pruneTimer = 0;
      if (self.destroyed) return;
      self.refreshFromState();
    }, delay);
  };

  Tree.prototype.refreshFromState = function () {
    if (this.destroyed) return;
    this.skipNewAnimation = true;
    this.lastSignature = "";
    this.update(this.lastState || { agents: [] }, null);
    if (typeof this.options.onTreeChange === "function") {
      try {
        this.options.onTreeChange(this.getSummary());
      } catch (error) {
        /* The host page summary is optional. */
      }
    }
  };

  Tree.prototype.update = function (state, opts) {
    if (this.destroyed) return;
    if (opts) this.options = mergeOptions(this.options, opts);
    this.applyHeight();
    this.lastState = state;

    var raw = Array.isArray(state)
      ? state
      : (isRecord(state) && Array.isArray(state.agents) ? state.agents : []);
    this.rawCount = raw.filter(isRecord).length;
    var now = Date.now();
    var pruneMinutes = Number(this.options.pruneAfterMinutes);
    if (!Number.isFinite(pruneMinutes)) pruneMinutes = DEFAULT_PRUNE_MINUTES;
    this.pruneMinutes = pruneMinutes > 0 ? pruneMinutes : 0;
    var ttlMs = this.pruneMinutes * 60000;

    var allAgents = normalizeAgents(raw, this.options.liveOnly);
    var removedChanged = false;
    allAgents.forEach(function (agent) {
      var renamed = cleanName(this.renames[agent.id]);
      if (renamed) agent.name = renamed;
      // A deleted node that becomes active again returns to the tree. Delete is for idle nodes.
      if (agent.active && this.removedIds.has(agent.id)) {
        this.removedIds.delete(agent.id);
        removedChanged = true;
      }
      agent._pinned = this.pinnedIds.has(agent.id);
      agent._removed = this.removedIds.has(agent.id) && !agent._pinned;
      agent._stale = ttlMs > 0 && !agent.active && agent.updatedMs > 0 && (now - agent.updatedMs >= ttlMs);
    }, this);
    if (removedChanged) this.writeStore("removed", Array.from(this.removedIds));

    var hiddenByAge = 0;
    var hiddenRemoved = 0;
    var keepRemoved = this.showRemoved;
    var agents = allAgents.filter(function (agent) {
      if (agent._pinned) return true;
      if (agent._removed) {
        hiddenRemoved += 1;
        return keepRemoved;
      }
      if (agent._stale) {
        hiddenByAge += 1;
        return keepRemoved;
      }
      return true;
    });
    this.allAgents = allAgents;
    this.hiddenByAge = hiddenByAge;
    this.hiddenRemoved = hiddenRemoved;
    this.hiddenCount = hiddenByAge + hiddenRemoved;
    var groups = groupAgents(agents, this.options.groupBy);

    var previousAgents = this.seenAgentIds;
    var previousGroups = this.seenGroupKeys;
    var currentAgents = new Set(allAgents.map(function (agent) { return agent.id; }));
    var currentGroups = new Set(groups.map(function (group) { return group.key; }));
    var skipNew = this.skipNewAnimation;
    this.skipNewAnimation = false;

    this.newAgentIds = new Set();
    this.newGroupKeys = new Set();
    if (!this.renderedOnce) {
      currentAgents.forEach(function (id) { this.newAgentIds.add(id); }, this);
      currentGroups.forEach(function (key) { this.newGroupKeys.add(key); }, this);
    } else if (!skipNew) {
      currentAgents.forEach(function (id) {
        if (!previousAgents.has(id)) this.newAgentIds.add(id);
      }, this);
      currentGroups.forEach(function (key) {
        if (!previousGroups.has(key)) this.newGroupKeys.add(key);
      }, this);
    }
    this.seenAgentIds = currentAgents;
    this.seenGroupKeys = currentGroups;

    var root = this.options.root;
    var signature = JSON.stringify({
      root: {
        name: this.rootName(), role: root.role, runtime: root.runtime,
        host: root.host, cwd: root.cwd, chatUrl: root.chatUrl, codeUrl: root.codeUrl
      },
      groupBy: this.options.groupBy,
      liveOnly: this.options.liveOnly,
      showRemoved: this.showRemoved,
      hiddenCount: this.hiddenCount,
      agents: agents.map(function (agent) {
        var activity = agent.activity || {};
        return [agent.id, agent.name, agent.task, agent.providerId, agent.providerName, agent.modelLabel, agent.effort,
          agent.status, agent.lastMessage, agent.updated, agent.conversationId, agent.role, agent.running,
          textValue(activity.type), textValue(activity.title), textValue(activity.detail), agent.changedFiles.join(","),
          agent._pinned, agent._stale, agent._removed];
      })
    });
    if (this.renderedOnce && signature === this.lastSignature) {
      this.applyHeight();
      this.updateRemovedControl();
      this.schedulePrune();
      return;
    }
    this.lastSignature = signature;

    this.agents = agents;
    this.groups = groups;
    this.agentById = new Map();
    agents.forEach(function (agent) { this.agentById.set(agent.id, agent); }, this);

    var focusId = this.currentFocusTarget();
    var previousCardId = this.cardActiveId;
    var previousHoverId = this.hoverId;

    if (this.pinId && !this.hasNode(this.pinId)) this.pinId = null;
    if (this.focusId && !this.hasNode(this.focusId)) this.focusId = null;
    if (this.menuAnchorId && !this.hasNode(this.menuAnchorId)) this.closeMenu(false);
    this.hoverId = null;

    this.render();
    this.updateRemovedControl();
    this.renderedOnce = true;
    this.schedulePrune();

    if (focusId) {
      this.focusQuietly(focusId);
      this.focusId = null;
    } else {
      this.focusId = null;
    }

    if (previousHoverId && this.hasNode(previousHoverId)) {
      var hoverButton = this.nodeEls.get(previousHoverId);
      if (hoverButton && hoverButton.matches && hoverButton.matches(":hover")) {
        this.hoverId = previousHoverId;
      }
    }

    var activeId = this.pinId || this.hoverId || null;
    if (!activeId && previousCardId && this.hasNode(previousCardId)) {
      activeId = previousCardId;
    }
    if (activeId) this.renderCard(activeId);
    else this.hideCard();

    if (!this.viewReady) {
      var self = this;
      requestAnimationFrame(function () {
        if (self.destroyed) return;
        self.resetView();
        self.viewReady = true;
      });
    } else if (this.autoFit) {
      this.autoFit = false;
      this.fit();
      this.autoFit = true;
    } else {
      this.applyTransform();
    }
  };

  Tree.prototype.applyHeight = function () {
    var height = this.options.height;
    if (height === null || height === undefined || height === "") {
      this.element.style.removeProperty("--htree-height");
      return;
    }
    this.element.style.setProperty("--htree-height", typeof height === "number" ? height + "px" : String(height));
  };

  Tree.prototype.render = function () {
    var stageRect = this.stage.getBoundingClientRect();
    var stageWidth = stageRect.width || 900;
    var stageHeight = stageRect.height || 620;
    var layout = computeLayout(this.groups, stageWidth, stageHeight);
    this.layout = layout;
    this.compact = layout.compact;
    this.element.classList.toggle("is-compact", layout.compact);

    this.world.style.width = layout.worldW + "px";
    this.world.style.height = layout.worldH + "px";
    this.world.setAttribute("aria-hidden", "false");
    this.stage.setAttribute("aria-label", this.rootName() + " orchestration tree");

    var edges = this.buildEdges(layout);
    var layer = el("div", "htree-layer");
    this.nodeEls = new Map();
    this.rootButton = null;
    this.rootDot = null;

    var root = this.buildRoot(layout);
    layer.appendChild(root);

    layout.groups.forEach(function (item) {
      layer.appendChild(this.buildGroupHead(item));
      item.agents.forEach(function (placed) {
        layer.appendChild(this.buildNode(placed, layout));
      }, this);
    }, this);

    if (!layout.groups.length) {
      layer.appendChild(this.buildEmpty(layout));
    }

    this.world.replaceChildren(edges.svg, layer);
    this.layer = layer;
    this.edgeMap = edges.byAgent;
    this.syncPressed();
    this.positionCard();
  };

  Tree.prototype.buildRoot = function (layout) {
    var self = this;
    var root = this.options.root;
    var total = this.agents.length;
    var live = this.agents.filter(function (agent) { return agent.running; }).length;
    var starting = this.agents.filter(function (agent) { return agent.starting; }).length;
    var providers = new Set(this.agents.map(function (agent) { return agent.providerId; })).size;
    this.rootCounts = { total: total, live: live, starting: starting, providers: providers };

    var button = el("button", "htree-root");
    button.type = "button";
    button.dataset.nodeId = "root";
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-controls", this.cardId);
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-label", this.rootAriaLabel());
    button.style.left = layout.rootLeft + "px";
    button.style.top = layout.rootTop + "px";
    button.style.width = layout.rootWidth + "px";
    if (live || starting) button.classList.add("is-live");

    var dot = el("span", "htree-root-dot");
    dot.setAttribute("aria-hidden", "true");
    dot.appendChild(rootIconNode(root));
    dot.appendChild(el("span", "htree-root-halo"));
    var copy = el("span", "htree-root-copy");
    copy.appendChild(el("span", "htree-root-name", this.rootName()));
    copy.appendChild(el("span", "htree-root-role", root.role || "Orchestrator"));
    copy.appendChild(el("span", "htree-root-count", this.countSummary()));
    button.appendChild(dot);
    button.appendChild(copy);
    button.title = this.rootName() + " — right-click for actions";

    button.addEventListener("mouseenter", function () { self.onNodeEnter("root"); });
    button.addEventListener("mouseleave", function () { self.onNodeLeave("root"); });
    button.addEventListener("focus", function () { self.onNodeFocus("root", button); });
    button.addEventListener("blur", function (event) { self.onNodeBlur("root", event.relatedTarget); });
    button.addEventListener("click", function () { self.togglePin("root"); });
    button.addEventListener("keydown", function (event) { self.onNodeKeyDown(event, "root"); });
    button.addEventListener("contextmenu", function (event) {
      event.preventDefault();
      event.stopPropagation();
      self.openMenu("root", event.clientX, event.clientY);
    });

    this.rootButton = button;
    this.rootDot = dot;
    this.rootCopy = copy;
    return button;
  };

  Tree.prototype.countSummary = function () {
    var total = this.agents.length;
    var live = this.agents.filter(function (agent) { return agent.running; }).length;
    var starting = this.agents.filter(function (agent) { return agent.starting; }).length;
    var hidden = this.showRemoved ? 0 : (this.hiddenCount || 0);
    if (!total) return hidden ? "0 shown · " + hidden + " hidden" : "0 agents";
    var label = countLabel(total);
    if (live) label += " · " + live + " running";
    else if (starting) label += " · " + starting + " starting";
    else label += " · idle";
    if (hidden) label += " · " + hidden + " hidden";
    return label;
  };

  Tree.prototype.rootAriaLabel = function () {
    var root = this.options.root;
    return this.rootName() + ", " + (root.role || "orchestrator") + ". " +
      this.countSummary() + ". Show details. Right-click for actions.";
  };

  Tree.prototype.buildGroupHead = function (item) {
    var head = el("div", "htree-group-head");
    head.style.left = item.x + "px";
    head.style.top = item.headerY + "px";
    head.style.width = item.width + "px";
    var mark = el("span", "htree-group-mark");
    mark.setAttribute("aria-hidden", "true");
    if (item.group.iconKind === "provider") {
      mark.appendChild(providerIcon(item.group.iconId, item.group.name));
    } else if (item.group.iconKind === "project") {
      mark.appendChild(genericIcon(PROJECT_GLYPH));
    } else if (item.group.iconKind === "status") {
      mark.classList.add("is-status");
      mark.appendChild(el("span", "htree-status-dot is-" + statusTone(item.group.agents[0].status)));
    } else {
      mark.appendChild(genericIcon(MODEL_GLYPH));
    }
    head.appendChild(mark);
    head.appendChild(el("span", "htree-group-name", item.group.name));
    var count = item.group.agents.length;
    var parts = [count === 1 ? "1 agent" : count + " agents"];
    if (item.group.live) parts.push(item.group.live + " running");
    else if (item.group.starting) parts.push(item.group.starting + " starting");
    head.appendChild(el("span", "htree-group-count", parts.join(" · ")));
    return head;
  };

  Tree.prototype.buildNode = function (placed, layout) {
    var self = this;
    var agent = placed.agent;
    var button = el("button", "htree-node");
    button.type = "button";
    button.dataset.nodeId = agent.id;
    button.setAttribute("aria-haspopup", "dialog");
    button.setAttribute("aria-controls", this.cardId);
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-label", this.nodeAriaLabel(agent));
    button.title = agent.name;
    button.style.left = placed.x + "px";
    button.style.top = (placed.y - layout.nodeHeight / 2) + "px";
    button.style.width = (layout.compact ? itemWidth(layout, placed) : 300) + "px";
    if (agent.active) button.classList.add("is-active");
    if (agent.running) button.classList.add("is-live");
    if (agent.starting) button.classList.add("is-starting");
    if (agent.tone === "error") button.classList.add("is-error");
    if (this.newAgentIds.has(agent.id)) button.classList.add("is-new");
    if (this.pinId === agent.id) button.classList.add("is-pinned");
    if (agent._pinned) button.classList.add("is-kept");
    if (!agent._pinned && (agent._stale || agent._removed)) button.classList.add("is-archived");

    var flagText = agent._pinned ? "Pinned" : (agent._removed ? "Removed" : (agent._stale ? "Inactive" : ""));
    button.title = agent.name + (flagText ? " · " + flagText : "") + " — right-click for actions";

    var dot = el("span", "htree-node-dot");
    dot.setAttribute("aria-hidden", "true");
    dot.appendChild(iconBox("provider", agent.providerId, agent.providerName));
    dot.appendChild(el("span", "htree-node-live"));
    var copy = el("span", "htree-node-copy");
    var name = el("span", "htree-node-name", agent.name);
    copy.appendChild(name);
    var meta = el("span", "htree-node-meta");
    var state = el("span", "htree-node-state");
    state.appendChild(el("span", "htree-status-dot is-" + agent.tone));
    state.appendChild(document.createTextNode(statusLabel(agent.status)));
    meta.appendChild(state);
    var detailParts = [];
    if (this.options.groupBy !== "provider") detailParts.push(agent.providerName);
    if (agent.modelLabel) detailParts.push(agent.modelLabel);
    if (agent.effort) detailParts.push(effortLabel(agent.effort));
    if (detailParts.length) {
      meta.appendChild(el("span", "htree-node-sep", "·"));
      meta.appendChild(el("span", "htree-node-model", detailParts.join(" · ")));
    }
    if (flagText) {
      meta.appendChild(el("span", "htree-node-sep", "·"));
      meta.appendChild(el("span", "htree-node-flag" + (agent._pinned ? " is-kept" : ""), flagText));
    }
    copy.appendChild(meta);
    var lastText = agent.lastMessage || (agent.running ? "Waiting for output\u2026" : "");
    if (lastText) {
      var last = el("span", "htree-node-last", lastText);
      copy.appendChild(last);
    }
    button.appendChild(dot);
    button.appendChild(copy);

    button.addEventListener("mouseenter", function () { self.onNodeEnter(agent.id); });
    button.addEventListener("mouseleave", function () { self.onNodeLeave(agent.id); });
    button.addEventListener("focus", function () { self.onNodeFocus(agent.id, button); });
    button.addEventListener("blur", function (event) { self.onNodeBlur(agent.id, event.relatedTarget); });
    button.addEventListener("click", function () { self.togglePin(agent.id); });
    button.addEventListener("keydown", function (event) { self.onNodeKeyDown(event, agent.id); });
    button.addEventListener("contextmenu", function (event) {
      event.preventDefault();
      event.stopPropagation();
      self.openMenu(agent.id, event.clientX, event.clientY);
    });

    this.nodeEls.set(agent.id, button);
    return button;
  };

  Tree.prototype.nodeAriaLabel = function (agent) {
    var details = [agent.providerName + " agent", statusLabel(agent.status)];
    if (agent.modelLabel) details.push(agent.modelLabel);
    if (agent.effort) details.push(effortLabel(agent.effort));
    return agent.name + ". " + details.join(". ") + ". Show details.";
  };

  function itemWidth(layout, placed) {
    var group = layout.groups.find(function (item) {
      return item.agents.indexOf(placed) >= 0;
    });
    return group ? group.width : Math.max(200, layout.worldW - 56);
  }

  Tree.prototype.buildEmpty = function (layout) {
    var message = this.options.emptyMessage;
    if (!message) {
      if (!this.agents.length && this.hiddenCount > 0) {
        var reasons = [];
        if (this.hiddenByAge) reasons.push(this.hiddenByAge + " idle after " + this.pruneMinutes + " min");
        if (this.hiddenRemoved) reasons.push(this.hiddenRemoved + " deleted");
        message = this.hiddenCount + (this.hiddenCount === 1 ? " node hidden" : " nodes hidden") +
          " (" + reasons.join(", ") + "). Use Show removed to view them, then pin the nodes you want to keep.";
      } else {
        message = this.options.liveOnly && this.rawCount > 0
          ? "No agents are running right now."
          : "No agents are reporting right now.";
      }
    }
    var empty = el("p", "htree-empty", message);
    if (layout.compact) {
      empty.style.left = layout.contentX + "px";
      empty.style.top = (layout.rootBottom + 70) + "px";
      empty.style.width = (layout.worldW - layout.contentX - 20) + "px";
    } else {
      empty.style.left = (layout.worldW / 2 - 190) + "px";
      empty.style.top = (layout.rootBottom + 80) + "px";
      empty.style.width = "380px";
    }
    return empty;
  };

  Tree.prototype.buildEdges = function (layout) {
    var svg = svgEl("svg", {
      class: "htree-edges",
      viewBox: "0 0 " + layout.worldW + " " + layout.worldH,
      width: layout.worldW,
      height: layout.worldH,
      "aria-hidden": "true",
      focusable: "false"
    });
    var byAgent = new Map();
    var self = this;

    function addPath(d, options) {
      var path = svgEl("path", { d: d, class: "htree-edge" });
      if (options.live) path.classList.add("is-live");
      if (options.isNew) {
        path.setAttribute("pathLength", "1");
        path.classList.add("is-new");
        path.style.animationDelay = (options.delay || 0) + "ms";
      }
      if (options.agentId) {
        path.dataset.agentId = options.agentId;
        if (!byAgent.has(options.agentId)) byAgent.set(options.agentId, []);
        byAgent.get(options.agentId).push(path);
      }
      svg.appendChild(path);
      if (options.live) {
        var flow = svgEl("path", { d: d, class: "htree-edge htree-edge-flow is-live" });
        flow.style.animationDelay = (options.delay || 0) + "ms";
        if (options.agentId) {
          flow.dataset.agentId = options.agentId;
          byAgent.get(options.agentId).push(flow);
        }
        svg.appendChild(flow);
      }
      return path;
    }

    if (!layout.groups.length) {
      var emptyPath = "M " + layout.rootX + " " + layout.rootBottom + " V " + (layout.rootBottom + 34);
      addPath(emptyPath, { isNew: this.newGroupKeys.size === 0 && !this.renderedOnce, delay: 120 });
      return { svg: svg, byAgent: byAgent };
    }

    if (layout.compact) {
      var railX = layout.railX;
      var busY = layout.rootBottom + 18;
      var lastCenter = layout.groups[layout.groups.length - 1].lastY;
      addPath("M " + layout.rootX + " " + layout.rootBottom + " V " + busY + " H " + railX + " V " + lastCenter, {
        isNew: this.newGroupKeys.size > 0,
        live: this.rootHasLive(),
        delay: 0
      });
      layout.groups.forEach(function (item, groupIndex) {
        var delay = 60 + groupIndex * 50;
        var groupNew = self.newGroupKeys.has(item.group.key);
        addPath("M " + railX + " " + item.headerCenterY + " H " + item.x, {
          isNew: groupNew, live: item.group.live > 0, delay: delay
        });
        svg.appendChild(svgEl("circle", { cx: railX, cy: item.headerCenterY, r: "1.8", class: "htree-junction" }));
        item.agents.forEach(function (placed, agentIndex) {
          addPath("M " + railX + " " + placed.y + " H " + placed.x, {
            isNew: self.newAgentIds.has(placed.agent.id),
            live: placed.agent.running,
            agentId: placed.agent.id,
            delay: delay + 40 + agentIndex * 24
          });
          svg.appendChild(svgEl("circle", { cx: railX, cy: placed.y, r: "1.6", class: "htree-junction" }));
        });
      });
      return { svg: svg, byAgent: byAgent };
    }

    var busY = layout.busY;
    var centers = layout.groups.map(function (item) { return item.cx; });
    var minCx = Math.min.apply(null, centers);
    var maxCx = Math.max.apply(null, centers);
    addPath("M " + layout.rootX + " " + layout.rootBottom + " V " + busY, {
      isNew: this.newGroupKeys.size > 0, live: this.rootHasLive(), delay: 0
    });
    if (maxCx > minCx) {
      addPath("M " + minCx + " " + busY + " H " + maxCx, {
        isNew: this.newGroupKeys.size > 0, live: this.rootHasLive(), delay: 20
      });
    }
    layout.groups.forEach(function (item, groupIndex) {
      var delay = 50 + groupIndex * 45;
      var groupNew = self.newGroupKeys.has(item.group.key);
      addPath("M " + item.cx + " " + busY + " V " + item.headerY, {
        isNew: groupNew, live: item.group.live > 0, delay: delay
      });
      svg.appendChild(svgEl("circle", { cx: item.cx, cy: busY, r: "1.8", class: "htree-junction" }));
      var prevBottom = item.headerY + item.headerHeight;
      item.agents.forEach(function (placed, agentIndex) {
        var nodeTop = placed.y - layout.nodeHeight / 2;
        addPath("M " + item.cx + " " + prevBottom + " V " + nodeTop, {
          isNew: self.newAgentIds.has(placed.agent.id),
          live: placed.agent.running,
          agentId: placed.agent.id,
          delay: delay + 30 + agentIndex * 28
        });
        svg.appendChild(svgEl("circle", { cx: item.cx, cy: nodeTop, r: "1.6", class: "htree-junction" }));
        prevBottom = placed.y + layout.nodeHeight / 2;
      });
    });
    return { svg: svg, byAgent: byAgent };
  };

  Tree.prototype.rootHasLive = function () {
    return this.agents.some(function (agent) { return agent.active; });
  };

  /* ---------- interaction ---------- */

  Tree.prototype.onNodeEnter = function (id) {
    if (this.pinId) return;
    this.cancelHide();
    this.hoverId = id;
    this.renderCard(id);
  };

  Tree.prototype.onNodeLeave = function (id) {
    if (this.hoverId !== id) return;
    this.hoverId = null;
    if (!this.pinId) this.scheduleHide();
  };

  Tree.prototype.onNodeFocus = function (id, button) {
    this.blurredNode = null;
    if (this.suppressFocusOpen) return;
    var visible = true;
    if (button && button.matches) {
      try {
        visible = button.matches(":focus-visible");
      } catch (error) {
        visible = true;
      }
    }
    if (!visible) {
      if (this.focusId === id) this.focusId = null;
      return;
    }
    this.cancelHide();
    this.focusId = id;
    if (!this.pinId) this.renderCard(id);
  };

  Tree.prototype.onNodeBlur = function (id, relatedTarget) {
    if (this.focusId !== id) return;
    if (relatedTarget && this.card.contains(relatedTarget)) return;
    this.focusId = null;
    if (!this.pinId) this.scheduleHide();
  };

  Tree.prototype.togglePin = function (id) {
    if (this.pinId === id) {
      this.clearInteraction(false);
      return;
    }
    this.cancelHide();
    this.pinId = id;
    this.hoverId = null;
    this.renderCard(id);
  };

  Tree.prototype.scheduleHide = function () {
    var self = this;
    this.cancelHide();
    this.hideTimer = setTimeout(function () {
      self.hideTimer = 0;
      if (self.pinId) return;
      self.hoverId = null;
      if (self.blurredNode && self.blurredNode.isConnected) {
        try {
          self.blurredNode.blur();
        } catch (error) {
          /* Blur is best effort. */
        }
      }
      self.blurredNode = null;
      self.hideCard();
    }, HINT_DELAY);
  };

  Tree.prototype.cancelHide = function () {
    if (!this.hideTimer) return;
    clearTimeout(this.hideTimer);
    this.hideTimer = 0;
  };

  Tree.prototype.clearInteraction = function (restoreFocus) {
    var focusId = this.pinId || this.cardActiveId;
    this.cancelHide();
    this.pinId = null;
    this.hoverId = null;
    this.focusId = null;
    this.hideCard();
    if (restoreFocus && focusId) this.focusQuietly(focusId);
  };

  Tree.prototype.hideCard = function () {
    if (!this.card) return;
    this.card.hidden = true;
    if (this.element) this.element.classList.remove("has-card");
    this.cardActiveId = null;
    this.cardSignature = "";
    this.cardAnchor = null;
    this.setEdgeFocus(null);
    this.syncPressed();
    if (this.live) this.live.textContent = "Details closed";
  };

  Tree.prototype.nodeButton = function (id) {
    return id === "root" ? this.rootButton : this.nodeEls.get(id);
  };

  Tree.prototype.getNode = function (id) {
    return id === "root" ? null : this.agentById.get(id) || null;
  };

  Tree.prototype.syncPressed = function () {
    if (!this.layer) return;
    var buttons = this.layer.querySelectorAll(".htree-node,.htree-root");
    Array.prototype.forEach.call(buttons, function (button) {
      var id = button.dataset.nodeId;
      var open = this.cardActiveId === id && !this.card.hidden;
      button.setAttribute("aria-expanded", String(Boolean(open)));
      button.classList.toggle("is-open", Boolean(open));
      button.classList.toggle("is-pinned", this.pinId === id);
    }, this);
  };

  Tree.prototype.setEdgeFocus = function (id) {
    if (!this.world) return;
    var focused = this.world.querySelectorAll(".htree-edge.is-focus");
    Array.prototype.forEach.call(focused, function (path) {
      path.classList.remove("is-focus");
    });
    if (!id || !this.edgeMap.has(id)) return;
    this.edgeMap.get(id).forEach(function (path) {
      path.classList.add("is-focus");
    });
  };

  Tree.prototype.renderCard = function (id) {
    if (this.destroyed || !this.card) return;
    var isRoot = id === "root";
    var agent = this.getNode(id);
    if (!isRoot && !agent) {
      this.hideCard();
      return;
    }
    var root = this.options.root;
    var signature = JSON.stringify({
      root: isRoot ? {
        name: this.rootName(), role: root.role, runtime: root.runtime,
        host: root.host, cwd: root.cwd, chatUrl: root.chatUrl, codeUrl: root.codeUrl
      } : null,
      agent: isRoot ? null : agent.raw,
      agentName: isRoot ? null : agent.name,
      flags: isRoot ? null : { pinned: Boolean(agent._pinned), stale: Boolean(agent._stale), removed: Boolean(agent._removed) },
      counts: this.rootCounts,
      hiddenCount: this.hiddenCount,
      showRemoved: this.showRemoved,
      groupBy: this.options.groupBy
    });
    if (isRoot) {
      this.cardAnchor = this.rootCopy || this.rootButton;
    } else {
      var nodeButton = this.nodeEls.get(id);
      this.cardAnchor = (nodeButton && nodeButton.querySelector(".htree-node-copy")) || nodeButton || null;
    }
    if (!this.cardAnchor) {
      this.hideCard();
      return;
    }
    this.card.hidden = false;
    this.cardActiveId = id;
    var sheet = this.element.getBoundingClientRect().width < CARD_SHEET_WIDTH;
    this.element.classList.toggle("has-card", !sheet);
    this.card.classList.toggle("is-root-card", isRoot);
    this.card.classList.toggle("is-pinned", this.pinId === id);
    this.card.classList.toggle("is-sheet", sheet);
    if (this.cardSignature === signature && this.card.childNodes.length) {
      this.positionCard();
      this.syncPressed();
      return;
    }
    this.cardSignature = signature;
    this.card.setAttribute("aria-label", (isRoot ? this.rootName() : agent.name) + " details");
    this.card.replaceChildren();

    var head = el("header", "htree-card-head");
    var mark = el("span", "htree-card-mark");
    mark.setAttribute("aria-hidden", "true");
    if (isRoot) {
      mark.classList.add("is-root");
      mark.appendChild(rootIconNode(root));
    } else {
      mark.appendChild(providerIcon(agent.providerId, agent.providerName));
    }
    var heading = el("div", "htree-card-heading");
    var title = el("h3", "htree-card-name", isRoot ? this.rootName() : agent.name);
    title.id = this.cardTitleId;
    heading.appendChild(title);
    var role = isRoot
      ? (root.role || "Orchestrator") + " for Harbor"
      : (agent.role ? agent.role + " · " + agent.providerName : agent.providerName + " agent");
    heading.appendChild(el("p", "htree-card-role", role));
    head.appendChild(mark);
    head.appendChild(heading);
    var close = el("button", "htree-card-close");
    close.type = "button";
    close.setAttribute("aria-label", "Close details");
    close.title = "Close";
    close.appendChild(genericIcon(CLOSE_ICON));
    close.addEventListener("click", function () {
      var restore = this.pinId || this.cardActiveId;
      this.pinId = null;
      this.hoverId = null;
      this.focusId = null;
      this.hideCard();
      if (restore) this.focusQuietly(restore);
    }.bind(this));
    head.appendChild(close);
    this.card.appendChild(head);

    if (isRoot) {
      this.card.appendChild(el("p", "htree-card-desc",
        this.rootName() + " is the orchestrator for Harbor. The branches below show the agent sessions it is coordinating."));
    }

    var facts = el("dl", "htree-card-facts");
    if (isRoot) {
      this.addRootFacts(facts, root);
    } else {
      this.addAgentFacts(facts, agent);
    }
    this.card.appendChild(facts);

    var actions = el("div", "htree-card-actions");
    var chatHref = isRoot ? safeHref(root.chatUrl) : this.childHref("chat", agent);
    var codeHref = isRoot ? safeHref(root.codeUrl) : this.childHref("code", agent);
    if (!isRoot && typeof this.options.onChat === "function") {
      actions.appendChild(this.makeChatButton(agent));
    } else {
      actions.appendChild(this.makeAction("chat", chatHref,
        "No chat link configured for the orchestrator", "No chat link reported for this agent"));
    }
    actions.appendChild(this.makeAction("code", codeHref,
      "No code link configured for the orchestrator", "No code link reported for this agent"));
    actions.appendChild(this.makeNodeMenuButton(id));
    this.card.appendChild(actions);
    if (!chatHref && !codeHref) {
      this.card.appendChild(el("p", "htree-card-note", isRoot
        ? "No chat or code link is configured for the orchestrator."
        : "This agent did not report chat or code links."));
    }

    this.setEdgeFocus(isRoot ? null : id);
    this.syncPressed();
    this.positionCard();
    var name = isRoot ? this.rootName() : agent.name;
    if (this.live) this.live.textContent = name + " details shown";
  };

  Tree.prototype.addRootFacts = function (facts, root) {
    var counts = this.rootCounts || { total: 0, live: 0, starting: 0, providers: 0 };
    var statusWord = counts.live || counts.starting
      ? "Orchestrating"
      : (counts.total ? "Ready" : "Idle");
    var tone = counts.live ? "live" : (counts.starting ? "starting" : "idle");
    this.addFact(facts, "Status", [this.statusDot(tone), document.createTextNode(statusWord)]);
    this.addFact(facts, "Runtime", [document.createTextNode(textValue(root.runtime) || "Harbor local runtime")]);
    this.addFact(facts, "Host", [document.createTextNode(textValue(root.host) || window.location.host || "Local")]);
    if (textValue(root.cwd)) {
      this.addFact(facts, "Working dir", [el("span", "htree-fact-mono", textValue(root.cwd))]);
    }
    if (!counts.total) {
      this.addFact(facts, "Agents", [
        document.createTextNode("0 agents"),
        el("span", "htree-fact-sub", "Idle")
      ]);
    } else {
      var agentCount = countLabel(counts.total);
      var providerText = counts.providers + (counts.providers === 1 ? " provider" : " providers");
      var activeBits = [];
      if (counts.live) activeBits.push(counts.live + " running");
      if (counts.starting) activeBits.push(counts.starting + " starting");
      if (!activeBits.length) activeBits.push("idle");
      this.addFact(facts, "Agents", [
        document.createTextNode(agentCount + " across " + providerText),
        el("span", "htree-fact-sub", activeBits.join(" · "))
      ]);
    }
    if (this.hiddenCount && !this.showRemoved) {
      this.addFact(facts, "Hidden", [
        document.createTextNode(this.hiddenCount + (this.hiddenCount === 1 ? " node" : " nodes")),
        el("span", "htree-fact-sub", "Inactive or deleted · use Show removed")
      ]);
    }
  };

  Tree.prototype.addAgentFacts = function (facts, agent) {
    this.addFact(facts, "Status", [this.statusDot(agent.tone), document.createTextNode(statusLabel(agent.status))]);
    var treeState = agent._pinned ? "Pinned" : (agent._removed ? "Deleted" : "Active");
    var treeNote = agent._pinned
      ? "Stays in the tree while inactive."
      : (agent._removed ? "Hidden from tree · restore from Show removed." : "Leaves the tree after " + this.pruneMinutes + " min idle.");
    this.addFact(facts, "Tree", [
      document.createTextNode(treeState),
      el("span", "htree-fact-sub", treeNote)
    ]);

    var lastMessage = agent.lastMessage || (agent.running ? "Waiting for output\u2026" : "No message yet");
    this.addFact(facts, "Last from AI", [el("span", "htree-fact-last", lastMessage)]);

    if (agent.activity) {
      var activityTitle = textValue(agent.activity.title) || textValue(agent.activity.type).replace(/_/g, " ");
      var activityDetail = textValue(agent.activity.detail);
      if (activityTitle || activityDetail) {
        this.addFact(facts, "Activity", [el("span", "htree-fact-activity", [activityTitle, activityDetail].filter(Boolean).join(" \u00b7 "))]);
      }
    }
    if (agent.changedFiles.length) {
      var shown = agent.changedFiles.slice(0, 6).join(", ");
      if (agent.changedFiles.length > 6) shown += " +" + (agent.changedFiles.length - 6) + " more";
      this.addFact(facts, "Changed files", [el("span", "htree-fact-files", shown)]);
    }

    var provider = el("span", "htree-fact-inline");
    provider.appendChild(iconBox("provider", agent.providerId, agent.providerName, "htree-fact-mark"));
    provider.appendChild(document.createTextNode(agent.providerName));
    this.addFact(facts, "Provider", [provider]);

    if (agent.modelLabel || agent.effort) {
      var model = el("span", "htree-fact-inline");
      if (agent.modelLabel) {
        model.appendChild(iconBox("model", agent.model, agent.modelName, "htree-fact-mark"));
        model.appendChild(document.createTextNode(agent.modelLabel));
      }
      if (agent.effort) {
        model.appendChild(el("span", "htree-fact-effort", effortLabel(agent.effort)));
      }
      this.addFact(facts, "Model", [model]);
    }

    var primary = uniqueJoin([agent.runtime, agent.host], " · ") || agent.source || "Not reported";
    var sub = uniqueJoin([agent.project, agent.cwd], " · ");
    if (agent.source && agent.source !== primary && agent.source !== agent.runtime && agent.source !== agent.host) {
      sub = uniqueJoin([sub, agent.source], " · ");
    }
    var where = [document.createTextNode(primary)];
    if (sub) where.push(el("span", "htree-fact-sub", sub));
    this.addFact(facts, "Runtime", where);

    if (agent.updated) {
      var updated = el("span", "htree-fact-inline");
      updated.appendChild(document.createTextNode(relativeTime(agent.updated)));
      updated.title = fullTime(agent.updated);
      this.addFact(facts, "Last active", [updated]);
    }
    if (agent.threadId) {
      var thread = el("span", "htree-fact-mono", agent.threadId);
      thread.title = agent.threadId;
      this.addFact(facts, "Thread", [thread]);
    }
    if (agent.task && agent.task !== agent.name) {
      this.addFact(facts, "Task", [document.createTextNode(agent.task)]);
    }
  };

  Tree.prototype.addFact = function (facts, label, content) {
    facts.appendChild(el("dt", "htree-fact-label", label));
    var value = el("dd", "htree-fact-value");
    content.forEach(function (part) {
      if (typeof part === "string") value.appendChild(document.createTextNode(part));
      else if (part) value.appendChild(part);
    });
    facts.appendChild(value);
  };

  Tree.prototype.statusDot = function (tone) {
    return el("span", "htree-status-dot is-" + tone);
  };

  Tree.prototype.childHref = function (kind, agent) {
    var spec = kind === "chat" ? this.options.chatHref : this.options.codeHref;
    if (typeof spec === "function") {
      var built;
      try {
        built = spec(agent.raw, kind);
      } catch (error) {
        built = null;
      }
      if (built !== undefined) return safeHref(built);
    } else if (typeof spec === "string" && spec.trim()) {
      return safeHref(spec);
    }
    var hrefs = this.options.hrefs;
    if (isRecord(hrefs) && typeof hrefs[kind] === "function") {
      var fromMap;
      try {
        fromMap = hrefs[kind](agent.raw, kind);
      } catch (error2) {
        fromMap = null;
      }
      if (fromMap) return safeHref(fromMap);
    }
    var direct = kind === "chat"
      ? (agent.chatUrl || agent.actions.chat)
      : (agent.codeUrl || agent.actions.code);
    if (direct) return safeHref(direct);
    return safeHref(agent.link);
  };

  Tree.prototype.makeChatButton = function (agent) {
    var self = this;
    var button = el("button", "htree-action is-primary");
    button.type = "button";
    button.setAttribute("aria-label", "Chat with this agent in Harbor");
    button.appendChild(genericIcon(CHAT_ICON));
    button.appendChild(document.createTextNode("Chat"));
    var arrow = genericIcon(ARROW_ICON);
    arrow.classList.add("htree-action-arrow");
    button.appendChild(arrow);
    button.addEventListener("click", function () {
      if (typeof self.options.onChat === "function") self.options.onChat(agent.raw);
    });
    return button;
  };

  Tree.prototype.makeAction = function (kind, href, rootReason, agentReason) {
    var label = kind === "chat" ? "Chat" : "Code";
    var parts = kind === "chat" ? CHAT_ICON : CODE_ICON;
    if (href) {
      var link = el("a", "htree-action" + (kind === "chat" ? " is-primary" : ""));
      link.href = href;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.setAttribute("aria-label", label + " with this " + (this.cardActiveId === "root" ? "orchestrator" : "agent") + ", opens in a new window");
      link.appendChild(genericIcon(parts));
      link.appendChild(document.createTextNode(label));
      link.appendChild(genericIcon(ARROW_ICON));
      link.lastChild.classList.add("htree-action-arrow");
      return link;
    }
    var button = el("button", "htree-action" + (kind === "chat" ? " is-primary" : ""));
    button.type = "button";
    button.disabled = true;
    button.title = this.cardActiveId === "root" ? rootReason : agentReason;
    button.appendChild(genericIcon(parts));
    button.appendChild(document.createTextNode(label));
    return button;
  };

  Tree.prototype.positionCard = function () {
    if (!this.card || this.card.hidden) return;
    var hostRect = this.element.getBoundingClientRect();
    var sheet = hostRect.width < CARD_SHEET_WIDTH;
    this.card.classList.toggle("is-sheet", sheet);
    this.card.classList.toggle("is-docked", !sheet);
    this.element.classList.toggle("has-card", !sheet);
    if (sheet) {
      this.card.style.left = "";
      this.card.style.top = "";
      this.card.style.maxHeight = "";
      return;
    }
    var pad = 16;
    var cardWidth = this.card.offsetWidth || 360;
    this.card.style.left = Math.max(pad, Math.round(hostRect.width - cardWidth - pad)) + "px";
    this.card.style.top = pad + "px";
    this.card.style.maxHeight = Math.max(180, hostRect.height - pad * 2) + "px";
  };

  Tree.prototype.onNodeKeyDown = function (event, id) {
    if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
      event.preventDefault();
      var anchorButton = this.nodeButton(id);
      var anchorRect = anchorButton ? anchorButton.getBoundingClientRect() : { left: 0, bottom: 0, width: 0 };
      this.openMenu(id, anchorRect.left + Math.min(anchorRect.width, 180), anchorRect.bottom - 8);
      return;
    }
    var order = ["root"].concat(Array.from(this.nodeEls.keys()));
    var current = order.indexOf(id);
    if (current === -1) return;
    var next = null;
    if (event.key === "ArrowDown" || event.key === "ArrowRight") next = order[Math.min(order.length - 1, current + 1)];
    else if (event.key === "ArrowUp" || event.key === "ArrowLeft") next = order[Math.max(0, current - 1)];
    else if (event.key === "Home") next = order[0];
    else if (event.key === "End") next = order[order.length - 1];
    if (!next || next === id) return;
    event.preventDefault();
    this.focusTarget(next);
  };

  /* ---------- node actions ---------- */

  Tree.prototype.makeNodeMenuButton = function (id) {
    var self = this;
    var button = el("button", "htree-action htree-action-menu");
    button.type = "button";
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-label", "More actions");
    button.title = "More actions";
    button.appendChild(genericIcon(MORE_ICON));
    button.appendChild(document.createTextNode("More"));
    button.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      var rect = button.getBoundingClientRect();
      self.openMenu(id, rect.left, rect.bottom + 6);
    });
    return button;
  };

  Tree.prototype.openMenu = function (id, clientX, clientY) {
    if (this.destroyed || !this.element || this.dialog) return;
    if (id !== "root" && !this.hasNode(id)) return;
    this.closeMenu(false);
    this.cancelHide();
    var self = this;
    var isRoot = id === "root";
    var agent = isRoot ? null : this.getNode(id);
    var name = isRoot ? this.rootName() : (agent ? agent.name : "Node");
    var menu = el("div", "htree-menu");
    menu.setAttribute("role", "menu");
    menu.setAttribute("aria-label", name + " actions");
    menu.setAttribute("data-node-id", id);
    var items = [];

    function addItem(label, iconParts, onSelect, options) {
      options = options || {};
      var item = el("button", "htree-menu-item" + (options.danger ? " is-danger" : ""));
      item.type = "button";
      item.setAttribute("role", "menuitem");
      item.tabIndex = -1;
      item.appendChild(genericIcon(iconParts));
      item.appendChild(el("span", "htree-menu-label", label));
      if (options.title) item.title = options.title;
      item.disabled = Boolean(options.disabled);
      item.addEventListener("click", function (event) {
        event.preventDefault();
        event.stopPropagation();
        if (item.disabled) return;
        onSelect();
      });
      menu.appendChild(item);
      items.push(item);
    }

    var isPinned = this.pinnedIds.has(id);
    if (!isRoot) {
      addItem(isPinned ? "Unpin" : "Pin", PIN_ICON, function () {
        self.togglePersistentPin(id);
      });
    }
    addItem("Rename\u2026", EDIT_ICON, function () {
      self.openRenameDialog(id);
    });

    if (!isRoot) {
      var separator = el("div", "htree-menu-sep");
      separator.setAttribute("role", "separator");
      menu.appendChild(separator);
      var canChat = typeof this.options.onChat === "function";
      addItem("Chat via MCP", CHAT_ICON, function () {
        self.openMcpChat(id);
      }, { disabled: !canChat });
      addItem("Copy agent ID", COPY_ICON, function () {
        self.copyAgentId(id);
      });
      var separatorEnd = el("div", "htree-menu-sep");
      separatorEnd.setAttribute("role", "separator");
      menu.appendChild(separatorEnd);
      if (this.removedIds.has(id) && !isPinned) {
        addItem("Restore", RESTORE_ICON, function () {
          self.restoreNode(id);
        });
      } else {
        var isActiveAgent = Boolean(agent && agent.active);
        addItem("Delete", TRASH_ICON, function () {
          self.deleteNode(id);
        }, {
          danger: true,
          disabled: isActiveAgent,
          title: isActiveAgent ? "Active agents stay in the tree until they finish." : "Delete this idle node from the tree"
        });
      }
    }

    this.menu = menu;
    this.menuAnchorId = id;
    this.element.appendChild(menu);
    var hostRect = this.element.getBoundingClientRect();
    var menuRect = menu.getBoundingClientRect();
    var rawX = Number.isFinite(clientX) ? clientX - hostRect.left : hostRect.width / 2 - menuRect.width / 2;
    var rawY = Number.isFinite(clientY) ? clientY - hostRect.top : hostRect.height / 2 - menuRect.height / 2;
    menu.style.left = Math.round(clamp(rawX, 8, Math.max(8, hostRect.width - menuRect.width - 8))) + "px";
    menu.style.top = Math.round(clamp(rawY, 8, Math.max(8, hostRect.height - menuRect.height - 8))) + "px";
    menu.addEventListener("keydown", function (event) {
      self.onMenuKeyDown(event);
    });
    menu.addEventListener("contextmenu", function (event) {
      event.preventDefault();
    });
    var first = items.filter(function (item) { return !item.disabled; })[0];
    if (first) {
      try {
        first.focus({ preventScroll: true });
      } catch (error) {
        first.focus();
      }
    }
  };

  Tree.prototype.onMenuKeyDown = function (event) {
    if (!this.menu) return;
    var items = Array.prototype.slice.call(this.menu.querySelectorAll(".htree-menu-item:not(:disabled)"));
    if (!items.length) return;
    var index = items.indexOf(document.activeElement);
    if (event.key === "ArrowDown") {
      event.preventDefault();
      items[(index + 1 + items.length) % items.length].focus();
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      items[(index - 1 + items.length) % items.length].focus();
    } else if (event.key === "Home") {
      event.preventDefault();
      items[0].focus();
    } else if (event.key === "End") {
      event.preventDefault();
      items[items.length - 1].focus();
    } else if (event.key === "Tab") {
      event.preventDefault();
      this.closeMenu(true);
    }
  };

  Tree.prototype.closeMenu = function (restoreFocus) {
    if (!this.menu) return;
    var anchorId = this.menuAnchorId;
    if (this.menu.parentNode) this.menu.parentNode.removeChild(this.menu);
    this.menu = null;
    this.menuAnchorId = null;
    if (restoreFocus && anchorId && this.hasNode(anchorId)) this.focusQuietly(anchorId);
  };

  Tree.prototype.togglePersistentPin = function (id) {
    if (this.destroyed || id === "root") return;
    if (!this.hasNode(id)) return;
    var agent = this.getNode(id);
    var name = agent ? agent.name : "Node";
    var pinned = !this.pinnedIds.has(id);
    if (pinned) {
      this.pinnedIds.add(id);
      this.removedIds.delete(id);
    } else {
      this.pinnedIds.delete(id);
    }
    var pinsOk = this.writeStore("pins", Array.from(this.pinnedIds));
    var removedOk = this.writeStore("removed", Array.from(this.removedIds));
    this.closeMenu(false);
    this.refreshFromState();
    if (this.hasNode(id)) this.focusQuietly(id);
    else if (this.removedButton && !this.removedButton.hidden) this.focusControl(this.removedButton);
    var message = pinned
      ? "Pinned " + name + ". It stays in the tree while inactive."
      : "Unpinned " + name + ". Idle nodes leave after " + this.pruneMinutes + " min.";
    this.toast(message + this.storageNote(pinsOk && removedOk));
  };

  Tree.prototype.openRenameDialog = function (id) {
    if (this.destroyed || !this.element) return;
    var isRoot = id === "root";
    var agent = isRoot ? null : this.getNode(id);
    if (!isRoot && !agent) return;
    this.closeMenu(false);
    this.closeDialog(false);
    var self = this;
    var current = isRoot ? this.rootName() : agent.name;
    var original = isRoot
      ? (textValue(this.options.root.name) || "Buffy")
      : (agent.originalName || agent.name);
    var backdrop = el("div", "htree-dialog-backdrop");
    var dialog = el("form", "htree-dialog");
    dialog.setAttribute("role", "dialog");
    dialog.setAttribute("aria-modal", "true");
    var titleId = "harbor-tree-dialog-" + this.uid;
    var heading = el("h3", "htree-dialog-title", isRoot ? "Rename orchestrator" : "Rename node");
    heading.id = titleId;
    attr(dialog, "aria-labelledby", titleId);
    dialog.appendChild(heading);
    dialog.appendChild(el("p", "htree-dialog-desc", isRoot
      ? "Change the root name for this tree. Leave it empty to use the original name."
      : "Change this agent name in the tree. The model and agent ID do not change."));
    var field = el("label", "htree-dialog-field");
    field.appendChild(el("span", "htree-dialog-label", "Name"));
    var input = el("input", "htree-dialog-input");
    input.type = "text";
    input.value = current;
    input.maxLength = 80;
    input.autocomplete = "off";
    input.spellcheck = false;
    input.placeholder = original;
    field.appendChild(input);
    dialog.appendChild(field);
    dialog.appendChild(el("p", "htree-dialog-hint", "Leave empty to use the original name (" + original + ")."));
    var actions = el("div", "htree-dialog-actions");
    var cancel = el("button", "htree-dialog-btn", "Cancel");
    cancel.type = "button";
    var save = el("button", "htree-dialog-btn is-primary", "Save");
    save.type = "submit";
    actions.appendChild(cancel);
    actions.appendChild(save);
    dialog.appendChild(actions);
    backdrop.appendChild(dialog);
    backdrop.addEventListener("pointerdown", function (event) {
      if (event.target === backdrop) self.closeDialog(true);
    });
    dialog.addEventListener("submit", function (event) {
      event.preventDefault();
      self.commitRename(id, input.value);
    });
    dialog.addEventListener("keydown", function (event) {
      if (event.key !== "Tab") return;
      var focusable = [input, cancel, save];
      var index = focusable.indexOf(document.activeElement);
      if (index === -1) return;
      if (event.shiftKey && index === 0) {
        event.preventDefault();
        save.focus();
      } else if (!event.shiftKey && index === focusable.length - 1) {
        event.preventDefault();
        input.focus();
      }
    });
    cancel.addEventListener("click", function () {
      self.closeDialog(true);
    });
    this.element.appendChild(backdrop);
    this.dialog = { backdrop: backdrop, id: id };
    try {
      input.focus();
      input.select();
    } catch (error) {
      /* Focus is best effort. */
    }
  };

  Tree.prototype.closeDialog = function (restoreFocus) {
    if (!this.dialog) return;
    var id = this.dialog.id;
    if (this.dialog.backdrop && this.dialog.backdrop.parentNode) {
      this.dialog.backdrop.parentNode.removeChild(this.dialog.backdrop);
    }
    this.dialog = null;
    if (restoreFocus && id && this.hasNode(id)) this.focusQuietly(id);
  };

  Tree.prototype.commitRename = function (id, value) {
    var isRoot = id === "root";
    var agent = isRoot ? null : this.getNode(id);
    if (!isRoot && !agent) {
      this.closeDialog(false);
      return;
    }
    var cleaned = cleanName(value);
    var original = isRoot
      ? (textValue(this.options.root.name) || "Buffy")
      : (agent.originalName || agent.name);
    if (cleaned && cleaned !== original) this.renames[id] = cleaned;
    else delete this.renames[id];
    var stored = this.writeStore("renames", this.renames);
    this.closeDialog(false);
    this.refreshFromState();
    this.toast((cleaned && cleaned !== original ? "Renamed to " + cleaned + "." : "Name reset to " + original + ".") + this.storageNote(stored));
    if (this.hasNode(id)) this.focusQuietly(id);
  };

  Tree.prototype.deleteNode = function (id) {
    if (this.destroyed || id === "root") return;
    var agent = this.getNode(id);
    if (!agent) return;
    var name = agent.name;
    if (agent.active) {
      this.closeMenu(false);
      this.focusQuietly(id);
      this.toast("Active agents stay in the tree until they finish.");
      return;
    }
    this.removedIds.add(id);
    this.pinnedIds.delete(id);
    var removedOk = this.writeStore("removed", Array.from(this.removedIds));
    var pinsOk = this.writeStore("pins", Array.from(this.pinnedIds));
    this.closeMenu(false);
    if (this.pinId === id) {
      this.pinId = null;
      this.hoverId = null;
      this.focusId = null;
    }
    this.refreshFromState();
    if (this.hasNode(id)) this.focusQuietly(id);
    else if (this.removedButton && !this.removedButton.hidden) this.focusControl(this.removedButton);
    else if (this.rootButton) this.focusQuietly("root");
    var message = this.showRemoved
      ? "Deleted " + name + ". Restore it from the node menu."
      : "Deleted " + name + " from the tree. Use Show removed to restore it.";
    this.toast(message + this.storageNote(removedOk && pinsOk));
  };

  Tree.prototype.restoreNode = function (id) {
    if (this.destroyed) return;
    var agent = this.getNode(id);
    var name = agent ? agent.name : "Node";
    this.removedIds.delete(id);
    var stored = this.writeStore("removed", Array.from(this.removedIds));
    this.closeMenu(false);
    this.refreshFromState();
    if (this.hasNode(id)) this.focusQuietly(id);
    else if (this.removedButton && !this.removedButton.hidden) this.focusControl(this.removedButton);
    this.toast("Restored " + name + " to the tree." + this.storageNote(stored));
  };

  Tree.prototype.openMcpChat = function (id) {
    if (this.destroyed) return;
    var agent = this.getNode(id);
    if (!agent) return;
    var handler = typeof this.options.onChat === "function" ? this.options.onChat : null;
    if (!handler) {
      this.closeMenu(false);
      this.focusQuietly(id);
      this.toast("No MCP chat bridge is connected.");
      return;
    }
    this.closeMenu(false);
    handler(agent.raw);
  };

  Tree.prototype.copyAgentId = function (id) {
    if (this.destroyed) return;
    var agent = this.getNode(id);
    if (!agent) return;
    var self = this;
    var value = textValue(agent.raw && agent.raw.id) || agent.id;
    this.closeMenu(false);
    this.focusQuietly(id);
    function finish(copied) {
      self.toast(copied ? "Agent ID copied." : "Could not copy the agent ID.");
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      navigator.clipboard.writeText(value).then(function () {
        finish(true);
      }, function () {
        finish(copyText(value));
      });
    } else {
      finish(copyText(value));
    }
  };

  Tree.prototype.toggleRemoved = function () {
    if (this.destroyed) return;
    this.closeMenu(false);
    this.showRemoved = !this.showRemoved;
    this.refreshFromState();
    var count = this.hiddenCount;
    var noun = count === 1 ? " node" : " nodes";
    if (this.showRemoved) this.toast(count ? "Showing " + count + " inactive or deleted" + noun + "." : "No inactive or deleted nodes.");
    else this.toast(count ? "Hiding " + count + " inactive or deleted" + noun + "." : "Showing active nodes only.");
  };

  /* ---------- view transform ---------- */

  Tree.prototype.applyTransform = function () {
    if (!this.world) return;
    this.world.style.transform = "translate(" + this.view.x.toFixed(2) + "px, " +
      this.view.y.toFixed(2) + "px) scale(" + this.view.s.toFixed(4) + ")";
    if (this.zoomLevel) this.zoomLevel.textContent = Math.round(this.view.s * 100) + "%";
    if (this.cardActiveId) this.positionCard();
  };

  Tree.prototype.fit = function () {
    var rect = this.stage.getBoundingClientRect();
    if (!rect.width || !rect.height || !this.layout) return;
    var padding = 32;
    var scale = clamp(Math.min(
      (rect.width - padding) / this.layout.worldW,
      (rect.height - padding) / this.layout.worldH
    ), MIN_SCALE, 1.2);
    this.view = {
      x: (rect.width - this.layout.worldW * scale) / 2,
      y: (rect.height - this.layout.worldH * scale) / 2,
      s: scale
    };
    this.autoFit = true;
    this.applyTransform();
  };

  Tree.prototype.resetView = function () {
    var rect = this.stage.getBoundingClientRect();
    if (!rect.width || !this.layout) return;
    if (this.compact) {
      var scale = clamp(Math.min(1, (rect.width - 16) / this.layout.worldW), 0.7, 1);
      this.view = {
        x: (rect.width - this.layout.worldW * scale) / 2,
        y: 4,
        s: scale
      };
      this.autoFit = false;
      this.applyTransform();
    } else {
      this.fit();
    }
  };

  Tree.prototype.zoomBy = function (factor, point) {
    var rect = this.stage.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    var cx = point && Number.isFinite(point.x) ? point.x : rect.width / 2;
    var cy = point && Number.isFinite(point.y) ? point.y : rect.height / 2;
    var nextScale = clamp(this.view.s * factor, MIN_SCALE, MAX_SCALE);
    if (Math.abs(nextScale - this.view.s) < 0.0001) return;
    var worldX = (cx - this.view.x) / this.view.s;
    var worldY = (cy - this.view.y) / this.view.s;
    this.view = {
      x: cx - worldX * nextScale,
      y: cy - worldY * nextScale,
      s: nextScale
    };
    this.autoFit = false;
    this.applyTransform();
  };

  Tree.prototype.stagePoint = function (clientX, clientY) {
    var rect = this.stage.getBoundingClientRect();
    return { x: clientX - rect.left, y: clientY - rect.top };
  };

  Tree.prototype.beginLongPress = function (event, target) {
    var self = this;
    this.cancelLongPress();
    if (!target || !target.getAttribute) return;
    var id = target.getAttribute("data-node-id");
    if (!id) return;
    this.longPressStart = { x: event.clientX, y: event.clientY, id: id };
    this.longPressTimer = setTimeout(function () {
      self.longPressTimer = 0;
      if (!self.longPressStart || self.destroyed) return;
      var menuId = self.longPressStart.id;
      var menuX = self.longPressStart.x;
      var menuY = self.longPressStart.y;
      self.longPressStart = null;
      self.suppressNextClick = Date.now() + 800;
      self.openMenu(menuId, menuX, menuY);
    }, 560);
  };

  Tree.prototype.cancelLongPress = function () {
    if (this.longPressTimer) {
      clearTimeout(this.longPressTimer);
      this.longPressTimer = 0;
    }
    this.longPressStart = null;
  };

  Tree.prototype.bindStage = function () {
    var self = this;
    this.stage.addEventListener("click", function (event) {
      if (Date.now() < self.suppressNextClick) {
        event.preventDefault();
        event.stopPropagation();
        self.suppressNextClick = 0;
      }
    }, true);

    this.stage.addEventListener("wheel", function (event) {
      if (event.target && event.target.closest && event.target.closest(".htree-card,.htree-controls")) return;
      if (self.menu) self.closeMenu(false);
      event.preventDefault();
      var delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
      var factor = clamp(Math.exp(-delta * 0.0015), 0.8, 1.25);
      var point = self.stagePoint(event.clientX, event.clientY);
      self.zoomBy(factor, point);
    }, { passive: false });

    this.stage.addEventListener("pointerdown", function (event) {
      if (event.button !== undefined && event.button !== 0 && event.pointerType === "mouse") return;
      if (self.suppressNextClick && Date.now() > self.suppressNextClick) self.suppressNextClick = 0;
      var target = event.target;
      var closest = target && target.closest ? function (selector) { return target.closest(selector); } : function () { return null; };
      if (closest(".htree-card,.htree-controls")) return;
      var nodeTarget = closest(".htree-node,.htree-root");
      if (nodeTarget) {
        /* Mouse and pen keep native clicks, hover and right-click. A touch that
           starts on a node is tracked for long-press actions and pinch. */
        if (event.pointerType !== "touch") return;
        self.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, interactive: true });
        if (self.pointers.size === 1) self.beginLongPress(event, nodeTarget);
        if (self.pointers.size === 2) {
          self.cancelLongPress();
          self.drag = null;
          self.stage.classList.remove("is-panning");
          self.beginPinch();
        }
        return;
      }
      self.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, interactive: false });
      try {
        self.stage.setPointerCapture(event.pointerId);
      } catch (error) {
        /* Pointer capture is best effort. */
      }
      if (self.pointers.size === 1) {
        self.drag = {
          id: event.pointerId,
          startX: event.clientX,
          startY: event.clientY,
          x: self.view.x,
          y: self.view.y,
          moved: false
        };
        self.pinch = null;
        self.stage.classList.add("is-panning");
      } else if (self.pointers.size === 2) {
        self.drag = null;
        self.stage.classList.remove("is-panning");
        self.beginPinch();
      }
    });

    this.stage.addEventListener("pointermove", function (event) {
      var tracked = self.pointers.get(event.pointerId);
      if (!tracked) return;
      tracked.x = event.clientX;
      tracked.y = event.clientY;
      if (self.pointers.size >= 2) {
        if (!self.pinch) self.beginPinch();
        self.movePinch();
        return;
      }
      if (tracked.interactive) {
        if (self.longPressTimer && self.longPressStart &&
            Math.abs(event.clientX - self.longPressStart.x) + Math.abs(event.clientY - self.longPressStart.y) > 10) {
          self.cancelLongPress();
        }
        return;
      }
      if (!self.drag || self.drag.id !== event.pointerId) return;
      var dx = event.clientX - self.drag.startX;
      var dy = event.clientY - self.drag.startY;
      if (Math.abs(dx) + Math.abs(dy) > 3) self.drag.moved = true;
      self.view.x = self.drag.x + dx;
      self.view.y = self.drag.y + dy;
      self.autoFit = false;
      self.applyTransform();
    });

    function finishPointer(event) {
      self.pointers.delete(event.pointerId);
      self.cancelLongPress();
      try {
        self.stage.releasePointerCapture(event.pointerId);
      } catch (error) {
        /* Ignore lost capture. */
      }
      if (self.pointers.size < 2) self.pinch = null;
      if (!self.pointers.size) {
        self.drag = null;
        self.stage.classList.remove("is-panning");
      } else if (self.pointers.size === 1) {
        var remaining = self.pointers.entries().next().value;
        if (remaining && !remaining[1].interactive) {
          self.drag = {
            id: remaining[0],
            startX: remaining[1].x,
            startY: remaining[1].y,
            x: self.view.x,
            y: self.view.y,
            moved: false
          };
        } else {
          self.drag = null;
          self.stage.classList.remove("is-panning");
        }
      }
    }
    this.stage.addEventListener("pointerup", finishPointer);
    this.stage.addEventListener("pointercancel", finishPointer);
  };

  Tree.prototype.beginPinch = function () {
    var rect = this.stage.getBoundingClientRect();
    var points = Array.from(this.pointers.values());
    var a = points[0];
    var b = points[1];
    var midpoint = {
      x: (a.x + b.x) / 2 - rect.left,
      y: (a.y + b.y) / 2 - rect.top
    };
    this.pinch = {
      distance: Math.max(1, Math.hypot(a.x - b.x, a.y - b.y)),
      midpoint: midpoint,
      view: { x: this.view.x, y: this.view.y, s: this.view.s },
      worldX: (midpoint.x - this.view.x) / this.view.s,
      worldY: (midpoint.y - this.view.y) / this.view.s
    };
    this.drag = null;
  };

  Tree.prototype.movePinch = function () {
    if (!this.pinch) return;
    var rect = this.stage.getBoundingClientRect();
    var points = Array.from(this.pointers.values());
    var a = points[0];
    var b = points[1];
    var distance = Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));
    var midpoint = {
      x: (a.x + b.x) / 2 - rect.left,
      y: (a.y + b.y) / 2 - rect.top
    };
    var scale = clamp(this.pinch.view.s * (distance / this.pinch.distance), MIN_SCALE, MAX_SCALE);
    this.view = {
      x: midpoint.x - this.pinch.worldX * scale,
      y: midpoint.y - this.pinch.worldY * scale,
      s: scale
    };
    this.autoFit = false;
    this.applyTransform();
  };

  Tree.prototype.focusNode = function (id) {
    if (!this.hasNode(id)) return false;
    this.focusTarget(id);
    this.focusId = id;
    this.renderCard(id);
    return true;
  };

  Tree.prototype.zoomIn = function () { this.zoomBy(1.22); };
  Tree.prototype.zoomOut = function () { this.zoomBy(1 / 1.22); };

  Tree.prototype.destroy = function () {
    if (this.destroyed) return;
    this.destroyed = true;
    this.cancelHide();
    this.cancelLongPress();
    if (this.pruneTimer) clearTimeout(this.pruneTimer);
    this.pruneTimer = 0;
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.toastTimer = 0;
    this.closeMenu(false);
    this.closeDialog(false);
    if (this.resizeFrame) cancelAnimationFrame(this.resizeFrame);
    if (this.resizeObserver) this.resizeObserver.disconnect();
    if (this.onWindowResize) window.removeEventListener("resize", this.onWindowResize);
    if (this.onDocumentPointerDown) document.removeEventListener("pointerdown", this.onDocumentPointerDown, true);
    if (this.onDocumentKeyDown) document.removeEventListener("keydown", this.onDocumentKeyDown);
    this.pointers.clear();
    if (this.element && this.element.parentNode === this.host) {
      this.element.parentNode.removeChild(this.element);
    }
    this.host.classList.remove("htree-host");
    if (activeInstance === this) activeInstance = null;
  };

  Tree.prototype.handle = function () {
    var self = this;
    return {
      element: this.element,
      host: this.host,
      update: function (state, opts) { self.update(state, opts); return self.handle(); },
      destroy: function () { self.destroy(); },
      fit: function () { self.fit(); return self.handle(); },
      zoomIn: function () { self.zoomIn(); return self.handle(); },
      zoomOut: function () { self.zoomOut(); return self.handle(); },
      summary: function () { return self.getSummary(); },
      focusNode: function (id) { return self.focusNode(id); },
      refresh: function () { if (!self.destroyed) self.render(); return self.handle(); }
    };
  };

  function mount(container, state, opts) {
    if (typeof document === "undefined") throw new Error("HarborTree requires a browser document");
    var host = typeof container === "string" ? document.querySelector(container) : container;
    if (!host || host.nodeType !== 1) {
      throw new Error("HarborTree.mount needs a container element or selector");
    }
    if (activeInstance) {
      if (activeInstance.host === host && !activeInstance.destroyed) {
        activeInstance.update(state, opts);
        return activeInstance.controller;
      }
      activeInstance.destroy();
    }
    var tree = new Tree(host, state, opts);
    tree.controller = tree.handle();
    tree.bindStage();
    activeInstance = tree;
    return tree.controller;
  }

  window.HarborTree = {
    version: "1.0.0",
    mount: mount,
    update: function (state, opts) {
      if (!activeInstance) return null;
      activeInstance.update(state, opts);
      return activeInstance.controller;
    },
    destroy: function () {
      if (!activeInstance) return false;
      activeInstance.destroy();
      return true;
    }
  };
})();
