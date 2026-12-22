(function () {
  "use strict";

  const POLL_MS = 12000;
  const LIVE_MS = 1000;
  const STATE_URL = "/api/state";
  const LIVE_URL = "/api/live";
  const CONVERSATIONS_URL = "/api/conversations";
  const CHAT_URL = "/api/chat";
  const CHAT_SEND_URL = "/api/chat/send";
  const CHAT_INTERRUPT_URL = "/api/chat/interrupt";
  const CHAT_QUEUES_KEY = "harbor.chat.queues.v1";
  const CHAT_NEW_URL = "/api/chat/new";
  const CHAT_UPLOAD_URL = "/api/chat/upload";
  const MAX_CHAT_FILES = 8;
  const MAX_CHAT_FILE_BYTES = 12 * 1024 * 1024;
  const CHAT_MODEL_URL = "/api/chat/model";
  const CHAT_TITLE_URL = "/api/chat/title";
  const MEDIA_URL = "/api/media";
  const MEDIA_ACTION_URL = "/api/media/action";
  const MEDIA_ART_URL = "/api/media/art";
  const MEDIA_STALE_GRACE_MS = 12000;
  const SPAWN_URL = "/api/agents/spawn";
  const REFRESH_URL = "/api/refresh";
  const CONNECTIONS_URL = "/api/connections";
  const PROVIDERS_URL = "/api/providers";
  const UPDATE_CHECK_URL = "/api/update/check";
  const UPDATE_APPLY_URL = "/api/update/apply";
  const MCP_FREEBUFF_INSTALL_URL = "/api/mcp/freebuff/install";
  const DEPENDENCIES_URL = "/api/dependencies";
  const DEPENDENCIES_INSTALL_URL = "/api/dependencies/install";
  const TERMUX_STATUS_URL = "/api/termux/status";
  const TERMUX_ROTATE_URL = "/api/termux/token/rotate";
  const TERMUX_SETUP_SCRIPT_URL = "https://raw.githubusercontent.com/WooHoooh/harbor/main/termux/harbor-termux-bridge.mjs";
  const AUTH_STATUS_URL = "/api/auth/status";
  const AUTH_LOGOUT_URL = "/api/auth/logout";
  const AUTH_CHANGE_PIN_URL = "/api/auth/change-pin";
  const AUTH_OUTDATED_MESSAGE = "Harbor server is out of date. Restart Harbor to load the PIN login.";
  const AUTH_NETWORK_MESSAGE = "Cannot reach the Harbor server. Check that Harbor is running, then try again.";
  const AUTH_MALFORMED_MESSAGE = "Harbor sent a malformed auth response. Restart Harbor to load the PIN login.";
  const AUTH_STATUS_MESSAGE = "Harbor could not check the lock state. Restart Harbor and try again.";
  const BUILTIN_PROVIDERS = [
    { id: "codex", name: "Codex", mode: "apiKey", builtin: true },
    { id: "freebuff", name: "Freebuff", mode: "local", builtin: true },
    { id: "opencode", name: "OpenCode", mode: "local", builtin: true },
    { id: "deepai", name: "DeepAI", mode: "local", builtin: true }
  ];
  const THEME_KEY = "harbor.theme";
  const THEME_VISIBLE_PER_GROUP = 5;
  const THEME_OPTIONS = [
    { id: "midnight", name: "Midnight", family: "dark", bg: "#080808", panel: "#101010", text: "#f5f5f5", accent: "#eeeeee" },
    { id: "obsidian", name: "Obsidian", family: "dark", bg: "#0b0c0e", panel: "#121317", text: "#f2f3f5", accent: "#e2e8f5" },
    { id: "graphite", name: "Graphite", family: "dark", bg: "#11100e", panel: "#181613", text: "#f4efe6", accent: "#ead8b8" },
    { id: "navy", name: "Navy", family: "dark", bg: "#07111f", panel: "#0c1a2e", text: "#f0f6ff", accent: "#8fc2ff" },
    { id: "forest", name: "Forest", family: "dark", bg: "#07130d", panel: "#0c1e15", text: "#f0fbf3", accent: "#9fe0b0" },
    { id: "plum", name: "Plum", family: "dark", bg: "#120b1a", panel: "#1a1026", text: "#f8f1ff", accent: "#cfa8ff" },
    { id: "ember", name: "Ember", family: "dark", bg: "#150e0a", panel: "#21160f", text: "#fff5ec", accent: "#f2b68a" },
    { id: "ocean", name: "Ocean", family: "dark", bg: "#061316", panel: "#0a1f24", text: "#effcfd", accent: "#8be0e6" },
    { id: "rosewood", name: "Rosewood", family: "dark", bg: "#160b0e", panel: "#221116", text: "#fff2f4", accent: "#efb0be" },
    { id: "indigo", name: "Indigo", family: "dark", bg: "#0a0c1c", panel: "#11152b", text: "#f1f3ff", accent: "#aab6ff" },
    { id: "paper", name: "Paper", family: "light", bg: "#f3f3f3", panel: "#ffffff", text: "#111111", accent: "#222222" },
    { id: "snow", name: "Snow", family: "light", bg: "#f7f9fc", panel: "#ffffff", text: "#0d1522", accent: "#1d4e89" },
    { id: "linen", name: "Linen", family: "light", bg: "#f7f3ea", panel: "#fffdf8", text: "#221b10", accent: "#8a5a24" },
    { id: "sky", name: "Sky", family: "light", bg: "#eef5fc", panel: "#ffffff", text: "#0e1f35", accent: "#1b5fa8" },
    { id: "mint", name: "Mint", family: "light", bg: "#eff8f2", panel: "#ffffff", text: "#0f261b", accent: "#1d6f4a" },
    { id: "lavender", name: "Lavender", family: "light", bg: "#f4f0fb", panel: "#ffffff", text: "#1d1231", accent: "#5b3a9e" },
    { id: "peach", name: "Peach", family: "light", bg: "#fdf1eb", panel: "#ffffff", text: "#32160e", accent: "#a7482a" },
    { id: "sand", name: "Sand", family: "light", bg: "#f5f0e6", panel: "#fffdf7", text: "#2a2113", accent: "#7a5a24" },
    { id: "rose", name: "Rose", family: "light", bg: "#fcf0f3", panel: "#ffffff", text: "#2f111c", accent: "#a33a61" },
    { id: "sage", name: "Sage", family: "light", bg: "#f0f4ef", panel: "#ffffff", text: "#16251a", accent: "#2f6748" }
  ];
  const THEME_BY_ID = new Map(THEME_OPTIONS.map(function (theme) { return [theme.id, theme]; }));
  const PREFS_KEY = "harbor.prefs";
  const SIDEBAR_KEY = "harbor.sidebarCollapsed";
  const MUSIC_COLLAPSED_KEY = "harbor.musicCollapsed";
  const MUSIC_POSITION_KEY = "harbor.musicPosition";
  const MUSIC_WIDGET_MARGIN = 8;
  const CHAT_ZOOM_MIN = 0.8;
  const CHAT_ZOOM_MAX = 1.6;
  const CHAT_ZOOM_STEP = 0.1;
  const SVG_NS = "http://www.w3.org/2000/svg";
  const VIEWS = {
    overview: "Dashboard",
    tree: "Tree",
    agents: "Agents",
    chat: "Chat",
    usage: "Usage",
    models: "Models",
    limits: "Limits",
    settings: "Settings"
  };
  const KEYBIND_ACTIONS = [
    { id: "toggleSidebar", label: "Toggle sidebar", description: "Fold or expand the desktop sidebar", defaultKey: "Alt+B" },
    { id: "spawnAgents", label: "Spawn agents", description: "Open the + Agents dialog", defaultKey: "Alt+A" },
    { id: "newChat", label: "New chat", description: "Open a fresh chat with a model picker", defaultKey: "Alt+N" },
    { id: "focusChat", label: "Focus message box", description: "Jump to the chat composer", defaultKey: "Alt+L" },
    { id: "togglePanel", label: "Toggle session details", description: "Open or close limits, compaction, commands and skills", defaultKey: "Alt+P" },
    { id: "openSettings", label: "Open settings", description: "Open the Settings page", defaultKey: "Alt+S" }
  ];
  const DEFAULT_KEYBINDS = KEYBIND_ACTIONS.reduce(function (map, action) { map[action.id] = action.defaultKey; return map; }, {});
  const DEFAULT_PREFS = {
    deepaiModel: "deepseek-v4.1-flash",
    deepaiEffort: "max",
    opencodeModel: "opencode/muse-ember-1.1-free",
    opencodeEffort: "max",
    freebuffModel: "deepseek/deepseek-v4-flash-fast",
    freebuffEffort: "max",
    chatRailOpen: true,
    chatSort: "newest",
    usageTrendLine: true,
    exactNumbers: false,
    musicWidget: true,
    audioBackground: "dots",
    audioAutoVisualizer: true,
    chatZoom: 1,
    keybinds: DEFAULT_KEYBINDS
  };
  const SETTINGS_PREFS = [
    { id: "deepai", name: "DeepAI", model: "deepseek-v4.1-flash", effort: "max", fallbackModels: [
      { id: "deepseek-v4.1-flash", label: "DeepSeek V4.1 Flash 1214", efforts: ["off", "minimal", "low", "medium", "high", "xhigh", "max"] },
      { id: "muse-ember", label: "Meta Muse Ember 1.1", efforts: ["off", "minimal", "low", "medium", "high", "xhigh", "max"] },
      { id: "deepseek-v4.1-flash-fast", label: "DeepSeek V4.1 Flash 1017 Fast", efforts: ["off", "minimal", "low", "medium", "high", "xhigh", "max"] }
    ] },
    { id: "opencode", name: "OpenCode", model: "opencode/muse-ember-1.1-free", effort: "max", fallbackModels: [
      { id: "opencode/muse-ember-1.1-free", label: "Meta Muse Ember 1.1 Free", efforts: ["low", "high", "max"] },
      { id: "opencode/deepseek-v4.1-flash-free", label: "DeepSeek V4.1 Flash 1214 Free", efforts: ["low", "high", "max"] }
    ] },
    { id: "freebuff", name: "Freebuff", model: "deepseek/deepseek-v4-flash-fast", effort: "max", fallbackModels: [] }
  ];
  const RUNNING_STATUSES = new Set([
    "running", "active", "live", "working", "busy", "in_progress",
    "streaming", "executing", "thinking"
  ]);
  const ICONS = {
    overview: [
      ["rect", { x: "3", y: "3", width: "7", height: "7", rx: "1" }],
      ["rect", { x: "14", y: "3", width: "7", height: "7", rx: "1" }],
      ["rect", { x: "3", y: "14", width: "7", height: "7", rx: "1" }],
      ["rect", { x: "14", y: "14", width: "7", height: "7", rx: "1" }]
    ],
    tree: [
      ["circle", { cx: "6", cy: "5", r: "2.2" }],
      ["circle", { cx: "18", cy: "12", r: "2.2" }],
      ["circle", { cx: "6", cy: "19", r: "2.2" }],
      ["path", { d: "M6 7.2v9.6" }],
      ["path", { d: "M8.2 5h4.3a4 4 0 0 1 4 4v.8" }],
      ["path", { d: "M8.2 19h4.3a4 4 0 0 0 4-4v-.8" }]
    ],
    agents: [
      ["path", { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" }],
      ["circle", { cx: "9", cy: "7", r: "4" }],
      ["path", { d: "M22 21v-2a4 4 0 0 0-3-3.87" }],
      ["path", { d: "M16 3.13a4 4 0 0 1 0 7.75" }]
    ],
    chat: [
      ["path", { d: "M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z" }]
    ],
    send: [
      ["path", { d: "M22 2 11 13" }],
      ["path", { d: "M22 2 15 22l-4-9-9-4Z" }]
    ],
    download: [
      ["path", { d: "M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" }],
      ["path", { d: "M7 10l5 5 5-5" }],
      ["path", { d: "M12 15V3" }]
    ],
    file: [
      ["path", { d: "M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" }],
      ["path", { d: "M14 2v6h6" }]
    ],
    terminal: [
      ["path", { d: "M4 17l6-5-6-5" }],
      ["path", { d: "M12 19h8" }]
    ],
    clock: [
      ["circle", { cx: "12", cy: "12", r: "9" }],
      ["path", { d: "M12 7v5l3 2" }]
    ],
    usage: [
      ["path", { d: "M3 20h18" }],
      ["path", { d: "M6 16v-4" }],
      ["path", { d: "M11 16V6" }],
      ["path", { d: "M16 16v-7" }],
      ["path", { d: "M21 16V9" }]
    ],
    models: [
      ["path", { d: "M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" }],
      ["path", { d: "M3.3 7 12 12l8.7-5" }],
      ["path", { d: "M12 22V12" }]
    ],
    limits: [
      ["path", { d: "M20 13a8 8 0 1 0-16 0" }],
      ["path", { d: "M12 13l3.5-3.5" }],
      ["circle", { cx: "12", cy: "13", r: "1.3" }],
      ["path", { d: "M4 13H2M22 13h-2M12 5V3" }]
    ],
    settings: [
      ["path", { d: "M12 2l2.2 2.1 3-.5.5 3L20 9.8l-1.4 2.2L20 14.2l-2.3 1.9-.5 3-3-.5L12 22l-2.2-2.1-3 .5-.5-3L4 14.2l1.4-2.2L4 9.8l2.3-1.9.5-3 3 .5L12 2z" }],
      ["circle", { cx: "12", cy: "12", r: "3.2" }]
    ],
    plus: [
      ["path", { d: "M12 5v14M5 12h14" }]
    ],
    sidebar: [
      ["rect", { x: "3", y: "4", width: "18", height: "16", rx: "2" }],
      ["path", { d: "M9 4v16" }]
    ],
    menu: [
      ["path", { d: "M4 6h16M4 12h16M4 18h16" }]
    ],
    close: [
      ["path", { d: "M18 6 6 18M6 6l12 12" }]
    ],
    stop: [
      ["rect", { x: "6", y: "6", width: "12", height: "12", rx: "2" }]
    ],
    refresh: [
      ["path", { d: "M20 11a8.1 8.1 0 0 0-15.5-4M4 4v4h4" }],
      ["path", { d: "M4 13a8.1 8.1 0 0 0 15.5 4M20 20v-4h-4" }]
    ],
    copy: [
      ["rect", { x: "9", y: "9", width: "11", height: "11", rx: "2" }],
      ["path", { d: "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" }]
    ],
    check: [
      ["path", { d: "M20 6 9 17l-5-5" }]
    ],
    external: [
      ["path", { d: "M15 3h6v6" }],
      ["path", { d: "M10 14 21 3" }],
      ["path", { d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" }]
    ],
    alert: [
      ["path", { d: "M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" }],
      ["path", { d: "M12 9v4" }],
      ["path", { d: "M12 17h.01" }]
    ],
    search: [
      ["circle", { cx: "11", cy: "11", r: "7" }],
      ["path", { d: "m21 21-4.35-4.35" }]
    ],
    moon: [
      ["path", { d: "M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" }]
    ],
    sun: [
      ["circle", { cx: "12", cy: "12", r: "4" }],
      ["path", { d: "M12 2v2M12 20v2M4.93 4.93l1.42 1.42M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.42-1.42M17.66 6.34l1.41-1.41" }]
    ],
    edit: [
      ["path", { d: "M12 20h9" }],
      ["path", { d: "M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" }]
    ],
    zoomIn: [
      ["circle", { cx: "11", cy: "11", r: "7" }],
      ["path", { d: "m21 21-4.3-4.3" }],
      ["path", { d: "M8 11h6M11 8v6" }]
    ],
    zoomOut: [
      ["circle", { cx: "11", cy: "11", r: "7" }],
      ["path", { d: "m21 21-4.3-4.3" }],
      ["path", { d: "M8 11h6" }]
    ],
    zoomReset: [
      ["path", { d: "M4 7V4h16v3" }],
      ["path", { d: "M9 20h6" }],
      ["path", { d: "M12 4v16" }]
    ],
    selectAll: [
      ["path", { d: "M9 11l3 3L22 4" }],
      ["path", { d: "M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" }]
    ],
    expandAll: [
      ["path", { d: "m7 15 5 5 5-5" }],
      ["path", { d: "m7 9 5-5 5 5" }]
    ],
    collapseAll: [
      ["path", { d: "m7 4 5 5 5-5" }],
      ["path", { d: "m7 20 5-5 5 5" }]
    ],
    arrowDown: [
      ["path", { d: "M12 5v14" }],
      ["path", { d: "m19 12-7 7-7-7" }]
    ],
    music: [
      ["path", { d: "M9 18V5l12-2v13" }],
      ["circle", { cx: "6", cy: "18", r: "3" }],
      ["circle", { cx: "18", cy: "16", r: "3" }]
    ],
    audioBars: [
      ["path", { d: "M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4" }]
    ],
    play: [
      ["path", { d: "m8 5 11 7-11 7Z", fill: "currentColor" }]
    ],
    pause: [
      ["rect", { x: "6", y: "4.5", width: "4", height: "15", rx: "1", fill: "currentColor", stroke: "none" }],
      ["rect", { x: "14", y: "4.5", width: "4", height: "15", rx: "1", fill: "currentColor", stroke: "none" }]
    ],
    skipBack: [
      ["path", { d: "M19 20 9 12l10-8Z", fill: "currentColor" }],
      ["path", { d: "M5 19V5" }]
    ],
    skipForward: [
      ["path", { d: "m5 4 10 8-10 8Z", fill: "currentColor" }],
      ["path", { d: "M19 5v14" }]
    ],
    chevronDown: [
      ["path", { d: "m6 9 6 6 6-6" }]
    ],
    chevronUp: [
      ["path", { d: "m18 15-6-6-6 6" }]
    ]
  };

  const app = {
    data: null,
    section: sectionFromHash(),
    loading: true,
    refreshing: false,
    error: null,
    fetchPromise: null,
    auth: { unlocked: false, started: false, locking: false, polling: false, retrying: false, deviceId: "", configured: true, retryable: false },
    pollTimers: [],
    theme: readTheme(),
    themesExpanded: false,
    audio: { menuOpen: false, capturing: false, audible: false, starting: false, source: "", error: "", visualizerActive: false, systemActive: false },
    media: { status: null, loading: false, actionBusy: false, seq: 0, started: false, error: "", collapsed: readMusicCollapsed(), position: readMusicPosition(), progressAt: 0, progressPos: 0, lastGood: null, lastGoodAt: 0, artKey: "", artUrl: "", artLoading: false, artMissAt: 0, artSeq: 0 },
    chatMenu: null,
    prefs: readPrefs(),
    sidebarCollapsed: readSidebarCollapsed(),
    spawn: { open: false, busy: false, error: null, result: null, status: null, statusLoading: false, statusError: null, form: null, ui: null },
    newChat: { provider: "deepai", model: "", effort: "", key: "", message: "", title: "", busy: false, error: null, touched: false },
    drawerOpen: false,
    navOpen: false,
    modelProvider: "all",
    modelQuery: "",
    modelBranches: new Map(),
    connectionBusy: new Set(),
    connectionNotice: new Map(),
    connectionsSelected: null,
    update: { checking: false, applying: false, info: null, applyAvailable: false, confirmApply: false, message: "", tone: "" },
    dependencies: { loaded: false, loading: false, busy: false, data: null, error: "", message: "", tone: "" },
    termux: { loaded: false, loading: false, busy: false, data: null, error: "", message: "", tone: "" },
    treeController: null,
    treeHost: null,
    treeMeta: null,
    livePromise: null,
    liveAt: 0,
    liveSignature: "",
    renderedSignature: "",
    quietRender: false,
    installPrompt: null,
    installed: false,
    usageRange: "7d",
    usageCustomStart: "",
    usageCustomEnd: "",
    usageProvider: "all",
    agentFilter: "all",
    agentProvider: "all",
    chat: {
      provider: null,
      threadId: null,
      conversation: null,
      conversations: null,
      loading: false,
      loadingList: false,
      sending: false,
      queues: {},
      queueReady: false,
      queueEditingId: null,
      queueEditDraft: null,
      queueBusy: false,
      queuePausedKey: "",
      error: null,
      listError: null,
      query: "",
      draft: "",
      attachments: [],
      attachmentTray: null,
      fetching: false,
      fetchSeq: 0,
      modelVersion: 0,
      detailState: {},
      dom: null,
      lastMessageCount: 0,
      lastConversationKey: "",
      jumpFrame: 0,
      followBottom: true,
      lastScrollTop: 0,
      scrollFrame: 0,
      modelBusy: false,
      modelBusyText: "",
      modelError: null,
      localError: null,
      spawnOpen: false,
      sessionOpen: false,
      listOpen: false,
      railOpen: true,
      sort: "newest"
    },
    providers: null,
    providersLoading: false,
    providerActionBusy: false,
    removeConfirm: null,
    lastFocus: null,
    announceTimer: 0
  };
  app.chat.railOpen = app.prefs.chatRailOpen !== false;
  app.chat.sort = app.prefs.chatSort || "newest";
  const dom = {};
  const formatterCache = new Map();
  const logoCache = new Map();
  let panelSeq = 0;

  const byId = (id) => document.getElementById(id);

  function attr(node, name, value) {
    node.setAttribute(name, value);
    return node;
  }

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function refreshSelectControl(select) {
    if (!select || !window.HarborSelect || typeof window.HarborSelect.refresh !== "function") return;
    try { window.HarborSelect.refresh(select); } catch (error) {   }
  }

  function makeIcon(name) {
    const svg = document.createElementNS(SVG_NS, "svg");
    attr(svg, "viewBox", "0 0 24 24");
    attr(svg, "width", "16");
    attr(svg, "height", "16");
    attr(svg, "fill", "none");
    attr(svg, "stroke", "currentColor");
    attr(svg, "stroke-width", "1.6");
    attr(svg, "stroke-linecap", "round");
    attr(svg, "stroke-linejoin", "round");
    attr(svg, "aria-hidden", "true");
    attr(svg, "focusable", "false");
    const parts = ICONS[name] || ICONS.alert;
    parts.forEach(function (part) {
      const child = document.createElementNS(SVG_NS, part[0]);
      Object.keys(part[1]).forEach(function (key) {
        attr(child, key, part[1][key]);
      });
      svg.appendChild(child);
    });
    return svg;
  }

  function hydrateIcons(scope) {
    const root = scope && typeof scope.querySelectorAll === "function" ? scope : document;
    root.querySelectorAll("[data-icon]").forEach(function (host) {
      if (!host.firstChild) host.appendChild(makeIcon(host.getAttribute("data-icon")));
    });
  }

  function isRecord(value) {
    return value !== null && typeof value === "object" && !Array.isArray(value);
  }

  function asArray(value) {
    return Array.isArray(value) ? value.filter(isRecord) : [];
  }

  function toNumber(value) {
    if (typeof value !== "number" && typeof value !== "string") return null;
    if (typeof value === "string" && !value.trim()) return null;
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }

  function toDate(value) {
    if (value === null || value === undefined || value === "") return null;
    if (typeof value === "number" && Number.isFinite(value)) {
      const ms = Math.abs(value) < 100000000000 ? value * 1000 : value;
      const date = new Date(ms);
      return Number.isNaN(date.getTime()) ? null : date;
    }
    if (typeof value === "string" && /^\d+$/.test(value.trim())) {
      return toDate(Number(value.trim()));
    }
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  function textValue(value) {
    return typeof value === "string" ? value.trim() : "";
  }

  const KEEP_UPPER = new Set(["API", "URL", "CLI", "AI", "ID", "CPU", "GPU", "FPS", "CPS", "JSON", "HTTP", "HTTPS", "UI", "SDK", "MCP"]);

  function sentenceCase(value) {
    return textValue(value).replace(/\b[A-Z]{2,}\b/g, function (word) {
      if (KEEP_UPPER.has(word)) return word;
      return word.charAt(0) + word.slice(1).toLowerCase();
    });
  }

  function normalizeKey(value) {
    return textValue(value).toLowerCase().replace(/\W|_/g, "");
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function readPrefs() {
    let stored = null;
    try { stored = JSON.parse(window.localStorage.getItem(PREFS_KEY) || "null"); } catch (error) { stored = null; }
    const source = isRecord(stored) ? stored : {};
    const keybinds = Object.assign({}, DEFAULT_KEYBINDS);
    if (isRecord(source.keybinds)) {
      KEYBIND_ACTIONS.forEach(function (action) {
        const value = textValue(source.keybinds[action.id]);
        if (value) keybinds[action.id] = value;
      });
    }
    return {
      deepaiModel: textValue(source.deepaiModel) || DEFAULT_PREFS.deepaiModel,
      deepaiEffort: textValue(source.deepaiEffort) || DEFAULT_PREFS.deepaiEffort,
      opencodeModel: textValue(source.opencodeModel) || DEFAULT_PREFS.opencodeModel,
      opencodeEffort: textValue(source.opencodeEffort) || DEFAULT_PREFS.opencodeEffort,
      freebuffModel: textValue(source.freebuffModel) || DEFAULT_PREFS.freebuffModel,
      freebuffEffort: textValue(source.freebuffEffort) || DEFAULT_PREFS.freebuffEffort,
      chatRailOpen: typeof source.chatRailOpen === "boolean" ? source.chatRailOpen : DEFAULT_PREFS.chatRailOpen,
      chatSort: ["newest", "oldest", "model", "title"].indexOf(source.chatSort) >= 0 ? source.chatSort : DEFAULT_PREFS.chatSort,
      usageTrendLine: typeof source.usageTrendLine === "boolean" ? source.usageTrendLine : DEFAULT_PREFS.usageTrendLine,
      exactNumbers: typeof source.exactNumbers === "boolean" ? source.exactNumbers : DEFAULT_PREFS.exactNumbers,
      musicWidget: typeof source.musicWidget === "boolean" ? source.musicWidget : DEFAULT_PREFS.musicWidget,
      audioBackground: source.audioBackground === "visualizer" ? "visualizer" : "dots",
      audioAutoVisualizer: typeof source.audioAutoVisualizer === "boolean" ? source.audioAutoVisualizer : DEFAULT_PREFS.audioAutoVisualizer,
      chatZoom: normalizeChatZoom(source.chatZoom),
      lastChat: isRecord(source.lastChat) && typeof source.lastChat.provider === "string"
        ? { provider: source.lastChat.provider, model: textValue(source.lastChat.model), effort: textValue(source.lastChat.effort) }
        : null,
      keybinds: keybinds
    };
  }

  function savePrefs() {
    try { window.localStorage.setItem(PREFS_KEY, JSON.stringify(app.prefs)); } catch (error) {   }
  }

  function readSidebarCollapsed() {
    try { return window.localStorage.getItem(SIDEBAR_KEY) === "1"; } catch (error) { return false; }
  }

  function saveSidebarCollapsed() {
    try { window.localStorage.setItem(SIDEBAR_KEY, app.sidebarCollapsed ? "1" : "0"); } catch (error) {   }
  }

  function readMusicCollapsed() {
    try { return window.localStorage.getItem(MUSIC_COLLAPSED_KEY) === "1"; } catch (error) { return false; }
  }

  function saveMusicCollapsed() {
    try { window.localStorage.setItem(MUSIC_COLLAPSED_KEY, app.media.collapsed ? "1" : "0"); } catch (error) {   }
  }

  function readMusicPosition() {
    let stored = null;
    try { stored = JSON.parse(window.localStorage.getItem(MUSIC_POSITION_KEY) || "null"); } catch (error) { return null; }
    if (!isRecord(stored)) return null;
    const left = Number(stored.left);
    const top = Number(stored.top);
    if (!Number.isFinite(left) || !Number.isFinite(top)) return null;
    return { left: left, top: top };
  }

  function saveMusicPosition() {
    try {
      if (app.media.position) window.localStorage.setItem(MUSIC_POSITION_KEY, JSON.stringify(app.media.position));
      else window.localStorage.removeItem(MUSIC_POSITION_KEY);
    } catch (error) {   }
  }

  function normalizeChatZoom(value) {
    const number = Number(value);
    if (!Number.isFinite(number) || number <= 0) return 1;
    const stepped = Math.round(number / CHAT_ZOOM_STEP) * CHAT_ZOOM_STEP;
    return Math.round(Math.max(CHAT_ZOOM_MIN, Math.min(CHAT_ZOOM_MAX, stepped)) * 10) / 10;
  }

  function keybindLabel(actionId) {
    return textValue(app.prefs.keybinds[actionId]) || DEFAULT_KEYBINDS[actionId] || "";
  }

  function keybindList(actionId) {
    return keybindLabel(actionId).split(/\s*\+\s*/).filter(Boolean);
  }

  function comboFromEvent(event) {
    const key = textValue(event.key);
    if (!key || ["Control", "Shift", "Alt", "Meta", "OS", "AltGraph", "CapsLock", "Tab", "Escape"].indexOf(key) >= 0) return "";
    const parts = [];
    if (event.ctrlKey) parts.push("Ctrl");
    if (event.altKey) parts.push("Alt");
    if (event.shiftKey) parts.push("Shift");
    if (event.metaKey) parts.push("Meta");
    let main = key;
    if (key === " ") main = "Space";
    else if (key.length === 1) main = key.toUpperCase();
    else if (key === "ArrowUp") main = "Up";
    else if (key === "ArrowDown") main = "Down";
    else if (key === "ArrowLeft") main = "Left";
    else if (key === "ArrowRight") main = "Right";
    parts.push(main);
    return parts.join("+");
  }

  function eventMatchesCombo(event, combo) {
    const parts = String(combo || "").split(/\s*\+\s*/).filter(Boolean);
    if (!parts.length) return false;
    const main = parts[parts.length - 1].toLowerCase();
    const mods = parts.slice(0, -1).map(function (part) { return part.toLowerCase(); });
    const wantCtrl = mods.indexOf("ctrl") >= 0 || mods.indexOf("control") >= 0;
    const wantAlt = mods.indexOf("alt") >= 0 || mods.indexOf("option") >= 0;
    const wantShift = mods.indexOf("shift") >= 0;
    const wantMeta = mods.indexOf("meta") >= 0 || mods.indexOf("cmd") >= 0 || mods.indexOf("command") >= 0;
    if (Boolean(event.ctrlKey) !== wantCtrl) return false;
    if (Boolean(event.altKey) !== wantAlt) return false;
    if (Boolean(event.shiftKey) !== wantShift) return false;
    if (Boolean(event.metaKey) !== wantMeta) return false;
    let pressed = event.key;
    if (pressed === " ") pressed = "Space";
    if (pressed.length === 1) pressed = pressed.toLowerCase();
    return String(pressed).toLowerCase() === main;
  }

  function dataRecord() { return isRecord(app.data) ? app.data : {}; }
  function stateAgents() { return asArray(dataRecord().agents); }
  function stateProviders() { return asArray(dataRecord().providers); }
  function stateConnections() { return asArray(dataRecord().connections); }

  function catalogRecord() {
    return isRecord(dataRecord().catalog) ? dataRecord().catalog : {};
  }
  function catalogProviders() { return asArray(catalogRecord().providers); }
  function catalogModels() { return asArray(catalogRecord().models); }



  function detectedProviderNames() {
    const entries = [];
    const seen = new Set();
    function add(value) {
      if (Array.isArray(value)) {
        value.forEach(add);
        return;
      }
      if (typeof value === "string") {
        const id = textValue(value);
        const key = normalizeKey(id);
        if (!key || seen.has(key)) return;
        seen.add(key);
        entries.push({ id: id, name: providerMeta(id).name });
        return;
      }
      if (!isRecord(value)) return;
      const id = firstString(value.id, value.provider, value.providerId, value.name, value.shortName);
      const key = normalizeKey(id);
      if (!key || seen.has(key)) return;
      seen.add(key);
      entries.push({ id: id, name: firstString(value.name, value.providerName, value.shortName, providerMeta(id).name, id) });
    }
    if (typeof detectedProviders === "function") {
      try { add(detectedProviders()); } catch (error) {   }
    }
    add(dataRecord().detectedProviders);
    add(stateProviders());
    add(catalogProviders());
    return entries.map(function (entry) { return entry.name; }).filter(Boolean);
  }

  function chatMessagePlaceholder(prefix) {
    const names = detectedProviderNames();
    if (!names.length) return "Message your agent\u2026";
    return prefix + names.join(", ") + "\u2026";
  }

  function chatInputPlaceholder() {
    return "Ask Harbor anything.";
  }

  function sectionFromHash() {
    const name = window.location.hash.replace(/^#/, "").toLowerCase();
    if (name === "dashboard") return "overview";
    return Object.prototype.hasOwnProperty.call(VIEWS, name) ? name : "overview";
  }

  function themeOption(id) {
    const key = textValue(id);
    if (THEME_BY_ID.has(key)) return THEME_BY_ID.get(key);
    if (key === "light") return THEME_BY_ID.get("paper");
    return THEME_BY_ID.get("midnight");
  }

  function readTheme() {
    try {
      return themeOption(window.localStorage.getItem(THEME_KEY)).id;
    } catch (error) {
      return "midnight";
    }
  }

  function storeTheme(theme) {
    try {
      window.localStorage.setItem(THEME_KEY, theme);
    } catch (error) {

    }
  }

  function applyTheme(theme, persist) {
    const option = themeOption(theme);
    app.theme = option.id;
    attr(document.documentElement, "data-theme", option.family);
    attr(document.documentElement, "data-theme-name", option.id);
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) attr(meta, "content", option.bg);
    document.querySelectorAll("[data-theme-choice]").forEach(function (button) {
      attr(button, "aria-pressed", String(button.getAttribute("data-theme-choice") === option.id));
    });
    if (!app.themesExpanded) {
      document.querySelectorAll("[data-theme-extra]").forEach(function (card) {
        card.hidden = card.getAttribute("data-theme-choice") !== option.id;
      });
    }
    if (persist) storeTheme(option.id);
  }

  function isRunning(agent) {
    const status = textValue(agent.status).toLowerCase().replace(/[\s-]+/g, "_");
    return RUNNING_STATUSES.has(status);
  }

  function runningAgents() {
    return sessionAgents().filter(isRunning);
  }

  function recentAgents() {
    return sessionAgents().filter(function (agent) { return !isRunning(agent); });
  }

  function sessionAgents() {
    return stateAgents().filter(function (agent) {
      const source = textValue(agent.source).toLowerCase();
      return !source.includes("local process scan") && !agent.pid && !textValue(agent.processName);
    });
  }

  function agentStatusLabel(agent) {
    if (isRunning(agent)) return "Running";
    const status = textValue(agent && agent.status).toLowerCase();
    if (status === "error" || status === "failed") return "Error";
    if (status === "completed" || status === "complete" || status === "done") return "Completed";
    return "Idle";
  }

  function agentsWithConversations() {
    const base = sessionAgents().slice();
    const byKey = new Map();
    base.forEach(function (agent) {
      const provider = textValue(agent.provider) || "unknown";
      const id = agentConversationId(agent);
      if (id) byKey.set(provider + "::" + id, agent);
      const registryId = textValue(agent.registryThreadId);
      if (registryId && !byKey.has(provider + "::" + registryId)) byKey.set(provider + "::" + registryId, agent);
    });
    const chats = Array.isArray(app.chat && app.chat.conversations) ? app.chat.conversations : [];
    chats.forEach(function (item) {
      if (!isRecord(item)) return;
      const provider = textValue(item.provider) || "unknown";
      const id = textValue(item.id);
      if (!id) return;
      const existing = byKey.get(provider + "::" + id)
        || (item.registryThreadId ? byKey.get(provider + "::" + textValue(item.registryThreadId)) : null);
      if (existing) {
        if (!textValue(existing.lastMessage) && textValue(item.lastMessage)) existing.lastMessage = item.lastMessage;
        if (!existing.lastMessageAt && item.lastMessageAt) existing.lastMessageAt = item.lastMessageAt;
        if (!isRecord(existing.activity) && isRecord(item.activity)) existing.activity = item.activity;
        if ((!Array.isArray(existing.changedFiles) || !existing.changedFiles.length) && Array.isArray(item.changedFiles)) existing.changedFiles = item.changedFiles;
        if (!textValue(existing.modelName) && textValue(item.modelName)) {
          existing.modelName = item.modelName;
          if (!textValue(existing.model)) existing.model = textValue(item.model);
        }
        if (!textValue(existing.effort) && textValue(item.effort)) existing.effort = item.effort;
        const currentStatus = textValue(existing.status).toLowerCase();
        if ((!currentStatus || currentStatus === "timeout" || currentStatus === "unknown") && textValue(item.status)) existing.status = item.status;
        return;
      }
      base.push({
        id: provider + ":" + id,
        name: textValue(item.title) || "Untitled conversation",
        title: textValue(item.title) || "Untitled conversation",
        task: textValue(item.title) || "Untitled conversation",
        provider: provider,
        providerName: textValue(item.providerName) || provider,
        model: textValue(item.model),
        modelName: textValue(item.modelName) || textValue(item.model),
        effort: textValue(item.effort) || null,
        status: textValue(item.status) || "completed",
        role: "Conversation",
        source: "Chat history",
        startedAt: item.createdAt || item.updatedAt || null,
        updatedAt: item.updatedAt || item.lastMessageAt || null,
        lastMessage: textValue(item.lastMessage),
        lastMessageAt: item.lastMessageAt || null,
        activity: isRecord(item.activity) ? item.activity : null,
        changedFiles: Array.isArray(item.changedFiles) ? item.changedFiles : [],
        threadId: id,
        conversationId: id,
        registryThreadId: item.registryThreadId || null,
        chatUrl: textValue(item.chatUrl) || textValue(item.link),
        link: textValue(item.link) || textValue(item.chatUrl),
        cwd: textValue(dataRecord().cwd) || "",
      });
    });
    return base;
  }

  function timestampOf(value) {
    const date = toDate(value);
    return date ? date.getTime() : 0;
  }

  function sortNewest(agents) {
    return agents.slice().sort(function (a, b) {
      return timestampOf(b.startedAt) - timestampOf(a.startedAt);
    });
  }

  function compareModelProvider(value, provider) {
    const needle = normalizeKey(value);
    if (!needle) return false;
    return [provider.id, provider.shortName, provider.name].some(function (candidate) {
      return normalizeKey(candidate) === needle;
    });
  }

  function findCatalogProvider(value, fallbackName) {
    const providers = catalogProviders();
    let found = providers.find(function (provider) {
      return compareModelProvider(value, provider);
    });
    if (!found && normalizeKey(fallbackName)) {
      found = providers.find(function (provider) {
        return compareModelProvider(fallbackName, provider);
      });
    }
    return found || null;
  }

  function findSnapshotProvider(value, fallbackName) {
    const providers = stateProviders();
    let found = providers.find(function (provider) {
      return compareModelProvider(value, provider);
    });
    if (!found && normalizeKey(fallbackName)) {
      found = providers.find(function (provider) {
        return compareModelProvider(fallbackName, provider);
      });
    }
    return found || null;
  }

  const BUILTIN_CHAT_PROVIDER_IDS = { deepai: true, opencode: true, freebuff: true };

  function isBuiltinChatProvider(providerId) {
    return Boolean(BUILTIN_CHAT_PROVIDER_IDS[textValue(providerId).toLowerCase()]);
  }

  function isCustomProviderId(providerId) {
    return /^custom-[a-z0-9]+(?:-[a-z0-9]+)*$/.test(textValue(providerId).toLowerCase());
  }

  function customChatProviderInfo(providerId) {
    const id = textValue(providerId).toLowerCase();
    if (!isCustomProviderId(id)) return null;
    let info = null;
    (Array.isArray(app.providers) ? app.providers : []).forEach(function (provider) {
      if (!provider || textValue(provider.id) !== id) return;
      info = {
        id: id,
        name: textValue(provider.name) || id,
        models: Array.isArray(provider.models) ? asArray(provider.models) : [],
        modelsError: textValue(provider.modelsError),
        modelsSource: textValue(provider.modelsSource),
        protocol: textValue(provider.protocol),
        loaded: Array.isArray(provider.models)
      };
    });
    const connection = stateConnections().find(function (entry) {
      return textValue(entry && entry.id || entry && entry.provider) === id;
    });
    if (connection) {
      info = Object.assign(
        { id: id, name: textValue(connection.name) || id, models: [], modelsError: "", modelsSource: "", protocol: textValue(connection.protocol), loaded: false },
        info || {},
        { name: (info && info.name) || textValue(connection.name) || id }
      );
    }
    return info;
  }

  function customChatProviders() {
    const map = new Map();
    stateConnections().forEach(function (connection) {
      const id = textValue(connection && (connection.id || connection.provider));
      if (!isCustomProviderId(id)) return;
      map.set(id, { id: id, name: textValue(connection.name) || id, models: [], modelsError: "", modelsSource: "", loaded: false });
    });
    (Array.isArray(app.providers) ? app.providers : []).forEach(function (provider) {
      const id = textValue(provider && provider.id);
      if (!isCustomProviderId(id)) return;
      const prior = map.get(id) || { id: id, name: id };
      map.set(id, Object.assign({}, prior, {
        id: id,
        name: textValue(provider.name) || prior.name || id,
        models: Array.isArray(provider.models) ? asArray(provider.models) : [],
        modelsError: textValue(provider.modelsError),
        modelsSource: textValue(provider.modelsSource),
        protocol: textValue(provider.protocol) || prior.protocol || "",
        loaded: Array.isArray(provider.models)
      }));
    });
    return Array.from(map.values());
  }

  function providerMeta(value, fallbackName) {
    const catalog = findCatalogProvider(value, fallbackName);
    const snapshot = findSnapshotProvider(value, fallbackName);
    const custom = customChatProviderInfo(value) || customChatProviders().find(function (provider) {
      return normalizeKey(provider.name) === normalizeKey(value) || (fallbackName && normalizeKey(provider.name) === normalizeKey(fallbackName));
    });
    const id = textValue(catalog && catalog.id) || textValue(snapshot && snapshot.id) ||
      textValue(custom && custom.id) || textValue(value) || normalizeKey(fallbackName) || "unknown";
    const name = textValue(catalog && catalog.name) || textValue(snapshot && snapshot.name) ||
      textValue(custom && custom.name) || textValue(fallbackName) || textValue(value) || "Unknown provider";
    const shortName = textValue(catalog && catalog.shortName) || textValue(snapshot && snapshot.shortName);
    return {
      id: id,
      name: name,
      shortName: shortName,
      logo: firstString(catalog && catalog.logo, snapshot && snapshot.logo),
      connect: isRecord(catalog && catalog.connect) ? catalog.connect : {}
    };
  }

  function firstString() {
    for (let index = 0; index < arguments.length; index += 1) {
      const value = arguments[index];
      if (typeof value === "string" && value.trim()) return value.trim();
    }
    return "";
  }

  function initialsFor(name, shortName) {
    const forced = textValue(shortName).replace(/[^\p{L}\p{N}]/gu, "");
    if (forced) return forced.slice(0, 2).toLocaleLowerCase();
    const clean = textValue(name).replace(/[^\p{L}\p{N}\s]/gu, " ").trim();
    if (!clean) return "?";
    const words = clean.split(/\s+/).filter(Boolean);
    if (words.length > 1) return (words[0].slice(0, 1) + words[1].slice(0, 1)).toLocaleLowerCase();
    return clean.slice(0, 2).toLocaleLowerCase();
  }

  function cloneSvgNode(source) {
    const copy = document.createElementNS(SVG_NS, source.localName);
    Array.from(source.attributes || []).forEach(function (attribute) {
      if (attribute.namespaceURI) copy.setAttributeNS(attribute.namespaceURI, attribute.name, attribute.value);
      else copy.setAttribute(attribute.name, attribute.value);
    });
    Array.from(source.childNodes || []).forEach(function (child) {
      if (child.nodeType === 1) copy.appendChild(cloneSvgNode(child));
      else if (child.nodeType === 3) copy.appendChild(document.createTextNode(child.nodeValue));
    });
    return copy;
  }

  function sanitizeLogo(raw) {
    if (typeof raw !== "string" || !raw.trim()) return null;
    if (logoCache.has(raw)) return logoCache.get(raw).cloneNode(true);
    const source = raw.trim();
    if (/<script|on[a-z]+\s*=|foreignobject|javascript:|vbscript:|data:text\/html|<!entity/i.test(source)) {
      return null;
    }
    let documentNode;
    try {
      documentNode = new DOMParser().parseFromString(source, "image/svg+xml");
    } catch (error) {
      return null;
    }
    const root = documentNode && documentNode.documentElement;
    if (!root || root.localName.toLowerCase() !== "svg") return null;
    if (documentNode.getElementsByTagName("parsererror").length) return null;
    const blockedTags = new Set(["script", "foreignobject", "iframe", "object", "embed", "image", "img", "a", "use", "animate", "animatetransform", "animatemotion", "set", "style"]);
    const nodes = [root].concat(Array.from(root.querySelectorAll("*"))).filter(function (node) {
      return node instanceof Element && typeof node.setAttribute === "function";
    });
    for (let nodeIndex = 0; nodeIndex < nodes.length; nodeIndex += 1) {
      const node = nodes[nodeIndex];
      if (blockedTags.has(node.localName.toLowerCase())) return null;
      const attributes = Array.from(node.attributes || []);
      for (let attrIndex = 0; attrIndex < attributes.length; attrIndex += 1) {
        const attr = attributes[attrIndex];
        const name = attr.name.toLowerCase();
        const value = attr.value;
        const compact = value.toLowerCase().replace(/[\u0000-\u0020]+/g, "");
        if (name.indexOf("on") === 0) return null;
        if (compact.indexOf("javascript:") !== -1 || compact.indexOf("vbscript:") !== -1 || compact.indexOf("data:text/html") !== -1) return null;
        if (name === "href" || name === "xlink:href" || name === "src") {
          if (value.trim().charAt(0) !== "#") return null;
        }
        if ((value.match(/url\(\s*[^)]*\)/gi) || []).some(function (item) {
          return !/^url\(\s*["']?#/i.test(item);
        })) return null;
        if (name === "fill" || name === "stroke") {
          const color = value.trim().toLowerCase();
          if (color !== "none" && color !== "currentcolor" && color !== "inherit" && color !== "transparent") {
            node.setAttribute(name, "currentColor");
          }
        }
        if (name === "opacity" || name === "fill-opacity" || name === "stroke-opacity") node.setAttribute(name, "1");
        if (name === "style") node.removeAttribute("style");
      }
    }
    const clean = cloneSvgNode(root);
    clean.removeAttribute("width");
    clean.removeAttribute("height");
    clean.removeAttribute("class");
    attr(clean, "aria-hidden", "true");
    attr(clean, "focusable", "false");
    logoCache.set(raw, clean);
    return clean.cloneNode(true);
  }

  function iconPathFor(kind, value) {
    if (typeof window.harborIcon !== "function") return null;
    try {
      const path = window.harborIcon(kind, value);
      return typeof path === "string" && path ? path : null;
    } catch (error) {
      return null;
    }
  }

  function providerMark(primaryLogo, fallbackLogo, name, shortName, options) {
    const opts = isRecord(options) ? options : {};
    const wrapper = el("span", "provider-logo");
    attr(wrapper, "aria-hidden", "true");
    let iconPath = null;
    if (opts.providerId) iconPath = iconPathFor("provider", opts.providerId);
    if (!iconPath && opts.modelId) iconPath = iconPathFor("model", opts.modelId);
    if (!iconPath) iconPath = iconPathFor("provider", name || shortName || fallbackLogo || primaryLogo || opts.modelLabel);
    if (!iconPath && typeof primaryLogo === "string" && /^\/icons\/[a-z0-9-]+\.svg$/i.test(primaryLogo)) iconPath = primaryLogo;
    if (iconPath) {
      const mark = el("span", "provider-icon");
      const mask = 'url("' + iconPath + '")';
      mark.style.webkitMaskImage = mask;
      mark.style.maskImage = mask;
      wrapper.appendChild(mark);
    } else {
      wrapper.classList.add("is-fallback");
      wrapper.textContent = initialsFor(name, shortName);
    }
    return wrapper;
  }

  const MODEL_BRAND_RULES = [
    [/deepseek/, "#4d6bfe"],
    [/claude|anthropic|fable|opus|sonnet|haiku/, "#d97757"],
    [/gemini|google/, "#4285f4"],
    [/gpt|openai|chatgpt|codex/, "#10a37f"],
    [/qwen|tongyi/, "#615ced"],
    [/glm|zhipu|z-ai|chatglm/, "#4f7cff"],
    [/minimax|abab/, "#e5484d"],
    [/nemotron|nvidia/, "#76b900"],
    [/solar|upstage/, "#f59e0b"],
    [/muse|meta-llama|llama/, "#8b5cf6"],
    [/mimo|xiaomi/, "#ff6900"],
    [/kimi|moonshot/, "#6366f1"],
    [/grok|x-ai/, "#94a3b8"],
    [/mistral|codestral/, "#f97316"],
    [/glyph/, "#14b8a6"],
    [/beam|flint|recursive/, "#f97316"],
    [/pickle/, "#22c55e"],
    [/spark/, "#eab308"]
  ];

  function modelMarkInfo(providerId, modelId) {
    const provider = textValue(providerId).toLowerCase();
    const model = textValue(modelId);
    const raw = (model + " " + provider).toLowerCase();
    let color = "";
    for (let index = 0; index < MODEL_BRAND_RULES.length; index += 1) {
      if (MODEL_BRAND_RULES[index][0].test(raw)) { color = MODEL_BRAND_RULES[index][1]; break; }
    }
    if (!color) {
      if (provider === "deepai") color = "#8b5cf6";
      else if (provider === "opencode") color = "#0ea5e9";
      else if (provider === "freebuff") color = "#22c55e";
      else color = "#94a3b8";
    }
    let iconPath = iconPathFor("model", model) || "";
    if (!iconPath || /\/fallback\.svg$/i.test(iconPath)) {
      const providerIcon = iconPathFor("provider", provider) || "";
      const distinct = /solar|upstage|glyph|stealth/i.test(raw);
      iconPath = distinct || !providerIcon || /\/fallback\.svg$/i.test(providerIcon) ? "" : providerIcon;
    }
    const tail = (model.split("/").pop() || provider || "?").replace(/^[^a-z0-9]+/i, "");
    return { color: color, iconPath: iconPath, initial: (tail.slice(0, 1) || "?").toUpperCase() };
  }

  function modelMark(providerId, modelId) {
    const info = modelMarkInfo(providerId, modelId);
    const wrapper = el("span", "model-mark");
    wrapper.style.setProperty("--model-color", info.color);
    attr(wrapper, "aria-hidden", "true");
    if (info.iconPath) {
      const mark = el("span", "model-mark-icon");
      const mask = 'url("' + info.iconPath + '")';
      mark.style.webkitMaskImage = mask;
      mark.style.maskImage = mask;
      wrapper.appendChild(mark);
    } else {
      wrapper.appendChild(el("span", "model-mark-initial", info.initial));
    }
    return wrapper;
  }

  function formatTokens(value) {
    const number = toNumber(value);
    if (number === null) return "-";
    if (app.prefs.exactNumbers === true) return Math.round(number).toLocaleString("en-US");
    if (number === 0) return "0";
    const absolute = Math.abs(number);
    if (absolute >= 1000000000) return trimDecimal(number / 1000000000, 2) + "B";
    if (absolute >= 1000000) return trimDecimal(number / 1000000, 2) + "M";
    if (absolute >= 1000) return trimDecimal(number / 1000, 1) + "K";
    return Math.round(number).toLocaleString("en-US");
  }

  function trimDecimal(value, digits) {
    return Number(value.toFixed(digits)).toString();
  }

  function formatContext(value) {
    const number = toNumber(value);
    if (number === null) {
      return typeof value === "string" && value.trim() ? value.trim() : "-";
    }
    if (app.prefs.exactNumbers === true) return Math.round(number).toLocaleString("en-US");
    if (number >= 1000000) return trimDecimal(number / 1000000, 2) + "M";
    if (number >= 1000) return trimDecimal(number / 1000, 1) + "K";
    return Math.round(number).toLocaleString("en-US");
  }

  function formatWindow(value) {
    const minutes = toNumber(value);
    if (minutes === null || minutes <= 0) return "Window unknown";
    if (minutes >= 1440) return trimDecimal(minutes / 1440, 2) + "d";
    if (minutes >= 60) return trimDecimal(minutes / 60, 2) + "h";
    return Math.round(minutes) + "m";
  }

  function formatDuration(milliseconds) {
    const seconds = Math.max(0, Math.floor(Math.abs(milliseconds) / 1000));
    if (seconds < 60) return "under 1m";
    const days = Math.floor(seconds / 86400);
    const hours = Math.floor((seconds % 86400) / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    if (days > 0) return days + "d " + hours + "h";
    if (hours > 0) return hours + "h " + String(minutes).padStart(2, "0") + "m";
    return minutes + "m";
  }

  function getFormatter(options, key) {
    if (!formatterCache.has(key)) {
      formatterCache.set(key, new Intl.DateTimeFormat(undefined, options));
    }
    return formatterCache.get(key);
  }

  function formatTime(value, options) {
    const date = toDate(value);
    if (!date) return "-";
    const withDate = Boolean(options && options.withDate);
    const seconds = Boolean(options && options.seconds);
    const key = (withDate ? "date-" : "time-") + (seconds ? "seconds" : "short");
    const formatter = getFormatter(withDate ? {
      month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
      second: seconds ? "2-digit" : undefined
    } : {
      hour: "2-digit", minute: "2-digit", second: seconds ? "2-digit" : undefined
    }, key);
    return formatter.format(date);
  }

  function formatRelative(value) {
    const date = toDate(value);
    if (!date) return "No time";
    const difference = Date.now() - date.getTime();
    if (difference < 0) return "in " + formatDuration(difference);
    if (difference < 45000) return "just now";
    if (difference < 3600000) return Math.max(1, Math.floor(difference / 60000)) + "m ago";
    if (difference < 86400000) return Math.floor(difference / 3600000) + "h ago";
    if (difference < 604800000) return Math.floor(difference / 86400000) + "d ago";
    return formatTime(date, { withDate: true });
  }

  function formatPercent(value) {
    const number = toNumber(value);
    if (number === null) return "-";
    return trimDecimal(clamp(number, 0, 9999), number % 1 === 0 ? 0 : 1);
  }

  function formatCost(value) {
    const number = toNumber(value);
    if (number === null) return "-";
    return "$" + number.toFixed(Math.abs(number) > 0 && Math.abs(number) < 0.01 ? 4 : 2);
  }

  function formatStatus(status) {
    const raw = textValue(status).replace(/[_-]+/g, " ");
    if (!raw) return "No status";
    if (raw.toLowerCase() === "ok") return "Ok";
    return raw.charAt(0).toLocaleUpperCase() + raw.slice(1);
  }

  function statusTone(status) {
    const value = textValue(status).toLowerCase().replace(/[\s-]+/g, "_");
    if (!value) return "neutral";
    if (/not_?configured|unconfigured/.test(value)) return "neutral";
    if (/error|failed|failure|offline|unavailable|missing|invalid|denied|disconnected|unreachable|expired/.test(value)) return "error";
    if (/warn|stale|pending|limited|partial|degraded|quota/.test(value)) return "warn";
    if (/local/.test(value)) return "info";
    if (/ok|online|connected|healthy|ready|running|active|live|success|configured/.test(value)) return "live";
    return "neutral";
  }

  function statusPill(status, className) {
    const tone = statusTone(status);
    const pill = el("span", (className || "status-pill") + " is-" + tone);
    const dot = el("span", "status-dot");
    attr(dot, "aria-hidden", "true");
    pill.appendChild(dot);
    pill.appendChild(document.createTextNode(formatStatus(status)));
    return pill;
  }

  function effortBadge(value, options) {
    const effort = textValue(value);
    if (!effort) return null;
    const isDefault = Boolean(options && options.isDefault);
    const full = Boolean(options && options.full);
    const badge = el("span", "badge is-effort" + (isDefault ? " is-default" : ""), (full ? effort + " effort" : effort) + (isDefault ? " - default" : ""));
    badge.title = (isDefault ? "Default reasoning effort: " : "Reasoning effort: ") + effort;
    return badge;
  }

  function metaJoin(parent, parts) {
    parts.filter(Boolean).forEach(function (part, index) {
      if (index > 0) {
        const dot = el("span", "meta-dot");
        attr(dot, "aria-hidden", "true");
        parent.appendChild(dot);
      }
      parent.appendChild(part);
    });
  }

  function safeExternalUrl(value) {
    if (typeof value !== "string" || !value.trim()) return null;
    try {
      const url = new URL(value.trim(), window.location.href);
      if (["http:", "https:", "t3-thread:", "freebuff:", "vscode:"].indexOf(url.protocol) !== -1) return url.href;
    } catch (error) {
      return null;
    }
    return null;
  }

  function sourceLink(agent) {
    const href = safeExternalUrl(agent.link);
    if (!href) return null;
    const link = el("a", "text-link agent-link");
    link.href = href;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.appendChild(document.createTextNode("Open thread"));
    link.appendChild(makeIcon("external"));
    attr(link, "aria-label", "Open thread for " + (textValue(agent.name) || "session") + " in a new tab");
    return link;
  }

  function tokenSummary(tokens) {
    const raw = isRecord(tokens) ? tokens : {};
    const input = toNumber(raw.input);
    const output = toNumber(raw.output);
    const reasoning = toNumber(raw.reasoning);
    const cacheRead = toNumber(raw.cacheRead);
    const cacheWrite = toNumber(raw.cacheWrite);
    const values = [input, output, reasoning, cacheRead, cacheWrite];
    const hasComponents = values.some(function (value) { return value !== null; });
    const reported = toNumber(raw.total);
    const componentTotal = values.reduce(function (sum, value) { return sum + (value || 0); }, 0);
    return {
      input: input || 0,
      output: output || 0,
      reasoning: reasoning || 0,
      cacheRead: cacheRead || 0,
      cacheWrite: cacheWrite || 0,
      cache: (cacheRead || 0) + (cacheWrite || 0),
      componentTotal: componentTotal,
      hasComponents: hasComponents,
      total: reported !== null ? reported : (hasComponents ? componentTotal : null),
      hasData: reported !== null || hasComponents
    };
  }

  function aggregateTokens() {
    const totals = {
      input: 0, output: 0, reasoning: 0, cache: 0, cacheRead: 0, cacheWrite: 0,
      total: 0, knownTotal: false, sources: 0
    };
    stateProviders().forEach(function (provider) {
      const summary = tokenSummary(provider.tokens);
      if (summary.hasData) totals.sources += 1;
      totals.input += summary.input;
      totals.output += summary.output;
      totals.reasoning += summary.reasoning;
      totals.cache += summary.cache;
      totals.cacheRead += summary.cacheRead;
      totals.cacheWrite += summary.cacheWrite;
      if (summary.total !== null) {
        totals.total += summary.total;
        totals.knownTotal = true;
      }
    });
    return totals;
  }

  function collectLimits() {
    const limits = [];
    stateProviders().forEach(function (provider) {
      const meta = providerMeta(provider.id, provider.name);
      asArray(provider.limits).forEach(function (limit) {
        limits.push({ limit: limit, provider: provider, meta: meta });
      });
    });
    return limits;
  }

  function displayLines(value) {
    let values = [];
    if (Array.isArray(value)) values = value;
    else if (value !== null && value !== undefined) values = [value];
    const lines = [];
    values.slice(0, 10).forEach(function (entry) {
      if (typeof entry === "string" && entry.trim()) {
        lines.push(entry.trim().slice(0, 600));
      } else if (typeof entry === "number") {
        lines.push(String(entry));
      } else if (isRecord(entry)) {
        const candidate = firstString(entry.message, entry.error, entry.detail, entry.text, entry.note, entry.title);
        if (candidate) lines.push(candidate.slice(0, 600));
      }
    });
    return lines;
  }

  function appendSourceLines(parent, provider, includeNotes) {
    const errors = displayLines(provider.errors);
    const notes = includeNotes ? displayLines(provider.notes) : [];
    if (!errors.length && !notes.length) return;
    const sourceNotes = el("div", "source-notes");
    errors.forEach(function (line) {
      const row = el("div", "source-line is-error");
      row.appendChild(el("span", "source-tag", "Error"));
      row.appendChild(el("span", "source-line-text", line));
      sourceNotes.appendChild(row);
    });
    notes.forEach(function (line) {
      const row = el("div", "source-line");
      row.appendChild(el("span", "source-tag", "Note"));
      row.appendChild(el("span", "source-line-text", line));
      sourceNotes.appendChild(row);
    });
    parent.appendChild(sourceNotes);
  }

  function createEmptyState(title, message, action) {
    const empty = el("div", "empty-state");
    empty.appendChild(el("span", "empty-mark"));
    const copy = el("div");
    if (title) copy.appendChild(el("strong", "", title));
    if (message) copy.appendChild(el("p", "", message));
    if (action) copy.appendChild(action);
    empty.appendChild(copy);
    return empty;
  }

  function actionLink(section, label) {
    const link = el("a", "quiet-link");
    link.href = "#" + section;
    attr(link, "data-section", section);
    link.appendChild(document.createTextNode(label));
    return link;
  }

  function createPanel(options) {
    const uid = "panel-" + (++panelSeq);
    const panel = el("section", "panel" + (options.className ? " " + options.className : ""));
    const head = el("div", "panel-head" + (options.rule ? " panel-head-rule" : ""));
    const titleWrap = el("div", "panel-title-wrap");
    const title = el("h2", "panel-title", options.title);
    title.id = uid + "-title";
    titleWrap.appendChild(title);
    if (options.subtitle) titleWrap.appendChild(el("p", "panel-sub", options.subtitle));
    head.appendChild(titleWrap);
    if (options.actions && options.actions.length) {
      const actions = el("div", "panel-head-actions");
      options.actions.forEach(function (action) { actions.appendChild(action); });
      head.appendChild(actions);
    }
    attr(panel, "aria-labelledby", title.id);
    panel.appendChild(head);
    return { panel: panel, head: head };
  }

  function createKpi(label, value, meta, flags) {
    const card = el("article", "kpi-card" +
      (flags && flags.accent ? " is-accent" : "") +
      (flags && flags.alert ? " is-alert" : ""));
    card.appendChild(el("span", "kpi-label", label));
    card.appendChild(el("div", "kpi-value", value));
    card.appendChild(el("div", "kpi-meta", meta));
    return card;
  }

  function svgEl(tag, attrs) {
    const node = document.createElementNS(SVG_NS, tag);
    if (attrs) Object.keys(attrs).forEach(function (key) { attr(node, key, attrs[key]); });
    return node;
  }

  function agentConversationId(agent) {
    return textValue(agent && agent.conversationId) || textValue(agent && agent.threadId);
  }

  function agentLastMessage(agent) {
    const message = textValue(agent && agent.lastMessage);
    if (message) return message;
    return isRunning(agent) ? "Waiting for output\u2026" : "No message preview";
  }

  function agentActivityText(agent) {
    const activity = isRecord(agent && agent.activity) ? agent.activity : null;
    if (!activity) return "";
    const title = textValue(activity.title) || textValue(activity.type).replace(/_/g, " ");
    const detail = textValue(activity.detail);
    return detail ? title + " \u00b7 " + detail : title;
  }

  function createAgentRow(agent, compact) {
    const meta = providerMeta(agent.provider, agent.providerName);
    const running = isRunning(agent);
    const row = el("div", "agent-row" + (compact ? " agent-row--compact" : ""));
    attr(row, "data-live-agent", textValue(agent.id));
    row.appendChild(providerMark(null, meta.logo, meta.name, meta.shortName));
    const body = el("div", "agent-body");
    const line = el("div", "agent-line");
    line.appendChild(el("span", "agent-name", textValue(agent.task) || textValue(agent.name) || textValue(agent.id) || "Unnamed session"));
    const status = el("span", "agent-status");
    const dot = el("span", "status-dot" + (running ? " is-live" : ""));
    attr(dot, "aria-hidden", "true");
    status.appendChild(dot);
    const statusText = el("span", "", agentStatusLabel(agent));
    attr(statusText, "data-live-status", "");
    status.appendChild(statusText);
    line.appendChild(status);
    body.appendChild(line);

    const agentMeta = el("div", "agent-meta");
    const providerNode = el("span", "meta-source", meta.name);
    const modelName = textValue(agent.modelName) || textValue(agent.model);
    const modelNode = modelName ? el("span", "meta-source", modelName) : null;
    if (modelNode) attr(modelNode, "data-live-model", "");
    const latestActivity = agent.updatedAt || agent.lastActivityAt || agent.lastSeenAt;
    const activity = latestActivity || agent.startedAt;
    const activityDate = toDate(activity);
    const activityLabel = latestActivity ? "Last active " : "Started ";
    const active = activityDate ? el("span", "", activityLabel + formatRelative(activity)) : null;
    if (active) {
      attr(active, "data-live-agent-time", "row");
      active.title = activityLabel + formatTime(activityDate, { withDate: true });
    }
    metaJoin(agentMeta, [providerNode, modelNode, active]);
    body.appendChild(agentMeta);
    if (running || textValue(agent.lastMessage)) {
      const last = el("p", "agent-last", agentLastMessage(agent));
      attr(last, "data-live-last", "");
      body.appendChild(last);
    }
    const activityLine = agentActivityText(agent);
    if (activityLine) {
      const act = el("div", "agent-activity");
      act.appendChild(makeIcon("terminal"));
      const actText = el("span", "", activityLine);
      attr(actText, "data-live-activity", "");
      act.appendChild(actText);
      body.appendChild(act);
    }
    row.appendChild(body);
    return row;
  }

  function makeTokenBar(parts, ariaLabel, wide, share) {
    const bar = el("div", "token-bar" + (wide ? " token-bar--wide" : ""));
    const values = {
      input: toNumber(parts.input) || 0,
      output: toNumber(parts.output) || 0,
      reasoning: toNumber(parts.reasoning) || 0,
      cache: toNumber(parts.cache) || 0,
      unknown: toNumber(parts.unknown) || 0
    };
    const total = values.input + values.output + values.reasoning + values.cache + values.unknown;
    attr(bar, "role", "img");
    attr(bar, "aria-label", ariaLabel || "Token breakdown");
    if (total <= 0) {
      bar.classList.add("token-empty-bar");
      return bar;
    }


    const ratio = typeof share === "number" && isFinite(share) ? clamp(share, 0, 1) : 1;
    const fill = el("span", "token-bar-fill");
    fill.style.width = (ratio * 100).toFixed(3) + "%";
    ["input", "output", "reasoning", "cache", "unknown"].forEach(function (key) {
      if (values[key] <= 0) return;
      const segment = el("span", "token-seg seg-" + key);
      segment.style.flexGrow = String(values[key]);
      segment.style.flexBasis = "0%";
      fill.appendChild(segment);
    });
    bar.appendChild(fill);
    return bar;
  }

  function breakdownValue(value) {
    return el("span", "breakdown-value", formatTokens(value));
  }

  function limitResetNode(limit) {
    const date = toDate(limit.resetsAt);
    if (!date) return el("span", "limit-reset-time", "Reset time unknown");
    const difference = date.getTime() - Date.now();
    const countdown = difference <= 0 ? "Reset due" : "in " + formatDuration(difference);
    const wrapper = el("span", "limit-reset-time");
    wrapper.appendChild(document.createTextNode("Resets " + countdown + ", "));
    const time = el("time", "", formatTime(date, { withDate: true }));
    time.dateTime = date.toISOString();
    time.title = formatTime(date, { withDate: true });
    wrapper.appendChild(time);
    return wrapper;
  }

  function createGauge(value, large) {
    const number = toNumber(value);
    const gauge = el("div", "gauge" + (large ? " gauge--lg" : ""));
    const svg = document.createElementNS(SVG_NS, "svg");
    attr(svg, "viewBox", "0 0 48 48");
    attr(svg, "aria-hidden", "true");
    const track = document.createElementNS(SVG_NS, "circle");
    attr(track, "class", "gauge-track");
    attr(track, "cx", "24");
    attr(track, "cy", "24");
    attr(track, "r", "20");
    const arc = document.createElementNS(SVG_NS, "circle");
    attr(arc, "class", "gauge-arc");
    attr(arc, "cx", "24");
    attr(arc, "cy", "24");
    attr(arc, "r", "20");
    const circumference = 2 * Math.PI * 20;
    attr(arc, "stroke-dasharray", String(circumference));
    const percent = number === null ? 0 : clamp(number, 0, 100);
    attr(arc, "stroke-dashoffset", String(circumference * (1 - percent / 100)));
    svg.appendChild(track);
    svg.appendChild(arc);
    gauge.appendChild(svg);
    const label = el("span", "gauge-value");
    label.appendChild(document.createTextNode(number === null ? "-" : formatPercent(number)));
    const percentSign = el("span", "", "%");
    attr(percentSign, "aria-hidden", "true");
    label.appendChild(percentSign);
    gauge.appendChild(label);
    if (number !== null && number > 85) gauge.classList.add("is-alert");
    if (number === null) {
      attr(gauge, "role", "img");
      attr(gauge, "aria-label", "Used percent not reported");
    } else {
      attr(gauge, "role", "meter");
      attr(gauge, "aria-valuemin", "0");
      attr(gauge, "aria-valuemax", "100");
      attr(gauge, "aria-valuenow", String(clamp(number, 0, 100)));
      attr(gauge, "aria-valuetext", formatPercent(number) + " percent used");
    }
    return gauge;
  }

  function isUnlimitedLimit(limit) {
    return Boolean(limit && (limit.unlimited === true || textValue(limit.kind) === "unlimited"));
  }

  function formatTheosAmount(value) {
    const number = toNumber(value);
    if (number === null) return "-";
    return number.toLocaleString("en-US", { maximumFractionDigits: 2 });
  }

  function formatResetCountdown(value) {
    const date = toDate(value);
    if (!date) return "";
    const difference = date.getTime() - Date.now();
    if (difference <= 0) return "now";
    const totalMinutes = Math.max(0, Math.floor(difference / 60000));
    const days = Math.floor(totalMinutes / 1440);
    const hours = Math.floor((totalMinutes % 1440) / 60);
    const minutes = totalMinutes % 60;
    if (days > 0) return days + "d " + hours + "h";
    return hours + "h " + String(minutes).padStart(2, "0") + "m";
  }

  function createTheosCard(item) {
    const limit = item.limit;
    const meta = item.meta;
    const remaining = toNumber(limit.remainingPercent);
    const percent = clamp(remaining === null ? 0 : remaining, 0, 100);
    const balance = formatTheosAmount(limit.balance);
    const allowance = formatTheosAmount(limit.dailyAllowance !== undefined ? limit.dailyAllowance : limit.granted);
    const card = el("article", "limit-card is-theos");
    const main = el("div", "theos-main");
    main.appendChild(el("div", "theos-label", "Remaining balance"));
    const amount = el("div", "theos-balance");
    amount.appendChild(el("strong", "theos-number", balance));
    amount.appendChild(el("span", "theos-unit", "Theos left"));
    main.appendChild(amount);
    const checkout = safeExternalUrl(limit.checkoutUrl || "https://deepai.org/account");
    if (checkout) {
      const buy = el("a", "theos-buy", "Buy Theos");
      buy.href = checkout;
      buy.target = "_blank";
      buy.rel = "noopener noreferrer";
      main.appendChild(buy);
    }
    card.appendChild(main);

    const meter = el("div", "theos-meter");
    const bar = el("div", "theos-bar");
    attr(bar, "role", "meter");
    attr(bar, "aria-label", meta.name + " Theos remaining");
    attr(bar, "aria-valuemin", "0");
    attr(bar, "aria-valuemax", "100");
    attr(bar, "aria-valuenow", String(percent));
    attr(bar, "aria-valuetext", formatPercent(percent) + "% left");
    const fill = el("span", "theos-bar-fill");
    fill.style.width = percent + "%";
    bar.appendChild(fill);
    meter.appendChild(bar);
    const labels = el("div", "theos-meter-row");
    labels.appendChild(el("span", "theos-percent", formatPercent(percent) + "% left"));
    labels.appendChild(el("span", "theos-allowance", "Daily allowance: " + allowance + " Theos"));
    meter.appendChild(labels);
    const resets = toDate(limit.resetsAt || limit.refreshAt);
    if (resets) {
      const resetRow = el("div", "theos-meter-row theos-reset-row");
      const countdown = formatResetCountdown(resets);
      const resetNode = el("span", "theos-reset");
      resetNode.title = "Resets " + formatTime(resets, { withDate: true });
      attr(resetNode, "aria-label", "Resets in " + countdown + ", " + formatTime(resets, { withDate: true }));
      resetNode.appendChild(el("span", "theos-reset-icon", "\u21bb"));
      resetNode.appendChild(document.createTextNode(" Resets in " + countdown));
      resetRow.appendChild(resetNode);
      if (textValue(limit.plan)) resetRow.appendChild(el("span", "theos-plan", textValue(limit.plan)));
      meter.appendChild(resetRow);
    }
    card.appendChild(meter);
    const note = textValue(limit.note);
    if (note) card.appendChild(el("p", "theos-note", note));
    return card;
  }

  function createUnlimitedCard(item) {
    const limit = item.limit;
    const meta = item.meta;
    const card = el("article", "limit-card is-unlimited");
    const mark = el("span", "limit-unlimited-mark", "\u221e");
    attr(mark, "aria-hidden", "true");
    card.appendChild(mark);
    const info = el("div", "limit-info");
    info.appendChild(el("div", "limit-label", textValue(limit.label) || "Unlimited usage"));
    const metaLine = el("div", "limit-meta");
    metaLine.appendChild(document.createTextNode(meta.name + ", no plan cap"));
    if (textValue(limit.source)) metaLine.appendChild(document.createTextNode(" \u00b7 " + textValue(limit.source)));
    info.appendChild(metaLine);
    const note = textValue(limit.note);
    if (note) info.appendChild(el("div", "limit-meta", note));
    card.appendChild(info);
    return card;
  }

  function createLimitCard(item, large) {
    const limit = item.limit;
    const meta = item.meta;
    if (textValue(limit.kind) === "theos") return createTheosCard(item);
    if (isUnlimitedLimit(limit)) return createUnlimitedCard(item);
    const percent = toNumber(limit.usedPercent);
    const alert = percent !== null && percent > 85;
    const card = el("article", "limit-card" + (alert ? " is-alert" : ""));
    const gauge = createGauge(limit.usedPercent, large);
    let gaugeBlock = null;
    if (large) {
      gaugeBlock = el("div", "limit-gauge-block");
      gaugeBlock.appendChild(gauge);
      const plan = textValue(limit.plan);
      if (plan) gaugeBlock.appendChild(el("span", "limit-gauge-plan", plan));
      card.appendChild(gaugeBlock);
    } else {
      card.appendChild(gauge);
    }

    const info = el("div", "limit-info");
    info.appendChild(el("div", "limit-label", textValue(limit.label) || "Rate limit"));
    const metaLine = el("div", "limit-meta");
    metaLine.appendChild(document.createTextNode(meta.name + ", " + formatWindow(limit.windowMinutes) + " window"));
    if (alert) {
      metaLine.appendChild(document.createTextNode(", "));
      metaLine.appendChild(el("span", "limit-flag", "high"));
    }
    info.appendChild(metaLine);
    const resetLine = el("div", "limit-meta");
    resetLine.appendChild(limitResetNode(limit));
    info.appendChild(resetLine);
    if (!large && textValue(limit.plan)) {
      info.appendChild(el("div", "limit-meta", "Plan " + textValue(limit.plan)));
    }
    const source = textValue(limit.source);
    if (large && source) info.appendChild(el("div", "limit-meta", "Source " + source));
    card.appendChild(info);
    return card;
  }

  function makeStatusForConnection(connection) {
    const tone = statusTone(connection.status);
    const pill = el("span", "connection-state is-" + tone);
    const dot = el("span", "status-dot" + (tone === "live" ? " is-live" : ""));
    attr(dot, "aria-hidden", "true");
    pill.appendChild(dot);
    pill.appendChild(document.createTextNode(formatStatus(connection.status)));
    return pill;
  }

  function renderTopbar() {
    dom.pageTitle.textContent = VIEWS[app.section] || "Dashboard";
    const generated = dataRecord().generatedAt;
    if (generated) {
      dom.generatedTime.textContent = formatTime(generated, { seconds: true });
      const date = toDate(generated);
      dom.generatedTime.dateTime = date ? date.toISOString() : "";
    } else {
      dom.generatedTime.textContent = "-";
      dom.generatedTime.removeAttribute("datetime");
    }

    let label = "Live";
    let tone = "is-live";
    if (app.loading && !app.data) {
      label = "Loading";
      tone = "is-idle";
    } else if (app.error) {
      label = "Offline";
      tone = "is-error";
    } else if (!app.data) {
      label = "No data";
      tone = "is-idle";
    }
    dom.liveLabel.textContent = label;
    dom.liveDot.className = "status-dot " + tone;
    dom.syncState.classList.toggle("is-error", Boolean(app.error));

    document.querySelectorAll(".nav-link[data-section]").forEach(function (link) {
      const current = link.getAttribute("data-section") === app.section;
      if (current) attr(link, "aria-current", "page");
      else link.removeAttribute("aria-current");
    });
    if (dom.sidebarToggle) {
      attr(dom.sidebarToggle, "aria-expanded", String(!app.sidebarCollapsed));
      attr(dom.sidebarToggle, "aria-label", app.sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar");
      dom.sidebarToggle.title = (app.sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar") + " (" + keybindLabel("toggleSidebar") + ")";
    }
    const title = (app.section === "overview" ? "Dashboard" : VIEWS[app.section]) + " - Harbor";
    document.title = title;
    syncChatRailToggle();
    updateRefreshButton();
  }

  function renderError() {
    dom.errorRegion.replaceChildren();
    if (!app.error) return;
    const banner = el("div", "error-banner");
    attr(banner, "role", "alert");
    banner.appendChild(makeIcon("alert"));
    const copy = el("div", "error-banner-copy");
    copy.appendChild(el("strong", "", "Can't reach local data"));
    copy.appendChild(el("p", "", app.error + (app.data ? " Showing the last good data." : "")));
    banner.appendChild(copy);
    const retry = el("button", "btn", "Retry");
    retry.type = "button";
    attr(retry, "data-retry", "true");
    banner.appendChild(retry);
    dom.errorRegion.appendChild(banner);
  }

  function destroyTree() {
    if (app.treeController && typeof app.treeController.destroy === "function") {
      try { app.treeController.destroy(); } catch (error) {   }
    }
    if (window.HarborTree && typeof window.HarborTree.destroy === "function") {
      try { window.HarborTree.destroy(); } catch (error2) {   }
    }
    app.treeController = null;
    app.treeHost = null;
    app.treeMeta = null;
  }

  function destroyUsageChart() {
    if (typeof app.usageChartCleanup === "function") {
      try { app.usageChartCleanup(); } catch (error) {   }
    }
    app.usageChartCleanup = null;
  }

  function treeState() {
    const data = dataRecord();
    return Object.assign({}, data, { agents: sessionAgents() });
  }

  function treeOptions() {
    const cwd = textValue(dataRecord().cwd);
    function chatViaMcp(agent) {
      if (agent && (agent.provider || agent.providerName)) {
        const provider = textValue(agent.provider) || textValue(agent.providerName).toLowerCase();
        const id = agentConversationId(agent);
        if (id) { openConversation(provider, id); return; }
      }
      openChatHome();
    }
    return {
      root: {
        name: "Buffy",
        role: "Orchestrator",
        runtime: "Freebuff coding agent \u00b7 Harbor local runtime",
        host: window.location.host || "127.0.0.1:5573",
        cwd: cwd,
        icon: typeof window.harborIconSvg === "function" ? window.harborIconSvg("provider", "freebuff") : null,
        chatUrl: "freebuff://open",
        codeUrl: cwd ? "vscode://file/" + cwd : ""
      },
      groupBy: "provider",
      liveOnly: false,
      pruneAfterMinutes: 45,
      onChat: chatViaMcp,
      onTreeChange: function () { updateTreeMeta(); },
      chatHref: function (agent) { return textValue(agent.chatUrl) || textValue(agent.chatLink) || textValue(agent.link); },
      codeHref: function (agent) { return textValue(agent.codeUrl) || textValue(agent.codeLink) || ""; }
    };
  }

  function updateTreeMeta() {
    if (!app.treeMeta) return;
    const summary = app.treeController && typeof app.treeController.summary === "function" ? app.treeController.summary() : null;
    let running = 0;
    let visibleCount = 0;
    let providerCount = 0;
    let hiddenCount = 0;
    if (summary) {
      running = summary.running || 0;
      visibleCount = summary.visible || 0;
      providerCount = summary.providers || 0;
      hiddenCount = summary.hidden || 0;
    } else {
      const agents = asArray(treeState().agents);
      visibleCount = agents.length;
      running = agents.filter(isRunning).length;
      const providerIds = {};
      agents.forEach(function (agent) {
        const id = resolveProviderId(agent.provider || agent.providerName || agent.providerId);
        if (id && id !== "unknown") providerIds[id] = true;
      });
      providerCount = Object.keys(providerIds).length;
    }
    const chips = [
      [String(running), "running"],
      [String(visibleCount), visibleCount === 1 ? "agent" : "agents"]
    ];
    if (hiddenCount > 0) chips.push([String(hiddenCount), "hidden"]);
    chips.push([String(providerCount), providerCount === 1 ? "provider" : "providers"]);
    app.treeMeta.replaceChildren();
    chips.forEach(function (item) {
      const chip = el("span", "tree-meta-chip");
      chip.appendChild(el("strong", "tree-meta-value", item[0]));
      chip.appendChild(el("span", "tree-meta-label", item[1]));
      app.treeMeta.appendChild(chip);
    });
  }

  function buildTreeView(view) {
    const intro = el("div", "tree-intro");
    const copy = el("div", "tree-intro-copy");
    copy.appendChild(el("h2", "tree-intro-title", "Orchestration tree"));
    copy.appendChild(el("p", "tree-intro-text", "Buffy runs this Harbor. The tree flows down from Buffy to each provider and its agents. Hover or tap a node for details and chat. Drag to pan. Scroll or pinch to zoom. Right-click a node to pin, rename, delete or chat via MCP. Idle nodes leave the tree after 45 minutes unless pinned."));
    intro.appendChild(copy);
    app.treeMeta = el("div", "tree-meta");
    attr(app.treeMeta, "aria-label", "Tree summary");
    intro.appendChild(app.treeMeta);
    view.appendChild(intro);
    const host = el("div", "tree-host");
    attr(host, "id", "treeHost");
    view.appendChild(host);
    app.treeHost = host;
    if (!window.HarborTree || typeof window.HarborTree.mount !== "function") {
      host.appendChild(createEmptyState("Tree module unavailable", "tree.js did not load. Refresh to try again."));
      return;
    }
    try {
      app.treeController = window.HarborTree.mount(host, treeState(), treeOptions());
      updateTreeMeta();
    } catch (error) {
      app.treeController = null;
      host.appendChild(createEmptyState("Tree did not load", "Refresh to try again."));
    }
  }

  function updateTreeView() {
    if (!app.treeController || typeof app.treeController.update !== "function") return;
    try { app.treeController.update(treeState(), treeOptions()); } catch (error) {   }
    updateTreeMeta();
  }






  function typingGuard() {
    return window.HarborTypingGuard || null;
  }

  function isTypingNow() {
    const guard = typingGuard();
    if (!guard || typeof guard.isEditing !== "function") return false;
    try { return guard.isEditing(document); } catch (error) { return false; }
  }

  function captureTyping() {
    const guard = typingGuard();
    if (!guard || typeof guard.capture !== "function") return null;
    try { return guard.capture(document); } catch (error) { return null; }
  }

  function restoreTyping(snapshot) {
    if (!snapshot) return;
    const guard = typingGuard();
    if (!guard || typeof guard.restore !== "function") return;
    try { guard.restore(snapshot, document); } catch (error) {   }
  }

  const LIVE_AGENT_STATUSES = new Set([
    "running", "active", "live", "working", "busy", "in_progress",
    "streaming", "executing", "thinking", "starting", "pending", "queued",
    "initializing", "configured"
  ]);




  function renderSignatureData(value, liveAgent) {
    if (Array.isArray(value)) {
      return value.map(function (item) { return renderSignatureData(item, liveAgent); });
    }
    if (!isRecord(value)) return value;
    const status = String(value.status || "").trim().toLowerCase().replace(/[\s-]+/g, "_");
    const liveTracked = Boolean(liveAgent) && LIVE_AGENT_STATUSES.has(status);
    const out = {};
    Object.keys(value).sort().forEach(function (key) {
      if (key === "generatedAt") return;
      const child = value[key];
      if (child === undefined) return;
      if (liveTracked) {
        if (key === "lastMessage") { out.lastMessagePresent = child ? 1 : 0; return; }
        if (key === "activity") { out.activityPresent = child ? 1 : 0; return; }
        if (key === "changedFiles") return;
        if (key === "updatedAt" || key === "lastActivityAt" || key === "lastSeenAt") {
          if (child) out[key + "Present"] = 1;
          return;
        }
        if (key === "lastMessageAt") return;
      }
      out[key] = renderSignatureData(child, key === "agents");
    });
    return out;
  }

  function currentViewSignature() {
    return JSON.stringify(renderSignatureData({ section: app.section, data: app.data || null }, false));
  }

  function renderContent(options) {
    const typing = captureTyping();
    try {
      const rendered = renderContentView(options);
      if (rendered === false) app.renderedSignature = "";
      else app.renderedSignature = currentViewSignature();
    } finally {
      restoreTyping(typing);
    }
  }

  function renderContentView(options) {
    const quiet = Boolean(options && options.quiet);
    const appRoot = document.querySelector(".app");
    if (appRoot) {
      appRoot.classList.toggle("is-chat", app.section === "chat");
      appRoot.classList.toggle("is-dashboard", app.section === "overview");
    }
    if (dom.main) dom.main.classList.toggle("is-chat", app.section === "chat");
    if (app.section === "tree" && app.treeHost && app.treeHost.isConnected && app.data) {
      updateTreeView();
      return true;
    }
    if (app.section !== "tree" || !app.data) destroyTree();
    destroyUsageChart();
    dom.content.replaceChildren();
    if (app.loading && !app.data) {
      const loading = el("div", "loading-state");
      attr(loading, "role", "status");
      loading.appendChild(el("span", "loader"));
      loading.appendChild(el("span", "", "Loading"));
      dom.content.appendChild(loading);
      return true;
    }
    if (!app.data) {
      const empty = el("div", "no-state");
      const inner = el("div", "no-state-inner");
      inner.appendChild(el("div", "no-state-mark"));
      inner.appendChild(el("h2", "", "No data yet"));
      inner.appendChild(el("p", "", "No data came back from the local server. Start it, then retry."));
      const retry = el("button", "btn", "Retry");
      retry.type = "button";
      attr(retry, "data-retry", "true");
      inner.appendChild(retry);
      empty.appendChild(inner);
      dom.content.appendChild(empty);
      return true;
    }
    const view = el("div", "view" + (quiet ? " is-stable" : ""));
    attr(view, "data-view", app.section);
    let renderedOk = true;
    app.quietRender = quiet;
    try {
      if (app.section === "agents") buildAgentsView(view);
      else if (app.section === "tree") buildTreeView(view);
      else if (app.section === "chat") buildChatView(view);
      else if (app.section === "usage") buildUsageView(view);
      else if (app.section === "models") buildModelsView(view);
      else if (app.section === "limits") buildLimitsView(view);
      else if (app.section === "settings") buildSettingsView(view);
      else buildOverview(view);
    } catch (error) {
      renderedOk = false;
      console.error("Harbor view failed:", error);
      view.replaceChildren();
      view.appendChild(createEmptyState("This view didn't load", "The data came back in a shape this page can't read. Refresh to try again."));
    } finally {
      app.quietRender = false;
    }
    dom.content.appendChild(view);
    return renderedOk;
  }

  function captureTokenDayState() {
    const open = [];
    document.querySelectorAll(".ov-token-day[open][data-date]").forEach(function (day) {
      open.push(day.getAttribute("data-date"));
    });
    const active = document.activeElement;
    const activeDay = active && active.closest ? active.closest(".ov-token-day[data-date]") : null;
    return {
      open: open,
      focus: activeDay ? {
        date: activeDay.getAttribute("data-date"),
        summary: active && active.tagName === "SUMMARY"
      } : null
    };
  }

  function restoreTokenDayState(snapshot) {
    if (!snapshot) return;
    const days = Array.from(document.querySelectorAll(".ov-token-day[data-date]"));
    const dayByDate = function (date) {
      return days.find(function (day) { return day.getAttribute("data-date") === date; }) || null;
    };
    (snapshot.open || []).forEach(function (date) {
      const day = dayByDate(date);
      if (day) day.setAttribute("open", "");
    });
    if (snapshot.focus) {
      const day = dayByDate(snapshot.focus.date);
      const target = day && snapshot.focus.summary ? day.querySelector("summary") : null;
      if (target) target.focus({ preventScroll: true });
    }
  }

  function renderAll(options) {
    const preserve = Boolean(options && options.preserveScroll);
    const scroll = window.scrollY;
    const scrollX = window.scrollX || 0;
    const tokenDays = app.section === "overview" ? captureTokenDayState() : null;
    renderTopbar();
    renderError();
    renderContent({ quiet: preserve });
    if (app.section === "overview") restoreTokenDayState(tokenDays);
    if (preserve) window.scrollTo(scrollX, scroll);
  }

  function buildOverview(view) {
    const agents = sessionAgents();
    const running = sortNewest(runningAgents());
    const providers = stateProviders();
    const tokenTotals = aggregateTokens();

    const summary = el("section", "summary-strip");
    attr(summary, "aria-label", "Session summary");
    [[String(running.length), "Running"], [tokenTotals.knownTotal ? formatTokens(tokenTotals.total) : "\u2014", "Tokens"], [String(providers.length), "Providers"]].forEach(function (item) {
      const cell = el("div", "summary-item");
      cell.appendChild(el("strong", "summary-value", item[0]));
      cell.appendChild(el("span", "summary-label", item[1]));
      summary.appendChild(cell);
    });
    view.appendChild(summary);

    const grid = el("div", "overview-grid");
    const live = createPanel({ title: "Live agents", actions: [actionLink("agents", "View all")], rule: true });
    if (running.length) {
      const list = el("div", "agent-list");
      running.slice(0, 8).forEach(function (agent) { list.appendChild(createAgentRow(agent, true)); });
      live.panel.appendChild(list);
    } else {
      live.panel.appendChild(createEmptyState("No active sessions", agents.length ? "Nothing is running right now." : "No coding-agent sessions were reported."));
    }
    grid.appendChild(live.panel);

    const usage = createPanel({ title: "Token usage", actions: [actionLink("usage", "View usage")], rule: true });
    if (!tokenTotals.knownTotal && !tokenTotals.sources) {
      usage.panel.appendChild(createEmptyState("No token data", "No provider usage has been reported."));
    } else {
      const body = el("div", "panel-body");
      const parts = {
        input: tokenTotals.input, output: tokenTotals.output, reasoning: tokenTotals.reasoning,
        cache: tokenTotals.cache,
        unknown: tokenTotals.knownTotal && !tokenTotals.input && !tokenTotals.output && !tokenTotals.reasoning && !tokenTotals.cache ? tokenTotals.total : 0
      };
      body.appendChild(makeTokenBar(parts, "Overall token breakdown", true));
      const bars = el("div", "provider-bars");
      const grandTotal = Math.max(0, toNumber(tokenTotals.total) || 0);
      providers.forEach(function (provider) {
        const item = tokenSummary(provider.tokens);
        if (!item.hasData && !item.total) return;
        const meta = providerMeta(provider.id, provider.name);
        const share = grandTotal > 0 && item.total !== null ? clamp(item.total / grandTotal, 0, 1) : 1;
        const shareText = grandTotal > 0 && item.total !== null
          ? trimDecimal(share * 100, share > 0 && share < 0.01 ? 2 : share < 0.1 ? 1 : 0) + "%"
          : "";
        const row = el("div", "provider-bar-row");
        const head = el("div", "provider-bar-head");
        const providerName = el("span", "provider-bar-name");
        providerName.appendChild(providerMark(null, meta.logo, meta.name, meta.shortName));
        providerName.appendChild(document.createTextNode(meta.name));
        head.appendChild(providerName);
        const totalLabel = formatTokens(item.total) + (shareText ? " \u00b7 " + shareText : "");
        const totalNode = el("span", "provider-bar-total", totalLabel);
        totalNode.title = formatTokens(item.total) + (shareText ? " (" + shareText + " of all tokens)" : "");
        head.appendChild(totalNode);
        row.appendChild(head);
        const ariaLabel = meta.name + " token breakdown: " + formatTokens(item.total) + (shareText ? ", " + shareText + " of all tokens" : "");
        row.appendChild(makeTokenBar({ input: item.input, output: item.output, reasoning: item.reasoning, cache: item.cache, unknown: item.total !== null && !item.hasComponents ? item.total : 0 }, ariaLabel, false, share));
        bars.appendChild(row);
      });
      body.appendChild(bars);
      usage.panel.appendChild(body);
    }
    grid.appendChild(usage.panel);
    view.appendChild(grid);
    if (window.HarborOverviewAnalytics && typeof window.HarborOverviewAnalytics.render === "function") {
      try {
        window.HarborOverviewAnalytics.render(view, app.data, {
          exactNumbers: app.prefs.exactNumbers === true
        });
      } catch (error) {
        console.warn("Harbor overview analytics failed:", error);
      }
    }
  }

  function changedFileList(agent) {
    return Array.isArray(agent && agent.changedFiles)
      ? agent.changedFiles.filter(function (file) { return typeof file === "string" && file.trim(); })
      : [];
  }

  function renderChangedFiles(container, files) {
    container.replaceChildren();
    if (!files.length) {
      container.appendChild(el("span", "agent-files-empty", "No file changes reported yet"));
      return;
    }
    files.slice(0, 8).forEach(function (file) {
      const chip = el("span", "file-chip");
      chip.appendChild(makeIcon("file"));
      chip.appendChild(document.createTextNode(file));
      chip.title = file;
      container.appendChild(chip);
    });
    if (files.length > 8) container.appendChild(el("span", "file-chip is-more", "+" + (files.length - 8) + " more"));
  }

  function createAgentCard(agent) {
    const meta = providerMeta(agent.provider, agent.providerName);
    const running = isRunning(agent);
    const name = textValue(agent.name) || textValue(agent.task) || textValue(agent.id) || "Unnamed session";
    const task = textValue(agent.task);
    const card = el("article", "agent-card" + (running ? " is-running" : ""));
    attr(card, "data-live-agent", textValue(agent.id));

    const head = el("div", "agent-card-head");
    head.appendChild(providerMark(null, meta.logo, meta.name, meta.shortName));
    const copy = el("div", "agent-card-copy");
    const titleRow = el("div", "agent-card-title-row");
    titleRow.appendChild(el("h3", "agent-card-name", name));
    const status = el("span", "agent-card-status" + (running ? " is-live" : ""));
    const dot = el("span", "status-dot" + (running ? " is-live" : ""));
    attr(dot, "aria-hidden", "true");
    status.appendChild(dot);
    const statusText = el("span", "", agentStatusLabel(agent));
    attr(statusText, "data-live-status", "");
    status.appendChild(statusText);
    titleRow.appendChild(status);
    copy.appendChild(titleRow);

    const metaRow = el("div", "agent-card-meta");
    metaRow.appendChild(el("span", "meta-source", meta.name));
    const modelName = textValue(agent.modelName) || textValue(agent.model);
    if (modelName) {
      const modelNode = el("span", "meta-source", modelName);
      attr(modelNode, "data-live-model", "");
      metaRow.appendChild(modelNode);
    }
    if (textValue(agent.effort)) metaRow.appendChild(el("span", "badge is-effort", textValue(agent.effort) + " effort"));
    if (textValue(agent.role)) metaRow.appendChild(el("span", "agent-role", textValue(agent.role)));
    copy.appendChild(metaRow);
    head.appendChild(copy);
    card.appendChild(head);

    if (task && task !== name) card.appendChild(el("p", "agent-card-task", task));

    const lastBlock = el("div", "agent-last-block" + (running ? " is-live" : ""));
    const lastHead = el("div", "agent-last-head");
    lastHead.appendChild(el("span", "agent-last-label", "Last from AI"));
    if (running) {
      const liveTag = el("span", "agent-live-tag");
      liveTag.appendChild(el("span", "status-dot is-live"));
      liveTag.appendChild(document.createTextNode("live"));
      lastHead.appendChild(liveTag);
    }
    lastBlock.appendChild(lastHead);
    const lastText = el("p", "agent-last-text", agentLastMessage(agent));
    attr(lastText, "data-live-last", "");
    lastBlock.appendChild(lastText);
    card.appendChild(lastBlock);

    const activity = el("div", "agent-card-activity");
    activity.appendChild(makeIcon("terminal"));
    const activityText = el("span", "", agentActivityText(agent) || "No tool activity yet");
    attr(activityText, "data-live-activity", "");
    activity.appendChild(activityText);
    card.appendChild(activity);

    const files = el("div", "agent-card-files");
    attr(files, "data-live-files", "");
    renderChangedFiles(files, changedFileList(agent));
    card.appendChild(files);

    const foot = el("div", "agent-card-foot");
    const latest = agent.updatedAt || agent.lastActivityAt || agent.startedAt;
    const latestDate = toDate(latest);
    const time = el("span", "agent-card-time");
    if (latestDate) {
      time.title = formatTime(latestDate, { withDate: true });
      time.appendChild(makeIcon("clock"));
      const timeText = el("span", "", formatRelative(latest));
      attr(timeText, "data-live-agent-time", "card");
      time.appendChild(timeText);
    }
    foot.appendChild(time);
    const actions = el("div", "agent-card-actions");
    const conversationId = agentConversationId(agent);
    if (conversationId) {
      const chatButton = el("button", "btn btn-sm agent-chat-btn", "Open chat");
      chatButton.type = "button";
      chatButton.appendChild(makeIcon("chat"));
      chatButton.addEventListener("click", function () {
        openConversation(textValue(agent.provider) || textValue(agent.providerName).toLowerCase(), conversationId);
      });
      actions.appendChild(chatButton);
    }
    const external = safeExternalUrl(agent.chatUrl || agent.link);
    if (external) {
      const link = el("a", "text-link agent-link");
      link.href = external;
      link.target = "_blank";
      link.rel = "noopener noreferrer";
      link.appendChild(document.createTextNode("Open app"));
      link.appendChild(makeIcon("external"));
      actions.appendChild(link);
    }
    foot.appendChild(actions);
    card.appendChild(foot);
    return card;
  }

  function buildAgentsView(view) {
    const agents = agentsWithConversations();
    if (!agents.length) {
      view.appendChild(createEmptyState("No sessions found", "No coding-agent sessions were reported.", null));
      return;
    }
    const running = sortNewest(agents.filter(isRunning));
    const recent = sortNewest(agents.filter(function (agent) { return !isRunning(agent); }));
    const providerIds = [];
    const modelNames = new Set();
    agents.forEach(function (agent) {
      const id = textValue(agent.provider) || "unknown";
      if (providerIds.indexOf(id) < 0) providerIds.push(id);
      const model = textValue(agent.modelName) || textValue(agent.model);
      if (model) modelNames.add(model);
    });

    const summary = el("section", "summary-strip agent-summary");
    attr(summary, "aria-label", "Agent summary");
    [[String(running.length), "Running"], [String(recent.length), "Completed"], [String(providerIds.length), "Providers"], [String(modelNames.size), "Models"]].forEach(function (item) {
      const cell = el("div", "summary-item");
      cell.appendChild(el("strong", "summary-value", item[0]));
      cell.appendChild(el("span", "summary-label", item[1]));
      summary.appendChild(cell);
    });
    view.appendChild(summary);

    const toolbar = el("div", "agents-toolbar");
    const statusChips = el("div", "filter-chips");
    attr(statusChips, "role", "group");
    attr(statusChips, "aria-label", "Filter agents by status");
    [["all", "All"], ["running", "Running"], ["recent", "Completed"]].forEach(function (item) {
      const button = el("button", "chip", item[1]);
      button.type = "button";
      attr(button, "aria-pressed", String(app.agentFilter === item[0]));
      button.addEventListener("click", function () { app.agentFilter = item[0]; renderContent(); });
      statusChips.appendChild(button);
    });
    toolbar.appendChild(statusChips);
    const providerChips = el("div", "filter-chips");
    attr(providerChips, "role", "group");
    attr(providerChips, "aria-label", "Filter agents by provider");
    function addProviderChip(id, label) {
      const button = el("button", "chip", label);
      button.type = "button";
      attr(button, "aria-pressed", String(app.agentProvider === id));
      button.addEventListener("click", function () { app.agentProvider = id; renderContent(); });
      providerChips.appendChild(button);
    }
    addProviderChip("all", "All providers");
    providerIds.forEach(function (id) {
      const meta = providerMeta(id, id);
      addProviderChip(id, meta.name);
    });
    toolbar.appendChild(providerChips);
    view.appendChild(toolbar);

    let visible = agents.slice();
    if (app.agentFilter === "running") visible = visible.filter(isRunning);
    else if (app.agentFilter === "recent") visible = visible.filter(function (agent) { return !isRunning(agent); });
    if (app.agentProvider !== "all") visible = visible.filter(function (agent) { return (textValue(agent.provider) || "unknown") === app.agentProvider; });
    visible.sort(function (a, b) {
      const ar = isRunning(a) ? 0 : 1;
      const br = isRunning(b) ? 0 : 1;
      if (ar !== br) return ar - br;
      return timestampOf(b.startedAt) - timestampOf(a.startedAt);
    });

    if (!visible.length) {
      view.appendChild(createEmptyState("No matching agents", "Try another status or provider filter.", null));
      return;
    }
    const grid = el("div", "agent-grid");
    visible.forEach(function (agent) { grid.appendChild(createAgentCard(agent)); });
    view.appendChild(grid);
  }

  const USAGE_RANGES = [
    { id: "1d", label: "1 day", short: "1D" },
    { id: "7d", label: "7 days", short: "7D" },
    { id: "months", label: "Months", short: "Months" },
    { id: "90d", label: "90 days", short: "90D" },
    { id: "years", label: "Years", short: "Years" },
    { id: "custom", label: "Custom date range", short: "Custom" }
  ];
  const USAGE_DAY_MS = 86400000;
  const USAGE_CUSTOM_MAX_DAYS = 731;

  function usageDayIso(ms) {
    return new Date(ms).toISOString().slice(0, 10);
  }

  function usageTodayDayMs() {
    const today = new Date();
    return Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  }

  function parseUsageDay(value) {
    const raw = textValue(value);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(raw)) return null;
    const ms = Date.parse(raw + "T00:00:00Z");
    if (!Number.isFinite(ms) || usageDayIso(ms) !== raw) return null;
    return ms;
  }

  function usageCustomRange(apply) {
    const today = usageTodayDayMs();
    let end = parseUsageDay(app.usageCustomEnd);
    let start = parseUsageDay(app.usageCustomStart);
    if (end === null) end = today;
    if (end > today) end = today;
    if (start === null) start = end - 6 * USAGE_DAY_MS;
    if (start > end) start = end;
    const maxSpan = (USAGE_CUSTOM_MAX_DAYS - 1) * USAGE_DAY_MS;
    if (end - start > maxSpan) start = end - maxSpan;
    const startDay = usageDayIso(start);
    const endDay = usageDayIso(end);
    if (apply !== false) {
      app.usageCustomStart = startDay;
      app.usageCustomEnd = endDay;
    }
    const days = Math.round((end - start) / USAGE_DAY_MS) + 1;
    const startLabel = new Date(start).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
    const endLabel = new Date(end).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
    return {
      startMs: start,
      endMs: end,
      startDay: startDay,
      endDay: endDay,
      days: days,
      label: startDay === endDay ? startLabel + " (1 day)" : startLabel + " \u2013 " + endLabel + " (" + days + " days)"
    };
  }

  function setUsageCustomBound(changed, rawValue) {
    const today = usageTodayDayMs();
    const current = usageCustomRange(false);
    let start = current.startMs;
    let end = current.endMs;
    let picked = parseUsageDay(rawValue);
    if (picked === null) { renderContent(); return; }
    if (picked > today) picked = today;
    const maxSpan = (USAGE_CUSTOM_MAX_DAYS - 1) * USAGE_DAY_MS;
    if (changed === "start") {
      start = picked;
      if (end > today) end = today;
      if (start > end) end = start;
      if (end - start > maxSpan) start = end - maxSpan;
    } else {
      end = picked;
      if (start > end) start = end;
      if (end - start > maxSpan) start = end - maxSpan;
    }
    app.usageCustomStart = usageDayIso(start);
    app.usageCustomEnd = usageDayIso(end);
    renderContent();
  }

  function usageSeriesProviders() {
    const series = dataRecord().usageSeries;
    return isRecord(series) && isRecord(series.providers) ? series.providers : {};
  }

  function usageProviderDaily(id) {
    const series = usageSeriesProviders()[id];
    if (!isRecord(series)) return [];
    if (Array.isArray(series.daily) && series.daily.length) {
      return series.daily.filter(function (item) { return isRecord(item) && item.date && toNumber(item.tokens) > 0; });
    }
    const map = new Map();
    (Array.isArray(series.sessions) ? series.sessions : []).forEach(function (point) {
      const ts = toNumber(point && point.ts);
      const tokens = toNumber(point && point.tokens) || 0;
      if (ts === null || tokens <= 0) return;
      const date = new Date(ts).toISOString().slice(0, 10);
      map.set(date, (map.get(date) || 0) + tokens);
    });
    return Array.from(map.entries()).map(function (entry) { return { date: entry[0], tokens: entry[1] }; }).sort(function (a, b) { return a.date.localeCompare(b.date); });
  }

  function usageProviderSessions(id) {
    const series = usageSeriesProviders()[id];
    if (!isRecord(series) || !Array.isArray(series.sessions)) return [];
    return series.sessions.filter(function (point) { return isRecord(point) && toNumber(point.ts) !== null && toNumber(point.tokens) > 0; });
  }

  function usageProviderHourly(id) {
    const series = usageSeriesProviders()[id];
    if (!isRecord(series)) return [];
    if (Array.isArray(series.hourly) && series.hourly.length) {
      return series.hourly.filter(function (item) {
        return isRecord(item) && /^\d{4}-\d{2}-\d{2}T\d{2}$/.test(textValue(item.hour)) && toNumber(item.tokens) > 0;
      });
    }
    const map = new Map();
    usageProviderSessions(id).forEach(function (point) {
      const ts = toNumber(point.ts);
      const tokens = toNumber(point.tokens) || 0;
      if (ts === null || tokens <= 0) return;
      const hour = new Date(ts).toISOString().slice(0, 13);
      map.set(hour, (map.get(hour) || 0) + tokens);
    });
    return Array.from(map.entries()).map(function (entry) { return { hour: entry[0], tokens: entry[1] }; }).sort(function (a, b) { return a.hour.localeCompare(b.hour); });
  }

  function niceCeil(value) {
    if (!(value > 0)) return 1;
    const power = Math.pow(10, Math.floor(Math.log10(value)));
    const fraction = value / power;
    const nice = fraction <= 1 ? 1 : fraction <= 2 ? 2 : fraction <= 5 ? 5 : 10;
    return nice * power;
  }

  function buildUsageBuckets(range, providerId, customRange) {
    const allIds = Object.keys(usageSeriesProviders());
    const ids = providerId === "all" ? allIds : allIds.filter(function (id) { return id === providerId; });
    const buckets = [];
    const now = Date.now();
    if (range === "1d") {
      const hourMs = 3600000;
      const currentHour = Math.floor(now / hourMs) * hourMs;
      const start = currentHour - 23 * hourMs;
      for (let i = 0; i < 24; i += 1) {
        const ts = start + i * hourMs;
        const date = new Date(ts);
        buckets.push({
          key: String(ts),
          label: date.toLocaleTimeString(undefined, { hour: "2-digit" }),
          fullLabel: date.toLocaleString(undefined, { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }),
          tokens: 0
        });
      }
      ids.forEach(function (id) {
        usageProviderHourly(id).forEach(function (point) {
          const ts = Date.parse(point.hour + ":00:00Z");
          const tokens = toNumber(point.tokens) || 0;
          if (!Number.isFinite(ts) || ts < start || ts > now + hourMs) return;
          const index = Math.floor((ts - start) / hourMs);
          if (index >= 0 && index < buckets.length) buckets[index].tokens += tokens;
        });
      });
    } else if (range === "7d" || range === "90d") {
      const days = range === "7d" ? 7 : 90;
      const today = new Date();
      const todayUtc = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
      const indexByDate = new Map();
      for (let i = days - 1; i >= 0; i -= 1) {
        const date = new Date(todayUtc - i * 86400000);
        const key = date.toISOString().slice(0, 10);
        const label = days <= 7
          ? date.toLocaleDateString(undefined, { weekday: "short", timeZone: "UTC" })
          : (i % 15 === 0 || i === days - 1 ? date.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" }) : "");
        indexByDate.set(key, buckets.length);
        buckets.push({
          key: key,
          label: label,
          fullLabel: date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }),
          tokens: 0
        });
      }
      ids.forEach(function (id) {
        usageProviderDaily(id).forEach(function (point) {
          const index = indexByDate.get(String(point.date).slice(0, 10));
          if (index !== undefined) buckets[index].tokens += toNumber(point.tokens) || 0;
        });
      });
    } else if (range === "custom") {
      const custom = customRange && customRange.startMs !== undefined ? customRange : usageCustomRange(false);
      const indexByDate = new Map();
      for (let i = 0; i < custom.days; i += 1) {
        const ts = custom.startMs + i * USAGE_DAY_MS;
        const date = new Date(ts);
        const key = usageDayIso(ts);
        indexByDate.set(key, buckets.length);
        const label = custom.days <= 31
          ? date.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" })
          : (i === 0 || i === custom.days - 1 || date.getUTCDate() === 1
            ? date.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" })
            : "");
        buckets.push({
          key: key,
          label: label,
          fullLabel: date.toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }),
          tokens: 0
        });
      }
      ids.forEach(function (id) {
        usageProviderDaily(id).forEach(function (point) {
          const index = indexByDate.get(String(point.date).slice(0, 10));
          if (index !== undefined) buckets[index].tokens += toNumber(point.tokens) || 0;
        });
      });
    } else if (range === "months") {
      const nowDate = new Date();
      const indexByMonth = new Map();
      for (let i = 11; i >= 0; i -= 1) {
        const date = new Date(Date.UTC(nowDate.getUTCFullYear(), nowDate.getUTCMonth() - i, 1));
        const key = date.toISOString().slice(0, 7);
        indexByMonth.set(key, buckets.length);
        buckets.push({
          key: key,
          label: date.toLocaleDateString(undefined, { month: "short", timeZone: "UTC" }),
          fullLabel: date.toLocaleDateString(undefined, { month: "long", year: "numeric", timeZone: "UTC" }),
          tokens: 0
        });
      }
      ids.forEach(function (id) {
        usageProviderDaily(id).forEach(function (point) {
          const index = indexByMonth.get(String(point.date).slice(0, 7));
          if (index !== undefined) buckets[index].tokens += toNumber(point.tokens) || 0;
        });
      });
    } else {
      const years = new Set();
      ids.forEach(function (id) {
        usageProviderDaily(id).forEach(function (point) {
          const year = String(point.date).slice(0, 4);
          if (/^\d{4}$/.test(year)) years.add(year);
        });
      });
      if (!years.size) years.add(String(new Date().getUTCFullYear()));
      const sorted = Array.from(years).sort();
      const indexByYear = new Map();
      sorted.forEach(function (year) {
        indexByYear.set(year, buckets.length);
        buckets.push({ key: year, label: year, fullLabel: "Year " + year, tokens: 0 });
      });
      ids.forEach(function (id) {
        usageProviderDaily(id).forEach(function (point) {
          const index = indexByYear.get(String(point.date).slice(0, 4));
          if (index !== undefined) buckets[index].tokens += toNumber(point.tokens) || 0;
        });
      });
    }
    const total = buckets.reduce(function (sum, bucket) { return sum + bucket.tokens; }, 0);
    let peak = buckets[0] || { tokens: 0, label: "-", fullLabel: "-" };
    buckets.forEach(function (bucket) { if (bucket.tokens > peak.tokens) peak = bucket; });
    const active = buckets.filter(function (bucket) { return bucket.tokens > 0; }).length;
    const series = providerId === "all" ? null : usageSeriesProviders()[providerId];
    const sourceNote = providerId === "all"
      ? "DeepAI uses transcript record timestamps. Freebuff uses live account daily totals for Desktop, CLI and web. Other providers use session timestamps, so their hourly and daily split is approximate."
      : (isRecord(series) && textValue(series.source)) || "Session timestamps";
    return {
      buckets: buckets,
      total: total,
      peak: peak,
      average: buckets.length ? total / buckets.length : 0,
      active: active,
      sourceNote: sourceNote
    };
  }

  function buildUsageChartPanel(view) {
    const providers = stateProviders();
    const seriesProviders = usageSeriesProviders();
    const availableIds = Object.keys(seriesProviders);
    if (app.usageProvider !== "all" && availableIds.indexOf(app.usageProvider) < 0) app.usageProvider = "all";
    if (!USAGE_RANGES.some(function (item) { return item.id === app.usageRange; })) app.usageRange = "7d";
    const customRange = app.usageRange === "custom" ? usageCustomRange() : null;
    const rangeDef = customRange
      ? { id: "custom", label: customRange.label, short: "day" }
      : (USAGE_RANGES.find(function (item) { return item.id === app.usageRange; }) || USAGE_RANGES[1]);
    const data = buildUsageBuckets(app.usageRange, app.usageProvider, customRange);
    const quiet = app.quietRender === true;
    const panel = createPanel({
      title: "Token usage over time",
      subtitle: "Total tokens by time range and provider.",
      className: "usage-chart-panel",
      rule: true
    }).panel;

    const controls = el("div", "usage-controls");
    const rangeGroup = el("div", "segmented");
    attr(rangeGroup, "role", "group");
    attr(rangeGroup, "aria-label", "Time range");
    USAGE_RANGES.forEach(function (item) {
      const button = el("button", "segment", item.short);
      button.type = "button";
      attr(button, "aria-pressed", String(app.usageRange === item.id));
      button.title = item.label;
      button.addEventListener("click", function () {
        app.usageRange = item.id;
        if (item.id === "custom") usageCustomRange();
        renderContent();
      });
      rangeGroup.appendChild(button);
    });
    controls.appendChild(rangeGroup);
    const providerChips = el("div", "filter-chips");
    attr(providerChips, "role", "group");
    attr(providerChips, "aria-label", "Filter usage by provider");
    function addChip(id, label) {
      const button = el("button", "chip", label);
      button.type = "button";
      attr(button, "aria-pressed", String(app.usageProvider === id));
      button.addEventListener("click", function () { app.usageProvider = id; renderContent(); });
      providerChips.appendChild(button);
    }
    addChip("all", "All providers");
    availableIds.forEach(function (id) {
      const meta = providerMeta(id, id);
      addChip(id, meta.name);
    });
    controls.appendChild(providerChips);
    panel.appendChild(controls);

    if (customRange) {
      const todayMs = usageTodayDayMs();
      const todayDay = usageDayIso(todayMs);
      const maxSpan = (USAGE_CUSTOM_MAX_DAYS - 1) * USAGE_DAY_MS;
      const customBar = el("div", "usage-custom-range");
      const fromField = el("label", "usage-date-field");
      fromField.appendChild(el("span", "usage-date-label", "From"));
      const fromInput = el("input", "usage-date-input");
      fromInput.type = "date";
      fromInput.value = customRange.startDay;
      fromInput.max = todayDay;
      fromInput.min = usageDayIso(todayMs - maxSpan);
      fromInput.setAttribute("aria-label", "Custom range start date");
      fromInput.addEventListener("change", function () { setUsageCustomBound("start", fromInput.value); });
      fromField.appendChild(fromInput);
      const toField = el("label", "usage-date-field");
      toField.appendChild(el("span", "usage-date-label", "To"));
      const toInput = el("input", "usage-date-input");
      toInput.type = "date";
      toInput.value = customRange.endDay;
      toInput.max = todayDay;
      toInput.min = usageDayIso(todayMs - maxSpan);
      toInput.setAttribute("aria-label", "Custom range end date");
      toInput.addEventListener("change", function () { setUsageCustomBound("end", toInput.value); });
      toField.appendChild(toInput);
      customBar.appendChild(fromField);
      customBar.appendChild(toField);
      customBar.appendChild(el("span", "usage-custom-summary", customRange.label + " \u00b7 UTC days"));
      panel.appendChild(customBar);
    }

    const summary = el("div", "usage-chart-summary");
    [
      ["Total in range", formatTokens(data.total), data.total.toLocaleString("en-US") + " tokens"],
      ["Peak " + (customRange ? "day" : rangeDef.short), formatTokens(data.peak.tokens), data.peak.fullLabel],
      ["Average", formatTokens(data.average), "per " + (app.usageRange === "1d" ? "hour" : app.usageRange === "months" ? "month" : app.usageRange === "years" ? "year" : "day")],
      ["Active", String(data.active), "of " + data.buckets.length + " buckets"]
    ].forEach(function (item) {
      const cell = el("div", "usage-stat");
      cell.appendChild(el("span", "usage-stat-label", item[0]));
      cell.appendChild(el("strong", "usage-stat-value", item[1]));
      cell.appendChild(el("span", "usage-stat-meta", item[2]));
      summary.appendChild(cell);
    });
    panel.appendChild(summary);

    if (!(data.total > 0)) {
      panel.appendChild(createEmptyState("No token usage in this range", "Try another range or provider.", null));
    } else {
      const showTrend = app.prefs.usageTrendLine !== false && window.HarborUsageLine && typeof window.HarborUsageLine.geometry === "function";
      const wrap = el("div", "usage-chart-wrap");
      const svg = svgEl("svg", {
        class: "usage-chart",
        role: "img",
        "aria-label": "Token usage chart for " + rangeDef.label + ", total " + formatTokens(data.total) + " tokens, peak " + data.peak.fullLabel + " with " + formatTokens(data.peak.tokens) + " tokens" + (showTrend ? ", with a trend line" : "")
      });
      const readout = el("div", "usage-chart-readout");
      attr(readout, "aria-live", "polite");
      const readoutLabel = el("span", "usage-chart-readout-label");
      const readoutValue = el("strong", "usage-chart-readout-value");
      readout.appendChild(readoutLabel);
      readout.appendChild(document.createTextNode(" "));
      readout.appendChild(readoutValue);
      wrap.appendChild(readout);
      wrap.appendChild(svg);
      const maxValue = niceCeil(data.peak.tokens || 1);
      const buckets = data.buckets;
      let chartObserver = null;
      let resizeFrame = 0;
      let initialFrame = 0;
      let fallbackResizeHandler = null;
      let lastWidth = 0;
      let lastHeight = 0;
      let lastExact = null;
      let chartLayout = null;
      let hoverIndex = -1;

      function stopUsageChart() {
        if (resizeFrame) { cancelAnimationFrame(resizeFrame); resizeFrame = 0; }
        if (initialFrame) { cancelAnimationFrame(initialFrame); initialFrame = 0; }
        if (fallbackResizeHandler) {
          window.removeEventListener("resize", fallbackResizeHandler);
          fallbackResizeHandler = null;
        }
        if (chartObserver) { chartObserver.disconnect(); chartObserver = null; }
        if (app.usageChartCleanup === stopUsageChart) app.usageChartCleanup = null;
      }

      function setReadout(bucket, isPeak) {
        if (!bucket) return;
        readoutLabel.textContent = (isPeak ? "Peak \u00b7 " : "") + (bucket.fullLabel || bucket.label || "Bucket");
        readoutValue.textContent = formatTokens(bucket.tokens) + " tokens";
      }

      function applyUsageHover(index) {
        hoverIndex = index;
        const nodes = svg.querySelectorAll(".usage-bar, .usage-trend-dot");
        for (let i = 0; i < nodes.length; i += 1) {
          nodes[i].classList.toggle("is-hover", Number(nodes[i].getAttribute("data-index")) === index);
        }
      }

      function onChartPointer(event) {
        if (!chartLayout) return;
        const rect = svg.getBoundingClientRect();
        if (!rect.width) return;
        const localX = ((event.clientX - rect.left) / rect.width) * chartLayout.width;
        if (localX < chartLayout.margin.left || localX > chartLayout.width - chartLayout.margin.right) {
          if (hoverIndex !== -1) applyUsageHover(-1);
          return;
        }
        const index = Math.max(0, Math.min(chartLayout.buckets.length - 1, Math.floor((localX - chartLayout.margin.left) / chartLayout.slot)));
        const bucket = chartLayout.buckets[index];
        if (!bucket) return;
        setReadout(bucket, false);
        if (index !== hoverIndex) applyUsageHover(index);
      }

      function roundedBarPath(x, y, widthValue, heightValue, radius) {
        const bottom = y + heightValue;
        return "M " + x.toFixed(2) + " " + bottom.toFixed(2) +
          " L " + x.toFixed(2) + " " + (y + radius).toFixed(2) +
          " Q " + x.toFixed(2) + " " + y.toFixed(2) + " " + (x + radius).toFixed(2) + " " + y.toFixed(2) +
          " L " + (x + widthValue - radius).toFixed(2) + " " + y.toFixed(2) +
          " Q " + (x + widthValue).toFixed(2) + " " + y.toFixed(2) + " " + (x + widthValue).toFixed(2) + " " + (y + radius).toFixed(2) +
          " L " + (x + widthValue).toFixed(2) + " " + bottom.toFixed(2) + " Z";
      }

      function drawUsageChart() {
        const measured = wrap.getBoundingClientRect ? wrap.getBoundingClientRect().width : 0;
        const fallback = Math.min(920, Math.max(280, (window.innerWidth || 1200) - ((window.innerWidth || 1200) > 980 ? 360 : 56)));
        const width = Math.max(240, Math.round(measured || fallback));
        const compact = width < 540;
        const height = compact ? 156 : 196;
        const exact = app.prefs.exactNumbers === true;
        if (width === lastWidth && height === lastHeight && exact === lastExact && chartLayout) return;
        lastWidth = width;
        lastHeight = height;
        lastExact = exact;
        let axisLeft = compact ? 44 : 58;
        if (exact) {
          let longest = 0;
          for (let tick = 0; tick <= 4; tick += 1) {
            longest = Math.max(longest, formatTokens((maxValue * tick) / 4).length);
          }
          axisLeft = Math.max(axisLeft, Math.ceil(longest * 6.2 + 14));
        }
        const margin = compact
          ? { left: axisLeft, right: 8, top: 10, bottom: 24 }
          : { left: axisLeft, right: 14, top: 14, bottom: 28 };
        const plotW = Math.max(10, width - margin.left - margin.right);
        const plotH = Math.max(10, height - margin.top - margin.bottom);
        const baseline = margin.top + plotH;
        const slot = plotW / buckets.length;
        const barW = Math.max(1, Math.min(compact ? 16 : 22, slot * 0.46));
        const peakIndex = buckets.reduce(function (best, bucket, index) {
          return bucket.tokens > buckets[best].tokens ? index : best;
        }, 0);
        const animationKey = app.usageRange + "|" + (customRange ? customRange.startDay + ":" + customRange.endDay : "") + "|" + app.usageProvider + "|" + data.total + "|" + data.peak.key + "|" + data.peak.tokens;
        const animate = app.usageChartKey !== animationKey && !quiet;
        if (measured > 0) app.usageChartKey = animationKey;
        chartLayout = { width: width, margin: margin, slot: slot, buckets: buckets };

        while (svg.firstChild) svg.removeChild(svg.firstChild);
        svg.setAttribute("viewBox", "0 0 " + width + " " + height);

        const gradientId = "usageTrendFill";
        const defs = svgEl("defs");
        const gradient = svgEl("linearGradient", { id: gradientId, x1: "0", y1: "0", x2: "0", y2: "1" });
        gradient.appendChild(svgEl("stop", { offset: "0%", class: "usage-trend-stop-top" }));
        gradient.appendChild(svgEl("stop", { offset: "100%", class: "usage-trend-stop-bottom" }));
        defs.appendChild(gradient);
        svg.appendChild(defs);

        for (let i = 0; i <= 4; i += 1) {
          const y = baseline - (plotH * i) / 4;
          if (i > 0) {
            svg.appendChild(svgEl("line", { x1: margin.left, y1: y, x2: width - margin.right, y2: y, class: "usage-grid-line" }));
          }
          const label = svgEl("text", { x: margin.left - 8, y: y + 3.5, "text-anchor": "end", class: "usage-axis-label" });
          label.textContent = formatTokens((maxValue * i) / 4);
          svg.appendChild(label);
        }

        let shape = null;
        if (showTrend) {
          try {
            shape = window.HarborUsageLine.geometry(buckets, {
              width: width,
              height: height,
              margin: margin,
              maxValue: maxValue
            });
          } catch (error) {
            console.warn("Harbor usage trend line failed:", error);
            shape = null;
          }
        }

        if (shape && shape.areaPath) {
          const area = svgEl("path", { d: shape.areaPath, class: "usage-trend-area", "aria-hidden": "true" });
          area.style.fill = "url(#" + gradientId + ")";
          if (!animate) area.style.animation = "none";
          svg.appendChild(area);
        }

        buckets.forEach(function (bucket, index) {
          if (!(bucket.tokens > 0)) return;
          const barH = Math.max(2, (bucket.tokens / maxValue) * plotH);
          const x = margin.left + index * slot + (slot - barW) / 2;
          const y = baseline - barH;
          const radius = Math.min(3, barW / 2, barH / 2);
          const bar = svgEl("path", {
            d: roundedBarPath(x, y, barW, barH, radius),
            class: "usage-bar" + (index === peakIndex ? " is-peak" : ""),
            "data-index": String(index)
          });
          if (animate) bar.style.animationDelay = Math.min(index * 18, 420) + "ms";
          else bar.style.animation = "none";
          const title = svgEl("title");
          title.textContent = bucket.fullLabel + ": " + formatTokens(bucket.tokens) + " tokens (" + bucket.tokens.toLocaleString("en-US") + ")";
          bar.appendChild(title);
          svg.appendChild(bar);
        });

        svg.appendChild(svgEl("line", { x1: margin.left, y1: baseline, x2: width - margin.right, y2: baseline, class: "usage-axis-line" }));

        const labelEntries = [];
        buckets.forEach(function (bucket, index) {
          if (bucket.label) labelEntries.push({ index: index, label: bucket.label });
        });
        const maxTicks = compact ? 7 : 12;
        const maxChars = labelEntries.reduce(function (max, entry) { return Math.max(max, entry.label.length); }, 0);
        const minSpacing = maxChars * 6.3 + (compact ? 8 : 14);
        const minSlots = Math.max(1, Math.ceil(minSpacing / Math.max(1, slot)));
        const chosenEntries = [];
        const allFit = labelEntries.length <= maxTicks && labelEntries.every(function (entry, index) {
          return index === 0 || entry.index - labelEntries[index - 1].index >= minSlots;
        });
        if (allFit) {
          labelEntries.forEach(function (entry) { chosenEntries.push(entry); });
        } else {
          labelEntries.forEach(function (entry) {
            if (chosenEntries.length >= maxTicks) return;
            if (!chosenEntries.length || entry.index - chosenEntries[chosenEntries.length - 1].index >= minSlots) {
              chosenEntries.push(entry);
            }
          });
          const lastEntry = labelEntries[labelEntries.length - 1];
          if (chosenEntries.length >= 2 && chosenEntries[chosenEntries.length - 1].index !== lastEntry.index) {
            const beforeLast = chosenEntries[chosenEntries.length - 2];
            if (lastEntry.index - beforeLast.index >= minSlots) chosenEntries[chosenEntries.length - 1] = lastEntry;
          }
        }
        const chosen = new Set(chosenEntries.map(function (entry) { return entry.index; }));
        labelEntries.forEach(function (entry) {
          if (!chosen.has(entry.index)) return;
          const label = svgEl("text", {
            x: (margin.left + entry.index * slot + slot / 2).toFixed(2),
            y: height - 9,
            "text-anchor": "middle",
            class: "usage-axis-label"
          });
          label.textContent = entry.label;
          svg.appendChild(label);
        });

        if (shape && shape.linePath) {
          const line = svgEl("path", { d: shape.linePath, class: "usage-trend-line", "aria-hidden": "true" });
          if (!animate) line.style.animation = "none";
          svg.appendChild(line);
        }
        if (shape && Array.isArray(shape.points)) {
          buckets.forEach(function (bucket, index) {
            const point = shape.points[index];
            if (!point || !(bucket.tokens > 0)) return;
            const isPeak = index === peakIndex;
            const dot = svgEl("circle", {
              cx: point.x.toFixed(2),
              cy: point.y.toFixed(2),
              r: isPeak ? "4.2" : "3.2",
              class: "usage-trend-dot" + (isPeak ? " is-peak" : ""),
              "data-index": String(index)
            });
            if (!animate) dot.style.animation = "none";
            const title = svgEl("title");
            title.textContent = (bucket.fullLabel || bucket.label || "Bucket") + ": " + formatTokens(bucket.tokens) + " tokens";
            dot.appendChild(title);
            svg.appendChild(dot);
          });
        }
        if (hoverIndex >= 0) applyUsageHover(hoverIndex);
      }

      svg.addEventListener("pointermove", onChartPointer);
      svg.addEventListener("pointerdown", onChartPointer);
      svg.addEventListener("pointerleave", function (event) {
        applyUsageHover(-1);
        if (event.pointerType === "mouse") setReadout(data.peak, true);
      });
      svg.addEventListener("pointercancel", function () {
        applyUsageHover(-1);
        setReadout(data.peak, true);
      });
      drawUsageChart();
      setReadout(data.peak, true);
      app.usageChartCleanup = stopUsageChart;
      initialFrame = requestAnimationFrame(function () {
        initialFrame = 0;
        if (!svg.isConnected) { stopUsageChart(); return; }
        drawUsageChart();
      });
      if (typeof ResizeObserver === "function") {
        chartObserver = new ResizeObserver(function () {
          if (!svg.isConnected) { stopUsageChart(); return; }
          if (resizeFrame) cancelAnimationFrame(resizeFrame);
          resizeFrame = requestAnimationFrame(function () {
            resizeFrame = 0;
            if (!svg.isConnected) { stopUsageChart(); return; }
            drawUsageChart();
          });
        });
        chartObserver.observe(wrap);
      } else {
        fallbackResizeHandler = function () {
          if (!svg.isConnected) { stopUsageChart(); return; }
          drawUsageChart();
        };
        window.addEventListener("resize", fallbackResizeHandler);
      }
      panel.appendChild(wrap);
    }

    const breakdown = el("div", "usage-breakdown");
    const totals = availableIds.map(function (id) {
      const meta = providerMeta(id, id);
      const bucketData = buildUsageBuckets(app.usageRange, id, customRange);
      return { id: id, meta: meta, total: bucketData.total };
    }).sort(function (a, b) { return b.total - a.total; });
    const maxTotal = totals.reduce(function (max, item) { return Math.max(max, item.total); }, 0) || 1;
    totals.forEach(function (item) {
      const row = el("button", "usage-breakdown-row" + (app.usageProvider === item.id ? " is-active" : ""));
      row.type = "button";
      attr(row, "aria-pressed", String(app.usageProvider === item.id));
      row.addEventListener("click", function () { app.usageProvider = app.usageProvider === item.id ? "all" : item.id; renderContent(); });
      const name = el("span", "usage-breakdown-name");
      name.appendChild(providerMark(null, item.meta.logo, item.meta.name, item.meta.shortName));
      name.appendChild(document.createTextNode(item.meta.name));
      row.appendChild(name);
      const track = el("span", "usage-breakdown-track");
      const fill = el("span", "usage-breakdown-fill");
      fill.style.width = Math.max(0, Math.min(100, (item.total / maxTotal) * 100)) + "%";
      track.appendChild(fill);
      row.appendChild(track);
      row.appendChild(el("span", "usage-breakdown-value", formatTokens(item.total)));
      breakdown.appendChild(row);
    });
    if (totals.length) panel.appendChild(breakdown);
    panel.appendChild(el("p", "usage-chart-note", "Source: " + data.sourceNote + " Range: " + rangeDef.label + "." + (customRange ? " Custom ranges use UTC days." : "")));
    view.appendChild(panel);
  }

  function formatCalendarDay(value) {
    const raw = textValue(value);
    if (!/^\d{4}-\d{2}-\d{2}/.test(raw)) return "";
    const date = toDate(raw.slice(0, 10) + "T00:00:00Z");
    if (!date) return "";
    return getFormatter({ month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }, "calendar-day").format(date);
  }

  function dayCount(value) {
    const number = toNumber(value);
    if (number === null) return "";
    const days = Math.max(0, Math.round(number));
    return days + (days === 1 ? " day" : " days");
  }

  function freebuffAccountStat(label, value, meta) {
    const stat = el("div", "freebuff-account-stat");
    stat.appendChild(el("span", "freebuff-account-label", label));
    stat.appendChild(el("strong", "freebuff-account-value", value));
    if (meta) stat.appendChild(el("span", "freebuff-account-meta", meta));
    return stat;
  }

  function buildFreebuffAccountBlock(account) {
    if (!isRecord(account) || !isRecord(account.lifetime)) return null;
    const lifetime = account.lifetime;
    const streak = isRecord(account.streak) ? account.streak : {};
    const recent = isRecord(account.recent) ? account.recent : {};
    const peakDay = isRecord(lifetime.peakDay) ? lifetime.peakDay : null;
    const block = el("div", "freebuff-account");
    const head = el("div", "freebuff-account-head");
    const headCopy = el("div");
    headCopy.appendChild(el("div", "freebuff-account-title", "Freebuff account"));
    headCopy.appendChild(el("div", "freebuff-account-sub", "Desktop, CLI and web \u00b7 included in Total tokens"));
    head.appendChild(headCopy);
    const fetched = toDate(account.fetchedAt);
    head.appendChild(el("span", "freebuff-account-meta", fetched ? "Updated " + formatTime(fetched) : "Live"));
    block.appendChild(head);
    const stats = el("div", "freebuff-account-stats");
    const firstDay = formatCalendarDay(lifetime.firstDate);
    stats.appendChild(freebuffAccountStat("Lifetime tokens", formatTokens(lifetime.totalTokens), firstDay ? "Since " + firstDay : ""));
    stats.appendChild(freebuffAccountStat("Saved", formatCost(lifetime.costUsd), "vs Claude Code API prices"));
    stats.appendChild(freebuffAccountStat("Peak day", peakDay ? formatTokens(peakDay.tokens) : "-", peakDay ? formatCalendarDay(peakDay.date) : ""));
    const currentStreak = dayCount(streak.current);
    const longestStreak = dayCount(streak.longest);
    stats.appendChild(freebuffAccountStat("Current streak", currentStreak || "-", longestStreak ? "Longest " + longestStreak : ""));
    block.appendChild(stats);
    const recentDays = toNumber(recent.days);
    const recentTokens = toNumber(recent.totalTokens);
    const recentMessages = toNumber(recent.messages);
    const recentParts = [];
    if (recentTokens !== null) recentParts.push(formatTokens(recentTokens) + " tokens");
    if (recentMessages !== null) {
      const messages = Math.round(recentMessages);
      recentParts.push(messages.toLocaleString("en-US") + (messages === 1 ? " message" : " messages"));
    }
    if (recentParts.length) {
      const prefix = recentDays !== null ? "Recent " + dayCount(recentDays) : "Recent";
      block.appendChild(el("div", "freebuff-account-foot", prefix + ": " + recentParts.join(" \u00b7 ")));
    }
    return block;
  }

  function buildUsageView(view) {
    const providers = stateProviders();
    const note = el("div", "view-note");
    note.appendChild(el("span", "view-note-rule"));
    const noteCopy = el("div");
    noteCopy.appendChild(el("strong", "", "Local logs + Freebuff account"));
    noteCopy.appendChild(el("p", "", "Usage is read from provider logs on this machine. Freebuff totals include live account usage for Desktop, CLI and web when available."));
    note.appendChild(noteCopy);
    view.appendChild(note);

    if (!providers.length) {
      view.appendChild(createEmptyState("No usage yet", "No provider data came back.", null));
      return;
    }

    buildUsageChartPanel(view);

    const grid = el("div", "usage-grid");
    providers.forEach(function (provider) {
      const meta = providerMeta(provider.id, provider.name);
      const summary = tokenSummary(provider.tokens);
      const freebuffAccount = provider.id === "freebuff" && isRecord(provider.accountUsage) ? provider.accountUsage : null;
      const freebuffCombined = Boolean(freebuffAccount && isRecord(freebuffAccount.lifetime) && (toNumber(freebuffAccount.lifetime.totalTokens) || 0) > 0);
      const sessions = asArray(provider.sessions).slice().sort(function (a, b) {
        return timestampOf(b.updatedAt) - timestampOf(a.updatedAt);
      });
      const card = createPanel({
        title: meta.name,
        className: "usage-card",
        rule: true
      }).panel;
      const titleWrap = card.querySelector(".panel-title-wrap");
      const providerRow = el("div", "usage-provider");
      providerRow.appendChild(providerMark(null, meta.logo, meta.name, meta.shortName));
      providerRow.appendChild(titleWrap.querySelector(".panel-title"));
      titleWrap.insertBefore(providerRow, titleWrap.querySelector(".panel-sub"));

      const summaryRow = el("div", "usage-summary");
      const totalCopy = el("div", "usage-summary-copy");
      totalCopy.appendChild(el("span", "usage-summary-label", "Total tokens"));
      totalCopy.appendChild(el("span", "usage-summary-value", summary.total === null ? "-" : formatTokens(summary.total)));
      if (freebuffCombined) totalCopy.appendChild(el("span", "usage-summary-meta", "Desktop, CLI and web \u00b7 account lifetime"));
      summaryRow.appendChild(totalCopy);
      const cost = toNumber(provider.costUsd);
      if (cost !== null) {
        const costCopy = el("div", "usage-cost");
        costCopy.appendChild(el("span", "usage-summary-label", "Cost"));
        costCopy.appendChild(el("span", "usage-cost-value", formatCost(cost)));
        summaryRow.appendChild(costCopy);
      }
      card.appendChild(summaryRow);
      if (provider.id === "freebuff") {
        const accountBlock = buildFreebuffAccountBlock(provider.accountUsage);
        if (accountBlock) card.appendChild(accountBlock);
      }
      const estimated = asArray(provider.notes).some(function (note) { return /estimated/i.test(textValue(note)); });
      if (estimated) {
        const estimatedRow = el("div", "usage-unlimited");
        estimatedRow.appendChild(el("span", "badge", "Partly estimated"));
        estimatedRow.appendChild(el("span", "usage-unlimited-copy", "Some token counts are estimated from local logs. See the notes below."));
        card.appendChild(estimatedRow);
      }
      const unlimited = Boolean(provider.usage && provider.usage.unlimited) || asArray(provider.limits).some(isUnlimitedLimit);
      if (unlimited) {
        const unlimitedRow = el("div", "usage-unlimited");
        unlimitedRow.appendChild(el("span", "badge is-unlimited", "Unlimited usage"));
        unlimitedRow.appendChild(el("span", "usage-unlimited-copy", meta.name + " has no plan cap. Token counts come from local usage records."));
        card.appendChild(unlimitedRow);
      }
      const theosLimit = asArray(provider.limits).find(function (limit) { return textValue(limit.kind) === "theos"; });
      if (theosLimit) {
        const theosRow = el("div", "usage-theos");
        theosRow.appendChild(el("span", "badge", "Theos " + formatTheosAmount(theosLimit.balance) + " left"));
        const resetAt = toDate(theosLimit.resetsAt || theosLimit.refreshAt);
        if (resetAt) theosRow.appendChild(el("span", "usage-theos-reset", "Resets in " + formatResetCountdown(resetAt)));
        card.appendChild(theosRow);
      }

      const breakdown = el("div", "breakdown");
      [
        ["Input", summary.input], ["Output", summary.output],
        ["Reasoning", summary.reasoning], ["Cache", summary.cache]
      ].forEach(function (cell) {
        const item = el("div", "breakdown-cell");
        item.appendChild(el("span", "breakdown-label", cell[0]));
        if (freebuffCombined && cell[0] === "Cache") {
          const dash = el("span", "breakdown-value", "\u2014");
          dash.title = "Cache read/write split is not reported for lifetime account totals.";
          item.appendChild(dash);
        } else {
          const value = breakdownValue(cell[1]);
          if (cell[0] === "Cache") value.title = "Cache read " + formatTokens(summary.cacheRead) + ", cache write " + formatTokens(summary.cacheWrite);
          if (freebuffCombined && cell[0] === "Input") value.title = "Lifetime input includes cache reads.";
          item.appendChild(value);
        }
        breakdown.appendChild(item);
      });
      card.appendChild(breakdown);
      const estimatedInput = toNumber(provider.estimatedInputTokens) || 0;
      if (estimatedInput > 0 && summary.total !== null) {
        const exactTotal = Math.max(0, summary.total - estimatedInput);
        const split = el("div", "usage-split");
        split.appendChild(el("span", "usage-split-item", "Estimated input " + formatTokens(estimatedInput)));
        split.appendChild(el("span", "usage-split-item", "Exact recorded " + formatTokens(exactTotal)));
        card.appendChild(split);
      }

      const barWrap = el("div", "usage-bar-wrap");
      const parts = {
        input: summary.input, output: summary.output, reasoning: summary.reasoning,
        cache: summary.cache,
        unknown: summary.total !== null && !summary.hasComponents ? summary.total : 0
      };
      barWrap.appendChild(makeTokenBar(parts, meta.name + " token breakdown", false));
      card.appendChild(barWrap);

      const sourceRow = el("div", "usage-source");
      const checked = provider.lastChecked || provider.checkedAt || dataRecord().generatedAt;
      if (toDate(checked)) sourceRow.appendChild(document.createTextNode("Checked " + formatTime(checked, { withDate: false })));
      if (toDate(checked)) card.appendChild(sourceRow);

      appendSourceLines(card, provider, true);

      if (!summary.hasData && !sessions.length) {
        card.appendChild(el("div", "usage-empty", "No usage or sessions in the local logs."));
      }

      if (sessions.length) {
        const sessionsHead = el("div", "sessions-head");
        sessionsHead.appendChild(el("span", "", freebuffCombined ? "Recent local CLI sessions" : "Recent sessions"));
        sessionsHead.appendChild(el("span", "", String(sessions.length)));
        card.appendChild(sessionsHead);
        const list = el("div", "session-list");
        sessions.slice(0, 6).forEach(function (session) {
          const sessionSummary = tokenSummary(session.tokens);
          const sessionTotal = toNumber(session.totalTokens);
          const tokenValue = sessionTotal !== null ? sessionTotal : sessionSummary.total;
          const row = el("div", "session-row");
          const main = el("div", "session-main");
          main.appendChild(el("div", "session-title", textValue(session.title) || "Untitled session"));
          const metaRow = el("div", "session-meta");
          metaRow.appendChild(el("span", "", textValue(session.model)));
          if (textValue(session.effort)) metaRow.appendChild(el("span", "badge is-effort", textValue(session.effort)));
          const updated = toDate(session.updatedAt);
          if (updated) {
            const time = el("time", "", formatRelative(session.updatedAt));
            time.dateTime = updated.toISOString();
            time.title = formatTime(updated, { withDate: true });
            metaRow.appendChild(time);
          }
          main.appendChild(metaRow);
          row.appendChild(main);
          const figure = el("div", "session-figure");
          figure.appendChild(el("span", "session-tokens", tokenValue === null ? "-" : formatTokens(tokenValue)));
          figure.appendChild(el("span", "session-time", "tokens"));
          row.appendChild(figure);
          list.appendChild(row);
        });
        card.appendChild(list);
        if (sessions.length > 6) {
          card.appendChild(el("div", "session-more", (sessions.length - 6) + " older sessions not shown"));
        }
      }
      grid.appendChild(card);
    });
    view.appendChild(grid);
  }

  function chatKey(provider, id) {
    return textValue(provider).toLowerCase() + "::" + textValue(id);
  }

  function chatMessageTime(message) {
    if (message && message.createdAt) return formatTime(message.createdAt, { withDate: false });
    if (message && message.timeLabel) return message.timeLabel;
    return "";
  }

  function renderMessageText(container, value) {
    const source = typeof value === "string" ? value : "";
    if (!source.trim()) return;
    if (window.HarborMarkdown && typeof window.HarborMarkdown.render === "function") {
      window.HarborMarkdown.render(container, source, { copyText: copyText, makeIcon: makeIcon });
      return;
    }
    container.appendChild(el("div", "chat-text-block chat-markdown chat-markdown-plain", source));
  }

  function chatToolStatus(tool) {
    const raw = textValue(tool && tool.status).toLowerCase();
    if (/fail|error|cancel|abort|timeout/.test(raw)) return "error";
    if (/running|active|in_progress|in-progress|pending|queued|starting/.test(raw)) return "running";
    return "completed";
  }

  function chatToolKind(tool) {
    const raw = (textValue(tool && tool.toolName) + " " + textValue(tool && tool.type)).toLowerCase();
    if (/terminal|\bbash\b|\bshell\b|command_execution|run_terminal|powershell|\bcmd\b|\bcommand\b/.test(raw)) return "terminal";
    if (/apply_patch|edit|write|patch|str_replace|create|delete|remove|rename|move|replace|multi_edit/.test(raw)) return "edit";
    if (/file_search|read_files|\bread\b|glob|grep|list_dir|\bls\b/.test(raw)) return "file";
    if (/web_search|websearch|webfetch|web_fetch|fetch|browse/.test(raw)) return "search";
    return "tool";
  }

  function chatToolLabel(tool) {
    const kind = chatToolKind(tool);
    const raw = textValue(tool && tool.toolName) || textValue(tool && tool.type) || "Tool";
    if (kind === "terminal") return "Terminal";
    if (kind === "edit") return "Edit file";
    if (kind === "file") return /search|glob|grep/i.test(raw) && /search/i.test(raw) ? "Search files" : "Read files";
    if (kind === "search") return "Web search";
    return raw;
  }

  function chatToolIcon(tool) {
    const kind = chatToolKind(tool);
    if (kind === "file" || kind === "edit") return "file";
    if (kind === "search") return "search";
    return "terminal";
  }

  function detailStateMap() {
    if (!isRecord(app.chat.detailState)) app.chat.detailState = {};
    return app.chat.detailState;
  }

  function wireDetail(details, key, defaultOpen) {
    if (!details) return details;
    const state = detailStateMap();
    const hasStored = Boolean(key) && Object.prototype.hasOwnProperty.call(state, key);
    details.open = hasStored ? Boolean(state[key]) : Boolean(defaultOpen);
    if (key) {
      details.dataset.expandKey = key;
      details.addEventListener("toggle", function () {
        const current = detailStateMap();
        current[key] = details.open;
        scheduleChatJumpUpdate();
      });
    }
    return details;
  }

  function renderChatTools(container, tools, options) {
    if (!Array.isArray(tools) || !tools.length) return;
    const valid = tools.filter(isRecord);
    if (!valid.length) return;
    const opts = isRecord(options) ? options : {};
    const baseKey = textValue(opts.key) || "message";
    const live = Boolean(opts.live);
    const wrap = el("div", "chat-tools");
    const hasRunning = valid.some(function (tool) { return chatToolStatus(tool) === "running"; });
    let host = wrap;
    if (valid.length > 4) {
      const group = el("details", "chat-tools-group");
      wireDetail(group, baseKey + "|tools-group", live || hasRunning);
      const summary = el("summary", "chat-tools-summary");
      summary.appendChild(makeIcon("terminal"));
      summary.appendChild(el("span", "", "Tool calls (" + valid.length + ")"));
      group.appendChild(summary);
      host = el("div", "chat-tools-list");
      group.appendChild(host);
      wrap.appendChild(group);
    }
    valid.forEach(function (tool, index) {
      const status = chatToolStatus(tool);
      const running = status === "running";
      const label = chatToolLabel(tool);
      const kind = chatToolKind(tool);
      const details = el("details", "chat-tool" + (running ? " is-live" : ""));
      details.title = textValue(tool.toolName) || label;
      wireDetail(details, baseKey + "|tool|" + index + "|" + label, running);
      const summary = el("summary", "chat-tool-summary");
      summary.appendChild(makeIcon(chatToolIcon(tool)));
      summary.appendChild(el("span", "chat-tool-name", label));
      if (status === "error") summary.appendChild(el("span", "chat-tool-status is-error", "Failed"));
      else if (running) {
        const liveTag = el("span", "chat-tool-status is-live");
        liveTag.appendChild(el("span", "status-dot is-live"));
        liveTag.appendChild(document.createTextNode("Running"));
        summary.appendChild(liveTag);
      }
      if (textValue(tool.inputPreview)) summary.appendChild(el("span", "chat-tool-input", textValue(tool.inputPreview)));
      details.appendChild(summary);
      const inputText = textValue(tool.inputPreview);
      const outputText = textValue(tool.outputPreview);
      if (inputText) {
        details.appendChild(el("div", "chat-tool-section-label", kind === "terminal" ? "Command" : "Input"));
        details.appendChild(el("pre", "chat-tool-command", inputText));
      }
      if (outputText) {
        details.appendChild(el("div", "chat-tool-section-label", kind === "terminal" ? "Output" : "Result"));
        details.appendChild(el("pre", "chat-tool-output", outputText));
      } else if (running) {
        details.appendChild(el("div", "chat-tool-section-label", "Output"));
        details.appendChild(el("pre", "chat-tool-output is-pending", "Running\u2026"));
      } else if (!inputText) {
        details.appendChild(el("pre", "chat-tool-output is-pending", "No details recorded."));
      }
      const exitCode = toNumber(tool.exitCode);
      if (exitCode !== null) details.appendChild(el("div", "chat-tool-exit" + (exitCode !== 0 ? " is-error" : ""), "Exit code " + exitCode));
      host.appendChild(details);
    });
    container.appendChild(wrap);
  }

  function chatLineDiff(oldStr, newStr) {
    const before = String(oldStr || "").replace(/\r\n/g, "\n").split("\n");
    const after = String(newStr || "").replace(/\r\n/g, "\n").split("\n");
    if (!oldStr && !newStr) return [];
    let out = [];
    if (before.length * after.length > 40000) {
      before.forEach(function (line) { out.push({ t: "-", line: line }); });
      after.forEach(function (line) { out.push({ t: "+", line: line }); });
    } else {
      const rows = before.length;
      const cols = after.length;
      const dp = Array.from({ length: rows + 1 }, function () { return new Uint16Array(cols + 1); });
      for (let i = rows - 1; i >= 0; i -= 1) {
        for (let j = cols - 1; j >= 0; j -= 1) {
          dp[i][j] = before[i] === after[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
        }
      }
      let i = 0;
      let j = 0;
      while (i < rows && j < cols) {
        if (before[i] === after[j]) { out.push({ t: " ", line: before[i] }); i += 1; j += 1; }
        else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ t: "-", line: before[i] }); i += 1; }
        else { out.push({ t: "+", line: after[j] }); j += 1; }
      }
      while (i < rows) { out.push({ t: "-", line: before[i] }); i += 1; }
      while (j < cols) { out.push({ t: "+", line: after[j] }); j += 1; }
    }
    if (out.length > 220) {
      const firstChange = out.findIndex(function (entry) { return entry.t !== " "; });
      const start = Math.max(0, (firstChange < 0 ? 0 : firstChange) - 3);
      const clipped = [{ t: " ", line: "\u2026 " + out.length + " lines total" }].concat(out.slice(start, start + 216));
      if (start + 216 < out.length) clipped.push({ t: " ", line: "\u2026" });
      out = clipped;
    }
    return out;
  }

  function normalizeMessageChanges(message) {
    const changes = Array.isArray(message && message.changes) ? message.changes.filter(isRecord) : [];
    if (changes.length) return changes;
    const files = Array.isArray(message && message.changedFiles) ? message.changedFiles : [];
    return files.filter(function (file) { return typeof file === "string" && file.trim(); }).map(function (file) { return { fileName: file }; });
  }

  function renderChatMessageChanges(container, message, baseKey) {
    const changes = normalizeMessageChanges(message);
    if (!changes.length) return;
    const details = el("details", "chat-changes-inline");
    wireDetail(details, baseKey + "|changes", false);
    const summary = el("summary", "chat-changes-summary");
    summary.appendChild(makeIcon("file"));
    summary.appendChild(el("span", "", "Code changes (" + changes.length + ")"));
    details.appendChild(summary);
    const list = el("div", "chat-change-list");
    changes.slice(0, 40).forEach(function (change, index) {
      const fileName = textValue(change.fileName) || textValue(change.path) || "Changed file";
      const oldStr = typeof change.oldStr === "string" ? change.oldStr : "";
      const newStr = typeof change.newStr === "string" ? change.newStr : "";
      if (!oldStr && !newStr) {
        const row = el("div", "chat-change-file-row");
        row.appendChild(makeIcon("file"));
        row.appendChild(el("span", "chat-change-file-name", fileName));
        list.appendChild(row);
        return;
      }
      const fileDetails = el("details", "chat-change-file");
      const fileSummary = el("summary", "chat-change-file-summary");
      fileSummary.appendChild(makeIcon("file"));
      fileSummary.appendChild(el("span", "chat-change-file-name", fileName));
      fileDetails.appendChild(fileSummary);
      const diff = el("div", "chat-change-diff");
      let diffFilled = false;
      function fillDiff() {
        if (diffFilled) return;
        diffFilled = true;
        chatLineDiff(oldStr, newStr).forEach(function (entry) {
          const line = el("span", "chat-diff-line" + (entry.t === "+" ? " is-add" : entry.t === "-" ? " is-del" : " is-same"));
          line.textContent = entry.t + " " + entry.line;
          diff.appendChild(line);
        });
      }
      fileDetails.appendChild(diff);
      fileDetails.addEventListener("toggle", function () {
        if (fileDetails.open) fillDiff();
      });
      wireDetail(fileDetails, baseKey + "|change|" + index + "|" + fileName, false);
      if (fileDetails.open) fillDiff();
      list.appendChild(fileDetails);
    });
    details.appendChild(list);
    container.appendChild(details);
  }

  function errorTitleMessage(error, fallbackTitle) {
    if (typeof error === "string") return textValue(error) ? { title: fallbackTitle || "Error", message: textValue(error) } : null;
    if (!isRecord(error)) return null;
    let title = textValue(error.title) || fallbackTitle || "Error";
    let message = textValue(error.message) || textValue(error.error) || "";
    if (!message) { message = title; title = fallbackTitle || "Error"; }
    return { title: title, message: message };
  }

  function renderChatErrorBubble(container, error, fallbackTitle) {
    const info = errorTitleMessage(error, fallbackTitle);
    if (!info) return null;
    const bubble = el("div", "chat-error-bubble");
    attr(bubble, "role", "alert");
    const head = el("div", "chat-error-head");
    head.appendChild(makeIcon("alert"));
    head.appendChild(el("span", "chat-error-title", info.title));
    bubble.appendChild(head);
    bubble.appendChild(el("p", "chat-error-message", info.message));
    container.appendChild(bubble);
    return bubble;
  }

  function chatLiveActivityInfo(conversation) {
    const messages = Array.isArray(conversation.messages) ? conversation.messages : [];
    let lastAi = null;
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index];
      if (message && textValue(message.role).toLowerCase() !== "user") { lastAi = message; break; }
    }
    const tools = lastAi && Array.isArray(lastAi.tools) ? lastAi.tools.filter(isRecord) : [];
    const runningTools = tools.filter(function (tool) { return chatToolStatus(tool) === "running"; });
    const items = Array.isArray(conversation.activityItems) ? conversation.activityItems.filter(isRecord) : [];
    const activity = isRecord(conversation.activity) ? conversation.activity : (items[0] || null);
    return { lastAi, runningTools, activity, items };
  }

  function chatTypingLabel(conversation, info) {
    const live = info || chatLiveActivityInfo(conversation);
    if (live.runningTools.length) return "Running " + chatToolLabel(live.runningTools[0]) + "\u2026";
    if (live.lastAi && (live.lastAi.thinkingLive || (!textValue(live.lastAi.text) && textValue(live.lastAi.thinking)))) return "Thinking\u2026";
    if (live.lastAi && textValue(live.lastAi.text) && live.lastAi.streaming) return "Responding\u2026";
    if (live.activity && textValue(live.activity.title)) return "Working: " + textValue(live.activity.title);
    return "Thinking\u2026";
  }

  function appendChatTypingTool(body, tool) {
    const status = chatToolStatus(tool);
    const kind = chatToolKind(tool);
    const section = el("div", "chat-typing-section");
    const head = el("div", "chat-typing-section-head");
    head.appendChild(makeIcon(chatToolIcon(tool)));
    head.appendChild(el("span", "", chatToolLabel(tool)));
    if (status === "running") head.appendChild(el("span", "chat-typing-meta", "running"));
    else if (status === "error") head.appendChild(el("span", "chat-typing-meta is-error", "failed"));
    section.appendChild(head);
    const input = textValue(tool.inputPreview);
    const output = textValue(tool.outputPreview);
    if (input) {
      section.appendChild(el("div", "chat-typing-section-label", kind === "terminal" ? "Command" : "Input"));
      section.appendChild(el("pre", "chat-typing-pre", input));
    }
    if (output) {
      section.appendChild(el("div", "chat-typing-section-label", kind === "terminal" ? "Output" : "Result"));
      section.appendChild(el("pre", "chat-typing-pre is-output", output));
    } else if (status === "running") {
      section.appendChild(el("div", "chat-typing-section-label", kind === "terminal" ? "Output" : "Result"));
      section.appendChild(el("pre", "chat-typing-pre is-pending", "Waiting for output\u2026"));
    }
    const exitCode = toNumber(tool.exitCode);
    if (exitCode !== null) section.appendChild(el("div", "chat-typing-meta" + (exitCode !== 0 ? " is-error" : ""), "Exit code " + exitCode));
    body.appendChild(section);
  }

  function chatTypingDetailsBody(conversation, live) {
    const wrap = el("div", "chat-typing-details");
    if (live.runningTools.length) {
      live.runningTools.slice(0, 4).forEach(function (tool) { appendChatTypingTool(wrap, tool); });
      return wrap;
    }
    const activity = live.activity;
    if (activity) {
      const title = textValue(activity.title) || textValue(activity.type).replace(/_/g, " ") || "Activity";
      const detail = textValue(activity.detail) || textValue(activity.fileName);
      let output = textValue(activity.output) || textValue(activity.outputPreview);
      if (!output && live.items.length) {
        const match = live.items.find(function (item) { return textValue(item.title) === title; }) || live.items[0];
        if (match) output = textValue(match.output) || textValue(match.outputPreview);
      }
      const kind = chatToolKind({ toolName: title, type: activity.type });
      const section = el("div", "chat-typing-section");
      const head = el("div", "chat-typing-section-head");
      head.appendChild(makeIcon(/file|change/i.test(textValue(activity.type) + " " + title) ? "file" : "terminal"));
      head.appendChild(el("span", "", title));
      if (textValue(activity.status)) head.appendChild(el("span", "chat-typing-meta", textValue(activity.status).replace(/[_-]+/g, " ")));
      section.appendChild(head);
      if (detail) {
        section.appendChild(el("div", "chat-typing-section-label", kind === "terminal" ? "Command" : "Details"));
        section.appendChild(el("pre", "chat-typing-pre", detail));
      }
      if (output) {
        section.appendChild(el("div", "chat-typing-section-label", "Output"));
        section.appendChild(el("pre", "chat-typing-pre is-output", output));
      } else if (detail) {
        section.appendChild(el("div", "chat-typing-section-label", "Output"));
        section.appendChild(el("pre", "chat-typing-pre is-pending", "Waiting for output\u2026"));
      }
      if (activity.at) section.appendChild(el("div", "chat-typing-meta", "Updated " + formatRelative(activity.at)));
      if (!detail && !output) section.appendChild(el("p", "chat-typing-empty", "No command details recorded yet."));
      wrap.appendChild(section);
      return wrap;
    }
    if (live.lastAi && live.lastAi.thinkingLive) wrap.appendChild(el("p", "chat-typing-empty", "The model is thinking."));
    else wrap.appendChild(el("p", "chat-typing-empty", "Waiting for details\u2026"));
    return wrap;
  }

  function chatMessageLiveLabel(message) {
    const tools = Array.isArray(message && message.tools) ? message.tools.filter(isRecord) : [];
    const runningTool = tools.find(function (tool) { return chatToolStatus(tool) === "running"; });
    if (message.thinkingLive) return "Thinking";
    if (runningTool) return chatToolLabel(runningTool) + " running";
    if (textValue(message.text)) return "Responding";
    return "Working";
  }

  const CHAT_SCROLL_SELECTOR = ".chat-thinking-text, .chat-tool-command, .chat-tool-output, .chat-change-diff, .chat-typing-pre, .chat-code";

  function chatScrollKeys(container) {
    const keys = new Map();
    const counts = new Map();
    const nodes = container.querySelectorAll(CHAT_SCROLL_SELECTOR);
    for (let index = 0; index < nodes.length; index += 1) {
      const node = nodes[index];
      const details = node.closest ? node.closest("details[data-expand-key]") : null;
      const article = details ? null : (node.closest ? node.closest("[data-message-index]") : null);
      const base = details
        ? details.dataset.expandKey || ""
        : article ? "msg:" + (article.getAttribute("data-message-index") || "") : "root";
      const className = String(node.className || "").trim().split(/\s+/)[0] || "";
      const group = base + "|" + node.tagName + "|" + className;
      const count = counts.get(group) || 0;
      keys.set(node, group + "|" + count);
      counts.set(group, count + 1);
    }
    return keys;
  }

  function chatAtScrollEnd(node, slack) {
    if (node.scrollHeight <= node.clientHeight + 1) return true;
    return node.scrollHeight - node.scrollTop - node.clientHeight <= slack;
  }

  function captureChatScroll(container) {
    const inner = new Map();
    chatScrollKeys(container).forEach(function (key, node) {
      inner.set(key, {
        top: node.scrollTop,
        left: node.scrollLeft,
        atBottom: node.scrollHeight > node.clientHeight + 1 && chatAtScrollEnd(node, 8)
      });
    });
    return {
      top: container.scrollTop,
      atBottom: app.chat.followBottom !== false && chatAtScrollEnd(container, 24),
      inner: inner
    };
  }

  function restoreChatScroll(container, saved) {
    if (!saved) return;
    if (saved.atBottom) container.scrollTop = container.scrollHeight;
    else container.scrollTop = Math.min(saved.top, Math.max(0, container.scrollHeight - container.clientHeight));
    app.chat.lastScrollTop = container.scrollTop;
    chatScrollKeys(container).forEach(function (key, node) {
      const item = saved.inner.get(key);
      if (!item) return;
      if (item.atBottom) node.scrollTop = node.scrollHeight;
      else node.scrollTop = item.top;
      if (item.left) node.scrollLeft = item.left;
    });
  }

  function chatRenderSignature(conversation, messages) {
    return JSON.stringify({
      messages: messages.map(function (message) {
        if (!isRecord(message)) return message;
        return {
          id: message.id || "",
          role: message.role || "",
          model: message.model || "",
          modelName: message.modelName || "",
          effort: message.effort || "",
          createdAt: message.createdAt || "",
          timeLabel: message.timeLabel || "",
          streaming: Boolean(message.streaming),
          thinkingLive: Boolean(message.thinkingLive),
          text: message.text || "",
          error: message.error || null,
          tools: Array.isArray(message.tools) ? message.tools : [],
          changes: Array.isArray(message.changes) ? message.changes : [],
          changedFiles: Array.isArray(message.changedFiles) ? message.changedFiles : [],
          attachments: Array.isArray(message.attachments) ? message.attachments : []
        };
      }),
      provider: conversation.provider || "",
      model: conversation.model || "",
      modelName: conversation.modelName || "",
      error: conversation.error || null,
      localError: conversation.localError || null,
      running: Boolean(conversation.running),
      activity: isRecord(conversation.activity) ? conversation.activity : null,
      activityItems: Array.isArray(conversation.activityItems) ? conversation.activityItems : []
    });
  }

  function updateLiveThinking(container, messages, signature) {
    if (!messages.length || !container.dataset.chatSignature) return false;
    if (signature !== container.dataset.chatSignature) return false;
    for (let index = 0; index < messages.length; index += 1) {
      const message = messages[index];
      if (!isRecord(message)) continue;
      const article = container.querySelector(".chat-msg[data-message-index=\"" + index + "\"]");
      if (!article) return false;
      const hasThinking = Boolean(textValue(message.thinking) || message.thinkingLive);
      if (hasThinking !== Boolean(article.querySelector(".chat-thinking-text"))) return false;
    }
    const savedScroll = captureChatScroll(container);
    let changed = false;
    for (let index = 0; index < messages.length; index += 1) {
      const message = messages[index];
      if (!isRecord(message) || !(textValue(message.thinking) || message.thinkingLive)) continue;
      const article = container.querySelector(".chat-msg[data-message-index=\"" + index + "\"]");
      const pre = article && article.querySelector(".chat-thinking-text");
      if (!pre) continue;
      const nextText = textValue(message.thinking) || "Waiting for thinking\u2026";
      if (pre.textContent !== nextText) {
        pre.textContent = nextText;
        changed = true;
      }
    }
    if (changed) restoreChatScroll(container, savedScroll);
    return true;
  }

  function renderChatMessages(container, conversation) {
    const messages = Array.isArray(conversation.messages) ? conversation.messages : [];
    const signature = chatRenderSignature(conversation, messages);
    if (updateLiveThinking(container, messages, signature)) return;
    const savedScroll = captureChatScroll(container);
    container.replaceChildren();
    container.dataset.chatSignature = signature;
    if (!messages.length) {
      container.appendChild(createEmptyState("No messages yet", conversation.running ? "Harbor is thinking. Messages will appear here as it works." : "This conversation has no saved messages.", null));
      return;
    }
    const shownErrors = new Set();
    messages.forEach(function (message, messageIndex) {
      if (!isRecord(message)) return;
      const role = textValue(message.role).toLowerCase() === "user" ? "user" : "assistant";
      const baseKey = role + ":" + (textValue(message.id) || String(messageIndex));
      const item = el("article", "chat-msg is-" + role);
      attr(item, "data-message-index", String(messageIndex));
      const head = el("div", "chat-msg-head");
      if (role === "user") {
        head.appendChild(el("span", "chat-msg-role", "You"));
      } else {
        const modelId = textValue(message.model) || textValue(conversation.model);
        const modelName = textValue(message.modelName)
          || (textValue(message.model) ? chatModelName(conversation.provider, modelId) : textValue(conversation.modelName))
          || chatModelName(conversation.provider, modelId)
          || modelId || "Assistant";
        const roleWrap = el("span", "chat-msg-role chat-msg-model");
        roleWrap.appendChild(modelMark(conversation.provider, modelId));
        roleWrap.appendChild(el("span", "chat-msg-model-name", modelName));
        if (textValue(message.effort)) roleWrap.title = modelName + " \u00b7 " + textValue(message.effort) + " effort";
        head.appendChild(roleWrap);
      }
      const timeLabel = chatMessageTime(message);
      if (timeLabel) head.appendChild(el("span", "chat-msg-time", timeLabel));
      if (message.streaming || message.thinkingLive) {
        const live = el("span", "chat-msg-streaming");
        live.appendChild(el("span", "status-dot is-live"));
        live.appendChild(document.createTextNode(chatMessageLiveLabel(message)));
        head.appendChild(live);
      }
      item.appendChild(head);
      const body = el("div", "chat-msg-body");
      if (textValue(message.thinking) || message.thinkingLive) {
        const details = el("details", "chat-thinking" + (message.thinkingLive ? " is-live" : ""));
        wireDetail(details, baseKey + "|thinking", Boolean(message.thinkingLive));
        const summary = el("summary", "chat-thinking-summary");
        if (message.thinkingLive) summary.appendChild(el("span", "status-dot is-live"));
        summary.appendChild(el("span", "", message.thinkingLive ? "Thinking\u2026" : "Thinking"));
        details.appendChild(summary);
        details.appendChild(el("pre", "chat-thinking-text", textValue(message.thinking) || "Waiting for thinking\u2026"));
        body.appendChild(details);
      }
      if (message.error) {
        const info = errorTitleMessage(message.error, "Message error");
        if (info) shownErrors.add(info.message);
        renderChatErrorBubble(body, message.error, "Message error");
      }
      renderChatTools(body, message.tools, { key: baseKey, live: Boolean(message.streaming) });
      renderChatMessageChanges(body, message, baseKey);
      const parsedFork = parseForkNote(message.text);
      const parsedNote = parseAttachmentNote(parsedFork.text);
      const visibleText = textValue(parsedNote.text);
      if (parsedFork.fork) {
        const chip = el("div", "chat-fork-chip");
        chip.appendChild(makeIcon("tree"));
        chip.appendChild(el("span", "chat-fork-chip-title", "Forked from " + (parsedFork.fork.title || "another chat")));
        body.appendChild(chip);
      }
      if (visibleText) renderMessageText(body, visibleText);
      const messageFiles = Array.isArray(message.attachments) && message.attachments.length ? message.attachments : parsedNote.attachments;
      if (Array.isArray(messageFiles) && messageFiles.length) {
        const fileList = el("div", "chat-msg-attachments");
        messageFiles.forEach(function (file) {
          if (!isRecord(file)) return;
          const chip = el("span", "chat-msg-attachment");
          chip.appendChild(makeIcon("file"));
          chip.appendChild(el("span", "chat-msg-attachment-name", textValue(file.name) || "file"));
          const sizeText = attachmentSizeLabel(file.size);
          if (sizeText) chip.appendChild(el("span", "chat-msg-attachment-size", sizeText));
          fileList.appendChild(chip);
        });
        if (fileList.childNodes.length) body.appendChild(fileList);
      }
      if (!body.childNodes.length) body.appendChild(el("p", "chat-msg-empty", message.streaming ? "Working\u2026" : (textValue(message.thinking) ? "Reasoning only \u2014 expand Thinking to read." : "(empty message)")));
      item.appendChild(body);
      container.appendChild(item);
    });
    const topError = conversation.error || conversation.localError || null;
    if (topError) {
      const info = errorTitleMessage(topError, conversation.error ? "Provider error" : "Could not send");
      if (!info || !shownErrors.has(info.message)) {
        const errorWrap = el("div", "chat-error-wrap");
        renderChatErrorBubble(errorWrap, topError, conversation.error ? "Provider error" : "Could not send");
        container.appendChild(errorWrap);
      }
    }
    if (conversation.running) {
      const live = chatLiveActivityInfo(conversation);
      const typing = el("details", "chat-typing is-live");
      wireDetail(typing, "live|typing", false);
      const summary = el("summary", "chat-typing-summary");
      for (let dotIndex = 0; dotIndex < 3; dotIndex += 1) {
        const dot = el("span", "chat-typing-dot");
        attr(dot, "aria-hidden", "true");
        summary.appendChild(dot);
      }
      summary.appendChild(el("span", "chat-typing-label", chatTypingLabel(conversation, live)));
      typing.appendChild(summary);
      typing.appendChild(chatTypingDetailsBody(conversation, live));
      typing.addEventListener("toggle", function () {
        const host = typing.parentNode;
        if (!typing.open || !host || app.chat.followBottom === false) return;
        host.scrollTop = host.scrollHeight;
        app.chat.lastScrollTop = host.scrollTop;
      });
      container.appendChild(typing);
    }
    restoreChatScroll(container, savedScroll);
  }

  function renderChatActivity(container, conversation) {
    container.replaceChildren();
    const items = Array.isArray(conversation.activityItems) ? conversation.activityItems : [];
    if (!items.length) {
      container.appendChild(el("p", "chat-panel-empty", "No tool activity yet."));
      return;
    }
    items.slice(0, 14).forEach(function (item) {
      if (!isRecord(item)) return;
      const row = el("div", "chat-activity-row");
      const icon = el("span", "chat-activity-icon");
      icon.appendChild(makeIcon(/file|change/i.test(textValue(item.type)) ? "file" : "terminal"));
      row.appendChild(icon);
      const copy = el("div", "chat-activity-copy");
      const title = el("div", "chat-activity-title");
      title.appendChild(el("span", "", textValue(item.title) || textValue(item.type).replace(/_/g, " ") || "Activity"));
      if (textValue(item.status)) title.appendChild(el("span", "chat-activity-status", textValue(item.status)));
      copy.appendChild(title);
      const detail = textValue(item.detail) || textValue(item.fileName);
      if (detail) copy.appendChild(el("div", "chat-activity-detail", detail));
      if (item.at) copy.appendChild(el("div", "chat-activity-time", formatRelative(item.at)));
      row.appendChild(copy);
      container.appendChild(row);
    });
  }

  function renderChatChanges(container, conversation) {
    const files = Array.isArray(conversation.changedFiles) ? conversation.changedFiles.filter(function (file) { return typeof file === "string" && file.trim(); }) : [];
    renderChangedFiles(container, files);
  }

  function chatProviderLabel(providerId) {
    const meta = providerMeta(providerId, providerId);
    return meta.name || (providerId === "opencode" ? "OpenCode" : providerId === "deepai" ? "DeepAI" : providerId);
  }

  function chatModelContextWindow(conversation) {
    if (!conversation) return null;
    const provider = textValue(conversation.provider);
    const modelId = textValue(conversation.model);
    const option = modelOption(provider, modelId);
    if (option && toNumber(option.contextWindow) !== null) return toNumber(option.contextWindow);
    const fromMerged = mergedModels().find(function (model) {
      return model.provider === provider && (model.id === modelId || (provider === "opencode" && model.id === "opencode/" + modelId));
    });
    return fromMerged ? toNumber(fromMerged.contextWindow) : null;
  }

  function sessionMetric(label, value, hint) {
    const row = el("div", "session-metric");
    const head = el("div", "session-metric-head");
    head.appendChild(el("span", "session-metric-label", label));
    head.appendChild(el("span", "session-metric-value", value));
    row.appendChild(head);
    if (hint) row.appendChild(el("div", "session-metric-hint", hint));
    return row;
  }

  function sessionMeter(percent) {
    const value = toNumber(percent);
    if (value === null) return null;
    const track = el("div", "session-meter");
    attr(track, "role", "meter");
    attr(track, "aria-valuemin", "0");
    attr(track, "aria-valuemax", "100");
    attr(track, "aria-valuenow", String(clamp(value, 0, 100)));
    const fill = el("span", "session-meter-fill");
    fill.style.width = clamp(value, 0, 100) + "%";
    track.appendChild(fill);
    return track;
  }

  function sessionBlock(title, subtitle) {
    const block = el("section", "session-block");
    const head = el("div", "session-block-head");
    head.appendChild(el("h4", "session-block-title", title));
    if (subtitle) head.appendChild(el("span", "session-block-sub", subtitle));
    block.appendChild(head);
    return block;
  }

  function renderChatUsageLimits(conversation) {
    const block = sessionBlock("Usage limits");
    const provider = stateProviders().find(function (row) { return row && row.id === conversation.provider; }) || null;
    const limits = provider && Array.isArray(provider.limits) ? provider.limits : [];
    if (!limits.length) {
      block.appendChild(el("p", "session-empty", "No usage limits reported for this model."));
      if (provider && provider.tokens && toNumber(provider.tokens.total)) {
        block.appendChild(el("p", "session-note", "Provider total so far: " + formatTokens(provider.tokens.total) + " tokens."));
      }
      return block;
    }
    limits.slice(0, 4).forEach(function (limit) {
      if (!isRecord(limit)) return;
      const item = el("div", "session-limit");
      const row = el("div", "session-metric-head");
      row.appendChild(el("span", "session-metric-label", textValue(limit.label) || sentenceCase(textValue(limit.kind) || "limit")));
      let valueText = "";
      let percent = null;
      let hint = "";
      const kind = textValue(limit.kind);
      if (kind === "theos") {
        valueText = formatTheosAmount(limit.balance) + " Theos left";
        percent = toNumber(limit.remainingPercent);
        hint = [percent === null ? "" : formatPercent(percent) + " left", limit.dailyAllowance !== undefined ? "Daily allowance " + formatTheosAmount(limit.dailyAllowance) : "", limit.resetsAt ? "Resets in " + formatResetCountdown(limit.resetsAt) : ""].filter(Boolean).join(" · ");
      } else if (isUnlimitedLimit(limit)) {
        valueText = "Unlimited";
        hint = textValue(limit.note) || textValue(limit.source) || "No plan cap reported.";
      } else {
        percent = toNumber(limit.usedPercent);
        valueText = percent === null ? "-" : formatPercent(percent) + " used";
        hint = [limit.windowMinutes ? formatWindow(limit.windowMinutes) + " window" : "", limit.resetsAt ? "Resets in " + formatResetCountdown(limit.resetsAt) : ""].filter(Boolean).join(" · ");
      }
      row.appendChild(el("span", "session-metric-value", valueText));
      item.appendChild(row);
      const meter = sessionMeter(percent === null ? null : (kind === "theos" ? percent : percent));
      if (meter) item.appendChild(meter);
      if (hint) item.appendChild(el("div", "session-metric-hint", hint));
      block.appendChild(item);
    });
    return block;
  }

  function renderChatSession(container, conversation) {
    if (!container) return;
    container.replaceChildren();
    const info = isRecord(conversation.sessionInfo) ? conversation.sessionInfo : {};
    container.appendChild(renderChatUsageLimits(conversation));

    const limitsBlock = sessionBlock("Session limits");
    const messageCount = toNumber(info.messages);
    const messageLimit = toNumber(info.messageLimit);
    limitsBlock.appendChild(sessionMetric("Messages", messageCount === null ? "-" : String(messageCount) + (messageLimit ? " / " + messageLimit + " loaded" : ""), messageLimit ? "Older messages stay on disk." : ""));
    if (messageCount !== null && messageLimit) {
      const pctMessages = messageLimit > 0 ? (messageCount / messageLimit) * 100 : 0;
      const msgMeter = sessionMeter(pctMessages);
      if (msgMeter) limitsBlock.appendChild(msgMeter);
    }
    const contextWindow = chatModelContextWindow(conversation);
    const tokenInfo = isRecord(info.tokens) ? info.tokens : null;
    const tokensTotal = tokenInfo ? toNumber(tokenInfo.total) : null;
    limitsBlock.appendChild(sessionMetric("Context window", contextWindow ? formatContext(contextWindow) + " tokens" : "Not reported", contextWindow ? "Model context limit." : "This provider does not publish a context size."));
    if (tokenInfo && tokensTotal !== null) {
      const tokenParts = [];
      if (tokenInfo.input) tokenParts.push(formatTokens(tokenInfo.input) + " in");
      if (tokenInfo.output) tokenParts.push(formatTokens(tokenInfo.output) + " out");
      if (tokenInfo.cacheRead) tokenParts.push(formatTokens(tokenInfo.cacheRead) + " cache");
      limitsBlock.appendChild(sessionMetric("Tokens used", formatTokens(tokensTotal), tokenParts.join(" · ") || "Reported by provider."));
      if (contextWindow) {
        const tokenMeter = sessionMeter((tokensTotal / contextWindow) * 100);
        if (tokenMeter) limitsBlock.appendChild(tokenMeter);
      }
    } else {
      limitsBlock.appendChild(sessionMetric("Tokens used", "Not reported", "DeepAI and Freebuff chats do not expose per-chat token totals here."));
    }
    const turns = toNumber(info.turns);
    const runs = toNumber(info.runs);
    if (turns !== null || runs !== null) {
      limitsBlock.appendChild(sessionMetric("Turns", turns === null ? "-" : String(turns), runs !== null ? runs + " run" + (runs === 1 ? "" : "s") + " recorded." : ""));
    }
    if (info.turnLimitReached) {
      const warning = el("div", "session-warning");
      warning.appendChild(makeIcon("alert"));
      warning.appendChild(el("span", "", "Turn limit reached. Send “continue” to keep going."));
      limitsBlock.appendChild(warning);
    }
    container.appendChild(limitsBlock);

    const compactionBlock = sessionBlock("Compaction", (toNumber(info.compactionCount) || (Array.isArray(info.compaction) ? info.compaction.length : 0)) + " event" + ((toNumber(info.compactionCount) || (Array.isArray(info.compaction) ? info.compaction.length : 0)) === 1 ? "" : "s"));
    const compactions = Array.isArray(info.compaction) ? info.compaction : [];
    if (compactions.length) {
      compactions.slice(0, 3).forEach(function (event) {
        if (!isRecord(event)) return;
        const label = textValue(event.strategy).replace(/_/g, " ") || "context handoff";
        const at = event.at ? formatRelative(event.at) : "";
        compactionBlock.appendChild(el("div", "session-event", label + (event.status ? " · " + textValue(event.status) : "") + (at ? " · " + at : "")));
      });
    } else {
      compactionBlock.appendChild(el("p", "session-empty", "No compaction yet. Older context is summarized when the session fills up."));
    }
    if (toNumber(info.checkpoints)) compactionBlock.appendChild(el("p", "session-note", String(info.checkpoints) + " checkpoint" + (Number(info.checkpoints) === 1 ? "" : "s") + " saved for this session."));
    container.appendChild(compactionBlock);

    const commandsBlock = sessionBlock("Commands", String(toNumber(info.commandCount) || 0));
    const commands = Array.isArray(info.commands) ? info.commands : [];
    if (commands.length) {
      const list = el("div", "session-chip-list");
      commands.slice(0, 8).forEach(function (command) {
        if (!isRecord(command)) return;
        const chip = el("code", "session-chip");
        chip.textContent = textValue(command.value) + (toNumber(command.count) > 1 ? " ×" + command.count : "");
        chip.title = textValue(command.value);
        list.appendChild(chip);
      });
      commandsBlock.appendChild(list);
    } else {
      commandsBlock.appendChild(el("p", "session-empty", "No shell commands in this session."));
    }
    container.appendChild(commandsBlock);

    const skillsBlock = sessionBlock("Skills", String(toNumber(info.skillCount) || 0));
    const skills = Array.isArray(info.skills) ? info.skills : [];
    if (skills.length) {
      const list = el("div", "session-chip-list");
      skills.slice(0, 8).forEach(function (skill) {
        if (!isRecord(skill)) return;
        const chip = el("code", "session-chip is-skill");
        chip.textContent = textValue(skill.value) + (toNumber(skill.count) > 1 ? " ×" + skill.count : "");
        list.appendChild(chip);
      });
      skillsBlock.appendChild(list);
    } else {
      skillsBlock.appendChild(el("p", "session-empty", "No skill calls in this session."));
    }
    const toolCount = Array.isArray(info.tools) ? info.tools.length : 0;
    if (toolCount) skillsBlock.appendChild(el("p", "session-note", "Tools used: " + info.tools.slice(0, 8).map(function (tool) { return textValue(tool.value); }).filter(Boolean).join(", ") + (toolCount > 8 ? "…" : "")));
    container.appendChild(skillsBlock);
  }

  function isChatProvider(providerId) {
    const id = textValue(providerId).toLowerCase();
    return isBuiltinChatProvider(id) || Boolean(customChatProviderInfo(id));
  }

  function builtinChatProviderReady(providerId) {
    const id = textValue(providerId).toLowerCase();
    if (!isBuiltinChatProvider(id)) return true;
    if (!isRecord(app.data)) return true;
    const connection = stateConnections().find(function (entry) {
      return textValue(entry && (entry.id || entry.provider)) === id;
    });
    if (!connection) return false;
    const status = textValue(connection.status).toLowerCase();
    return connection.configured !== false && status !== "not_configured" && status !== "error";
  }

  function chatProviderSelectable(providerId) {
    const id = textValue(providerId).toLowerCase();
    if (!isChatProvider(id)) return false;
    return isBuiltinChatProvider(id) ? builtinChatProviderReady(id) : true;
  }

  function chatModelKey(providerId, modelId, effortId) {
    return (providerId || "deepai") + "|" + (modelId || "") + "|" + (effortId || "");
  }

  function parseChatModelKey(key) {
    const parts = textValue(key).split("|");
    const provider = isChatProvider(parts[0]) ? parts[0] : "deepai";
    return { provider: provider, model: parts[1] || "", effort: parts[2] || "" };
  }

  function defaultChatSelection(providerId) {
    const provider = isChatProvider(providerId) ? providerId : "deepai";
    if (!isBuiltinChatProvider(provider)) {
      const options = chatModelOptions(provider);
      return { provider: provider, model: (options[0] && options[0].id) || "", effort: "" };
    }
    const modelKey = provider === "opencode" ? "opencodeModel" : provider === "freebuff" ? "freebuffModel" : "deepaiModel";
    const effortKey = provider === "opencode" ? "opencodeEffort" : provider === "freebuff" ? "freebuffEffort" : "deepaiEffort";
    return {
      provider: provider,
      model: app.prefs[modelKey],
      effort: app.prefs[effortKey]
    };
  }

  function rememberChatSelection(providerId, modelId, effortId) {
    if (!isChatProvider(providerId) || !textValue(modelId)) return;
    app.prefs.lastChat = { provider: providerId, model: textValue(modelId), effort: textValue(effortId) };
    savePrefs();
  }

  function currentNewChatSelection() {
    const useChosen = app.newChat.touched === true;
    const providers = chatProviderOptions();
    const firstProvider = (providers[0] && providers[0].id) || "";
    const chosen = useChosen && chatProviderSelectable(app.newChat.provider) ? textValue(app.newChat.provider).toLowerCase() : "";
    const provider = chosen || firstProvider || "deepai";
    const defaults = defaultChatSelection(provider);
    const options = chatModelOptions(provider);
    let model = (useChosen && app.newChat.model) || defaults.model;
    if (!options.some(function (item) { return item.id === model; })) {
      model = (options[0] && options[0].id) || textValue(defaults.model) || "";
    }
    const effort = effortForModel(provider, model, (useChosen && app.newChat.effort) || defaults.effort);
    return { provider: provider, model: model, effort: effort };
  }


  function chatProviderOptions() {
    const seen = new Set();
    const list = [];
    function add(providerId) {
      const id = textValue(providerId);
      if (!chatProviderSelectable(id) || seen.has(id)) return;
      seen.add(id);
      list.push({ id: id, name: providerMeta(id).name });
    }
    stateProviders().forEach(function (provider) { add(provider && provider.id); });
    catalogProviders().forEach(function (provider) { add(provider && provider.id); });
    SETTINGS_PREFS.forEach(function (provider) { add(provider.id); });
    customChatProviders().forEach(function (provider) { add(provider.id); });
    return list;
  }

  function unifiedChatModels() {
    const list = [];
    chatProviderOptions().forEach(function (provider) {
      chatModelOptions(provider.id).forEach(function (model) {
        const base = textValue(model.id);
        if (!base) return;
        const modelId = provider.id === "opencode" && base.indexOf("opencode/") !== 0 ? "opencode/" + base : base;
        const label = textValue(model.label) || modelId;
        list.push({
          key: chatModelKey(provider.id, modelId, ""),
          provider: provider.id,
          providerName: provider.name,
          model: modelId,
          label: label,
          text: provider.name + " · " + label
        });
      });
    });
    return list;
  }

  function chatModelName(providerId, modelId) {
    const list = chatModelOptions(providerId);
    const id = textValue(modelId);
    const found = list.find(function (model) { return model.id === id; });
    if (found) return found.label;
    const tail = id.indexOf("/") >= 0 ? id.slice(id.lastIndexOf("/") + 1) : id;
    return tail || id;
  }

  function effortForModel(providerId, modelId, effortId) {
    if (!isBuiltinChatProvider(providerId)) return "";
    const model = modelOption(providerId, modelId);
    const efforts = model && Array.isArray(model.efforts) && model.efforts.length ? model.efforts : ["low", "high", "max"];
    const wanted = textValue(effortId);
    if (efforts.indexOf(wanted) >= 0) return wanted;
    return efforts.indexOf("max") >= 0 ? "max" : efforts[efforts.length - 1];
  }


  function adoptChatSelection(providerId, modelId, effortId) {
    const provider = isChatProvider(providerId) ? providerId : "deepai";
    const fallback = chatModelOptions(provider)[0];
    const model = textValue(modelId) || textValue(fallback && fallback.id);
    const effort = effortForModel(provider, model, effortId || defaultChatSelection(provider).effort);
    app.newChat.provider = provider;
    app.newChat.model = model;
    app.newChat.effort = effort;
    app.newChat.touched = true;
    rememberChatSelection(provider, model, effort);
    return { provider: provider, model: model, effort: effort };
  }




  function fillChatModelOptions(select, providerId, currentModel, fallbackLabel) {
    const models = unifiedChatModels();
    const groups = [];
    const byProvider = new Map();
    models.forEach(function (item) {
      let group = byProvider.get(item.provider);
      if (!group) {
        group = { id: item.provider, name: item.providerName || item.provider, items: [] };
        byProvider.set(item.provider, group);
        groups.push(group);
      }
      group.items.push(item);
    });
    let currentLabel = "";
    groups.forEach(function (group) {
      const optgroup = document.createElement("optgroup");
      optgroup.label = group.name;
      group.items.forEach(function (item) {
        const option = new Option(item.label, item.key);
        const info = modelMarkInfo(item.provider, item.model);
        if (info.iconPath) option.dataset.icon = info.iconPath;
        option.dataset.color = info.color;
        option.dataset.initial = info.initial;
        option.dataset.provider = group.name;
        if (item.provider === providerId && item.model === currentModel) {
          option.selected = true;
          currentLabel = item.label;
        }
        optgroup.appendChild(option);
      });
      if (optgroup.children.length) select.appendChild(optgroup);
    });
    if (!select.querySelector("option[selected]")) {
      const label = textValue(fallbackLabel) || currentModel || "This model";
      const extra = new Option(label, chatModelKey(providerId, currentModel, ""));
      extra.selected = true;
      const info = modelMarkInfo(providerId, currentModel);
      if (info.iconPath) extra.dataset.icon = info.iconPath;
      extra.dataset.color = info.color;
      extra.dataset.initial = info.initial;
      extra.dataset.provider = providerMeta(providerId).name || providerId || "";
      select.insertBefore(extra, select.firstChild);
      currentLabel = label;
    }
    return currentLabel;
  }

  function chatSelectionList(onPick) {
    const conversation = app.chat.conversation || {};
    const providerId = app.chat.provider || textValue(conversation.provider);
    const row = el("div", "chat-switch");
    const select = el("select", "chat-switch-select");
    const currentModel = textValue(conversation.model);
    const currentLabel = fillChatModelOptions(select, providerId, currentModel, textValue(conversation.modelName));
    attr(select, "aria-label", "Model for this chat: " + (currentLabel || "This model"));
    select.title = "Model for this chat";
    select.addEventListener("change", function () {
      const next = parseChatModelKey(select.value);
      select.blur();
      if (next.provider && next.model) onPick(next.provider, next.model);
    });
    row.appendChild(select);
    refreshSelectControl(select);
    return row;
  }

  function attachmentSizeLabel(bytes) {
    const size = toNumber(bytes);
    if (size === null || size < 0) return "";
    if (size < 1024) return size + " B";
    if (size < 1024 * 1024) return (size / 1024).toFixed(size < 10240 ? 1 : 0) + " KB";
    return (size / (1024 * 1024)).toFixed(1) + " MB";
  }

  function decodeHtmlEntities(value) {
    return String(value == null ? "" : value)
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&");
  }

  function parseForkNote(value) {
    const raw = textValue(value);
    const match = /^\s*<harbor-fork\b([^>]*)>[\s\S]*?<\/harbor-fork>\s*/i.exec(raw);
    if (!match) return { text: raw, fork: null };
    const titleMatch = /title="([^"]*)"/i.exec(match[1] || "");
    const title = titleMatch ? decodeHtmlEntities(titleMatch[1]) : "";
    return { text: raw.slice(match[0].length), fork: { title: title || "another chat" } };
  }

  function parseAttachmentNote(value) {
    const raw = textValue(value);
    const match = raw.match(/\n\nAttached files saved by Harbor \(read them from these local paths\):\n((?:- [^\n]*(?:\n|$))+)\s*$/);
    if (!match) return { text: raw, attachments: [] };
    const attachments = match[1].split(/\r?\n/).map(function (line) {
      const item = line.replace(/^- /, '').match(/^(.*) \((\d+) bytes, ([^)]*)\): (.*)$/);
      if (!item) return null;
      const size = Number(item[2]);
      return { name: item[1], size: Number.isFinite(size) ? size : null, mime: item[3], path: item[4] };
    }).filter(Boolean);
    return { text: raw.slice(0, match.index), attachments: attachments };
  }

  function readyChatAttachments() {
    return (app.chat.attachments || []).filter(function (item) {
      return item && item.status === "ready" && item.id;
    }).map(function (item) {
      return { id: item.id, name: item.name, size: item.size, mime: item.mime };
    });
  }

  function chatAttachmentsBusy() {
    return (app.chat.attachments || []).some(function (item) {
      return item && item.status === "uploading";
    });
  }

  function isImageFileMime(mime) {
    return /^image\//i.test(textValue(mime));
  }

  function disposeAttachmentPreview(item) {
    if (!item || !item.previewUrl) return;
    try { URL.revokeObjectURL(item.previewUrl); } catch (error) { /* ignore */ }
    item.previewUrl = "";
  }

  function clearChatAttachments() {
    (app.chat.attachments || []).forEach(disposeAttachmentPreview);
    app.chat.attachments = [];
  }

  function pastedImageFile(source, index) {
    const blob = source || {};
    const mime = textValue(blob.type).toLowerCase() || "image/png";
    const extensions = {
      "image/png": "png",
      "image/jpeg": "jpg",
      "image/jpg": "jpg",
      "image/webp": "webp",
      "image/gif": "gif",
      "image/bmp": "bmp",
      "image/svg+xml": "svg"
    };
    const stampSource = new Date();
    const pad = function (value) { return String(value).padStart(2, "0"); };
    const stamp = stampSource.getFullYear() + pad(stampSource.getMonth() + 1) + pad(stampSource.getDate()) + "-" + pad(stampSource.getHours()) + pad(stampSource.getMinutes()) + pad(stampSource.getSeconds());
    const name = "pasted-image-" + stamp + (index ? "-" + (index + 1) : "") + "." + (extensions[mime] || "png");
    try {
      return new File([blob], name, { type: mime, lastModified: Date.now() });
    } catch (error) {
      try { Object.defineProperty(blob, "name", { value: name, configurable: true }); } catch (ignored) { /* ignore */ }
      return blob;
    }
  }

  function clipboardImageFiles(clipboard) {
    if (!clipboard) return [];
    const images = [];
    const items = clipboard.items ? Array.from(clipboard.items) : [];
    items.forEach(function (item) {
      if (!item || item.kind !== "file" || !isImageFileMime(item.type)) return;
      const file = item.getAsFile ? item.getAsFile() : null;
      if (file) images.push(file);
    });
    if (images.length) return images;
    const files = clipboard.files ? Array.from(clipboard.files) : [];
    return files.filter(function (file) { return file && isImageFileMime(file.type); });
  }

  function wireChatAttachmentIntake(form) {
    if (!form || form.dataset.attachmentIntake === "1") return;
    form.dataset.attachmentIntake = "1";
    form.addEventListener("paste", function (event) {
      if (event.target && event.target.disabled) return;
      const clipboard = event.clipboardData || window.clipboardData;
      const images = clipboardImageFiles(clipboard);
      if (!images.length) return;
      event.preventDefault();
      uploadChatFiles(images.map(pastedImageFile));
    });
    function hasDraggedFiles(event) {
      const transfer = event.dataTransfer;
      if (!transfer) return false;
      const types = Array.from(transfer.types || []);
      return types.indexOf("Files") >= 0 || (transfer.files && transfer.files.length > 0);
    }
    function clearDragState() {
      form.classList.remove("is-dragover");
    }
    form.addEventListener("dragenter", function (event) {
      if (!hasDraggedFiles(event)) return;
      event.preventDefault();
      form.classList.add("is-dragover");
    });
    form.addEventListener("dragover", function (event) {
      if (!hasDraggedFiles(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
      form.classList.add("is-dragover");
    });
    form.addEventListener("dragleave", function (event) {
      if (!form.classList.contains("is-dragover")) return;
      if (event.relatedTarget && form.contains(event.relatedTarget)) return;
      clearDragState();
    });
    form.addEventListener("drop", function (event) {
      if (!hasDraggedFiles(event)) return;
      event.preventDefault();
      clearDragState();
      if (event.target && event.target.disabled) return;
      const transfer = event.dataTransfer;
      const files = Array.from((transfer && transfer.files) || []);
      if (files.length) uploadChatFiles(files.map(function (file, index) {
        return isImageFileMime(file.type) ? pastedImageFile(file, index) : file;
      }));
    });
  }

  function renderChatAttachments() {
    const tray = app.chat.attachmentTray;
    if (!tray) return;
    const items = app.chat.attachments || [];
    tray.replaceChildren();
    tray.hidden = !items.length;
    items.forEach(function (item) {
      if (!item) return;
      const chip = el("div", "chat-attachment-chip" + (item.status === "uploading" ? " is-uploading" : item.status === "error" ? " is-error" : ""));
      if (item.previewUrl) {
        const thumb = el("img", "chat-attachment-thumb");
        thumb.src = item.previewUrl;
        thumb.alt = "";
        thumb.draggable = false;
        chip.appendChild(thumb);
      } else {
        chip.appendChild(makeIcon("file"));
      }
      const copy = el("span", "chat-attachment-copy");
      copy.appendChild(el("span", "chat-attachment-name", item.name || "file"));
      const metaText = item.status === "uploading"
        ? "Uploading\u2026"
        : item.status === "error"
          ? (item.error || "Upload failed")
          : attachmentSizeLabel(item.size);
      copy.appendChild(el("span", "chat-attachment-meta", metaText));
      chip.appendChild(copy);
      const remove = el("button", "chat-attachment-remove");
      remove.type = "button";
      attr(remove, "aria-label", "Remove " + (item.name || "file"));
      remove.appendChild(makeIcon("close"));
      remove.addEventListener("click", function () { removeChatAttachment(item); });
      chip.appendChild(remove);
      tray.appendChild(chip);
    });
  }

  function clearAttachmentError() {
    app.chat.error = null;
    if (app.chat.provider) return;
    const errorNode = document.querySelector(".chat-new-error");
    if (app.newChat.error || (errorNode && !errorNode.hidden)) {
      app.newChat.error = null;
      if (errorNode) { errorNode.hidden = true; errorNode.textContent = ""; }
    }
  }

  function showAttachmentError(text) {
    const message = textValue(text);
    if (!message) return;
    if (!app.chat.provider) {
      app.newChat.error = message;
      const errorNode = document.querySelector(".chat-new-error");
      if (errorNode) { errorNode.hidden = false; errorNode.textContent = message; }
      return;
    }
    if (!app.chat.error) {
      app.chat.error = message;
      updateChatComposerState();
    }
  }

  function removeChatAttachment(item) {
    disposeAttachmentPreview(item);
    app.chat.attachments = (app.chat.attachments || []).filter(function (entry) { return entry !== item; });
    if (item && item.status === "error") {
      const hasOtherError = (app.chat.attachments || []).some(function (entry) { return entry && entry.status === "error"; });
      if (!hasOtherError) clearAttachmentError();
    }
    renderChatAttachments();
    updateChatComposerState();
  }

  async function uploadChatFiles(files) {
    const list = Array.from(files || []);
    if (!list.length) return;
    clearAttachmentError();
    const existing = app.chat.attachments || [];
    const room = MAX_CHAT_FILES - existing.length;
    if (room <= 0) {
      showAttachmentError("You can add up to " + MAX_CHAT_FILES + " files per message.");
      updateChatComposerState();
      return;
    }
    const accepted = [];
    let notice = "";
    list.forEach(function (file) {
      if (accepted.length >= room) return;
      if (!file || !file.size) { if (!notice) notice = (file && file.name ? file.name : "That file") + " is empty."; return; }
      if (file.size > MAX_CHAT_FILE_BYTES) { if (!notice) notice = (file.name || "That file") + " is too large (12MB max)."; return; }
      accepted.push(file);
    });
    if (list.length > room && !notice) notice = "You can add up to " + MAX_CHAT_FILES + " files per message.";
    if (notice) showAttachmentError(notice);
    const pending = accepted.map(function (file) {
      let previewUrl = "";
      if (isImageFileMime(file.type)) {
        try { previewUrl = URL.createObjectURL(file); } catch (error) { previewUrl = ""; }
      }
      const item = {
        localId: "upload-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8),
        name: file.name || "file",
        size: file.size,
        mime: file.type || "application/octet-stream",
        status: "uploading",
        id: "",
        error: "",
        previewUrl: previewUrl
      };
      app.chat.attachments.push(item);
      return { file: file, item: item };
    });
    if (!pending.length) { updateChatComposerState(); return; }
    renderChatAttachments();
    updateChatComposerState();
    await Promise.all(pending.map(async function (pair) {
      try {
        const result = await requestJSON(CHAT_UPLOAD_URL + "?name=" + encodeURIComponent(pair.file.name || "file"), {
          method: "POST",
          headers: { "Content-Type": pair.file.type || "application/octet-stream" },
          body: pair.file,
          timeoutMs: 120000
        });
        if (!result || result.ok !== true || !result.attachment || !result.attachment.id) {
          throw new Error(firstString(result && result.error, result && result.message) || "Upload failed.");
        }
        pair.item.id = result.attachment.id;
        pair.item.name = result.attachment.name || pair.item.name;
        pair.item.mime = result.attachment.mime || pair.item.mime;
        pair.item.size = result.attachment.size || pair.item.size;
        pair.item.status = "ready";
      } catch (error) {
        pair.item.status = "error";
        pair.item.error = errorMessage(error) || "Upload failed.";
        if ((app.chat.attachments || []).indexOf(pair.item) >= 0) showAttachmentError(pair.item.error);
      }
    }));
    renderChatAttachments();
    updateChatComposerState();
  }

  function buildChatAttachmentTray(form) {
    const tray = el("div", "chat-attachments");
    tray.hidden = true;
    attr(tray, "aria-live", "polite");
    const fileInput = el("input", "chat-file-input");
    fileInput.type = "file";
    fileInput.multiple = true;
    fileInput.tabIndex = -1;
    attr(fileInput, "aria-hidden", "true");
    fileInput.addEventListener("change", function () {
      const files = Array.from(fileInput.files || []);
      fileInput.value = "";
      if (files.length) uploadChatFiles(files);
    });
    form.appendChild(tray);
    form.appendChild(fileInput);
    wireChatAttachmentIntake(form);
    app.chat.attachmentTray = tray;
    renderChatAttachments();
    return fileInput;
  }

  function buildChatAttachButton(fileInput) {
    const attach = el("button", "icon-btn chat-attach-btn");
    attach.type = "button";
    attach.title = "Add files or paste an image (PNG, JPG, DOCX, PDF, text\u2026)";
    attr(attach, "aria-label", "Add files or paste an image");
    attach.appendChild(makeIcon("plus"));
    attach.addEventListener("click", function () { if (fileInput) fileInput.click(); });
    return attach;
  }

  function placeholderConversation(result, message, attachments) {
    const now = new Date().toISOString();
    const resultProvider = textValue(result.provider).toLowerCase();
    const provider = isChatProvider(resultProvider) ? resultProvider : "deepai";
    const deepaiLink = provider === "deepai" ? "t3-thread://v1/" + result.threadId : null;
    return {
      id: result.threadId,
      provider: provider,
      providerName: chatProviderLabel(provider),
      title: result.title || textValue(message).slice(0, 64) || "New chat",
      model: result.model || "",
      modelName: result.modelName || result.model || "",
      effort: result.effort || null,
      status: result.status || "running",
      running: true,
      error: null,
      createdAt: now,
      updatedAt: now,
      lastMessage: "",
      lastMessageAt: null,
      messageCount: 1,
      messages: [{ id: "local-" + Date.now(), role: "user", text: message, attachments: Array.isArray(attachments) ? attachments : [], createdAt: now, streaming: false }],
      activityItems: [],
      activity: null,
      changedFiles: [],
      sessionInfo: null,
      cwd: result.cwd || null,
      link: provider === "freebuff" ? "freebuff://open" : deepaiLink,
      chatUrl: provider === "freebuff" ? "freebuff://open" : deepaiLink,
      source: provider === "deepai" ? "DeepAI Code local state" : provider === "freebuff" ? "Freebuff CLI local chat" : provider === "opencode" ? "OpenCode CLI" : chatProviderLabel(provider) + " API"
    };
  }

  async function submitNewChat(form) {
    if (app.newChat.busy) return;
    const requestId = (app.newChat.requestId = (app.newChat.requestId || 0) + 1);
    const messageInput = form.querySelector(".chat-new-message");
    const errorNode = form.querySelector(".chat-new-error");
    const submit = form.querySelector(".chat-new-submit");
    const message = textValue(messageInput ? messageInput.value : "");
    const title = "";
    const selection = currentNewChatSelection();
    app.newChat.provider = selection.provider;
    app.newChat.model = selection.model;
    app.newChat.effort = selection.effort;
    app.newChat.message = messageInput ? messageInput.value : "";
    app.newChat.title = "";
    const uploadNotice = app.newChat.error;
    app.newChat.error = null;
    const attachments = readyChatAttachments();
    const showNewChatError = function (text) {
      app.newChat.error = text;
      if (errorNode) { errorNode.hidden = false; errorNode.textContent = text; }
      if (submit) { submit.disabled = app.newChat.busy; submit.classList.toggle("is-busy", app.newChat.busy); }
    };
    if (!chatProviderSelectable(selection.provider)) {
      showNewChatError("No chat provider is ready. Add a custom provider in Settings, or install a local provider and its helper.");
      return;
    }
    if (chatAttachmentsBusy()) {
      showNewChatError("Wait for the files to finish uploading.");
      return;
    }
    if (!message && !attachments.length) {
      showNewChatError(uploadNotice || "Write a message first.");
      if (!uploadNotice && messageInput) messageInput.focus();
      return;
    }
    const sentText = message || (attachments.length ? "Please review the attached files." : "");
    app.newChat.busy = true;
    app.newChat.message = "";
    if (messageInput) {
      messageInput.value = "";
      messageInput.disabled = true;
      autoGrowComposer(messageInput, 36, 160);
    }
    if (submit) { submit.disabled = true; submit.classList.add("is-busy"); }
    if (errorNode) errorNode.hidden = true;
    try {
      const result = await requestJSON(CHAT_NEW_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        timeoutMs: 180000,
        body: JSON.stringify({
          provider: app.newChat.provider,
          model: app.newChat.model,
          effort: app.newChat.effort,
          message: message,
          title: title,
          attachments: attachments
        })
      });
      if (!result || result.ok !== true) throw new Error(firstString(result && result.error, result && result.message) || "Could not start the chat.");
      if (app.newChat.requestId !== requestId) return;
      app.newChat.busy = false;
      if (messageInput) messageInput.disabled = false;
      app.newChat.message = "";
      app.newChat.title = "";
      app.newChat.error = null;
      rememberChatSelection(selection.provider, selection.model, selection.effort);
      app.chat.provider = result.provider;
      app.chat.threadId = result.threadId;
      clearChatAttachments();
      app.chat.conversation = placeholderConversation(result, sentText, attachments);
      app.chat.error = null;
      app.chat.localError = null;
      app.chat.draft = "";
      app.chat.modelError = null;
      app.chat.modelBusy = false;
      app.chat.modelBusyText = "";
      announce(result.message || "Chat started.");
      if (app.section === "chat") renderContent();
      loadConversations(true);
      window.setTimeout(function () { refreshChat(true); }, 350);
    } catch (error) {
      if (app.newChat.requestId !== requestId) return;
      app.newChat.busy = false;
      app.newChat.error = errorMessage(error);
      app.newChat.message = message;
      if (messageInput && messageInput.isConnected) {
        messageInput.disabled = false;
        messageInput.value = message;
        autoGrowComposer(messageInput, 36, 160);
      }
      if (submit) { submit.disabled = false; submit.classList.remove("is-busy"); }
      if (errorNode) {
        errorNode.hidden = false;
        errorNode.textContent = app.newChat.error;
      }
      announce("Could not start chat: " + app.newChat.error);
    }
  }

  function autoGrowComposer(input, minHeight, maxHeight) {
    if (!input) return;
    const min = Number.isFinite(minHeight) ? minHeight : 48;
    const max = Number.isFinite(maxHeight) ? maxHeight : 210;
    input.style.height = "auto";
    const next = Math.min(Math.max(input.scrollHeight || 0, min), max);
    input.style.height = next + "px";
  }

  function customProviderNoticeText(providerId) {
    const info = customChatProviderInfo(providerId);
    if (!info) return "";
    if (info.modelsError) return info.modelsError;
    if (!info.loaded) return "Loading models\u2026";
    if (!info.models.length) return "No chat models found for this provider.";
    return "";
  }

  function newChatProviderNoticeText(providerId) {
    if (!chatProviderOptions().length) {
      return "No chat provider is ready. Add a custom provider in Settings, or install a local provider and its helper.";
    }
    if (isBuiltinChatProvider(providerId)) return "";
    return customProviderNoticeText(providerId);
  }

  function syncNewChatProviderNote(form) {
    if (!form) return;
    const selection = currentNewChatSelection();
    const noteText = newChatProviderNoticeText(selection.provider);
    let note = form.querySelector(".chat-new-provider-note");
    if (!noteText) {
      if (note) note.remove();
      return;
    }
    if (!note) {
      note = el("p", "chat-new-provider-note");
      attr(note, "role", "status");
      const pickers = form.querySelector(".chatgpt-home-pickers");
      if (pickers && pickers.parentNode === form) form.insertBefore(note, pickers.nextSibling);
      else form.appendChild(note);
    }
    note.textContent = noteText;
    note.title = noteText;
  }

  function buildNewChatPickers() {
    const selection = currentNewChatSelection();
    app.newChat.provider = selection.provider;
    app.newChat.model = selection.model;
    app.newChat.effort = selection.effort;
    const selectable = chatProviderSelectable(selection.provider);
    const builtin = selectable && isBuiltinChatProvider(selection.provider);
    const row = el("div", "chatgpt-home-pickers");
    const modelSelect = el("select", "chatgpt-home-model");
    attr(modelSelect, "aria-label", "Model for new chat");
    modelSelect.title = "Model for new chat";
    modelSelect.disabled = !selectable;
    fillChatModelOptions(modelSelect, selection.provider, selection.model, chatModelName(selection.provider, selection.model) || selection.model || "Model");
    const modelField = el("div", "chatgpt-picker chatgpt-picker-model");
    modelField.appendChild(modelSelect);
    const effortSelect = el("select", "chatgpt-home-effort");
    attr(effortSelect, "aria-label", "Effort for new chat");
    effortSelect.title = "Effort for new chat";
    fillEffortSelect(effortSelect, selection.provider, selection.model, selection.effort);
    const effortField = el("div", "chatgpt-picker chatgpt-picker-effort");
    effortField.appendChild(effortSelect);
    row.appendChild(modelField);
    if (builtin) row.appendChild(effortField);
    refreshSelectControl(modelSelect);
    if (builtin) refreshSelectControl(effortSelect);
    function replacePickers() {
      if (!row.parentNode) return;
      const form = row.parentNode;
      const fresh = buildNewChatPickers();
      form.replaceChild(fresh, row);
      syncNewChatProviderNote(form);
    }
    function clearNewChatError() {
      app.newChat.error = null;
      const errorNode = document.querySelector(".chat-new-error");
      if (errorNode) { errorNode.hidden = true; errorNode.textContent = ""; }
    }
    modelSelect.addEventListener("change", function () {
      const next = parseChatModelKey(modelSelect.value);
      if (!next.provider || !next.model) return;
      const prior = currentNewChatSelection();
      const wantedEffort = next.provider === prior.provider ? prior.effort : defaultChatSelection(next.provider).effort;
      const picked = adoptChatSelection(next.provider, next.model, effortForModel(next.provider, next.model, wantedEffort));
      clearNewChatError();
      announce("New chat on " + (chatModelName(picked.provider, picked.model) || picked.model) + ".");
      replacePickers();
    });
    effortSelect.addEventListener("change", function () {
      const prior = currentNewChatSelection();
      adoptChatSelection(prior.provider, prior.model, effortSelect.value);
      clearNewChatError();
    });
    return row;
  }

  function buildNewChatHome() {
    const wrap = el("div", "chat-home is-chatgpt-home");
    wrap.appendChild(el("h2", "chat-home-title", "What\u2019s on your mind today?"));
    const selection = currentNewChatSelection();
    app.newChat.provider = selection.provider;
    app.newChat.model = selection.model;
    app.newChat.effort = selection.effort;
    const form = el("form", "chat-new-form chatgpt-composer");
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      submitNewChat(form);
    });
    const newFileInput = buildChatAttachmentTray(form);
    const messageInput = el("textarea", "chat-new-message");
    messageInput.rows = 1;
    messageInput.placeholder = "Ask Harbor anything, or paste an image.";
    attr(messageInput, "aria-label", "Ask Harbor anything.");
    messageInput.value = app.newChat.message || "";
    messageInput.addEventListener("input", function () {
      app.newChat.message = messageInput.value;
      autoGrowComposer(messageInput, 36, 160);
      if (errorNode && !errorNode.hidden) { errorNode.hidden = true; errorNode.textContent = ""; app.newChat.error = null; }
    });
    messageInput.addEventListener("keydown", function (event) {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        form.requestSubmit();
      }
    });
    form.appendChild(messageInput);
    const pickers = buildNewChatPickers();
    pickers.insertBefore(buildAudioBgToggleButton("chat-audio-toggle"), pickers.firstChild);
    form.appendChild(pickers);
    syncNewChatProviderNote(form);
    const actions = el("div", "chat-new-actions chatgpt-composer-actions");
    const attach = buildChatAttachButton(newFileInput);
    attach.classList.add("chatgpt-attach");
    actions.appendChild(attach);
    const agents = el("button", "btn chat-agents-btn chat-home-agents");
    agents.type = "button";
    agents.title = "Spawn agents (" + keybindLabel("spawnAgents") + ")";
    attr(agents, "aria-label", "Spawn agents");
    agents.appendChild(makeIcon("agents"));
    agents.appendChild(el("span", "", "Agents"));
    agents.addEventListener("click", function () { openSpawnDialog(); });
    actions.appendChild(agents);
    const submit = el("button", "chat-new-submit chatgpt-send");
    submit.type = "submit";
    submit.title = "Send";
    attr(submit, "aria-label", "Send");
    submit.disabled = app.newChat.busy;
    submit.appendChild(makeIcon("send"));
    actions.appendChild(submit);
    form.appendChild(actions);
    const errorNode = el("p", "chat-new-error");
    attr(errorNode, "role", "alert");
    errorNode.hidden = !app.newChat.error;
    errorNode.textContent = app.newChat.error || "";
    form.appendChild(errorNode);
    wrap.appendChild(form);
    window.requestAnimationFrame(function () { autoGrowComposer(messageInput, 36, 160); });
    return wrap;
  }

  function openNewChatHome(options) {
    const keepAttachments = Boolean(options && options.keepAttachments);
    app.chat.fetchSeq = (app.chat.fetchSeq || 0) + 1;
    app.chat.fetching = false;
    app.chat.modelVersion = 0;
    app.chat.detailState = {};
    app.chat.provider = null;
    app.chat.threadId = null;
    app.chat.conversation = null;
    app.chat.error = null;
    app.chat.localError = null;
    app.chat.draft = "";
    app.chat.modelBusy = false;
    app.chat.modelBusyText = "";
    app.chat.modelError = null;
    if (!keepAttachments) clearChatAttachments();
    app.chat.attachmentTray = null;
    app.chat.sessionOpen = false;
    app.chat.listOpen = false;
    app.newChat.error = null;
    if (!keepAttachments) {
      app.newChat.touched = false;
      app.newChat.model = "";
      app.newChat.effort = "";
    }
    const selection = currentNewChatSelection();
    app.newChat.provider = selection.provider;
    app.newChat.model = selection.model;
    app.newChat.effort = selection.effort;
    app.newChat.touched = true;
    if (app.section !== "chat") navigateTo("chat", false);
    else renderContent();
    loadConversations(true);
    window.requestAnimationFrame(function () {
      const input = document.querySelector(".chat-new-message");
      if (input) input.focus({ preventScroll: true });
    });
  }

  function renderChatModelBar(conversation, force) {
    const domChat = app.chat.dom;
    if (!domChat || !domChat.modelBar || !conversation) return;
    const provider = textValue(conversation.provider);
    const model = textValue(conversation.model);
    const effort = textValue(conversation.effort);
    const builtin = isBuiltinChatProvider(provider);
    const customInfo = builtin ? null : customChatProviderInfo(provider);
    const customNotice = customInfo ? customInfo.modelsError : "";
    const signature = [provider, model, effort, app.chat.modelBusy ? (app.chat.modelBusyText || "1") : "0", app.chat.modelError || "", customNotice].join("|");
    if (!force && domChat.modelSignature === signature) return;
    domChat.modelSignature = signature;
    const bar = domChat.modelBar;
    bar.replaceChildren();

    if (isChatProvider(provider)) {
      const selection = chatSelectionList(function (nextProvider, nextModel) { switchChatModel(nextProvider, nextModel); });
      const selectionSelect = selection.querySelector("select");
      if (selectionSelect && app.chat.modelBusy) {
        selectionSelect.disabled = true;
        refreshSelectControl(selectionSelect);
      }
      bar.appendChild(selection);
      let effortSelect = null;
      if (builtin) {
        const effortField = el("label", "chat-model-field");
        effortSelect = el("select", "chat-model-effort");
        attr(effortSelect, "aria-label", "Effort");
        effortSelect.title = "Effort";
        fillEffortSelect(effortSelect, provider, model, effort);
        effortSelect.addEventListener("change", function () { changeChatModel(model, effortSelect.value); });
        effortField.appendChild(effortSelect);
        bar.appendChild(effortField);
        refreshSelectControl(effortSelect);
      }
      if (app.chat.modelBusy) {
        if (effortSelect) {
          effortSelect.disabled = true;
          refreshSelectControl(effortSelect);
        }
        bar.appendChild(el("span", "chat-model-status", app.chat.modelBusyText || "Switching model…"));
      } else if (app.chat.modelError) {
        bar.appendChild(el("span", "chat-model-error", app.chat.modelError));
      } else if (provider === "opencode" || provider === "freebuff" || !builtin) {
        bar.appendChild(el("span", "chat-model-hint", "Applies on the next message"));
      }
      if (customNotice && !app.chat.modelError) {
        bar.appendChild(el("span", "chat-model-note", customNotice));
      }
    } else {
      const providerWrap = el("div", "chat-model-provider");
      providerWrap.appendChild(modelMark(provider, model));
      bar.appendChild(providerWrap);
      bar.appendChild(el("span", "chat-model-static", (textValue(conversation.modelName) || model || "Unknown model") + (effort ? " · " + effort : "")));
      bar.appendChild(el("span", "chat-model-hint", "Model switching is not available for this chat"));
    }
  }

  function forkTranscript(conversation) {
    const messages = Array.isArray(conversation.messages) ? conversation.messages : [];
    const parts = [];
    messages.forEach(function (message) {
      if (!isRecord(message)) return;
      const role = textValue(message.role).toLowerCase() === "user" ? "User" : "Assistant";
      const raw = textValue(message.text);
      if (!raw || raw === "(empty message)") return;
      const cleaned = parseForkNote(raw).text.trim();
      if (!cleaned) return;
      if (Array.isArray(message.attachments) && message.attachments.length) {
        const names = message.attachments.map(function (file) { return textValue(file && file.name); }).filter(Boolean).join(", ");
        if (names) parts.push(role + ": [Attached: " + names + "]\n" + cleaned);
        else parts.push(role + ": " + cleaned);
        return;
      }
      parts.push(role + ": " + cleaned);
    });
    const budget = 6200;
    let body = "";
    let omitted = false;
    for (let index = parts.length - 1; index >= 0; index -= 1) {
      const next = parts[index] + (body ? "\n\n" + body : "");
      if (next.length > budget) { omitted = true; break; }
      body = next;
    }
    if (!body && parts.length) { body = parts[parts.length - 1].slice(-budget); omitted = true; }
    if (omitted) body = "(Earlier messages omitted.)\n\n" + body;
    return body;
  }

  function buildForkMessage(conversation, draft) {
    const title = (textValue(conversation.title) || "chat").replace(/\s+/g, " ").trim().slice(0, 100);
    const safeTitle = title.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const transcript = forkTranscript(conversation).replace(/<\/harbor-fork/gi, "<\\/harbor-fork");
    const head = '<harbor-fork title="' + safeTitle + '">\n';
    const close = "\n</harbor-fork>\n\n";
    const maxInstruction = Math.max(200, 7800 - head.length - close.length);
    let instruction = textValue(draft) || "Continue from where this conversation left off.";
    if (instruction.length > maxInstruction) instruction = instruction.slice(0, maxInstruction - 1) + "\u2026";
    const room = Math.max(0, 7800 - head.length - close.length - instruction.length);
    let body = transcript;
    if (body.length > room) body = room > 2 ? "\u2026\n" + body.slice(-(room - 2)) : "";
    return head + body + close + instruction;
  }

  async function forkConversationTo(conversation, nextProvider, nextModel, effort) {
    if (!conversation || app.chat.modelBusy) return;
    if (chatAttachmentsBusy()) {
      app.chat.modelError = "Wait for the files to finish uploading before switching providers.";
      app.chat.error = app.chat.modelError;
      renderChatModelBar(conversation, true);
      updateChatComposerState();
      return;
    }
    const draft = textValue(app.chat.draft || (app.chat.dom && app.chat.dom.input ? app.chat.dom.input.value : ""));
    const attachments = readyChatAttachments();
    const prompt = buildForkMessage(conversation, draft);
    const originalTitle = textValue(conversation.title) || "chat";
    const title = ("Fork of " + originalTitle).slice(0, 80);
    app.chat.modelBusy = true;
    app.chat.modelBusyText = "Forking chat\u2026";
    app.chat.modelError = null;
    app.chat.error = null;
    renderChatModelBar(conversation, true);
    updateChatComposerState();
    try {
      const result = await requestJSON(CHAT_NEW_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        timeoutMs: 90000,
        body: JSON.stringify({
          provider: nextProvider,
          model: nextModel,
          effort: effort,
          message: prompt,
          title: title,
          attachments: attachments
        })
      });
      if (!result || result.ok !== true) throw new Error(firstString(result && result.error, result && result.message) || "Could not fork the chat.");
      adoptChatSelection(nextProvider, nextModel, effort);
      app.chat.modelBusy = false;
      app.chat.modelBusyText = "";
      app.chat.modelError = null;
      app.chat.fetchSeq = (app.chat.fetchSeq || 0) + 1;
      app.chat.fetching = false;
      app.chat.modelVersion = 0;
      app.chat.detailState = {};
      app.chat.provider = result.provider;
      app.chat.threadId = result.threadId;
      clearChatAttachments();
      app.chat.attachmentTray = null;
      app.chat.draft = "";
      app.chat.error = null;
      app.chat.localError = null;
      app.chat.conversation = placeholderConversation(result, prompt, attachments);
      announce("Forked chat to " + (textValue(result.modelName) || nextModel) + ".");
      if (app.section === "chat") renderContent();
      loadConversations(true);
      window.setTimeout(function () { refreshChat(true); }, 350);
    } catch (error) {
      app.chat.modelBusy = false;
      app.chat.modelBusyText = "";
      const message = errorMessage(error);
      app.chat.modelError = message;
      app.chat.error = message;
      renderChatModelBar(conversation, true);
      updateChatComposerState();
      announce("Fork failed: " + message);
    }
  }

  function switchChatModel(providerId, modelId) {
    if (app.chat.modelBusy) return;
    const conversation = app.chat.conversation;
    const nextProvider = isChatProvider(providerId) ? providerId : "deepai";
    const nextModel = textValue(modelId);
    if (!nextModel) return;
    const sameThread = conversation && conversation.provider === nextProvider;
    const effort = effortForModel(nextProvider, nextModel, sameThread ? conversation.effort : defaultChatSelection(nextProvider).effort);
    if (sameThread) {
      adoptChatSelection(nextProvider, nextModel, effort);
      changeChatModel(nextModel, effort);
      return;
    }
    const hasMessages = conversation && Array.isArray(conversation.messages) && conversation.messages.length > 0;
    if (hasMessages) {
      forkConversationTo(conversation, nextProvider, nextModel, effort);
      return;
    }
    adoptChatSelection(nextProvider, nextModel, effort);
    const draft = textValue(app.chat.draft || (app.chat.dom && app.chat.dom.input ? app.chat.dom.input.value : ""));
    if (draft) app.newChat.message = draft;
    announce("New chat on " + (chatModelName(nextProvider, nextModel) || nextModel) + ".");
    openNewChatHome({ keepAttachments: true });
  }

  async function changeChatModel(model, effort) {
    const conversation = app.chat.conversation;
    if (!conversation || app.chat.modelBusy || !textValue(model)) return;
    if (textValue(model) === textValue(conversation.model) && textValue(effort) === textValue(conversation.effort)) {
      renderChatModelBar(conversation, true);
      return;
    }
    app.chat.modelBusy = true;
    app.chat.modelError = null;
    app.chat.error = null;
    renderChatModelBar(conversation, true);
    updateChatComposerState();
    try {
      const result = await requestJSON(CHAT_MODEL_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        timeoutMs: 50000,
        body: JSON.stringify({ provider: conversation.provider, threadId: conversation.id, model: model, effort: effort })
      });
      if (!result || result.ok !== true) throw new Error(firstString(result && result.error, result && result.message) || "Could not change the model.");
      app.chat.modelVersion = (app.chat.modelVersion || 0) + 1;
      conversation.model = result.model || model;
      conversation.modelName = result.modelName || conversation.modelName || model;
      conversation.effort = result.effort || effort;
      rememberChatSelection(conversation.provider, conversation.model, conversation.effort);
      app.chat.modelBusy = false;
      app.chat.modelBusyText = "";
      app.chat.error = null;
      announce(result.message || "Model updated.");
      renderChatModelBar(conversation, true);
      updateChatComposerState();
      refreshChat(true);
    } catch (error) {
      app.chat.modelBusy = false;
      app.chat.modelError = errorMessage(error);
      app.chat.error = app.chat.modelError;
      renderChatModelBar(conversation, true);
      updateChatComposerState();
      announce("Model change failed: " + app.chat.modelError);
    }
  }

  function applyChatPanelState(target) {
    const workspace = document.querySelector(".workspace");
    if (workspace) workspace.classList.toggle("is-session-open", Boolean(app.chat.sessionOpen));
    const layout = document.querySelector(".chat-layout");
    if (layout) layout.classList.toggle("is-session-open", Boolean(app.chat.sessionOpen));
    document.body.classList.toggle("chat-session-open", Boolean(app.chat.sessionOpen));
    document.querySelectorAll(".chat-session-toggle").forEach(function (button) {
      attr(button, "aria-expanded", String(Boolean(app.chat.sessionOpen)));
      button.classList.toggle("is-active", Boolean(app.chat.sessionOpen));
    });
    const body = target || document.querySelector(".chat-body");
    if (body) body.classList.remove("is-panel-hidden");
  }

  function toggleChatPanel(force) {
    app.chat.sessionOpen = typeof force === "boolean" ? force : !app.chat.sessionOpen;
    applyChatPanelState();
    announce(app.chat.sessionOpen ? "Session details shown." : "Session details hidden.");
  }

  function setChatListOpen(open) {
    app.chat.listOpen = Boolean(open);
    const layout = document.querySelector(".chat-layout");
    if (layout) {
      layout.classList.toggle("is-chat-list-open", app.chat.listOpen);
      layout.classList.toggle("is-sidebar-open", app.chat.listOpen);
      layout.classList.toggle("is-drawer-open", app.chat.listOpen);
    }
    const sidebar = document.querySelector(".chat-sidebar");
    if (sidebar) sidebar.classList.toggle("is-open", app.chat.listOpen);
    const workspace = document.querySelector(".workspace");
    if (workspace) workspace.classList.toggle("is-chat-list-open", app.chat.listOpen);
    document.body.classList.toggle("chat-sidebar-open", app.chat.listOpen);
    document.body.classList.toggle("chat-drawer-open", app.chat.listOpen);
    applyChatRailState();
  }

  function chatRailCompact() {
    return window.matchMedia("(max-width: 980px)").matches;
  }

  function chatRailLabels() {
    if (chatRailCompact()) {
      const listOpen = Boolean(app.chat.listOpen);
      const label = listOpen ? "Close conversations" : "Open conversations";
      return { compact: true, expanded: listOpen, topbar: "", railToggle: label, close: "Close conversations" };
    }
    const open = Boolean(app.chat.railOpen);
    const label = open ? "Hide chats" : "Show chats";
    return { compact: false, expanded: open, topbar: label, railToggle: label, close: "Hide chats" };
  }

  function syncChatRailToggle(labels) {
    const button = dom.chatRailToggle;
    if (!button) return;
    const state = labels || chatRailLabels();
    const inChat = app.section === "chat";
    button.hidden = !inChat || state.compact;
    if (!inChat || state.compact) return;
    attr(button, "aria-expanded", String(state.expanded));
    attr(button, "aria-label", state.topbar);
    button.title = state.topbar;
    const text = button.querySelector(".btn-text");
    if (text) text.textContent = state.topbar;
  }



  function applyChatRailState() {
    const closed = !app.chat.railOpen;
    const layout = document.querySelector(".chat-layout");
    if (layout) layout.classList.toggle("is-rail-closed", closed);
    const workspace = document.querySelector(".workspace");
    if (workspace) workspace.classList.toggle("is-rail-closed", closed);
    const state = chatRailLabels();
    const sidebar = document.querySelector(".chat-sidebar");
    if (sidebar) attr(sidebar, "aria-hidden", String(closed && !state.compact));
    document.querySelectorAll(".chat-sidebar-toggle").forEach(function (button) {
      attr(button, "aria-expanded", String(state.expanded));
      attr(button, "aria-label", state.railToggle);
      button.title = state.railToggle;
    });
    document.querySelectorAll(".chat-list-close").forEach(function (button) {
      attr(button, "aria-expanded", String(state.expanded));
      attr(button, "aria-label", state.close);
      button.title = state.close;
    });
    syncChatRailToggle(state);
    if (app.section === "chat") scheduleChatJumpUpdate();
  }

  function setChatRailOpen(open, options) {
    app.chat.railOpen = Boolean(open);
    app.prefs.chatRailOpen = app.chat.railOpen;
    savePrefs();
    applyChatRailState();
    if (!chatRailCompact()) {
      const keepTopbarFocus = Boolean(options && options.fromTopbar);
      const focusTarget = keepTopbarFocus
        ? dom.chatRailToggle
        : (app.chat.railOpen ? document.querySelector(".chat-list-close") : dom.chatRailToggle);
      if (focusTarget && typeof focusTarget.focus === "function") focusTarget.focus({ preventScroll: true });
    }
    announce(app.chat.railOpen ? "Chats shown." : "Chats hidden.");
  }

  function chatProviderDisplayName(id, explicitName) {
    const key = textValue(id).toLowerCase() || "unknown";
    let label = textValue(explicitName);
    if (!label) {
      const meta = providerMeta(key, isChatProvider(key) ? chatProviderLabel(key) : "");
      label = textValue(meta && meta.name) || chatProviderLabel(key);
    }
    return label && label.toLowerCase() !== "unknown" ? label : "Unknown provider";
  }

  function chatListProviderName(item) {
    return chatProviderDisplayName(item && item.provider, item && item.providerName);
  }

  function chatListModelName(item) {
    return textValue(item && item.modelName) || textValue(item && item.model) || "Unknown model";
  }

  function renderChatList() {
    const domList = app.chat.dom && app.chat.dom.list;
    if (!domList) return;
    domList.replaceChildren();
    const all = Array.isArray(app.chat.conversations) ? app.chat.conversations : [];
    const query = textValue(app.chat.query).toLowerCase();
    const visible = all.filter(function (item) {
      if (!isRecord(item)) return false;
      if (!query) return true;
      return [item.title, chatListProviderName(item), item.providerName, item.modelName, item.model, item.status].join(" ").toLowerCase().indexOf(query) >= 0;
    });
    const sortKey = app.chat.sort || "newest";
    const timeOf = function (item) {
      const date = toDate(item.updatedAt);
      return date ? date.getTime() : 0;
    };
    const compareText = function (a, b) {
      return textValue(a).localeCompare(textValue(b), undefined, { sensitivity: "base" });
    };
    visible.sort(function (a, b) {
      if (sortKey === "oldest") return timeOf(a) - timeOf(b) || compareText(a.title, b.title);
      if (sortKey === "model") return compareText(chatListModelName(a), chatListModelName(b)) || timeOf(b) - timeOf(a);
      if (sortKey === "title") return compareText(a.title || "Untitled conversation", b.title || "Untitled conversation") || timeOf(b) - timeOf(a);
      return timeOf(b) - timeOf(a) || compareText(a.title, b.title);
    });
    if (!visible.length) {
      const emptyText = app.chat.loadingList
        ? "Loading conversations\u2026"
        : app.chat.listError
          ? "Could not load conversations: " + app.chat.listError
          : "No conversations match.";
      domList.appendChild(el("p", "chat-list-empty", emptyText));
      return;
    }
    visible.forEach(function (item) {
      const statusKey = textValue(item.status).toLowerCase();
      const failed = statusKey === "error" || statusKey === "failed" || Boolean(item.error);
      const running = isRunning(item) && !failed;
      const active = app.chat.provider === item.provider && app.chat.threadId === item.id;
      const button = el("button", "chat-item" + (active ? " is-active" : "") + (running ? " is-running" : "") + (failed ? " is-error" : ""));
      button.type = "button";
      attr(button, "aria-pressed", String(active));
      const top = el("div", "chat-item-top");
      top.appendChild(modelMark(item.provider, item.model));
      top.appendChild(el("span", "chat-item-title", textValue(item.title) || "Untitled conversation"));
      button.appendChild(top);
      const providerName = chatListProviderName(item);
      const model = chatListModelName(item);
      const metaRow = el("div", "chat-item-meta");
      metaRow.appendChild(el("span", "chat-item-provider", providerName));
      const modelLabel = el("span", "chat-item-model", model);
      modelLabel.title = providerName + " \u00b7 " + model;
      metaRow.appendChild(modelLabel);
      button.appendChild(metaRow);
      const foot = el("div", "chat-item-foot");
      const status = el("span", "chat-item-status" + (running ? " is-live" : failed ? " is-error" : ""));
      status.appendChild(el("span", "status-dot" + (running ? " is-live" : failed ? " is-error" : "")));
      status.appendChild(document.createTextNode(running ? "Running" : failed ? "Error" : formatStatus(item.status || "completed")));
      foot.appendChild(status);
      const time = toDate(item.updatedAt);
      if (time) foot.appendChild(el("span", "chat-item-time", formatRelative(item.updatedAt)));
      button.appendChild(foot);
      button.addEventListener("click", function () { setChatListOpen(false); openConversation(item.provider, item.id); });
      domList.appendChild(button);
    });
  }

  function renderChatComposer(container, conversation) {
    const queue = el("div", "chat-queue");
    queue.hidden = true;
    attr(queue, "aria-label", "Queued messages");
    container.appendChild(queue);
    app.chat.dom.queue = queue;
    const form = el("form", "chat-composer");
    const fileInput = buildChatAttachmentTray(form);
    const input = el("textarea", "chat-input");
    input.rows = 2;
    input.placeholder = chatInputPlaceholder();
    input.value = app.chat.draft || "";
    attr(input, "aria-label", "Message " + (textValue(conversation.title) || "agent"));
    input.addEventListener("input", function () {
      app.chat.draft = input.value;
      updateChatComposerState();
    });
    input.addEventListener("keydown", function (event) {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        sendChatMessage();
      }
    });
    form.appendChild(input);
    const side = el("div", "chat-composer-side");
    const tools = el("div", "chat-composer-tools");
    const attach = buildChatAttachButton(fileInput);
    tools.appendChild(attach);
    tools.appendChild(buildAudioBgToggleButton("chat-audio-toggle"));
    const modelBar = app.chat.dom && app.chat.dom.modelBar;
    if (modelBar) {
      modelBar.classList.add("chat-composer-model");
      tools.appendChild(modelBar);
    }
    side.appendChild(tools);
    const buttons = el("div", "chat-composer-buttons");
    const agents = el("button", "btn chat-agents-btn chat-composer-agents");
    agents.type = "button";
    agents.title = "Spawn agents (" + keybindLabel("spawnAgents") + ")";
    agents.appendChild(makeIcon("agents"));
    agents.appendChild(el("span", "", "Agents"));
    agents.addEventListener("click", function () { openSpawnDialog(); });
    buttons.appendChild(agents);
    const interrupt = el("button", "btn chat-interrupt");
    interrupt.type = "button";
    interrupt.title = "Interrupt the running reply";
    attr(interrupt, "aria-label", "Interrupt");
    interrupt.appendChild(makeIcon("stop"));
    interrupt.appendChild(el("span", "chat-interrupt-label", "Interrupt"));
    interrupt.hidden = true;
    interrupt.addEventListener("click", function () { interruptChatMessage(); });
    buttons.appendChild(interrupt);
    const send = el("button", "btn btn-primary chat-send");
    send.type = "submit";
    send.appendChild(el("span", "chat-send-label", "Send"));
    send.appendChild(makeIcon("send"));
    buttons.appendChild(send);
    side.appendChild(buttons);
    side.appendChild(el("span", "chat-composer-hint", "Enter to send or queue \u00b7 Shift+Enter for a new line \u00b7 Paste or drop images \u00b7 " + keybindLabel("spawnAgents") + " to spawn agents"));
    form.appendChild(side);
    const error = el("p", "chat-composer-error");
    attr(error, "role", "alert");
    error.hidden = true;
    form.appendChild(error);
    form.addEventListener("submit", function (event) {
      event.preventDefault();
      sendChatMessage();
    });
    container.appendChild(form);
    app.chat.dom.input = input;
    app.chat.dom.send = send;
    app.chat.dom.interrupt = interrupt;
    app.chat.dom.attachButton = attach;
    app.chat.dom.composerError = error;
    renderChatAttachments();
    renderChatQueue();
    updateChatComposerState();
  }

  function updateChatComposerState() {
    const domChat = app.chat.dom;
    if (!domChat || !domChat.send || !domChat.input) return;
    const conversation = app.chat.conversation;
    const attachments = app.chat.attachments || [];
    const hasFiles = attachments.some(function (item) { return item && item.status === "ready" && item.id; });
    const uploading = attachments.some(function (item) { return item && item.status === "uploading"; });
    const running = isConversationRunning(conversation) || app.chat.sending;
    const canSend = Boolean(conversation) && !app.chat.modelBusy && !uploading && (Boolean(textValue(domChat.input.value)) || hasFiles);
    domChat.send.disabled = !canSend;
    domChat.send.classList.toggle("is-queue", running && Boolean(conversation));
    const sendLabel = domChat.send.querySelector(".chat-send-label");
    if (sendLabel) sendLabel.textContent = running ? "Queue" : "Send";
    domChat.input.disabled = app.chat.modelBusy;
    if (domChat.attachButton) domChat.attachButton.disabled = app.chat.modelBusy;
    if (domChat.interrupt) {
      domChat.interrupt.hidden = !(Boolean(conversation) && running);
      domChat.interrupt.disabled = app.chat.queueBusy;
    }
    if (domChat.composerError) {
      domChat.composerError.hidden = !app.chat.error;
      domChat.composerError.textContent = app.chat.error || "";
    }
  }

  function updateChatDom(conversation, options) {
    const domChat = app.chat.dom;
    if (!domChat || !domChat.main) { renderContent(); return; }
    const opts = options || {};
    if (domChat.title && !domChat.titleInput) {
      domChat.title.textContent = textValue(conversation.title) || "Conversation";
      domChat.title.title = "Double-click to rename";
    }
    if (domChat.input) attr(domChat.input, "aria-label", "Message " + (textValue(conversation.title) || "agent"));
    if (domChat.modelBar) renderChatModelBar(conversation);
    if (domChat.session) renderChatSession(domChat.session, conversation);
    const wasAtBottom = domChat.messages ? (app.chat.followBottom !== false && chatAtScrollEnd(domChat.messages, 24)) : true;
    if (domChat.messages) renderChatMessages(domChat.messages, conversation);
    if (domChat.activity) renderChatActivity(domChat.activity, conversation);
    if (domChat.changes) renderChatChanges(domChat.changes, conversation);
    updateChatComposerState();
    renderChatQueue();
    const count = Array.isArray(conversation.messages) ? conversation.messages.length : 0;
    const key = chatKey(conversation.provider, conversation.id);
    const forceFollow = Boolean(opts.forceScroll || key !== app.chat.lastConversationKey);
    if (domChat.messages && (forceFollow || (count > app.chat.lastMessageCount && wasAtBottom && app.chat.followBottom !== false))) {
      if (forceFollow) app.chat.followBottom = true;
      scheduleChatBottomScroll(domChat.messages);
    }
    app.chat.lastConversationKey = key;
    app.chat.lastMessageCount = count;
    scheduleChatJumpUpdate();
  }

  function chatZoomLabel(value) {
    return Math.round(normalizeChatZoom(value) * 100) + "%";
  }

  function applyChatZoom(value) {
    app.prefs.chatZoom = normalizeChatZoom(value);
    const rootStyle = document.documentElement && document.documentElement.style;
    if (rootStyle && typeof rootStyle.setProperty === "function") rootStyle.setProperty("--chat-zoom", String(app.prefs.chatZoom));
    const zoomLabel = byId("chatMenuZoom");
    if (zoomLabel) zoomLabel.textContent = chatZoomLabel(app.prefs.chatZoom);
    if (app.section === "chat") scheduleChatJumpUpdate();
    return app.prefs.chatZoom;
  }

  function adjustChatZoom(delta) {
    const next = normalizeChatZoom(app.prefs.chatZoom + delta);
    if (next === app.prefs.chatZoom) {
      announce(delta > 0 ? "Chat text is at maximum zoom." : "Chat text is at minimum zoom.");
      return;
    }
    applyChatZoom(next);
    savePrefs();
    announce("Chat text " + chatZoomLabel(next) + ".");
  }

  function resetChatZoom() {
    if (app.prefs.chatZoom === 1) return;
    applyChatZoom(1);
    savePrefs();
    announce("Chat text reset to 100%.");
  }

  function chatMessageVisibleText(message) {
    if (!isRecord(message)) return "";
    const parsedFork = parseForkNote(message.text);
    const parsedNote = parseAttachmentNote(parsedFork.text);
    return textValue(parsedNote.text);
  }

  async function copyChatMessageAt(index) {
    const conversation = app.chat.conversation;
    const messages = conversation && Array.isArray(conversation.messages) ? conversation.messages : [];
    const message = Number.isInteger(index) && index >= 0 ? messages[index] : null;
    const body = chatMessageVisibleText(message);
    if (!body) {
      announce("No message text to copy.");
      return;
    }
    const copied = await copyText(body);
    announce(copied ? "Message copied." : "Copy failed. Select the text and copy it by hand.");
  }

  async function copyChatTranscript() {
    const conversation = app.chat.conversation;
    if (!conversation) return;
    const messages = Array.isArray(conversation.messages) ? conversation.messages : [];
    const parts = [];
    messages.forEach(function (message) {
      if (!isRecord(message)) return;
      const role = textValue(message.role).toLowerCase() === "user" ? "You" : "Assistant";
      const body = chatMessageVisibleText(message) || "(empty message)";
      parts.push(role + ":\n" + body);
    });
    if (!parts.length) {
      announce("No messages to copy.");
      return;
    }
    const copied = await copyText(parts.join("\n\n"));
    announce(copied ? "Conversation copied." : "Copy failed. Select the text and copy it by hand.");
  }

  function selectChatText(container) {
    if (!container) return;
    const selection = window.getSelection ? window.getSelection() : null;
    if (!selection) return;
    const range = document.createRange();
    range.selectNodeContents(container);
    selection.removeAllRanges();
    selection.addRange(range);
    announce("Selected all chat text.");
  }

  function setChatDetailsOpen(container, open) {
    const list = container ? Array.prototype.slice.call(container.querySelectorAll("details")) : [];
    if (!list.length) {
      announce("There are no details to " + (open ? "expand." : "collapse."));
      return;
    }
    list.forEach(function (details) { details.open = open; });
    announce((open ? "Expanded " : "Collapsed ") + list.length + (list.length === 1 ? " detail." : " details."));
  }

  function updateChatJumpButton() {
    const domChat = app.chat.dom;
    if (!domChat || !domChat.messages || !domChat.jumpLatest) return;
    const container = domChat.messages;
    const gap = container.scrollHeight - container.scrollTop - container.clientHeight;
    domChat.jumpLatest.hidden = !(container.scrollHeight > container.clientHeight + 1 && gap > 96);
  }

  function scheduleChatJumpUpdate() {
    if (app.chat.jumpFrame) return;
    app.chat.jumpFrame = window.requestAnimationFrame(function () {
      app.chat.jumpFrame = 0;
      updateChatJumpButton();
    });
  }

  function cancelChatBottomScroll() {
    if (app.chat.scrollFrame) {
      window.cancelAnimationFrame(app.chat.scrollFrame);
      app.chat.scrollFrame = 0;
    }
  }

  function scheduleChatBottomScroll(container) {
    if (!container) return;
    cancelChatBottomScroll();
    app.chat.scrollFrame = window.requestAnimationFrame(function () {
      app.chat.scrollFrame = 0;
      if (app.chat.followBottom === false) return;
      if (app.chat.dom && app.chat.dom.messages && app.chat.dom.messages !== container) return;
      container.scrollTop = container.scrollHeight;
      app.chat.lastScrollTop = container.scrollTop;
      updateChatJumpButton();
    });
  }

  function handleChatScroll() {
    const container = app.chat.dom && app.chat.dom.messages;
    if (!container) return;
    const top = container.scrollTop;
    const previous = Number(app.chat.lastScrollTop) || 0;
    if (chatAtScrollEnd(container, 24)) {
      app.chat.followBottom = true;
    } else if (top < previous - 2) {
      app.chat.followBottom = false;
      cancelChatBottomScroll();
    }
    app.chat.lastScrollTop = top;
    scheduleChatJumpUpdate();
  }

  function scrollChatToLatest() {
    const container = app.chat.dom && app.chat.dom.messages;
    if (!container) return;
    app.chat.followBottom = true;
    scheduleChatBottomScroll(container);
    if (typeof container.focus === "function") {
      try { container.focus({ preventScroll: true }); } catch (error) {   }
    }
    announce("Scrolled to latest message.");
  }

  async function saveChatTitle(provider, threadId, nextTitle) {
    const conversation = app.chat.conversation;
    if (!conversation) return null;
    const priorTitle = textValue(conversation.title) || "Conversation";
    conversation.title = nextTitle;
    if (app.chat.dom && app.chat.dom.title) {
      app.chat.dom.title.textContent = nextTitle;
      app.chat.dom.title.title = nextTitle;
    }
    if (app.chat.dom && app.chat.dom.input) attr(app.chat.dom.input, "aria-label", "Message " + nextTitle);
    if (Array.isArray(app.chat.conversations)) {
      app.chat.conversations.forEach(function (item) {
        if (item && item.provider === provider && item.id === threadId) item.title = nextTitle;
      });
    }
    if (app.section === "chat" && app.chat.dom && app.chat.dom.list) renderChatList(false);
    try {
      const result = await requestJSON(CHAT_TITLE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ provider: provider, threadId: threadId, title: nextTitle })
      });
      if (!result || result.ok !== true) throw new Error(firstString(result && result.error) || "The title was not saved.");
      announce("Chat title renamed.");
      return nextTitle;
    } catch (error) {
      if (app.chat.conversation === conversation) {
        conversation.title = priorTitle;
        if (app.chat.dom && app.chat.dom.title) {
          app.chat.dom.title.textContent = priorTitle;
          app.chat.dom.title.title = priorTitle;
        }
        if (Array.isArray(app.chat.conversations)) {
          app.chat.conversations.forEach(function (item) {
            if (item && item.provider === provider && item.id === threadId) item.title = priorTitle;
          });
        }
        if (app.section === "chat" && app.chat.dom && app.chat.dom.list) renderChatList(false);
      }
      announce("Could not rename chat: " + errorMessage(error));
      return null;
    }
  }

  function startChatTitleEdit() {
    const domChat = app.chat.dom;
    const conversation = app.chat.conversation;
    if (!domChat || !conversation || !domChat.title || !domChat.title.parentNode || domChat.titleInput) return;
    const titleRow = domChat.title.parentNode;
    const titleEl = domChat.title;
    const renameButton = titleRow.querySelector(".chat-title-edit");
    const previous = textValue(conversation.title) || "Conversation";
    const input = el("input", "chat-title-input");
    input.type = "text";
    input.maxLength = 120;
    input.value = previous;
    attr(input, "aria-label", "Chat title");
    attr(input, "autocomplete", "off");
    attr(input, "spellcheck", "false");
    domChat.titleInput = input;
    titleEl.hidden = true;
    if (renameButton) renameButton.hidden = true;
    titleRow.insertBefore(input, titleEl);
    let settled = false;
    function finish(save) {
      if (settled) return;
      settled = true;
      domChat.titleInput = null;
      const next = save ? textValue(input.value).replace(/\s+/g, " ").slice(0, 120) : previous;
      if (input.parentNode) input.parentNode.removeChild(input);
      titleEl.hidden = false;
      if (renameButton) renameButton.hidden = false;
      if (!save) return;
      if (!next) {
        announce("Write a title first.");
        return;
      }
      if (next === previous) return;
      saveChatTitle(conversation.provider, conversation.id, next);
    }
    input.addEventListener("click", function (event) { event.stopPropagation(); });
    input.addEventListener("keydown", function (event) {
      event.stopPropagation();
      if (event.key === "Enter") { event.preventDefault(); finish(true); }
      else if (event.key === "Escape") { event.preventDefault(); finish(false); }
    });
    input.addEventListener("blur", function () { finish(true); });
    input.focus();
    input.select();
  }

  function closeChatContextMenu(restoreFocus) {
    const current = app.chatMenu;
    if (!current) return;
    app.chatMenu = null;
    document.removeEventListener("pointerdown", current.onPointerDown, true);
    document.removeEventListener("keydown", current.onKeyDown, true);
    window.removeEventListener("blur", current.onClose);
    window.removeEventListener("resize", current.onClose);
    if (current.menu && current.menu.parentNode) current.menu.parentNode.removeChild(current.menu);
    if (restoreFocus && current.previousFocus && typeof current.previousFocus.focus === "function" && current.previousFocus.isConnected) {
      try { current.previousFocus.focus({ preventScroll: true }); } catch (error) {   }
    }
  }

  function openChatContextMenu(event, container) {
    if (!event || !container) return;
    const target = event.target && event.target.closest ? event.target : null;
    if (target && target.closest("a[href], input, textarea, select, [contenteditable='true']")) return;
    event.preventDefault();
    closeChatContextMenu(false);
    const conversation = app.chat.conversation;
    const messages = conversation && Array.isArray(conversation.messages) ? conversation.messages : [];
    const msgNode = target ? target.closest(".chat-msg") : null;
    const rawIndex = msgNode ? Number(msgNode.getAttribute("data-message-index")) : NaN;
    const messageIndex = Number.isInteger(rawIndex) && rawIndex >= 0 && rawIndex < messages.length ? rawIndex : -1;
    const messageText = messageIndex >= 0 ? chatMessageVisibleText(messages[messageIndex]) : "";
    const detailsCount = container.querySelectorAll("details").length;
    const menu = el("div", "chat-context-menu");
    menu.id = "chatContextMenu";
    attr(menu, "role", "menu");
    attr(menu, "aria-label", "Chat actions");
    attr(menu, "tabindex", "-1");
    const head = el("div", "chat-menu-head");
    head.appendChild(el("span", "chat-menu-title", "Chat actions"));
    const zoomChip = el("span", "chat-menu-zoom", chatZoomLabel(app.prefs.chatZoom));
    zoomChip.id = "chatMenuZoom";
    head.appendChild(zoomChip);
    menu.appendChild(head);
    const items = [
      { label: "Copy message", icon: "copy", hint: messageText ? "" : "No message here", disabled: !messageText, run: function () { copyChatMessageAt(messageIndex); } },
      { label: "Copy conversation", icon: "chat", disabled: !messages.length, run: copyChatTranscript },
      { label: "Select all text", icon: "selectAll", run: function () { selectChatText(container); } },
      { label: "Rename chat title", icon: "edit", run: startChatTitleEdit },
      { separator: true },
      { label: "Expand all details", icon: "expandAll", disabled: !detailsCount, run: function () { setChatDetailsOpen(container, true); } },
      { label: "Collapse all details", icon: "collapseAll", disabled: !detailsCount, run: function () { setChatDetailsOpen(container, false); } },
      { label: "Jump to latest", icon: "arrowDown", disabled: !messages.length, run: scrollChatToLatest },
      { separator: true },
      { label: "Zoom out", icon: "zoomOut", hint: chatZoomLabel(Math.max(CHAT_ZOOM_MIN, app.prefs.chatZoom - CHAT_ZOOM_STEP)), disabled: app.prefs.chatZoom <= CHAT_ZOOM_MIN, run: function () { adjustChatZoom(-CHAT_ZOOM_STEP); } },
      { label: "Zoom in", icon: "zoomIn", hint: chatZoomLabel(Math.min(CHAT_ZOOM_MAX, app.prefs.chatZoom + CHAT_ZOOM_STEP)), disabled: app.prefs.chatZoom >= CHAT_ZOOM_MAX, run: function () { adjustChatZoom(CHAT_ZOOM_STEP); } },
      { label: "Reset zoom", icon: "zoomReset", hint: "100%", disabled: app.prefs.chatZoom === 1, run: resetChatZoom }
    ];
    const buttons = [];
    items.forEach(function (item) {
      if (item.separator) {
        const sep = el("div", "chat-menu-sep");
        attr(sep, "role", "separator");
        menu.appendChild(sep);
        return;
      }
      const button = el("button", "chat-menu-item");
      button.type = "button";
      attr(button, "role", "menuitem");
      button.disabled = Boolean(item.disabled);
      const icon = el("span", "chat-menu-icon");
      icon.appendChild(makeIcon(item.icon));
      button.appendChild(icon);
      button.appendChild(el("span", "chat-menu-label", item.label));
      if (item.hint) button.appendChild(el("span", "chat-menu-hint", item.hint));
      button.addEventListener("click", function () {
        const run = item.run;
        closeChatContextMenu(true);
        run();
      });
      menu.appendChild(button);
      if (!button.disabled) buttons.push(button);
    });
    document.body.appendChild(menu);
    const menuRect = menu.getBoundingClientRect();
    const viewportW = window.innerWidth || document.documentElement.clientWidth || 1024;
    const viewportH = window.innerHeight || document.documentElement.clientHeight || 768;
    let left = event.clientX;
    let top = event.clientY;
    if (left + menuRect.width > viewportW - 8) left = Math.max(8, viewportW - menuRect.width - 8);
    if (top + menuRect.height > viewportH - 8) top = Math.max(8, viewportH - menuRect.height - 8);
    if (left < 8) left = 8;
    if (top < 8) top = 8;
    menu.style.left = Math.round(left) + "px";
    menu.style.top = Math.round(top) + "px";
    const onClose = function () { closeChatContextMenu(false); };
    const onPointerDown = function (pointerEvent) {
      if (menu.contains(pointerEvent.target)) return;
      closeChatContextMenu(false);
    };
    const onKeyDown = function (keyEvent) {
      if (keyEvent.key === "Escape" || keyEvent.key === "Tab") {
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        closeChatContextMenu(true);
        return;
      }
      if (keyEvent.key === "ArrowDown" || keyEvent.key === "ArrowUp" || keyEvent.key === "Home" || keyEvent.key === "End") {
        keyEvent.preventDefault();
        keyEvent.stopPropagation();
        if (!buttons.length) return;
        const currentIndex = buttons.indexOf(document.activeElement);
        let nextIndex = currentIndex;
        if (keyEvent.key === "ArrowDown") nextIndex = currentIndex < 0 ? 0 : (currentIndex + 1) % buttons.length;
        else if (keyEvent.key === "ArrowUp") nextIndex = currentIndex <= 0 ? buttons.length - 1 : currentIndex - 1;
        else if (keyEvent.key === "Home") nextIndex = 0;
        else if (keyEvent.key === "End") nextIndex = buttons.length - 1;
        buttons[nextIndex].focus({ preventScroll: true });
      }
    };
    app.chatMenu = { menu: menu, previousFocus: document.activeElement, onClose: onClose, onPointerDown: onPointerDown, onKeyDown: onKeyDown };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("blur", onClose);
    window.addEventListener("resize", onClose);
    window.setTimeout(function () {
      if (app.chatMenu && app.chatMenu.menu === menu && buttons.length) {
        try { buttons[0].focus({ preventScroll: true }); } catch (error) {   }
      }
    }, 0);
  }

  function formatMediaTime(value) {
    const total = Math.max(0, Math.floor(Number(value) || 0));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return minutes + ":" + (seconds < 10 ? "0" : "") + seconds;
  }

  function clampMusicPosition(left, top) {
    const widget = byId("musicWidget");
    const viewportW = window.innerWidth || document.documentElement.clientWidth || 1024;
    const viewportH = window.innerHeight || document.documentElement.clientHeight || 768;
    const rect = widget && typeof widget.getBoundingClientRect === "function" ? widget.getBoundingClientRect() : null;
    const width = Math.min(viewportW, Math.max(1, (rect && rect.width) || (widget && widget.offsetWidth) || 316));
    const height = Math.min(viewportH, Math.max(1, (rect && rect.height) || (widget && widget.offsetHeight) || 156));
    const maxLeft = Math.max(MUSIC_WIDGET_MARGIN, viewportW - width - MUSIC_WIDGET_MARGIN);
    const maxTop = Math.max(MUSIC_WIDGET_MARGIN, viewportH - height - MUSIC_WIDGET_MARGIN);
    return {
      left: Math.round(clamp(Number(left) || 0, MUSIC_WIDGET_MARGIN, maxLeft)),
      top: Math.round(clamp(Number(top) || 0, MUSIC_WIDGET_MARGIN, maxTop))
    };
  }

  function applyMusicPosition() {
    const widget = byId("musicWidget");
    if (!widget) return;
    const position = app.media.position;
    if (!position) {
      widget.classList.remove("has-position");
      widget.style.left = "";
      widget.style.top = "";
      widget.style.right = "";
      widget.style.bottom = "";
      return;
    }
    const next = clampMusicPosition(position.left, position.top);
    widget.classList.add("has-position");
    widget.style.left = next.left + "px";
    widget.style.top = next.top + "px";
    widget.style.right = "auto";
    widget.style.bottom = "auto";
  }

  function applyMusicWidgetSetting() {
    const widget = byId("musicWidget");
    if (!widget) return;
    const enabled = app.prefs.musicWidget !== false;
    widget.hidden = !enabled;
    attr(widget, "aria-hidden", String(!enabled));
    if (!enabled) {
      widget.classList.remove("is-dragging");
      return;
    }
    applyMusicPosition();
    applyMusicCollapsed();
  }

  function setupMusicWidgetDrag() {
    const handle = byId("musicDragHandle");
    const widget = byId("musicWidget");
    if (!handle || !widget || handle.getAttribute("data-drag-bound") === "true") return;
    handle.setAttribute("data-drag-bound", "true");
    let drag = null;
    const start = function (event) {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      const target = event.target && event.target.closest ? event.target : null;
      if (target && target.closest("button, a, input, select, textarea")) return;
      const rect = widget.getBoundingClientRect();
      drag = {
        pointerId: event.pointerId,
        offsetX: event.clientX - rect.left,
        offsetY: event.clientY - rect.top,
        left: rect.left,
        top: rect.top,
        moved: false
      };
      widget.classList.add("is-dragging");
      if (typeof handle.setPointerCapture === "function" && event.pointerId !== undefined) {
        try { handle.setPointerCapture(event.pointerId); } catch (error) {   }
      }
      if (typeof event.preventDefault === "function") event.preventDefault();
    };
    const move = function (event) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const next = clampMusicPosition(event.clientX - drag.offsetX, event.clientY - drag.offsetY);
      drag.left = next.left;
      drag.top = next.top;
      drag.moved = true;
      widget.classList.add("has-position");
      widget.style.left = next.left + "px";
      widget.style.top = next.top + "px";
      widget.style.right = "auto";
      widget.style.bottom = "auto";
      if (typeof event.preventDefault === "function") event.preventDefault();
    };
    const finish = function (event) {
      if (!drag || (event && event.pointerId !== undefined && event.pointerId !== drag.pointerId)) return;
      const moved = drag.moved;
      const left = drag.left;
      const top = drag.top;
      drag = null;
      widget.classList.remove("is-dragging");
      if (typeof handle.releasePointerCapture === "function" && event && event.pointerId !== undefined) {
        try { handle.releasePointerCapture(event.pointerId); } catch (error) {   }
      }
      if (moved) {
        app.media.position = clampMusicPosition(left, top);
        saveMusicPosition();
      }
    };
    handle.addEventListener("pointerdown", start);
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);
    handle.addEventListener("lostpointercapture", function () { finish(null); });
    window.addEventListener("resize", function () { applyMusicPosition(); });
  }

  function applyMusicCollapsed() {
    const widget = byId("musicWidget");
    const toggle = byId("musicCollapse");
    if (!widget) return;
    const collapsed = Boolean(app.media.collapsed);
    widget.classList.toggle("is-collapsed", collapsed);
    if (toggle) {
      attr(toggle, "aria-expanded", String(!collapsed));
      const label = collapsed ? "Expand music widget" : "Minimize music widget";
      attr(toggle, "aria-label", label);
      toggle.title = label;
      if (typeof toggle.replaceChildren === "function") {
        const icon = el("span", "icon");
        icon.appendChild(makeIcon(collapsed ? "chevronUp" : "chevronDown"));
        toggle.replaceChildren(icon);
      }
    }
  }

  function toggleMusicCollapsed() {
    app.media.collapsed = !app.media.collapsed;
    saveMusicCollapsed();
    applyMusicCollapsed();
    applyMusicPosition();
    announce(app.media.collapsed ? "Music widget minimized." : "Music widget expanded.");
  }

  function updateMusicProgress() {
    const status = app.media.status;
    const session = status && status.available && isRecord(status.session) ? status.session : null;
    const fill = byId("musicProgressFill");
    const bar = byId("musicProgress");
    const positionLabel = byId("musicPosition");
    if (!fill || !bar || !positionLabel) return;
    if (!session) {
      fill.style.width = "0%";
      attr(bar, "aria-valuenow", "0");
      positionLabel.textContent = "0:00";
      return;
    }
    let position = toNumber(session.position) || 0;
    const duration = Math.max(0, toNumber(session.duration) || 0);
    if (session.playing && app.media.progressAt) {
      position = app.media.progressPos + (Date.now() - app.media.progressAt) / 1000;
    }
    position = duration > 0 ? Math.min(Math.max(0, position), duration) : Math.max(0, position);
    const percent = duration > 0 ? Math.max(0, Math.min(100, (position / duration) * 100)) : 0;
    fill.style.width = percent.toFixed(1) + "%";
    attr(bar, "aria-valuenow", String(Math.round(percent)));
    positionLabel.textContent = formatMediaTime(position);
  }

  function currentMusicSession() {
    const payload = isRecord(app.media.status) ? app.media.status : null;
    return payload && payload.available && isRecord(payload.session) ? payload.session : null;
  }

  function musicArtKey(session) {
    if (!session) return "";
    return [textValue(session.title), textValue(session.artist), textValue(session.album)].join("\u0001");
  }

  function applyMusicArt() {
    const art = byId("musicArt");
    const img = byId("musicArtImg");
    if (!art || !img) return;
    const key = musicArtKey(currentMusicSession());
    const url = key && app.media.artKey === key ? app.media.artUrl : "";
    const hasArt = Boolean(url);
    art.classList.toggle("has-art", hasArt);
    if (hasArt) {
      if (img.getAttribute("src") !== url) img.src = url;
      img.hidden = false;
    } else {
      img.hidden = true;
      if (img.getAttribute("src")) img.removeAttribute("src");
    }
  }

  function ensureMusicArt(session) {
    const key = musicArtKey(session);
    if (!key) return;
    if (app.media.artKey === key) {
      if (app.media.artLoading || app.media.artUrl) return;
      if (app.media.artMissAt && Date.now() - app.media.artMissAt < 60000) return;
    }
    app.media.artKey = key;
    app.media.artUrl = "";
    app.media.artMissAt = 0;
    app.media.artLoading = true;
    const seq = (app.media.artSeq += 1);
    const query = "?title=" + encodeURIComponent(textValue(session.title)) + "&artist=" + encodeURIComponent(textValue(session.artist));
    requestJSON(MEDIA_ART_URL + query).then(function (payload) {
      if (seq !== app.media.artSeq || app.media.artKey !== key) return;
      app.media.artLoading = false;
      const artwork = payload && payload.ok ? textValue(payload.artwork) : "";
      if (artwork && /^(?:https:\/\/|data:image\/)/i.test(artwork)) {
        app.media.artUrl = artwork;
      } else {
        app.media.artMissAt = Date.now();
      }
      applyMusicArt();
    }).catch(function () {
      if (seq !== app.media.artSeq || app.media.artKey !== key) return;
      app.media.artLoading = false;
      app.media.artMissAt = Date.now();
      applyMusicArt();
    });
  }

  function handleMusicArtError() {
    if (!app.media.artUrl) return;
    app.media.artUrl = "";
    app.media.artMissAt = Date.now();
    applyMusicArt();
  }

  function renderMusicWidget() {
    const widget = byId("musicWidget");
    if (!widget || app.prefs.musicWidget === false) return;
    const payload = isRecord(app.media.status) ? app.media.status : {};
    const session = payload.available && isRecord(payload.session) ? payload.session : null;
    ensureMusicArt(session);
    applyMusicArt();
    const titleEl = byId("musicTitle");
    const artistEl = byId("musicArtist");
    const kicker = byId("musicKicker");
    const appLabel = byId("musicAppLabel");
    const play = byId("musicPlay");
    const prev = byId("musicPrev");
    const next = byId("musicNext");
    const duration = session ? Math.max(0, toNumber(session.duration) || 0) : 0;
    let state = "idle";
    if (session) state = session.playing ? "playing" : "paused";
    else if (app.media.error) state = "unavailable";
    widget.dataset.state = state;
    if (kicker) {
      if (state === "playing") kicker.textContent = "Now playing";
      else if (state === "paused") kicker.textContent = "Paused";
      else if (state === "unavailable") kicker.textContent = "Music Unavailable";
      else kicker.textContent = "Music";
    }
    if (titleEl) {
      titleEl.textContent = session ? (textValue(session.title) || "Unknown title") : (state === "unavailable" ? "Music unavailable" : "Nothing playing");
      titleEl.title = titleEl.textContent;
    }
    if (artistEl) {
      if (session) {
        const bits = [textValue(session.artist), textValue(session.album)].filter(Boolean);
        artistEl.textContent = bits.length ? bits.join(" \u00b7 ") : (textValue(session.app) || "Media");
      } else {
        artistEl.textContent = state === "unavailable" ? (app.media.error || "Could not reach the Windows media session.") : "Start music in Helium or another app.";
      }
      artistEl.title = artistEl.textContent;
    }
    if (appLabel) appLabel.textContent = session && !session.playing ? "Paused" : "";
    if (play) {
      play.disabled = !session || app.media.actionBusy || (!session.canPlay && !session.canPause);
      const label = session && session.playing ? "Pause" : "Play";
      attr(play, "aria-label", label);
      play.title = label;
      play.replaceChildren(makeIcon(session && session.playing ? "pause" : "play"));
      play.classList.toggle("is-playing", Boolean(session && session.playing));
    }
    if (prev) prev.disabled = !session || app.media.actionBusy || !session.canPrevious;
    if (next) next.disabled = !session || app.media.actionBusy || !session.canNext;
    const durationEl = byId("musicDuration");
    if (durationEl) durationEl.textContent = formatMediaTime(duration);
    updateMusicProgress();
  }

  async function pollMedia() {
    if (!app.auth.unlocked || app.media.loading) return;
    if (app.prefs.musicWidget === false && !audioAutoEqualizerOn()) {
      if (app.media.status) {
        app.media.status = null;
        app.media.error = "";
        syncAudioBackground();
        updateThemeAudioUi();
      }
      return;
    }
    const seq = (app.media.seq += 1);
    app.media.loading = true;
    const keepLast = function () {
      if (!app.media.lastGood || !app.media.lastGoodAt) return false;
      if (Date.now() - app.media.lastGoodAt >= MEDIA_STALE_GRACE_MS) return false;
      app.media.status = app.media.lastGood;
      app.media.error = "";
      return true;
    };
    try {
      const payload = await requestJSON(MEDIA_URL);
      if (seq !== app.media.seq) return;
      const nextStatus = isRecord(payload) ? payload : null;
      const nextSession = nextStatus && nextStatus.available && isRecord(nextStatus.session) ? nextStatus.session : null;
      if (nextSession) {
        const previous = currentMusicSession();
        const sameTrack = Boolean(previous && musicArtKey(previous) === musicArtKey(nextSession));
        const held = Boolean(nextStatus.held);
        app.media.status = nextStatus;
        app.media.error = "";
        if (!held) {
          app.media.lastGood = nextStatus;
          app.media.lastGoodAt = Date.now();
        }

        if (!(held && sameTrack)) {
          app.media.progressPos = toNumber(nextSession.position) || 0;
          app.media.progressAt = nextSession.playing ? Date.now() : 0;
        }
      } else if (!keepLast()) {
        app.media.status = nextStatus;
        app.media.error = textValue(nextStatus && nextStatus.error) || "Media session unavailable.";
        app.media.progressPos = 0;
        app.media.progressAt = 0;
      }
    } catch (error) {
      if (seq !== app.media.seq) return;
      if (!keepLast()) {
        app.media.status = null;
        app.media.error = errorMessage(error) || "Media session unavailable.";
        app.media.progressPos = 0;
        app.media.progressAt = 0;
      }
    } finally {
      if (seq === app.media.seq) {
        app.media.loading = false;
        renderMusicWidget();
        syncAudioBackground();
        updateThemeAudioUi();
      }
    }
  }

  async function triggerMediaAction(action) {
    if (app.media.actionBusy) return;
    if (["playpause", "previous", "next"].indexOf(action) < 0) return;
    if (!app.media.status || !app.media.status.available) return;
    app.media.actionBusy = true;
    renderMusicWidget();
    try {
      const result = await requestJSON(MEDIA_ACTION_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: action })
      });
      if (!result || result.ok !== true) throw new Error(firstString(result && result.error) || "The media action was not accepted.");
      const session = app.media.status && isRecord(app.media.status.session) ? app.media.status.session : null;
      if (action === "playpause" && session) {
        session.playing = !session.playing;
        session.status = session.playing ? "Playing" : "Paused";
        app.media.progressPos = toNumber(session.position) || 0;
        app.media.progressAt = session.playing ? Date.now() : 0;
      }
      announce(action === "playpause" ? (session && session.playing ? "Playing." : "Paused.") : (action === "next" ? "Next track." : "Previous track."));
    } catch (error) {
      announce("Media control failed: " + errorMessage(error));
    } finally {
      app.media.actionBusy = false;
      renderMusicWidget();
      syncAudioBackground();
      updateThemeAudioUi();
    }
    window.setTimeout(function () { if (app.auth.unlocked) pollMedia(); }, 300);
  }

  function startMediaPolling() {
    if (app.media.started) return;
    app.media.started = true;
    const artImg = byId("musicArtImg");
    if (artImg && !artImg._harborArtBound && typeof artImg.addEventListener === "function") {
      artImg._harborArtBound = true;
      artImg.addEventListener("error", handleMusicArtError);
    }
    applyMusicWidgetSetting();
    pollMedia();
    app.pollTimers.push(window.setInterval(pollMedia, 2000));
    app.pollTimers.push(window.setInterval(updateMusicProgress, 500));
  }

  function buildChatView(view) {
    app.chat.dom = null;
    app.chat.attachmentTray = null;
    const compactRail = chatRailCompact();
    const railLabels = chatRailLabels();
    const workspace = el("div", "workspace");
    workspace.classList.toggle("is-session-open", Boolean(app.chat.sessionOpen));
    workspace.classList.toggle("is-chat-list-open", Boolean(app.chat.listOpen));
    workspace.classList.toggle("is-rail-closed", !app.chat.railOpen);
    const backdrop = el("button", "workspace-backdrop chat-backdrop", "");
    backdrop.type = "button";
    attr(backdrop, "aria-label", "Close panel");
    backdrop.tabIndex = -1;
    backdrop.addEventListener("click", function () {
      if (app.chat.sessionOpen) toggleChatPanel(false);
      if (app.chat.listOpen) setChatListOpen(false);
    });
    workspace.appendChild(backdrop);
    const layout = el("div", "chat-layout");
    const sidebar = el("aside", "chat-sidebar");
    sidebar.id = "chatSidebar";
    attr(sidebar, "aria-label", "Conversations");
    const sideHead = el("div", "chat-sidebar-head");
    sideHead.appendChild(el("h2", "chat-sidebar-title", "Conversations"));
    const sideActions = el("div", "chat-sidebar-actions");
    const newButton = el("button", "btn btn-sm chat-new-btn");
    newButton.type = "button";
    newButton.title = "Start a new chat (" + keybindLabel("newChat") + ")";
    newButton.appendChild(makeIcon("plus"));
    newButton.appendChild(el("span", "", "New"));
    newButton.addEventListener("click", openNewChatHome);
    sideActions.appendChild(newButton);
    const refreshList = el("button", "icon-btn chat-list-refresh", "");
    refreshList.type = "button";
    attr(refreshList, "aria-label", "Reload conversations");
    refreshList.title = "Reload conversations";
    refreshList.appendChild(makeIcon("refresh"));
    refreshList.addEventListener("click", function () { loadConversations(true); });
    sideActions.appendChild(refreshList);
    const closeSide = el("button", "icon-btn chat-list-close", "");
    closeSide.type = "button";
    attr(closeSide, "aria-label", railLabels.close);
    closeSide.title = railLabels.close;
    attr(closeSide, "aria-controls", "chatSidebar");
    attr(closeSide, "aria-expanded", String(railLabels.expanded));
    closeSide.appendChild(makeIcon("close"));
    closeSide.addEventListener("click", function () {
      if (chatRailCompact()) {
        setChatListOpen(false);
        return;
      }
      setChatRailOpen(false);
    });
    sideActions.appendChild(closeSide);
    sideHead.appendChild(sideActions);
    sidebar.appendChild(sideHead);
    const sortRow = el("div", "chat-sort-row");
    sortRow.appendChild(el("span", "chat-sort-label", "Sort"));
    const sortSelect = el("select", "chat-sort");
    attr(sortSelect, "aria-label", "Sort conversations");
    sortSelect.title = "Sort conversations";
    [["newest", "Newest first"], ["oldest", "Oldest first"], ["model", "Model A\u2013Z"], ["title", "Title A\u2013Z"]].forEach(function (item) {
      const option = el("option", "", item[1]);
      option.value = item[0];
      sortSelect.appendChild(option);
    });
    sortSelect.value = app.chat.sort || "newest";
    sortSelect.addEventListener("change", function () {
      app.chat.sort = sortSelect.value;
      app.prefs.chatSort = app.chat.sort;
      savePrefs();
      renderChatList(false);
    });
    sortRow.appendChild(sortSelect);
    sidebar.appendChild(sortRow);
    const search = el("input", "chat-search");
    search.type = "search";
    search.placeholder = "Search conversations";
    search.value = app.chat.query || "";
    attr(search, "aria-label", "Search conversations");
    search.addEventListener("input", function () { app.chat.query = search.value; renderChatList(false); });
    sidebar.appendChild(search);
    const list = el("div", "chat-list");
    sidebar.appendChild(list);
    layout.appendChild(sidebar);
    layout.classList.toggle("is-chat-list-open", Boolean(app.chat.listOpen));
    layout.classList.toggle("is-sidebar-open", Boolean(app.chat.listOpen));
    layout.classList.toggle("is-drawer-open", Boolean(app.chat.listOpen));
    layout.classList.toggle("is-session-open", Boolean(app.chat.sessionOpen));
    layout.classList.toggle("is-rail-closed", !app.chat.railOpen);
    sidebar.classList.toggle("is-open", Boolean(app.chat.listOpen));
    if (!app.chat.railOpen && !compactRail) attr(sidebar, "aria-hidden", "true");

    const main = el("section", "chat-main");
    attr(main, "aria-label", "Conversation");
    const listToggle = el("button", "btn btn-sm chat-sidebar-toggle", "");
    listToggle.type = "button";
    attr(listToggle, "aria-label", railLabels.railToggle);
    attr(listToggle, "aria-controls", "chatSidebar");
    attr(listToggle, "aria-expanded", String(railLabels.expanded));
    listToggle.title = railLabels.railToggle;
    listToggle.appendChild(makeIcon("menu"));
    listToggle.appendChild(el("span", "", "Chats"));
    listToggle.addEventListener("click", function () {
      if (window.matchMedia("(max-width: 980px)").matches) {
        setChatListOpen(!app.chat.listOpen);
        return;
      }
      setChatRailOpen(true);
    });
    main.appendChild(listToggle);
    layout.appendChild(main);
    workspace.appendChild(layout);
    view.appendChild(workspace);
    app.chat.dom = { list: list, main: main };
    renderChatList();
    if (!app.chat.conversations && !app.chat.loadingList) loadConversations();

    if (!app.chat.provider || !app.chat.threadId) {
      main.appendChild(buildNewChatHome());
      return;
    }
    if (app.chat.loading && !app.chat.conversation) {
      const loading = el("div", "loading-state");
      attr(loading, "role", "status");
      loading.appendChild(el("span", "loader"));
      loading.appendChild(el("span", "", "Loading conversation"));
      main.appendChild(loading);
      return;
    }
    if (app.chat.error && !app.chat.conversation) {
      const retry = el("button", "btn", "Retry");
      retry.type = "button";
      retry.addEventListener("click", function () { loadConversation(app.chat.provider, app.chat.threadId); });
      main.appendChild(createEmptyState("Could not load conversation", app.chat.error, retry));
      return;
    }
    const conversation = app.chat.conversation;
    if (!conversation) {
      if (!app.chat.loading) loadConversation(app.chat.provider, app.chat.threadId);
      main.appendChild(el("div", "loading-state", "Loading conversation\u2026"));
      return;
    }
    const head = el("header", "chat-head");
    const headCopy = el("div", "chat-head-copy");
    const titleRow = el("div", "chat-title-row");
    const title = el("h2", "chat-title", textValue(conversation.title) || "Conversation");
    title.title = "Double-click to rename";
    title.addEventListener("dblclick", function (event) { event.preventDefault(); startChatTitleEdit(); });
    const renameTitle = el("button", "icon-btn chat-title-edit");
    renameTitle.type = "button";
    attr(renameTitle, "aria-label", "Rename chat title");
    renameTitle.title = "Rename chat title";
    renameTitle.appendChild(makeIcon("edit"));
    renameTitle.addEventListener("click", startChatTitleEdit);
    titleRow.appendChild(title);
    titleRow.appendChild(renameTitle);
    headCopy.appendChild(titleRow);
    head.appendChild(headCopy);
    main.appendChild(head);

    const modelBar = el("div", "chat-model-bar");
    attr(modelBar, "aria-label", "Model and provider");

    const body = el("div", "chat-body");
    const messages = el("div", "chat-messages");
    attr(messages, "aria-live", "polite");
    attr(messages, "tabindex", "0");
    attr(messages, "aria-label", "Chat messages. Right-click for actions.");
    messages.addEventListener("contextmenu", function (event) { openChatContextMenu(event, messages); });
    messages.addEventListener("scroll", handleChatScroll, { passive: true });
    messages.addEventListener("keydown", function (event) {
      if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
        event.preventDefault();
        const rect = messages.getBoundingClientRect();
        openChatContextMenu({ target: messages, clientX: rect.left + 32, clientY: rect.top + 32, preventDefault: function () {} }, messages);
      }
    });
    const jumpLatest = el("button", "chat-jump-latest");
    jumpLatest.type = "button";
    jumpLatest.hidden = true;
    jumpLatest.title = "Jump to the latest message";
    jumpLatest.appendChild(makeIcon("arrowDown"));
    jumpLatest.appendChild(el("span", "", "Jump to latest"));
    jumpLatest.addEventListener("click", function () { scrollChatToLatest(); });
    body.appendChild(messages);
    const side = el("aside", "chat-side-panels");
    side.id = "chatSessionPanel";
    attr(side, "aria-label", "Session and usage");
    const sessionHead = el("div", "chat-side-panels-head");
    sessionHead.appendChild(el("span", "chat-side-panels-title", "Session"));
    const sideClose = el("button", "icon-btn chat-session-close", "");
    sideClose.type = "button";
    attr(sideClose, "aria-label", "Close session details");
    sideClose.appendChild(makeIcon("close"));
    sideClose.addEventListener("click", function () { toggleChatPanel(false); });
    sessionHead.appendChild(sideClose);
    side.appendChild(sessionHead);
    const sessionPanel = el("section", "chat-side-panel chat-session-panel");
    sessionPanel.appendChild(el("h3", "chat-side-title", "Session & usage"));
    const session = el("div", "chat-session-body");
    sessionPanel.appendChild(session);
    side.appendChild(sessionPanel);
    const activityPanel = el("section", "chat-side-panel");
    activityPanel.appendChild(el("h3", "chat-side-title", "What is happening"));
    const activity = el("div", "chat-activity-list");
    activityPanel.appendChild(activity);
    side.appendChild(activityPanel);
    const changesPanel = el("section", "chat-side-panel");
    changesPanel.appendChild(el("h3", "chat-side-title", "Changes"));
    const changes = el("div", "agent-card-files chat-changes");
    changesPanel.appendChild(changes);
    side.appendChild(changesPanel);
    body.appendChild(side);
    body.appendChild(jumpLatest);
    main.appendChild(body);

    const composer = el("div", "chat-composer-wrap");
    main.appendChild(composer);
    app.chat.dom = { list: list, main: main, title: title, titleRow: titleRow, titleInput: null, modelBar: modelBar, session: session, body: body, messages: messages, jumpLatest: jumpLatest, activity: activity, changes: changes };
    app.chat.followBottom = true;
    app.chat.lastScrollTop = 0;
    applyChatPanelState(body);
    renderChatComposer(composer, conversation);
    renderChatModelBar(conversation, true);
    updateChatDom(conversation, { forceScroll: true });
  }

  async function loadConversations(force) {
    if (app.chat.loadingList && !force) return;
    app.chat.loadingList = true;
    app.chat.listError = null;
    try {
      const payload = await requestJSON(CONVERSATIONS_URL);
      if (!isRecord(payload) || !Array.isArray(payload.conversations)) throw new Error("The server sent unexpected conversation data.");
      app.chat.conversations = payload.conversations;
    } catch (error) {
      app.chat.listError = errorMessage(error);
    } finally {
      app.chat.loadingList = false;
      if (app.section === "chat") {
        if (app.chat.dom && app.chat.dom.list) renderChatList();
        else renderContent();
      } else if (app.section === "agents") {
        renderContent();
      }
    }
  }

  async function loadConversation(provider, id) {
    app.chat.fetchSeq = (app.chat.fetchSeq || 0) + 1;
    app.chat.fetching = false;
    app.chat.modelVersion = 0;
    app.chat.detailState = {};
    app.chat.provider = textValue(provider).toLowerCase();
    app.chat.threadId = textValue(id);
    app.chat.loading = true;
    app.chat.error = null;
    app.chat.conversation = null;
    app.chat.lastMessageCount = 0;
    app.chat.lastConversationKey = "";
    app.chat.followBottom = true;
    app.chat.lastScrollTop = 0;
    cancelChatBottomScroll();
    if (app.section === "chat") renderContent();
    try {
      const payload = await requestJSON(CHAT_URL + "?provider=" + encodeURIComponent(app.chat.provider) + "&id=" + encodeURIComponent(app.chat.threadId));
      if (!isRecord(payload)) throw new Error("The server sent unexpected chat data.");
      if (app.chat.provider === payload.provider && app.chat.threadId === payload.id) {
        app.chat.conversation = payload;
      }
    } catch (error) {
      app.chat.error = errorMessage(error);
    } finally {
      app.chat.loading = false;
      if (app.section === "chat") renderContent();
      if (app.section === "chat" && app.chat.conversation) maybeDispatchQueue(app.chat.conversation);
    }
  }

  async function refreshChat(force) {
    if (app.section !== "chat" || !app.chat.provider || !app.chat.threadId) return;
    if (app.chat.fetching && !force) return;
    if (!app.chat.conversation && !force) return;
    const requestSeq = (app.chat.fetchSeq = (app.chat.fetchSeq || 0) + 1);
    const modelVersion = app.chat.modelVersion || 0;
    app.chat.fetching = true;
    try {
      const payload = await requestJSON(CHAT_URL + "?provider=" + encodeURIComponent(app.chat.provider) + "&id=" + encodeURIComponent(app.chat.threadId));
      if (!isRecord(payload)) return;
      if (app.chat.provider !== payload.provider || app.chat.threadId !== payload.id) return;
      if (requestSeq !== app.chat.fetchSeq) return;
      if ((app.chat.modelVersion || 0) !== modelVersion) return;
      const previous = app.chat.conversation;
      app.chat.conversation = payload;
      app.chat.error = null;
      if (app.section === "chat") {
        if (!app.chat.dom || !app.chat.dom.main || !previous) renderContent();
        else updateChatDom(payload);
      }
      maybeDispatchQueue(payload);
    } catch (error) {
      if (force && requestSeq === app.chat.fetchSeq) { app.chat.error = errorMessage(error); updateChatComposerState(); }
    } finally {
      if (requestSeq === app.chat.fetchSeq) app.chat.fetching = false;
    }
  }

  function isConversationRunning(conversation) {
    if (!conversation) return false;
    return Boolean(conversation.running || conversation.status === "running");
  }

  function chatQueueKey(conversation) {
    if (!conversation) return "";
    return textValue(conversation.provider).toLowerCase() + "::" + textValue(conversation.id);
  }

  function chatQueueItems(conversation) {
    const key = chatQueueKey(conversation);
    if (!key) return [];
    if (!isRecord(app.chat.queues)) app.chat.queues = {};
    if (!Array.isArray(app.chat.queues[key])) app.chat.queues[key] = [];
    return app.chat.queues[key];
  }

  function loadChatQueues() {
    try {
      const raw = JSON.parse(window.localStorage.getItem(CHAT_QUEUES_KEY) || "{}");
      const queues = {};
      if (isRecord(raw)) {
        Object.keys(raw).forEach(function (key) {
          if (!Array.isArray(raw[key])) return;
          const items = raw[key].filter(isRecord).map(function (item) {
            return {
              id: textValue(item.id) || "q-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
              text: typeof item.text === "string" ? item.text : "",
              attachments: Array.isArray(item.attachments) ? item.attachments.filter(isRecord).map(function (file) {
                return { id: textValue(file.id), name: textValue(file.name), size: Number(file.size) || 0, mime: textValue(file.mime) };
              }).filter(function (file) { return file.id; }) : [],
              createdAt: textValue(item.createdAt) || new Date().toISOString()
            };
          }).filter(function (item) { return item.text.trim() || item.attachments.length; });
          if (items.length) queues[key] = items;
        });
      }
      app.chat.queues = queues;
    } catch (error) {
      app.chat.queues = {};
    }
  }

  function saveChatQueues() {
    try {
      const queues = {};
      Object.keys(app.chat.queues || {}).forEach(function (key) {
        const items = app.chat.queues[key];
        if (Array.isArray(items) && items.length) queues[key] = items;
      });
      if (Object.keys(queues).length) window.localStorage.setItem(CHAT_QUEUES_KEY, JSON.stringify(queues));
      else window.localStorage.removeItem(CHAT_QUEUES_KEY);
    } catch (error) {   }
  }

  function renderChatQueue(options) {
    const domChat = app.chat.dom;
    const host = domChat && domChat.queue;
    if (!host) return;
    const opts = options || {};
    const hadEditFocus = Boolean(document.activeElement && host.contains(document.activeElement) && document.activeElement.classList && document.activeElement.classList.contains("chat-queue-input"));
    const conversation = app.chat.conversation;
    const items = conversation ? chatQueueItems(conversation) : [];
    const running = isConversationRunning(conversation) || app.chat.sending;


    const signature = JSON.stringify([
      conversation ? chatQueueKey(conversation) : "",
      items.map(function (item) {
        return [item.id, item.text, Array.isArray(item.attachments) ? item.attachments.length : 0];
      }),
      app.chat.queueEditingId,
      running,
      Boolean(app.chat.queueBusy)
    ]);
    if (!opts.focus && host.dataset.queueSignature === signature) return;
    host.dataset.queueSignature = signature;
    host.replaceChildren();
    host.hidden = !items.length;
    if (!items.length) {
      app.chat.queueEditingId = null;
      app.chat.queueEditDraft = null;
      return;
    }
    const panel = el("div", "chat-queue-panel");
    const head = el("div", "chat-queue-head");
    head.appendChild(el("span", "chat-queue-title", "Queued (" + items.length + ")"));
    const clear = el("button", "chat-queue-clear", "Clear all");
    clear.type = "button";
    clear.disabled = app.chat.queueBusy;
    clear.addEventListener("click", clearChatQueue);
    head.appendChild(clear);
    panel.appendChild(head);
    const list = el("ol", "chat-queue-list");
    items.forEach(function (item, index) {
      const editing = app.chat.queueEditingId === item.id;
      const row = el("li", "chat-queue-item" + (editing ? " is-editing" : ""));
      row.appendChild(el("span", "chat-queue-index", String(index + 1)));
      if (editing) {
        const editor = el("div", "chat-queue-editor");
        const area = el("textarea", "chat-queue-input");
        area.rows = 2;
        area.value = app.chat.queueEditDraft !== null && app.chat.queueEditDraft !== undefined ? app.chat.queueEditDraft : (item.text || "");
        attr(area, "aria-label", "Edit queued message " + (index + 1));
        area.addEventListener("input", function () { app.chat.queueEditDraft = area.value; });
        area.addEventListener("keydown", function (event) {
          if (event.key === "Escape") { event.preventDefault(); cancelChatQueueEdit(); }
          if (event.isComposing || event.keyCode === 229) return;
          if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); saveChatQueueEdit(item.id); }
        });
        editor.appendChild(area);
        const actions = el("div", "chat-queue-actions");
        const save = el("button", "btn btn-sm chat-queue-save", "Save");
        save.type = "button";
        save.addEventListener("click", function () { saveChatQueueEdit(item.id); });
        const cancel = el("button", "btn btn-sm chat-queue-cancel", "Cancel");
        cancel.type = "button";
        cancel.addEventListener("click", cancelChatQueueEdit);
        actions.appendChild(save);
        actions.appendChild(cancel);
        editor.appendChild(actions);
        row.appendChild(editor);
      } else {
        const copy = el("div", "chat-queue-copy");
        copy.appendChild(el("div", "chat-queue-text", item.text || "Please review the attached files."));
        if (item.attachments && item.attachments.length) {
          copy.appendChild(el("div", "chat-queue-files", item.attachments.map(function (file) { return file.name || "file"; }).join(", ")));
        }
        row.appendChild(copy);
        const actions = el("div", "chat-queue-actions");
        const sendNow = el("button", "chat-queue-btn chat-queue-send", running ? "Interrupt & send" : "Send now");
        sendNow.type = "button";
        sendNow.disabled = app.chat.queueBusy || app.chat.sending;
        sendNow.addEventListener("click", function () { sendQueuedNow(item.id); });
        const edit = el("button", "chat-queue-btn chat-queue-edit", "Edit");
        edit.type = "button";
        edit.disabled = app.chat.queueBusy;
        edit.addEventListener("click", function () { startChatQueueEdit(item.id); });
        const remove = el("button", "chat-queue-btn chat-queue-delete", "Delete");
        remove.type = "button";
        remove.disabled = app.chat.queueBusy;
        remove.addEventListener("click", function () { deleteChatQueueItem(item.id); });
        actions.appendChild(sendNow);
        actions.appendChild(edit);
        actions.appendChild(remove);
        row.appendChild(actions);
      }
      list.appendChild(row);
    });
    panel.appendChild(list);
    host.appendChild(panel);
    if (opts.focus || hadEditFocus) {
      const area = host.querySelector(".chat-queue-input");
      if (area) {
        area.focus({ preventScroll: true });
        const end = area.value.length;
        try { area.setSelectionRange(end, end); } catch (error) {   }
      }
    }
  }

  function startChatQueueEdit(id) {
    app.chat.queueEditingId = id;
    const items = app.chat.conversation ? chatQueueItems(app.chat.conversation) : [];
    const item = items.find(function (entry) { return entry.id === id; });
    app.chat.queueEditDraft = item ? (item.text || "") : "";
    renderChatQueue({ focus: true });
  }

  function cancelChatQueueEdit() {
    app.chat.queueEditingId = null;
    app.chat.queueEditDraft = null;
    renderChatQueue();
  }

  function saveChatQueueEdit(id) {
    const items = app.chat.conversation ? chatQueueItems(app.chat.conversation) : [];
    const item = items.find(function (entry) { return entry.id === id; });
    if (!item) { cancelChatQueueEdit(); return; }
    const next = typeof app.chat.queueEditDraft === "string" ? app.chat.queueEditDraft.trim() : textValue(item.text);
    if (!next && !(item.attachments && item.attachments.length)) {
      app.chat.error = "Write a message first.";
      updateChatComposerState();
      announce("Write a message first.");
      return;
    }
    item.text = next;
    app.chat.queueEditingId = null;
    app.chat.queueEditDraft = null;
    app.chat.error = null;
    saveChatQueues();
    renderChatQueue();
    updateChatComposerState();
    announce("Queued message updated.");
  }

  function deleteChatQueueItem(id) {
    const conversation = app.chat.conversation;
    if (!conversation) return;
    const items = chatQueueItems(conversation);
    const index = items.findIndex(function (entry) { return entry.id === id; });
    if (index < 0) return;
    items.splice(index, 1);
    if (app.chat.queueEditingId === id) { app.chat.queueEditingId = null; app.chat.queueEditDraft = null; }
    saveChatQueues();
    renderChatQueue();
    announce("Queued message deleted.");
  }

  function clearChatQueue() {
    const conversation = app.chat.conversation;
    if (!conversation) return;
    const key = chatQueueKey(conversation);
    if (isRecord(app.chat.queues)) delete app.chat.queues[key];
    app.chat.queueEditingId = null;
    app.chat.queueEditDraft = null;
    saveChatQueues();
    renderChatQueue();
    announce("Queue cleared.");
  }

  async function interruptChatMessage(options) {
    const opts = options || {};
    const conversation = app.chat.conversation;
    if (!conversation || app.chat.queueBusy) return false;
    app.chat.queueBusy = true;
    app.chat.error = null;
    updateChatComposerState();
    renderChatQueue();
    try {
      const result = await requestJSON(CHAT_INTERRUPT_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        timeoutMs: 60000,
        body: JSON.stringify({ provider: conversation.provider, threadId: conversation.id })
      });
      if (!result || result.ok !== true) throw new Error(firstString(result && result.error, result && result.message) || "The run was not interrupted.");
      if (!opts.silent) {
        app.chat.queuePausedKey = chatQueueKey(conversation);
        announce("Run interrupted.");
      }
      conversation.running = false;
      if (conversation.status === "running") conversation.status = "interrupted";
      const stillCurrent = app.chat.conversation === conversation && app.chat.provider === conversation.provider && app.chat.threadId === conversation.id;
      if (stillCurrent && app.section === "chat" && app.chat.dom && app.chat.dom.main) {
        updateChatDom(conversation);
        window.setTimeout(function () { if (stillCurrent) refreshChat(true); }, 350);
      }
      return true;
    } catch (error) {
      app.chat.error = "Could not interrupt: " + errorMessage(error);
      updateChatComposerState();
      announce(app.chat.error);
      return false;
    } finally {
      app.chat.queueBusy = false;
      updateChatComposerState();
      renderChatQueue();
    }
  }

  async function sendQueuedNow(id) {
    const conversation = app.chat.conversation;
    if (!conversation || app.chat.queueBusy || app.chat.sending) return;
    const items = chatQueueItems(conversation);
    if (!items.some(function (entry) { return entry.id === id; })) return;
    app.chat.queuePausedKey = "";
    if (isConversationRunning(conversation)) {
      const stopped = await interruptChatMessage({ silent: true });
      if (!stopped) return;
    }
    if (app.chat.conversation !== conversation) return;
    const current = chatQueueItems(conversation);
    const index = current.findIndex(function (entry) { return entry.id === id; });
    if (index < 0) return;
    const picked = current.splice(index, 1)[0];
    if (app.chat.queueEditingId === id) { app.chat.queueEditingId = null; app.chat.queueEditDraft = null; }
    saveChatQueues();
    renderChatQueue();
    await submitChatMessage(conversation, picked.text, picked.attachments || [], { fromQueue: true, queueItem: picked });
  }

  function maybeDispatchQueue(conversation) {
    if (!conversation) return;
    if (app.chat.sending || app.chat.queueBusy) return;
    if (app.chat.conversation !== conversation || app.chat.provider !== conversation.provider || app.chat.threadId !== conversation.id) return;
    if (app.chat.queuePausedKey === chatQueueKey(conversation)) return;
    if (isConversationRunning(conversation)) return;
    const items = chatQueueItems(conversation);
    if (!items.length) return;
    const item = items.shift();
    if (app.chat.queueEditingId === item.id) { app.chat.queueEditingId = null; app.chat.queueEditDraft = null; }
    saveChatQueues();
    renderChatQueue();
    submitChatMessage(conversation, item.text, item.attachments || [], { fromQueue: true, queueItem: item });
  }

  function queueChatMessage(conversation, message, attachments) {
    const items = chatQueueItems(conversation);
    items.push({
      id: "q-" + Date.now() + "-" + Math.random().toString(36).slice(2, 7),
      text: message,
      attachments: attachments.slice(),
      createdAt: new Date().toISOString()
    });
    app.chat.error = null;
    app.chat.draft = "";
    const input = app.chat.dom && app.chat.dom.input;
    if (input && input.isConnected) input.value = "";
    clearChatAttachments();
    saveChatQueues();
    renderChatAttachments();
    renderChatQueue();
    updateChatComposerState();
    announce("Message queued.");
  }

  async function sendChatMessage() {
    if (app.chat.modelBusy) return;
    const conversation = app.chat.conversation;
    const input = app.chat.dom && app.chat.dom.input;
    const message = textValue(input ? input.value : app.chat.draft);
    const attachments = readyChatAttachments();
    if (!conversation || chatAttachmentsBusy() || (!message && !attachments.length)) return;
    if (isConversationRunning(conversation) || app.chat.sending) {
      queueChatMessage(conversation, message, attachments);
      return;
    }
    app.chat.queuePausedKey = "";
    await submitChatMessage(conversation, message, attachments, { fromQueue: false });
  }

  async function submitChatMessage(conversation, message, attachments, options) {
    if (app.chat.sending) return false;
    if (!conversation || (!message && !attachments.length)) return false;
    const opts = options || {};
    const fromQueue = Boolean(opts.fromQueue);
    const queuedItem = fromQueue ? (opts.queueItem || null) : null;
    const input = app.chat.dom && app.chat.dom.input;
    app.chat.sending = true;
    app.chat.error = null;
    conversation.localError = null;
    const stillCurrent = function () {
      return app.chat.conversation === conversation && app.chat.provider === conversation.provider && app.chat.threadId === conversation.id;
    };
    const optimistic = {
      id: "local-" + Date.now(),
      role: "user",
      text: message || "Please review the attached files.",
      attachments: attachments,
      createdAt: new Date().toISOString(),
      streaming: false
    };
    conversation.messages = Array.isArray(conversation.messages) ? conversation.messages : [];
    conversation.messages.push(optimistic);
    const sentPreviews = new Map();
    if (!fromQueue) {
      app.chat.draft = "";
      if (input) input.value = "";
      const sentIds = new Set(attachments.map(function (file) { return file.id; }));
      const keptAttachments = [];
      (app.chat.attachments || []).forEach(function (item) {
        if (item && sentIds.has(item.id)) {
          sentPreviews.set(item.id, item.previewUrl || "");
          disposeAttachmentPreview(item);
        } else {
          keptAttachments.push(item);
        }
      });
      app.chat.attachments = keptAttachments;
      renderChatAttachments();
    }
    updateChatDom(conversation, { forceScroll: !fromQueue || app.chat.followBottom !== false });
    renderChatQueue();
    try {
      const result = await requestJSON(CHAT_SEND_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        timeoutMs: 120000,
        body: JSON.stringify({ provider: conversation.provider, threadId: conversation.id, message: message, attachments: attachments })
      });
      if (!result || result.ok !== true) throw new Error(firstString(result && result.error, result && result.message) || "The message was not accepted.");
      announce(fromQueue ? "Queued message sent." : "Message sent.");
      app.chat.sending = false;
      if (stillCurrent()) {
        if (!fromQueue) {
          app.chat.draft = "";
          app.chat.error = null;
          app.chat.localError = null;
          if (input && input.isConnected) input.value = "";
          renderChatAttachments();
        }
        app.chat.error = null;
        app.chat.localError = null;
        conversation.localError = null;
        conversation.running = true;
        if (conversation.status) conversation.status = "running";
        renderChatQueue();
        updateChatComposerState();
        window.setTimeout(function () { if (stillCurrent()) refreshChat(true); }, 250);
      } else {
        updateChatComposerState();
      }
      loadConversations(true);
      return true;
    } catch (error) {
      app.chat.sending = false;
      const failure = errorMessage(error);
      if (!stillCurrent()) {
        updateChatComposerState();
        announce("Message failed: " + failure);
        return false;
      }
      app.chat.error = failure;
      app.chat.localError = app.chat.error;
      conversation.localError = app.chat.localError;
      conversation.messages = conversation.messages.filter(function (item) { return item !== optimistic; });
      if (fromQueue && queuedItem) {
        chatQueueItems(conversation).unshift(queuedItem);
        saveChatQueues();
        renderChatQueue();
      } else if (!fromQueue) {
        app.chat.draft = message;
        if (input && input.isConnected) input.value = message;
        const known = new Set((app.chat.attachments || []).map(function (item) { return item && item.id; }));
        attachments.slice().reverse().forEach(function (file) {
          if (file && file.id && !known.has(file.id)) {
            app.chat.attachments.unshift({ localId: "restore-" + file.id, id: file.id, name: file.name || "file", size: file.size || 0, mime: file.mime || "application/octet-stream", status: "ready", error: "", previewUrl: sentPreviews.get(file.id) || "" });
          }
        });
        renderChatAttachments();
      }
      updateChatDom(conversation);
      updateChatComposerState();
      announce("Message failed: " + app.chat.error);
      return false;
    }
  }

  function openConversation(provider, id) {
    const nextProvider = textValue(provider).toLowerCase();
    const nextId = textValue(id);
    if (!nextProvider || !nextId) { openNewChatHome(); return; }
    app.chat.fetchSeq = (app.chat.fetchSeq || 0) + 1;
    app.chat.fetching = false;
    app.chat.modelVersion = 0;
    app.chat.detailState = {};
    app.chat.provider = nextProvider;
    app.chat.threadId = nextId;
    app.chat.conversation = null;
    app.chat.error = null;
    app.chat.draft = "";
    clearChatAttachments();
    app.chat.attachmentTray = null;
    app.chat.modelError = null;
    app.chat.modelBusy = false;
    app.chat.queueEditingId = null;
    app.chat.queueEditDraft = null;
    app.chat.sessionOpen = false;
    app.chat.listOpen = false;
    app.chat.followBottom = true;
    app.chat.lastScrollTop = 0;
    cancelChatBottomScroll();
    if (app.section !== "chat") navigateTo("chat", false);
    else renderContent();
    if (!app.chat.conversations) loadConversations();
  }

  function openChatHome() {
    openNewChatHome();
  }

  function resolveProviderId(value) {
    const needle = normalizeKey(value);
    if (!needle) return "unknown";
    const all = catalogProviders().concat(stateProviders());
    const match = all.find(function (provider) {
      return [provider.id, provider.shortName, provider.name].some(function (candidate) {
        return normalizeKey(candidate) === needle;
      });
    });
    return textValue(match && match.id) || textValue(value) || "unknown";
  }

  function mergedModels() {
    const map = new Map();
    function add(model, fallbackProvider) {
      const id = textValue(model.id);
      const label = textValue(model.label) || textValue(model.name) || id || "Unnamed model";
      const providerValue = textValue(model.provider) || textValue(model.providerId) || textValue(model.providerName) || fallbackProvider;
      const providerId = resolveProviderId(providerValue);
      const key = normalizeKey(providerId) + "::" + (id || normalizeKey(label));
      const normalized = Object.assign({}, model, {
        id: id,
        label: label,
        provider: providerId
      });
      if (!map.has(key)) {
        map.set(key, normalized);
      } else {
        const existing = map.get(key);
        Object.keys(normalized).forEach(function (field) {
          const value = normalized[field];
          if (value !== null && value !== undefined && value !== "" &&
            (!Array.isArray(value) || value.length)) {
            existing[field] = value;
          }
        });
      }
    }
    catalogModels().forEach(function (model) {
      add(model, textValue(model.provider) || textValue(model.providerId));
    });
    stateProviders().forEach(function (provider) {
      asArray(provider.models).forEach(function (model) {
        add(model, provider.id || provider.name);
      });
    });
    return Array.from(map.values());
  }

  function modelProvidersFor(models) {
    const ids = new Map();
    catalogProviders().forEach(function (provider) {
      const id = textValue(provider.id);
      if (id) ids.set(id, providerMeta(id, provider.name));
    });
    models.forEach(function (model) {
      const id = textValue(model.provider) || "unknown";
      if (!ids.has(id)) ids.set(id, providerMeta(id, id));
    });
    stateProviders().forEach(function (provider) {
      const id = textValue(provider.id);
      if (id && !ids.has(id)) ids.set(id, providerMeta(id, provider.name));
    });
    return Array.from(ids.values());
  }

  function modelFamilyFor(model) {
    const explicit = textValue(model && model.family);
    if (explicit) return explicit;
    const text = (textValue(model && model.id) + " " + textValue(model && model.label)).toLowerCase();
    if (/deepseek/.test(text)) return "DeepSeek";
    if (/qwen/.test(text)) return "Qwen";
    if (/minimax/.test(text)) return "MiniMax";
    if (/glm|z-ai|zhipu/.test(text)) return "GLM";
    if (/claude|anthropic|fable/.test(text)) return "Claude";
    if (/gpt|openai|\bo3\b|codex/.test(text)) return "GPT";
    if (/gemini|google/.test(text)) return "Gemini";
    if (/kimi|moonshot|crof\//.test(text)) return "Kimi";
    if (/mimo|xiaomi/.test(text)) return "MiMo";
    if (/muse/.test(text)) return "Muse";
    if (/grok|x-ai/.test(text)) return "Grok";
    if (/mistral|codestral/.test(text)) return "Mistral";
    if (/llama|meta-llama/.test(text)) return "Llama";
    if (/solar|upstage/.test(text)) return "Solar";
    if (/nemotron|nvidia/.test(text)) return "Nemotron";
    if (/hunyuan|\bhy\d/.test(text)) return "Hunyuan";
    if (/big-pickle/.test(text)) return "Big Pickle";
    if (/flint/.test(text)) return "Flint";
    if (/iceman/.test(text)) return "Iceman";
    if (/tidepool/.test(text)) return "Tidepool";
    if (/subq/.test(text)) return "SubQ";
    if (/ox-alpha/.test(text)) return "Ox";
    if (/space-bunny/.test(text)) return "Space Bunny";
    if (/glyph/.test(text)) return "Glyph";
    if (/inkling/.test(text)) return "Inkling";
    if (/ergo/.test(text)) return "Ergo";
    if (/step/.test(text)) return "Step";
    if (/deepai/.test(text)) return "DeepAI";
    return "Other";
  }

  function deepaiTheosLimit() {
    const provider = stateProviders().find(function (row) { return row && row.id === "deepai"; });
    const limits = provider && Array.isArray(provider.limits) ? provider.limits : [];
    return limits.find(function (limit) { return limit && textValue(limit.kind) === "theos"; }) || null;
  }

  function theosPerRequestOf(model) {
    if (!model || model.provider !== "deepai") return null;
    return toNumber(model.theosPerRequest);
  }

  function theosPerRequestLabel(value) {
    if (value === null) return "";
    if (value === 0) return "Free \u00b7 0 Theos";
    return formatTheosAmount(value) + " Theos / request";
  }

  function formatFamilyTheosSummary(models) {
    const costs = models.map(theosPerRequestOf).filter(function (value) { return value !== null; });
    if (!costs.length) return "";
    const free = costs.filter(function (value) { return value === 0; }).length;
    const paid = costs.filter(function (value) { return value > 0; });
    if (!paid.length) return "All free \u00b7 0 Theos";
    const low = Math.min.apply(null, paid);
    const high = Math.max.apply(null, paid);
    const range = low === high ? formatTheosAmount(low) : formatTheosAmount(low) + "\u2013" + formatTheosAmount(high);
    if (free > 0) return free + " free \u00b7 " + range + " Theos";
    return range + " Theos per request";
  }

  function groupModelsByFamily(models) {
    const families = new Map();
    models.forEach(function (model) {
      const family = modelFamilyFor(model);
      if (!families.has(family)) families.set(family, []);
      families.get(family).push(model);
    });
    return Array.from(families.entries())
      .sort(function (a, b) { return a[0].localeCompare(b[0]); })
      .map(function (entry) {
        const sorted = entry[1].slice().sort(function (a, b) {
          const costA = theosPerRequestOf(a);
          const costB = theosPerRequestOf(b);
          if (costA !== null && costB !== null && costA !== costB) return costA - costB;
          return (textValue(a.label) || textValue(a.id)).localeCompare(textValue(b.label) || textValue(b.id));
        });
        return { family: entry[0], models: sorted };
      });
  }

  function buildModelTheosBanner(models) {
    const limit = deepaiTheosLimit();
    const costs = models.map(theosPerRequestOf).filter(function (value) { return value !== null; });
    const freeCount = costs.filter(function (value) { return value === 0; }).length;
    const paidCount = costs.filter(function (value) { return value > 0; }).length;
    const banner = el("div", "model-theos-banner");
    const main = el("div", "model-theos-main");
    main.appendChild(el("span", "model-theos-eyebrow", "DeepAI Theos"));
    if (limit && toNumber(limit.balance) !== null) {
      const balanceLine = el("div", "model-theos-balance-line");
      balanceLine.appendChild(el("strong", "model-theos-balance", formatTheosAmount(limit.balance)));
      balanceLine.appendChild(el("span", "model-theos-unit", "Theos left today"));
      if (limit.stale) {
        const stale = el("span", "model-theos-chip", "Last known");
        stale.title = "Theos could not be refreshed. Balance is from the local cache.";
        balanceLine.appendChild(stale);
      }
      main.appendChild(balanceLine);
      const detail = [];
      const allowance = toNumber(limit.dailyAllowance !== undefined ? limit.dailyAllowance : limit.granted);
      if (allowance !== null) detail.push("Daily allowance " + formatTheosAmount(allowance) + " Theos");
      const resets = toDate(limit.resetsAt);
      if (resets) detail.push("Resets in " + formatResetCountdown(resets));
      if (detail.length) main.appendChild(el("span", "model-theos-detail", detail.join(" \u00b7 ")));
    } else {
      main.appendChild(el("span", "model-theos-detail", "Balance unavailable. Costs below are still per request."));
    }
    banner.appendChild(main);
    const split = el("div", "model-theos-split");
    split.appendChild(el("span", "model-theos-stat", freeCount + " free"));
    split.appendChild(el("span", "model-theos-stat", paidCount + " paid"));
    banner.appendChild(split);
    return banner;
  }

  function buildModelsView(view) {
    const all = mergedModels();
    const providers = modelProvidersFor(all);
    if (app.modelProvider !== "all" && !providers.some(function (provider) { return provider.id === app.modelProvider; })) app.modelProvider = "all";
    const toolbar = el("div", "models-toolbar");
    const search = el("div", "search-field");
    const searchIcon = el("span", "icon");
    attr(searchIcon, "aria-hidden", "true");
    searchIcon.appendChild(makeIcon("search"));
    search.appendChild(searchIcon);
    const input = el("input", "search-input");
    input.type = "search";
    input.id = "modelSearch";
    input.placeholder = "Search models, families or identifiers";
    input.value = app.modelQuery;
    attr(input, "aria-label", "Search models");
    search.appendChild(input);
    toolbar.appendChild(search);
    const chips = el("div", "filter-chips");
    attr(chips, "role", "group");
    attr(chips, "aria-label", "Filter by provider");
    function addChip(id, label) {
      const button = el("button", "chip", label);
      button.type = "button";
      attr(button, "aria-pressed", String(app.modelProvider === id));
      button.addEventListener("click", function () { app.modelProvider = id; renderContent(); });
      chips.appendChild(button);
    }
    addChip("all", "All providers");
    providers.forEach(function (provider) { addChip(provider.id, provider.name); });
    toolbar.appendChild(chips);
    const countRow = el("div", "model-count-row");
    const count = el("p", "model-count", "");
    countRow.appendChild(count);
    const treeTools = el("div", "model-tree-tools");
    attr(treeTools, "role", "group");
    attr(treeTools, "aria-label", "Model family branches");
    const expand = el("button", "model-tree-tool", "Expand all");
    expand.type = "button";
    const collapse = el("button", "model-tree-tool", "Collapse all");
    collapse.type = "button";
    treeTools.appendChild(expand);
    treeTools.appendChild(collapse);
    countRow.appendChild(treeTools);
    toolbar.appendChild(countRow);
    view.appendChild(toolbar);

    const empty = createEmptyState(all.length ? "No matching models" : "No models listed", all.length ? "Try another search, family or provider." : "No models were reported by the catalog or providers.");
    view.appendChild(empty);
    const groups = el("div", "model-groups");
    const visible = app.modelProvider === "all" ? all : all.filter(function (model) { return model.provider === app.modelProvider; });
    const openState = new Map();
    providers.forEach(function (provider) {
      const models = visible.filter(function (model) { return model.provider === provider.id; });
      if (!models.length) return;
      const families = groupModelsByFamily(models);
      const section = el("section", "model-group");
      attr(section, "data-provider", provider.id);
      const heading = el("div", "model-group-head");
      heading.appendChild(providerMark(null, provider.logo, provider.name, provider.shortName, { providerId: provider.id }));
      const headingCopy = el("div", "model-group-copy");
      headingCopy.appendChild(el("h2", "model-group-title", provider.name));
      const isDeepai = provider.id === "deepai";
      const metaParts = [models.length + (models.length === 1 ? " model" : " models"), families.length + (families.length === 1 ? " family" : " families")];
      if (isDeepai) metaParts.push("Theos per request");
      headingCopy.appendChild(el("p", "model-group-sub", metaParts.join(" \u00b7 ")));
      heading.appendChild(headingCopy);
      section.appendChild(heading);
      if (isDeepai) section.appendChild(buildModelTheosBanner(models));
      const tree = el("div", "model-family-tree");
      attr(tree, "role", "tree");
      attr(tree, "aria-label", provider.name + " models by family");
      families.forEach(function (entry) {
        const branch = el("details", "model-branch");
        attr(branch, "data-family", entry.family);
        const key = provider.id + "::" + entry.family;
        const remembered = app.modelBranches.get(key);
        const initiallyOpen = remembered === true;
        branch.open = initiallyOpen;
        branch._userOpen = initiallyOpen;
        openState.set(key, branch);
        const summary = el("summary", "model-branch-head");
        summary.appendChild(el("span", "model-branch-chevron"));
        attr(summary.firstChild, "aria-hidden", "true");
        summary.appendChild(el("span", "model-branch-name", entry.family));
        summary.appendChild(el("span", "model-branch-count", String(entry.models.length)));
        const familySummary = isDeepai ? formatFamilyTheosSummary(entry.models) : entry.models.length + (entry.models.length === 1 ? " model" : " models");
        if (familySummary) summary.appendChild(el("span", "model-branch-meta", familySummary));
        summary.addEventListener("click", function () {
          branch._userOpen = !branch.open;
          app.modelBranches.set(key, branch._userOpen);
        });
        branch.appendChild(summary);
        const body = el("div", "model-branch-body");
        attr(body, "role", "group");
        entry.models.forEach(function (model) {
          const row = el("div", "model-row");
          attr(row, "role", "treeitem");
          attr(row, "data-family", entry.family);
          const label = textValue(model.label) || textValue(model.id);
          row.appendChild(providerMark(null, provider.logo, provider.name, provider.shortName, { providerId: provider.id, modelId: model.id, modelLabel: label }));
          const copy = el("div", "model-row-copy");
          const titleLine = el("div", "model-row-title");
          titleLine.appendChild(el("strong", "model-row-name", label || "Unnamed model"));
          const theos = theosPerRequestOf(model);
          if (theos !== null) {
            const badge = el("span", "model-badge " + (theos === 0 ? "is-free" : "is-theos"), theosPerRequestLabel(theos));
            if (theos > 0) {
              const limit = deepaiTheosLimit();
              const balance = limit ? toNumber(limit.balance) : null;
              const notes = textValue(model.notes);
              let tip = notes || (formatTheosAmount(theos) + " Theos per request in DeepAI Code.");
              if (balance !== null) {
                const affordable = Math.floor(balance / theos);
                tip += " Today's balance of " + formatTheosAmount(balance) + " Theos covers about " + affordable + (affordable === 1 ? " request." : " requests.");
              }
              badge.title = tip;
            }
            titleLine.appendChild(badge);
          }
          const inputs = Array.isArray(model.input) ? model.input.map(function (value) { return textValue(value).toLowerCase(); }) : [];
          if (inputs.indexOf("image") >= 0) titleLine.appendChild(el("span", "model-badge is-quiet", "Vision"));
          if (model.reasoning === true && theos === null) titleLine.appendChild(el("span", "model-badge is-quiet", "Reasoning"));
          copy.appendChild(titleLine);
          const idLine = el("div", "model-row-ids");
          if (model.id) idLine.appendChild(el("code", "model-row-id", model.id));
          const maxTokens = toNumber(model.maxTokens);
          if (maxTokens !== null) idLine.appendChild(el("span", "model-row-max", "up to " + formatContext(maxTokens) + " out"));
          if (idLine.childNodes.length) copy.appendChild(idLine);
          row.appendChild(copy);
          const meta = el("div", "model-row-meta");
          if (toNumber(model.contextWindow) !== null) meta.appendChild(el("span", "model-row-context", formatContext(model.contextWindow) + " context"));
          if (model.id) {
            const copyButton = el("button", "copy-btn");
            copyButton.type = "button";
            attr(copyButton, "data-copy", model.id);
            attr(copyButton, "aria-label", "Copy model identifier " + model.id);
            copyButton.title = "Copy model identifier";
            copyButton.appendChild(makeIcon("copy"));
            meta.appendChild(copyButton);
          }
          if (meta.childNodes.length) row.appendChild(meta);
          const notes = textValue(model.notes);
          if (notes) row.title = notes;
          row._searchText = [label, model.id, provider.name, entry.family, notes].join(" ").toLowerCase();
          body.appendChild(row);
        });
        branch.appendChild(body);
        tree.appendChild(branch);
      });
      section.appendChild(tree);
      groups.appendChild(section);
    });
    view.appendChild(groups);

    function setAllBranches(open) {
      openState.forEach(function (branch, key) {
        branch._userOpen = open;
        branch.open = open;
        app.modelBranches.set(key, open);
      });
      expand.classList.toggle("is-active", open);
      collapse.classList.toggle("is-active", !open);
    }
    expand.addEventListener("click", function () { setAllBranches(true); });
    collapse.addEventListener("click", function () { setAllBranches(false); });

    function applySearch() {
      const query = input.value.trim().toLowerCase();
      app.modelQuery = input.value;
      let shown = 0;
      groups.querySelectorAll(".model-row").forEach(function (row) {
        row.hidden = Boolean(query && row._searchText.indexOf(query) < 0);
        if (!row.hidden) shown += 1;
      });
      groups.querySelectorAll(".model-branch").forEach(function (branch) {
        const hasRows = Boolean(branch.querySelector(".model-row:not([hidden])"));
        branch.hidden = !hasRows;
        branch.open = branch._userOpen === true;
      });
      groups.querySelectorAll(".model-group").forEach(function (section) {
        section.hidden = !section.querySelector(".model-row:not([hidden])");
      });
      count.textContent = query && shown !== visible.length
        ? shown + " of " + visible.length + " models"
        : shown + (shown === 1 ? " model" : " models");
      empty.hidden = shown !== 0;
    }
    input.addEventListener("input", applySearch);
    applySearch();
  }

  function buildLimitsView(view) {
    const providers = stateProviders();
    if (!providers.length) {
      view.appendChild(createEmptyState("No limits yet", "No provider data came back.", null));
      return;
    }
    const stack = el("div", "limit-provider-stack");
    providers.forEach(function (provider) {
      const meta = providerMeta(provider.id, provider.name);
      const limits = asArray(provider.limits);
      const card = el("section", "limit-provider-card");
      const head = el("div", "limit-provider-head");
      const identity = el("div", "limit-provider-id");
      identity.appendChild(providerMark(null, meta.logo, meta.name, meta.shortName));
      const copy = el("div", "limit-provider-copy");
      copy.appendChild(el("div", "limit-provider-name", meta.name));
      const hasUnlimited = limits.some(isUnlimitedLimit);
      const hasTheos = limits.some(function (limit) { return textValue(limit.kind) === "theos"; });
      let metaText = "";
      if (hasUnlimited && hasTheos) metaText = "Unlimited usage \u00b7 Theos daily allowance";
      else if (hasUnlimited) metaText = "Unlimited usage";
      else if (hasTheos) metaText = "Theos daily allowance";
      else if (!limits.length) metaText = "No rate limits reported";
      else metaText = limits.length + (limits.length === 1 ? " window" : " windows");
      copy.appendChild(el("div", "limit-provider-meta", metaText + " \u00b7 local data"));
      identity.appendChild(copy);
      head.appendChild(identity);
      const side = el("div", "limit-provider-side");
      const checked = provider.lastChecked || provider.checkedAt || dataRecord().generatedAt;
      if (toDate(checked)) {
        const checkedNode = el("span", "limit-checked", "Checked " + formatTime(checked, { seconds: true }));
        side.appendChild(checkedNode);
      }
      head.appendChild(side);
      card.appendChild(head);
      if (limits.length) {
        const grid = el("div", "limit-provider-grid");
        limits.forEach(function (limit) {
          grid.appendChild(createLimitCard({ limit: limit, provider: provider, meta: meta }, true));
        });
        card.appendChild(grid);
        appendSourceLines(card, provider, false);
      } else {
        const empty = el("div", "limit-provider-empty");
        empty.appendChild(el("span", "status-dot"));
        empty.appendChild(el("span", "", "No limit data from local source"));
        card.appendChild(empty);
        appendSourceLines(card, provider, false);
      }
      stack.appendChild(card);
    });
    view.appendChild(stack);
  }

  function fallbackProviders() {
    const values = BUILTIN_PROVIDERS.slice();
    stateConnections().forEach(function (connection) {
      const id = textValue(connection.id);
      if (id && !values.some(function (provider) { return provider.id === id; })) {
        values.push({ id: id, name: textValue(connection.name) || id, mode: textValue(connection.mode) || "apiKey", builtin: Boolean(connection.builtin) });
      }
    });
    return values;
  }

  async function loadProviders() {
    if (app.providersLoading) return;
    app.providersLoading = true;
    app.providers = app.providers || fallbackProviders();
    try {
      const result = await requestJSON(PROVIDERS_URL);
      if (result && Array.isArray(result.providers)) app.providers = asArray(result.providers);
    } catch (error) {
      const prior = Array.isArray(app.providers) ? app.providers : [];
      app.providers = fallbackProviders().map(function (provider) {
        if (!isCustomProviderId(provider.id)) return provider;
        const existing = prior.find(function (item) { return item && item.id === provider.id && Array.isArray(item.models); });
        if (existing) return Object.assign({}, provider, { models: existing.models, modelsError: existing.modelsError || "", modelsSource: existing.modelsSource || "" });
        return Object.assign({}, provider, { models: [], modelsError: "Could not load models from the Harbor server.", modelsSource: "" });
      });
    } finally {
      app.providersLoading = false;
      if (dom.connectionsBody && dom.connectionsBody.isConnected) renderDrawer();
      refreshChatModelPickers();
    }
  }

  function refreshChatModelPickers() {
    if (app.section !== "chat") return;
    if (app.chat.conversation) {
      renderChatModelBar(app.chat.conversation, true);
      return;
    }
    const row = document.querySelector(".chatgpt-home-pickers");
    if (row && row.parentNode) {
      const form = row.parentNode;
      const fresh = buildNewChatPickers();
      form.replaceChild(fresh, row);
      syncNewChatProviderNote(form);
    }
  }

  function renderProviderChoices(connections) {
    const choices = dom.providerChoices;
    if (!choices) return;
    choices.replaceChildren();
    const activeIds = new Set(connections.map(function (connection) { return textValue(connection.id) || textValue(connection.provider); }));
    const providers = app.providers || fallbackProviders();
    const inactive = providers.filter(function (provider) { return provider.builtin && !provider.active && !activeIds.has(textValue(provider.id)); });
    if (!inactive.length) choices.appendChild(el("p", "connection-empty", app.providersLoading ? "Loading providers…" : "All built-in providers are active."));
    inactive.forEach(function (provider) {
      const button = el("button", "provider-choice");
      button.type = "button";
      button.disabled = app.providerActionBusy;
      button.appendChild(providerMark(null, null, provider.name, provider.id));
      button.appendChild(el("span", "provider-choice-name", provider.name));
      button.appendChild(el("span", "provider-choice-add", "Add"));
      button.addEventListener("click", function () { addExistingProvider(provider); });
      choices.appendChild(button);
    });
    if (dom.customProviderSubmit) dom.customProviderSubmit.disabled = app.providerActionBusy;
    choices.setAttribute("aria-busy", String(app.providersLoading || app.providerActionBusy));
  }

  function renderDrawer() {
    const body = dom.connectionsBody;
    const rail = dom.connectionsRail;
    if (!body || !rail) return;
    const scroll = dom.settingsScroll ? dom.settingsScroll.scrollTop : 0;
    body.replaceChildren();
    rail.replaceChildren();
    const connections = stateConnections();
    const keyFor = function (connection, index) {
      return textValue(connection.id) || textValue(connection.provider) || String(index);
    };
    let selected = app.connectionsSelected;
    if (selected !== "add" && !connections.some(function (connection, index) { return keyFor(connection, index) === selected; })) {
      selected = connections.length ? keyFor(connections[0], 0) : "add";
    }
    app.connectionsSelected = selected;

    connections.forEach(function (connection, index) {
      const providerId = textValue(connection.id) || textValue(connection.provider);
      const meta = providerMeta(providerId, connection.name);
      const key = keyFor(connection, index);
      const item = el("button", "connection-rail-item");
      item.type = "button";
      attr(item, "role", "tab");
      attr(item, "aria-selected", String(selected === key));
      attr(item, "data-connection-key", key);
      item.appendChild(providerMark(null, meta.logo, meta.name, meta.shortName));
      item.appendChild(el("span", "connection-rail-name", meta.name || connection.name || providerId));
      const statusKey = textValue(connection.status);
      item.appendChild(el("span", "connection-rail-dot" + (statusKey === "local" ? " is-local" : statusKey === "error" ? " is-error" : "")));
      item.addEventListener("click", function () {
        app.connectionsSelected = key;
        app.removeConfirm = null;
        renderDrawer();
      });
      rail.appendChild(item);
    });
    const addItem = el("button", "connection-rail-item connection-rail-add");
    addItem.type = "button";
    attr(addItem, "role", "tab");
    attr(addItem, "aria-selected", String(selected === "add"));
    attr(addItem, "aria-label", "Add provider or custom provider");
    addItem.appendChild(el("span", "connection-rail-plus", "+"));
    addItem.appendChild(el("span", "connection-rail-name", "Add provider"));
    addItem.addEventListener("click", function () {
      app.connectionsSelected = "add";
      app.removeConfirm = null;
      renderDrawer();
    });
    rail.appendChild(addItem);

    const addPanel = dom.addProviderPanel;
    if (addPanel) addPanel.hidden = selected !== "add";
    body.hidden = selected === "add";
    renderProviderChoices(connections);

    const connection = selected === "add" ? null : connections.find(function (item, index) { return keyFor(item, index) === selected; }) || null;
    if (connection) {
      const index = connections.indexOf(connection);
      const providerId = textValue(connection.id) || textValue(connection.provider);
      const meta = providerMeta(providerId, connection.name);
      const key = keyFor(connection, index);
      const catalogProvider = findCatalogProvider(providerId, connection.name);
      const connect = isRecord(catalogProvider && catalogProvider.connect) ? catalogProvider.connect : {};
      const mode = textValue(connection.mode) || textValue(connect.mode) || "apiKey";
      const local = mode === "local";
      const opencode = providerId === "opencode";
      const custom = connection.builtin === false || providerId.indexOf("custom-") === 0;
      const protocol = connection.protocol === "anthropic" ? "anthropic" : "openai";
      const showKey = custom || !local || opencode;
      const card = el("article", "connection-card");
      attr(card, "data-connection-key", key);
      const head = el("div", "connection-head");
      const title = el("div", "connection-title-wrap");
      const row = el("div", "usage-provider");
      row.appendChild(providerMark(null, meta.logo, meta.name, meta.shortName));
      const copy = el("div");
      copy.appendChild(el("h3", "connection-name", meta.name || connection.name || providerId));
      if (custom) copy.appendChild(el("p", "connection-mode", (protocol === "anthropic" ? "Anthropic SDK" : "OpenAI SDK") + (connection.maskedKey ? " · API key saved" : " · no key needed")));
      else if (opencode) copy.appendChild(el("p", "connection-mode", "Local · optional OpenCode GO key"));
      else if (local) copy.appendChild(el("p", "connection-mode", "Local"));
      else copy.appendChild(el("p", "connection-mode", "API key"));
      row.appendChild(copy);
      title.appendChild(row);
      head.appendChild(title);
      head.appendChild(makeStatusForConnection(connection));
      card.appendChild(head);
      if (connection.maskedKey) {
        const masked = el("div", "masked-row");
        masked.appendChild(document.createTextNode(opencode ? "Saved OpenCode GO key" : custom ? "Saved API key" : "Saved key"));
        masked.appendChild(el("code", "masked-key", connection.maskedKey));
        card.appendChild(masked);
      }

      const notice = app.connectionNotice.get(key);
      const message = el("p", "connection-message");
      attr(message, "role", "status");
      if (notice) {
        message.hidden = false;
        message.className = "connection-message is-" + notice.tone;
        message.textContent = notice.text;
      } else if (textValue(connection.message) && !/^api key not configured$/i.test(textValue(connection.message))) {
        message.hidden = false;
        message.textContent = sentenceCase(connection.message);
      } else message.hidden = true;
      card.appendChild(message);

      const form = el("form", "connection-form");
      const urlId = "provider-url-" + index;
      const keyId = "provider-key-" + index;
      let protocolSelect = null;
      if (custom) {
        const protocolField = el("div", "form-field");
        const protocolLabel = el("label", "", "SDK");
        attr(protocolLabel, "for", "provider-protocol-" + index);
        protocolField.appendChild(protocolLabel);
        protocolSelect = el("select");
        protocolSelect.id = "provider-protocol-" + index;
        protocolSelect.name = "protocol";
        [["openai", "OpenAI SDK"], ["anthropic", "Anthropic SDK"]].forEach(function (item) {
          const option = el("option", "", item[1]);
          option.value = item[0];
          protocolSelect.appendChild(option);
        });
        protocolSelect.value = protocol;
        protocolField.appendChild(protocolSelect);
        form.appendChild(protocolField);
      }
      let keyInput = null;
      if (showKey) {
        const keyField = el("div", "form-field");
        const keyLabel = el("label", "", custom ? "API key (optional)" : opencode ? "OpenCode GO key (optional)" : "API key");
        attr(keyLabel, "for", keyId);
        keyField.appendChild(keyLabel);
        keyInput = el("input");
        keyInput.type = "password";
        keyInput.id = keyId;
        keyInput.name = "apiKey";
        keyInput.autocomplete = "new-password";
        keyInput.spellcheck = false;
        keyInput.placeholder = custom ? "Leave empty if no key is needed" : opencode ? "Only needed for OpenCode GO" : (textValue(connect.keyPlaceholder) || "Paste a key");
        keyField.appendChild(keyInput);
        keyField.appendChild(el("span", "field-hint", custom
          ? "Optional. Custom providers never need an API key; the local server stores one only if you add it."
          : opencode
            ? "OpenCode needs no AI API key. Add a key only if you use OpenCode GO. The local server stores it and never shows it in full."
            : "The local server stores the key. It is never shown in full."));
        form.appendChild(keyField);
      }
      const urlField = el("div", "form-field");
      const urlLabel = el("label", "", opencode ? "Base URL (optional, OpenCode GO gateway)" : "Base URL (optional)");
      attr(urlLabel, "for", urlId);
      urlField.appendChild(urlLabel);
      const urlInput = el("input");
      urlInput.type = "url";
      urlInput.id = urlId;
      urlInput.name = "baseUrl";
      urlInput.autocomplete = "url";
      urlInput.placeholder = custom ? "https://…" : "https://";
      urlInput.value = textValue(connection.baseUrl);
      urlField.appendChild(urlInput);
      form.appendChild(urlField);

      const actions = el("div", "connection-actions");
      let installMcp = null;
      if (providerId === "freebuff" && connection.mcpInstalled === false) {
        installMcp = el("button", "btn btn-sm", "Install MCP");
        installMcp.type = "button";
        installMcp.title = "Install the Freebuff MCP bridge with npm.";
        installMcp.addEventListener("click", function () { runConnectionAction("install-mcp", connection, key, card, message, null, urlInput, protocolSelect); });
      }
      const save = el("button", "btn btn-sm", "Save");
      save.type = "submit";
      const test = el("button", "btn btn-sm", "Test");
      test.type = "button";
      test.addEventListener("click", function () { runConnectionAction("test", connection, key, card, message, null, urlInput, protocolSelect); });
      const remove = el("button", "btn btn-sm is-danger", app.removeConfirm === key ? "Confirm remove" : "Remove");
      remove.type = "button";
      remove.addEventListener("click", function () {
        if (app.removeConfirm !== key) {
          app.removeConfirm = key;
          renderDrawer();
          const confirmation = Array.from(rail.querySelectorAll("[data-connection-key]")).find(function (node) { return node.getAttribute("data-connection-key") === key; });
          if (confirmation) { const button = confirmation.querySelector(".is-danger"); if (button) button.focus(); }
          return;
        }
        app.removeConfirm = null;
        runConnectionAction("remove", connection, key, card, message, null, urlInput, protocolSelect);
      });
      if (installMcp) actions.appendChild(installMcp);
      actions.appendChild(save);
      actions.appendChild(test);
      actions.appendChild(remove);
      if (app.removeConfirm === key) {
        const prompt = el("span", "remove-prompt", "Remove this provider");
        actions.appendChild(prompt);
        const cancel = el("button", "btn btn-sm", "Cancel");
        cancel.type = "button";
        cancel.addEventListener("click", function () { app.removeConfirm = null; renderDrawer(); });
        actions.appendChild(cancel);
      }
      form.appendChild(actions);
      form.addEventListener("submit", function (event) {
        event.preventDefault();
        runConnectionAction("save", connection, key, card, message, keyInput, urlInput, protocolSelect);
      });
      card.appendChild(form);
      body.appendChild(card);
    }
    if (dom.settingsScroll) window.requestAnimationFrame(function () { dom.settingsScroll.scrollTop = scroll; });
  }

  function chatModelOptions(providerId) {
    const custom = customChatProviderInfo(providerId);
    if (custom) {
      const map = new Map();
      (custom.models || []).forEach(function (model) {
        const id = textValue(model && model.id);
        if (!id) return;
        map.set(id, { id: id, label: textValue(model.label) || id, efforts: [], contextWindow: toNumber(model.contextWindow) });
      });
      return Array.from(map.values());
    }
    const spec = SETTINGS_PREFS.find(function (item) { return item.id === providerId; });
    if (!spec) return [];
    const map = new Map();
    (spec.fallbackModels || []).forEach(function (model) { map.set(model.id, { id: model.id, label: model.label, efforts: model.efforts.slice(), contextWindow: model.contextWindow || null }); });
    mergedModels().forEach(function (model) {
      if (model.provider !== providerId) return;
      const id = textValue(model.id);
      if (!id) return;
      if (providerId === "deepai" && id === "deepseek-v4.1-flash-1214") return;
      if (providerId === "opencode" && id.indexOf("opencode/") !== 0) return;
      const existing = map.get(id) || {};
      const label = textValue(model.label) || textValue(model.name) || existing.label || id;
      const effortOrder = (providerId === "deepai" || providerId === "freebuff") ? ["off", "minimal", "low", "medium", "high", "xhigh", "max"] : ["low", "high", "max"];
      const combined = new Set([].concat(existing.efforts || [], Array.isArray(model.efforts) ? model.efforts : []));
      if (!combined.size) ["low", "high", "max"].forEach(function (level) { combined.add(level); });
      const efforts = effortOrder.filter(function (level) { return combined.has(level); });
      combined.forEach(function (level) { if (efforts.indexOf(level) < 0) efforts.push(level); });
      map.set(id, { id: id, label: label, efforts: efforts, contextWindow: model.contextWindow || existing.contextWindow || null });
    });
    if (providerId === "deepai" && map.has("muse-ember")) {
      const muse = map.get("muse-ember");
      map.set("muse-ember", Object.assign({}, muse, { label: "Meta Muse Ember 1.1" }));
    }
    const list = Array.from(map.values());
    const preferred = spec.model;
    list.sort(function (a, b) {
      function rank(model) {
        if (model.id === preferred) return 0;
        if (model.id === "deepseek-v4.1-flash" || model.id === "muse-ember" || model.id === "opencode/muse-ember-1.1-free" || model.id === "opencode/deepseek-v4.1-flash-free" || model.id === "deepseek/deepseek-v4-flash-fast" || model.id === "deepseek/deepseek-v4.1-flash") return 1;
        return 2;
      }
      return rank(a) - rank(b);
    });
    return list;
  }

  function modelOption(providerId, modelId) {
    const id = textValue(modelId);
    const list = chatModelOptions(providerId);
    return list.find(function (model) { return model.id === id; }) || null;
  }

  function fillModelSelect(select, providerId, currentModel, currentEffort) {
    const models = chatModelOptions(providerId);
    select.replaceChildren();
    models.forEach(function (model) {
      const option = el("option", "", model.label);
      option.value = model.id;
      select.appendChild(option);
    });
    let selected = textValue(currentModel);
    if (!models.some(function (model) { return model.id === selected; })) selected = models[0] ? models[0].id : "";
    if (selected) select.value = selected;
    refreshSelectControl(select);
    return selected;
  }

  function fillEffortSelect(select, providerId, modelId, currentEffort) {
    const model = modelOption(providerId, modelId);
    const efforts = model && Array.isArray(model.efforts) && model.efforts.length ? model.efforts : ["low", "high", "max"];
    select.replaceChildren();
    efforts.forEach(function (effort) {
      const option = el("option", "", sentenceCase(effort));
      option.value = effort;
      select.appendChild(option);
    });
    const wanted = textValue(currentEffort);
    select.value = efforts.indexOf(wanted) >= 0 ? wanted : (efforts.indexOf("max") >= 0 ? "max" : efforts[efforts.length - 1]);
    refreshSelectControl(select);
    return select.value;
  }

  function settingsField(labelText, hintText, control) {
    const field = el("label", "settings-field");
    const copy = el("span", "settings-field-copy");
    copy.appendChild(el("span", "settings-field-label", labelText));
    if (hintText) copy.appendChild(el("span", "settings-field-hint", hintText));
    field.appendChild(copy);
    field.appendChild(control);
    return field;
  }

  function settingsSelect(id) {
    const select = el("select", "settings-select");
    select.id = id;
    return select;
  }

  function settingsCheckbox(id) {
    const input = el("input", "settings-checkbox");
    input.type = "checkbox";
    input.id = id;
    return input;
  }

  function buildPrefsSection() {
    const section = el("section", "settings-card settings-prefs");
    const head = el("div", "drawer-section-head");
    head.appendChild(el("h3", "setting-label", "Defaults"));
    head.appendChild(el("p", "drawer-intro", "Defaults for new chats, the chat model picker, usage charts, and the music widget. Saved in this browser."));
    section.appendChild(head);
    const grid = el("div", "settings-form-grid");

    function addModelPair(prefix, label, providerId, description, effortHint) {
      const modelKey = providerId + "Model";
      const effortKey = providerId + "Effort";
      const modelSelect = settingsSelect("pref" + prefix + "Model");
      const effortSelect = settingsSelect("pref" + prefix + "Effort");
      const current = fillModelSelect(modelSelect, providerId, app.prefs[modelKey], app.prefs[effortKey]);
      if (current) app.prefs[modelKey] = current;
      app.prefs[effortKey] = fillEffortSelect(effortSelect, providerId, app.prefs[modelKey], app.prefs[effortKey]);
      modelSelect.addEventListener("change", function () {
        app.prefs[modelKey] = modelSelect.value;
        app.prefs[effortKey] = fillEffortSelect(effortSelect, providerId, app.prefs[modelKey], app.prefs[effortKey]);
        app.newChat.touched = false; app.newChat.model = ""; app.newChat.effort = "";
        savePrefs();
      });
      effortSelect.addEventListener("change", function () {
        app.prefs[effortKey] = effortSelect.value;
        app.newChat.touched = false; app.newChat.model = ""; app.newChat.effort = "";
        savePrefs();
      });
      const row = el("div", "settings-model-pair");
      row.appendChild(settingsField(label + " model", description, modelSelect));
      row.appendChild(settingsField(label + " effort", effortHint, effortSelect));
      grid.appendChild(row);
    }

    addModelPair("Deepai", "DeepAI", "deepai", "Used for new DeepAI chats.", "Thinking level.");
    addModelPair("Opencode", "OpenCode", "opencode", "Used for new OpenCode chats.", "Low, high, or max.");
    addModelPair("Freebuff", "Freebuff", "freebuff", "Used for new Freebuff chats.", "Model thinking effort.");

    section.appendChild(grid);
    const trendToggle = settingsCheckbox("prefUsageTrendLine");
    trendToggle.checked = app.prefs.usageTrendLine !== false;
    trendToggle.addEventListener("change", function () {
      app.prefs.usageTrendLine = trendToggle.checked;
      savePrefs();
      announce(trendToggle.checked ? "Usage trend line on." : "Usage trend line off.");
    });
    const trendRow = settingsField("Trend line on usage chart", "Draw a smooth trend line over the token usage bars.", trendToggle);
    trendRow.classList.add("settings-trend-row");
    section.appendChild(trendRow);
    const exactToggle = settingsCheckbox("prefExactNumbers");
    exactToggle.checked = app.prefs.exactNumbers === true;
    exactToggle.addEventListener("change", function () {
      app.prefs.exactNumbers = exactToggle.checked;
      savePrefs();
      announce(exactToggle.checked ? "Exact numbers on." : "Exact numbers off.");
    });
    const exactRow = settingsField("Exact numbers", "Show full comma-separated token counts, like 2,000,000,000 instead of 2B.", exactToggle);
    exactRow.classList.add("settings-exact-row");
    section.appendChild(exactRow);
    const musicToggle = settingsCheckbox("prefMusicWidget");
    musicToggle.checked = app.prefs.musicWidget !== false;
    musicToggle.addEventListener("change", function () {
      app.prefs.musicWidget = musicToggle.checked;
      savePrefs();
      applyMusicWidgetSetting();
      if (musicToggle.checked) {
        renderMusicWidget();
        pollMedia();
      }
      announce(musicToggle.checked ? "Music widget shown." : "Music widget hidden.");
    });
    const musicRow = settingsField("Music widget", "Show the now-playing card. Drag its header to move it anywhere.", musicToggle);
    musicRow.classList.add("settings-music-row");
    section.appendChild(musicRow);
    return section;
  }

  function buildKeybindsSection() {
    const section = el("section", "settings-card settings-keybinds");
    const head = el("div", "drawer-section-head");
    head.appendChild(el("h3", "setting-label", "Keybinds"));
    head.appendChild(el("p", "drawer-intro", "Click a shortcut field, then press the keys you want. Use at least one modifier key (Ctrl, Alt, Shift, or Meta)."));
    section.appendChild(head);
    const list = el("div", "keybind-list");
    KEYBIND_ACTIONS.forEach(function (action) {
      const row = el("div", "keybind-row");
      const copy = el("div", "keybind-copy");
      copy.appendChild(el("span", "keybind-name", action.label));
      copy.appendChild(el("span", "keybind-desc", action.description));
      row.appendChild(copy);
      const input = el("input", "keybind-input");
      input.type = "text";
      input.readOnly = true;
      input.value = keybindLabel(action.id);
      input.setAttribute("data-keybind", action.id);
      input.setAttribute("aria-label", action.label + " shortcut");
      input.addEventListener("keydown", function (event) {
        if (event.key === "Tab" || event.key === "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        const combo = comboFromEvent(event);
        if (!combo) return;
        if (combo.indexOf("+") < 0) {
          input.classList.add("is-invalid");
          announce("Use a modifier key such as Ctrl, Alt, or Shift.");
          window.setTimeout(function () { input.classList.remove("is-invalid"); }, 900);
          return;
        }
        app.prefs.keybinds[action.id] = combo;
        input.value = combo;
        savePrefs();
        announce(action.label + " bound to " + combo + ".");
        applySidebarState();
      });
      row.appendChild(input);
      list.appendChild(row);
    });
    section.appendChild(list);
    const actions = el("div", "keybind-actions");
    const reset = el("button", "btn btn-sm", "Reset keybinds");
    reset.type = "button";
    reset.addEventListener("click", function () {
      app.prefs.keybinds = Object.assign({}, DEFAULT_KEYBINDS);
      savePrefs();
      renderContent();
      applySidebarState();
      announce("Keybinds reset.");
    });
    actions.appendChild(reset);
    const resetChat = el("button", "btn btn-sm", "Reset chat defaults");
    resetChat.type = "button";
    resetChat.addEventListener("click", function () {
      const keybinds = app.prefs.keybinds;
      app.prefs = Object.assign({}, DEFAULT_PREFS, { keybinds: keybinds });
      app.chat.railOpen = app.prefs.chatRailOpen !== false;
      app.chat.sort = app.prefs.chatSort || "newest";
      savePrefs();
      applyChatZoom(app.prefs.chatZoom);
      applyMusicWidgetSetting();
      renderMusicWidget();
      pollMedia();
      renderContent();
      applySidebarState();
      announce("Chat defaults reset.");
    });
    actions.appendChild(resetChat);
    section.appendChild(actions);
    return section;
  }

  function renderSecuritySettings(root) {
    const body = (root && typeof root.querySelector === "function" && root.querySelector("#securityBody")) || byId("securityBody");
    if (!body) return;
    body.replaceChildren();

    const deviceBlock = el("div", "security-device");
    deviceBlock.appendChild(el("p", "setting-label", "This browser's device ID (UDID)"));
    const idRow = el("div", "security-id-row");
    const idCode = el("code", "security-id", app.auth.deviceId || "Not available");
    idRow.appendChild(idCode);
    const copy = el("button", "icon-btn security-copy", "");
    copy.type = "button";
    attr(copy, "aria-label", "Copy device ID");
    copy.title = "Copy device ID";
    copy.appendChild(makeIcon("copy"));
    copy.addEventListener("click", async function () {
      const copied = await copyText(app.auth.deviceId || "");
      announce(copied ? "Device ID copied." : "Copy failed.");
    });
    idRow.appendChild(copy);
    deviceBlock.appendChild(idRow);
    deviceBlock.appendChild(el("p", "setting-note", "Generated by Harbor for this browser and bound to its unlock session. It is not a second password."));
    body.appendChild(deviceBlock);

    const form = el("form", "security-form");
    form.appendChild(el("h4", "security-form-title", "Change PIN"));
    function pinField(id, label, autocomplete) {
      const field = el("div", "form-field security-pin-field");
      const labelNode = el("label", "", label);
      labelNode.htmlFor = id;
      const input = el("input", "settings-input security-pin-input");
      input.id = id;
      input.type = "password";
      input.inputMode = "numeric";
      input.maxLength = 8;
      input.autocomplete = autocomplete;
      input.placeholder = "4-8 digits";
      field.appendChild(labelNode);
      field.appendChild(input);
      return { field: field, input: input };
    }
    const current = pinField("securityCurrentPin", "Current PIN", "current-password");
    const next = pinField("securityNewPin", "New PIN", "new-password");
    const confirm = pinField("securityConfirmPin", "Confirm new PIN", "new-password");
    form.appendChild(current.field);
    form.appendChild(next.field);
    form.appendChild(confirm.field);
    const message = el("p", "connection-message security-pin-message");
    attr(message, "role", "status");
    attr(message, "aria-live", "polite");
    message.hidden = true;
    form.appendChild(message);
    const submit = el("button", "btn btn-sm", "Update PIN");
    submit.type = "submit";
    form.appendChild(submit);
    form.addEventListener("submit", async function (event) {
      event.preventDefault();
      message.hidden = false;
      const currentValue = current.input.value.trim();
      const nextValue = next.input.value.trim();
      const confirmValue = confirm.input.value.trim();
      if (!/^\d{4,8}$/.test(currentValue) || !/^\d{4,8}$/.test(nextValue)) {
        message.className = "connection-message security-pin-message is-error";
        message.textContent = "PINs must be 4 to 8 digits.";
        return;
      }
      if (nextValue !== confirmValue) {
        message.className = "connection-message security-pin-message is-error";
        message.textContent = "The new PIN and confirmation do not match.";
        return;
      }
      if (nextValue === currentValue) {
        message.className = "connection-message security-pin-message is-error";
        message.textContent = "Choose a new PIN that is different from the current one.";
        return;
      }
      submit.disabled = true;
      message.className = "connection-message security-pin-message is-pending";
      message.textContent = "Updating PIN…";
      try {
        await requestJSON(AUTH_CHANGE_PIN_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          skipAuthLock: true,
          body: JSON.stringify({ currentPin: currentValue, newPin: nextValue })
        });
        current.input.value = "";
        next.input.value = "";
        confirm.input.value = "";
        message.className = "connection-message security-pin-message is-success";
        message.textContent = "PIN updated. Other signed-in devices were signed out.";
        announce("PIN updated.");
      } catch (error) {
        message.className = "connection-message security-pin-message is-error";
        message.textContent = errorMessage(error);
      } finally {
        submit.disabled = false;
      }
    });
    body.appendChild(form);

    const signoutRow = el("div", "security-signout");
    const signoutCopy = el("div", "security-signout-copy");
    signoutCopy.appendChild(el("p", "setting-label", "Sign out"));
    signoutCopy.appendChild(el("p", "setting-note", "Lock this browser. The device ID stays the same next time."));
    signoutRow.appendChild(signoutCopy);
    const signout = el("button", "btn btn-sm security-signout-btn", "Lock now");
    signout.type = "button";
    signout.addEventListener("click", function () { logout(); });
    signoutRow.appendChild(signout);
    body.appendChild(signoutRow);
  }

  function mediaAudioPlaying() {
    const status = isRecord(app.media.status) ? app.media.status : null;
    const session = currentMusicSession();

    return Boolean(session && session.playing === true && status && status.held !== true);
  }

  function audioListeningState() {
    if (app.audio.capturing) return Boolean(app.audio.audible);
    return mediaAudioPlaying() || Boolean(app.audio.systemActive);
  }

  function audioAutoEqualizerOn() {
    return app.prefs.audioAutoVisualizer !== false;
  }

  function audioBackgroundEnabled() {
    return app.prefs.audioBackground === "visualizer" || audioAutoEqualizerOn();
  }

  function paintAudioBgToggle(button) {
    if (!button) return;
    const enabled = audioBackgroundEnabled();
    attr(button, "aria-pressed", String(enabled));
    button.classList.toggle("is-active", Boolean(app.audio.visualizerActive));
    attr(button, "aria-label", enabled ? "Audio background on" : "Audio background off");
    button.title = enabled ? "Audio background on · click for plain dots" : "Audio background off · click for audio bars";
  }

  function updateAudioBgToggleUi() {
    document.querySelectorAll("#audioBgToggle, [data-audio-bg-toggle]").forEach(paintAudioBgToggle);
  }

  function buildAudioBgToggleButton(extraClass) {
    const button = el("button", "icon-btn audio-bg-toggle" + (extraClass ? " " + extraClass : ""));
    button.type = "button";
    button.setAttribute("data-audio-bg-toggle", "");
    button.appendChild(makeIcon("audioBars"));
    button.addEventListener("click", toggleAudioBackground);
    paintAudioBgToggle(button);
    return button;
  }

  function toggleAudioBackground() {
    const enabled = audioBackgroundEnabled();
    if (enabled) {
      app.prefs.audioBackground = "dots";
      app.prefs.audioAutoVisualizer = false;
    } else {
      app.prefs.audioBackground = "visualizer";
      app.prefs.audioAutoVisualizer = true;
    }
    savePrefs();
    syncAudioBackground();
    updateThemeAudioUi();
    if (!enabled && typeof pollMedia === "function") pollMedia();
    announce(enabled ? "Audio background off. Plain dots." : "Audio background on.");
  }


  function effectiveAudioBackground() {
    if (audioListeningState() && audioAutoEqualizerOn()) return "visualizer";
    return app.prefs.audioBackground === "visualizer" ? "visualizer" : "dots";
  }

  function syncAudioBackground() {
    const followSystem = Boolean(app.auth.unlocked && !app.audio.capturing && !app.audio.starting && audioBackgroundEnabled());
    if (window.HarborAudioBg && typeof window.HarborAudioBg.setFollow === "function") {
      try { window.HarborAudioBg.setFollow(followSystem); } catch (error) { console.warn("Harbor audio background failed:", error); }
    }
    const soundDetected = Boolean(mediaAudioPlaying() || app.audio.systemActive);
    const ambientActive = Boolean(!app.audio.capturing && soundDetected && effectiveAudioBackground() === "visualizer");
    if (window.HarborAudioBg && typeof window.HarborAudioBg.setAmbient === "function") {
      try { window.HarborAudioBg.setAmbient(ambientActive); } catch (error) { console.warn("Harbor audio background failed:", error); }
    }
    const active = Boolean(audioListeningState() && effectiveAudioBackground() === "visualizer");
    if (window.HarborAudioBg && typeof window.HarborAudioBg.setMode === "function") {
      try { window.HarborAudioBg.setMode(active ? "visualizer" : "dots"); } catch (error) { console.warn("Harbor audio background failed:", error); }
    }
    const changed = app.audio.visualizerActive !== active;
    app.audio.visualizerActive = active;
    document.documentElement.classList.toggle("has-audio-bg", active);
    if (typeof updateAudioBgToggleUi === "function") updateAudioBgToggleUi();
    if (!changed || !window.HarborVanta) return;
    try {
      if (active) {
        if (typeof window.HarborVanta.stop === "function") window.HarborVanta.stop();
      } else if (typeof window.HarborVanta.start === "function") {
        Promise.resolve(window.HarborVanta.start()).catch(function () {});
      }
    } catch (error) {
      console.warn("Harbor dots background failed:", error);
    }
  }

  function audioAutoRow() {
    const row = el("label", "theme-audio-auto");
    const input = el("input", "theme-audio-auto-input");
    input.type = "checkbox";
    input.setAttribute("data-audio-auto", "");
    input.checked = audioAutoEqualizerOn();
    row.appendChild(input);
    const copy = el("span", "theme-audio-auto-copy");
    copy.appendChild(el("span", "theme-audio-auto-title", "Auto equalizer"));
    copy.appendChild(el("span", "theme-audio-auto-note", "Use the equalizer bars when Harbor detects sound or a playing track. Turn this off to keep dots during playback."));
    row.appendChild(copy);
    return row;
  }

  function setAudioAutoVisualizer(enabled) {
    app.prefs.audioAutoVisualizer = Boolean(enabled);
    savePrefs();
    syncAudioBackground();
    updateThemeAudioUi();
    if (app.prefs.audioAutoVisualizer && typeof pollMedia === "function") pollMedia();
    announce(app.prefs.audioAutoVisualizer ? "Auto equalizer on." : "Auto equalizer off.");
  }

  function chooseAudioBackground(choice) {
    const next = choice === "visualizer" ? "visualizer" : "dots";
    const autoOverride = next === "dots" && audioAutoEqualizerOn() && audioListeningState();
    app.prefs.audioBackground = next;
    if (autoOverride) app.prefs.audioAutoVisualizer = false;
    savePrefs();
    syncAudioBackground();
    updateThemeAudioUi();
    announce(next === "visualizer" ? "Equalizer background." : (autoOverride ? "Dots background. Auto equalizer off." : "Dots background."));
  }

  function handleAudioBgState(next) {
    const state = next && typeof next === "object" ? next : {};
    app.audio.starting = Boolean(state.starting);
    app.audio.capturing = Boolean(state.capturing);
    app.audio.audible = app.audio.capturing && Boolean(state.audible);
    app.audio.source = textValue(state.source);
    app.audio.error = textValue(state.error);
    app.audio.systemActive = Boolean(state.systemActive);
    if (app.audio.capturing) app.audio.menuOpen = false;
    syncAudioBackground();
    updateThemeAudioUi();
  }

  function setupAudioBackground() {
    if (!window.HarborAudioBg || typeof window.HarborAudioBg.onStateChange !== "function") {
      syncAudioBackground();
      return;
    }
    window.HarborAudioBg.onStateChange(handleAudioBgState);
    if (typeof window.HarborAudioBg.getState === "function") handleAudioBgState(window.HarborAudioBg.getState());
    else syncAudioBackground();
  }

  function startAudioCapture(source) {
    app.audio.error = "";
    app.audio.menuOpen = false;
    const kind = source === "display" ? "display" : "microphone";
    if (!window.HarborAudioBg || typeof window.HarborAudioBg.start !== "function") {
      app.audio.error = "Audio capture is not available in this browser.";
      updateThemeAudioUi();
      announce(app.audio.error);
      return;
    }
    updateThemeAudioUi();
    try {
      Promise.resolve(window.HarborAudioBg.start(kind)).then(function (ok) {
        if (ok) announce(kind === "display" ? "Listening to shared audio." : "Listening to the microphone.");
      }).catch(function (error) {
        app.audio.error = textValue(error && error.message) || "Could not start audio capture.";
        updateThemeAudioUi();
        announce(app.audio.error);
      });
    } catch (error) {
      app.audio.error = textValue(error && error.message) || "Could not start audio capture.";
      updateThemeAudioUi();
      announce(app.audio.error);
    }
  }

  function stopAudioCapture() {
    if (window.HarborAudioBg && typeof window.HarborAudioBg.stop === "function") {
      try { window.HarborAudioBg.stop(); } catch (error) { console.warn("Harbor audio stop failed:", error); }
    }
    app.audio.capturing = false;
    app.audio.audible = false;
    app.audio.starting = false;
    app.audio.menuOpen = false;
    app.audio.error = "";
    syncAudioBackground();
    updateThemeAudioUi();
    announce("Audio listening stopped.");
  }

  function updateThemeAudioUi(root) {
    const section = root || document.querySelector(".themes-section");
    if (!section) return;
    const toggle = section.querySelector("[data-audio-toggle]");
    const menu = section.querySelector("[data-audio-menu]");
    const status = section.querySelector("[data-audio-status]");
    const slot = section.querySelector("[data-audio-slot]");
    const capturing = Boolean(app.audio.capturing);
    const starting = Boolean(app.audio.starting);
    const audible = capturing && Boolean(app.audio.audible);
    const autoOn = audioAutoEqualizerOn();
    const systemPlaying = !capturing && !starting && Boolean(app.audio.systemActive);
    const mediaPlaying = !capturing && !starting && mediaAudioPlaying();
    const soundPlaying = mediaPlaying || systemPlaying;
    const following = soundPlaying && autoOn;
    const autoBars = soundPlaying && effectiveAudioBackground() === "visualizer";


    const listening = capturing;
    if (toggle) {
      const label = toggle.querySelector(".theme-audio-trigger-text");
      if (label) label.textContent = starting ? "Waiting\u2026" : capturing ? (audible ? "Listening" : "Listening\u2026") : "Audio";
      toggle.setAttribute("aria-expanded", String(Boolean(app.audio.menuOpen && !capturing && !starting)));
      toggle.setAttribute("aria-label", capturing ? "Stop audio listening" : "Start audio listening");
      toggle.title = capturing ? "Stop listening to audio" : "Listen to tab, screen, or microphone audio";
      toggle.classList.toggle("is-listening", capturing || autoBars);
      toggle.classList.toggle("is-audible", audible || autoBars);
      toggle.disabled = starting;
    }
    if (menu) {
      menu.hidden = !(app.audio.menuOpen && !capturing && !starting);
      const audioBg = window.HarborAudioBg;
      const displayBtn = menu.querySelector('[data-audio-source="display"]');
      const micBtn = menu.querySelector('[data-audio-source="microphone"]');
      if (displayBtn) displayBtn.disabled = Boolean(audioBg && typeof audioBg.canUseDisplay === "function" && !audioBg.canUseDisplay());
      if (micBtn) micBtn.disabled = Boolean(audioBg && typeof audioBg.canUseMicrophone === "function" && !audioBg.canUseMicrophone());
    }
    if (status) {
      const error = textValue(app.audio.error);
      const waiting = capturing && !audible;
      let copy = "";
      if (error) copy = error;
      else if (starting) copy = "Waiting for audio access. Pick a tab or screen in the browser prompt.";
      else if (waiting) copy = "Listening for audio. Start playback to make the visualizer react.";
      else if (following) copy = "Sound is playing. The equalizer switches automatically.";
      status.hidden = !copy;
      status.textContent = copy;
      status.classList.toggle("is-error", Boolean(error));
    }
    section.querySelectorAll("[data-audio-auto]").forEach(function (input) {
      input.checked = autoOn;
    });
    if (!slot) return;
    slot.hidden = !listening;
    if (!listening) {
      slot.replaceChildren();
      return;
    }
    const current = effectiveAudioBackground();
    let subsection = slot.querySelector("[data-audio-subsection]");
    if (!subsection) {
      slot.replaceChildren();
      subsection = el("div", "theme-audio-subsection");
      subsection.setAttribute("data-audio-subsection", "");
      const subHead = el("div", "theme-audio-subhead");
      subHead.appendChild(el("h4", "theme-audio-title", "Audio background"));
      subHead.appendChild(el("span", "theme-audio-live", "Sound detected"));
      subsection.appendChild(subHead);
      subsection.appendChild(el("p", "theme-audio-copy", "Switch the background between dots and equalizer bars. With auto on, the bars appear when Harbor hears sound."));
      const switcher = el("div", "theme-audio-switch");
      switcher.setAttribute("role", "group");
      switcher.setAttribute("aria-label", "Audio background style");
      [["dots", "Dots"], ["visualizer", "Equalizer"]].forEach(function (choice) {
        const button = el("button", "theme-audio-choice", choice[1]);
        button.type = "button";
        button.setAttribute("data-audio-bg-choice", choice[0]);
        switcher.appendChild(button);
      });
      subsection.appendChild(switcher);
      subsection.appendChild(audioAutoRow());
      const stop = el("button", "theme-audio-stop", "Stop listening");
      stop.type = "button";
      stop.setAttribute("data-audio-stop", "");
      subsection.appendChild(stop);
      slot.appendChild(subsection);
    }
    const live = subsection.querySelector(".theme-audio-live");
    if (live) {
      live.textContent = audible ? "Sound detected" : "Waiting for sound";
      live.classList.toggle("is-waiting", !audible);
    }
    slot.querySelectorAll("[data-audio-bg-choice]").forEach(function (button) {
      button.setAttribute("aria-pressed", String(button.getAttribute("data-audio-bg-choice") === current));
    });
  }

  function buildThemesSection() {
    const section = el("section", "settings-card themes-section");
    if (app.themesExpanded) section.classList.add("is-expanded");
    section.setAttribute("aria-labelledby", "themesTitle");
    const head = el("div", "drawer-section-head");
    const headRow = el("div", "theme-head-row");
    const title = el("h3", "setting-label", "Themes");
    title.id = "themesTitle";
    headRow.appendChild(title);
    const audioToggle = el("button", "theme-audio-trigger");
    audioToggle.type = "button";
    audioToggle.setAttribute("data-audio-toggle", "");
    audioToggle.setAttribute("aria-expanded", "false");
    audioToggle.setAttribute("aria-controls", "themeAudioMenu");
    audioToggle.appendChild(el("span", "theme-audio-dot"));
    audioToggle.appendChild(el("span", "theme-audio-trigger-text", "Audio"));
    headRow.appendChild(audioToggle);
    head.appendChild(headRow);
    head.appendChild(el("p", "drawer-intro", "10 dark themes and 10 white themes. Pick one; saved in this browser."));
    const audioMenu = el("div", "theme-audio-menu");
    audioMenu.id = "themeAudioMenu";
    audioMenu.setAttribute("data-audio-menu", "");
    audioMenu.hidden = true;
    audioMenu.appendChild(el("p", "theme-audio-menu-copy", "Choose what Harbor listens to. Audio stays on this device and is not recorded."));
    const audioActions = el("div", "theme-audio-menu-actions");
    const displayButton = el("button", "btn btn-sm", "Tab or screen audio");
    displayButton.type = "button";
    displayButton.setAttribute("data-audio-source", "display");
    audioActions.appendChild(displayButton);
    const micButton = el("button", "btn btn-sm", "Microphone");
    micButton.type = "button";
    micButton.setAttribute("data-audio-source", "microphone");
    audioActions.appendChild(micButton);
    audioMenu.appendChild(audioActions);
    audioMenu.appendChild(el("p", "theme-audio-menu-note", "Pick a tab and turn on Share audio. The browser shows its own sharing bar while Harbor listens; use Stop sharing there or Stop listening here to end it. On Windows, choose Entire screen with Share system audio for desktop apps."));
    audioMenu.appendChild(audioAutoRow());
    head.appendChild(audioMenu);
    const audioStatus = el("p", "theme-audio-status");
    audioStatus.setAttribute("data-audio-status", "");
    audioStatus.setAttribute("role", "status");
    audioStatus.hidden = true;
    head.appendChild(audioStatus);
    section.appendChild(head);
    const groups = el("div", "theme-groups");
    groups.id = "themeGroups";
    let hiddenCount = 0;
    ["dark", "light"].forEach(function (family) {
      const options = THEME_OPTIONS.filter(function (option) { return option.family === family; });
      const group = el("div", "theme-group");
      group.setAttribute("data-theme-group", family);
      const groupHead = el("div", "theme-group-head");
      groupHead.appendChild(el("h4", "theme-group-title", family === "dark" ? "Dark themes" : "White themes"));
      groupHead.appendChild(el("span", "theme-group-count", String(options.length)));
      group.appendChild(groupHead);
      const grid = el("div", "theme-grid");
      grid.setAttribute("role", "group");
      grid.setAttribute("aria-label", family === "dark" ? "Dark themes" : "White themes");
      options.forEach(function (option, index) {
        const card = el("button", "theme-card");
        card.type = "button";
        attr(card, "data-theme-choice", option.id);
        attr(card, "data-theme-family", option.family);
        attr(card, "aria-pressed", String(app.theme === option.id));
        attr(card, "title", option.name + " · " + (family === "dark" ? "Dark" : "White"));
        if (index >= THEME_VISIBLE_PER_GROUP) {
          attr(card, "data-theme-extra", "");
          card.hidden = !app.themesExpanded && app.theme !== option.id;
          hiddenCount += 1;
        }
        const swatch = el("span", "theme-swatch");
        swatch.setAttribute("aria-hidden", "true");
        swatch.style.setProperty("--swatch-bg", option.bg);
        swatch.style.setProperty("--swatch-panel", option.panel);
        swatch.style.setProperty("--swatch-text", option.text);
        swatch.style.setProperty("--swatch-accent", option.accent);
        const side = el("span", "theme-swatch-side");
        side.appendChild(el("span", "theme-swatch-line"));
        side.appendChild(el("span", "theme-swatch-line is-short"));
        swatch.appendChild(side);
        const main = el("span", "theme-swatch-main");
        main.appendChild(el("span", "theme-swatch-pill"));
        main.appendChild(el("span", "theme-swatch-text"));
        main.appendChild(el("span", "theme-swatch-text is-short"));
        swatch.appendChild(main);
        card.appendChild(swatch);
        const foot = el("span", "theme-card-foot");
        foot.appendChild(el("span", "theme-card-name", option.name));
        const check = el("span", "theme-card-check");
        check.setAttribute("aria-hidden", "true");
        const checkIcon = el("span", "icon");
        checkIcon.setAttribute("data-icon", "check");
        check.appendChild(checkIcon);
        foot.appendChild(check);
        card.appendChild(foot);
        grid.appendChild(card);
      });
      group.appendChild(grid);
      groups.appendChild(group);
    });
    section.appendChild(groups);
    if (hiddenCount > 0) {
      const moreRow = el("div", "theme-more-row");
      const more = el("button", "theme-more-btn");
      more.type = "button";
      more.setAttribute("data-theme-more", "");
      more.setAttribute("aria-expanded", String(Boolean(app.themesExpanded)));
      more.setAttribute("aria-controls", "themeGroups");
      more.appendChild(el("span", "theme-more-text", app.themesExpanded ? "Less" : "More"));
      const chevron = el("span", "theme-more-chevron");
      chevron.setAttribute("aria-hidden", "true");
      more.appendChild(chevron);
      moreRow.appendChild(more);
      section.appendChild(moreRow);
    }
    const audioSlot = el("div", "theme-audio-slot");
    audioSlot.setAttribute("data-audio-slot", "");
    audioSlot.hidden = true;
    section.appendChild(audioSlot);
    updateThemeAudioUi(section);
    return section;
  }

  function buildUpdateSection() {
    const section = el("section", "settings-card settings-update");
    section.setAttribute("aria-labelledby", "updateTitle");
    const head = el("div", "drawer-section-head");
    const title = el("h3", "setting-label", "Updates");
    title.id = "updateTitle";
    head.appendChild(title);
    head.appendChild(el("p", "drawer-intro", "Update Harbor to a newer version. Your data folder, connections, PIN, and browser settings are kept."));
    section.appendChild(head);
    const row = el("div", "update-actions");
    const status = el("p", "update-status");
    attr(status, "role", "status");
    attr(status, "aria-live", "polite");
    const check = el("button", "btn btn-sm update-check-btn", "Check for updates");
    check.type = "button";
    const apply = el("button", "btn btn-sm btn-primary update-apply-btn", "Update Harbor");
    apply.type = "button";
    const cancel = el("button", "btn btn-sm update-cancel-btn", "Cancel");
    cancel.type = "button";
    row.appendChild(check);
    row.appendChild(apply);
    row.appendChild(cancel);
    section.appendChild(row);
    section.appendChild(status);
    function paint() {
      const state = app.update;
      status.hidden = !state.message;
      status.className = "update-status" + (state.tone ? " is-" + state.tone : "");
      status.textContent = state.message || "";
      check.disabled = state.checking || state.applying;
      check.textContent = state.checking ? "Checking…" : "Check for updates";
      apply.hidden = !state.applyAvailable || state.applying;
      apply.disabled = state.checking || state.applying;
      apply.textContent = state.applying ? "Updating…" : (state.confirmApply ? "Confirm update" : "Update Harbor");
      cancel.hidden = !state.applyAvailable || !state.confirmApply || state.applying;
      cancel.disabled = state.checking || state.applying;
    }
    check.addEventListener("click", async function () {
      if (app.update.checking || app.update.applying) return;
      app.update.checking = true;
      app.update.tone = "pending";
      app.update.message = "Checking GitHub for a newer version…";
      app.update.applyAvailable = false;
      app.update.confirmApply = false;
      paint();
      try {
        const result = await requestJSON(UPDATE_CHECK_URL);
        app.update.info = result;
        if (result && result.available) {
          app.update.applyAvailable = true;
          app.update.tone = "success";
          app.update.message = "Version " + (textValue(result.latestVersion) || "new") + " is available. You have " + (textValue(result.currentVersion) || "this version") + ".";
        } else {
          app.update.tone = "success";
          app.update.message = "Harbor is up to date (v" + (textValue(result && result.currentVersion) || "?") + ").";
        }
      } catch (error) {
        app.update.tone = "error";
        app.update.message = errorMessage(error);
      } finally {
        app.update.checking = false;
        paint();
      }
    });
    apply.addEventListener("click", async function () {
      if (app.update.checking || app.update.applying) return;
      if (!app.update.confirmApply) {
        app.update.confirmApply = true;
        app.update.tone = "pending";
        app.update.message = "Click Confirm update to replace Harbor app files. Your data, connections, and settings are kept.";
        paint();
        return;
      }
      app.update.confirmApply = false;
      app.update.applying = true;
      app.update.tone = "pending";
      app.update.message = "Downloading and installing the update…";
      paint();
      try {
        const result = await requestJSON(UPDATE_APPLY_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          timeoutMs: 120000,
          body: "{}"
        });
        app.update.applyAvailable = false;
        app.update.tone = "success";
        const updateMessage = textValue(result && result.message) || "Update installed.";
        app.update.message = updateMessage +
          (result && result.restartRequired && !/Restart Harbor/i.test(updateMessage) ? " Restart Harbor to finish." : "");
        announce("Harbor updated. Restart Harbor to finish.");
      } catch (error) {
        app.update.tone = "error";
        app.update.message = errorMessage(error);
      } finally {
        app.update.applying = false;
        paint();
      }
    });
    cancel.addEventListener("click", function () {
      if (app.update.applying) return;
      app.update.confirmApply = false;
      app.update.tone = "";
      app.update.message = app.update.info && app.update.info.available
        ? "Version " + (textValue(app.update.info.latestVersion) || "new") + " is available."
        : "";
      paint();
    });
    paint();
    return section;
  }

  function dependencyRows(data) {
    const info = isRecord(data) ? data : {};
    const skill = isRecord(info.skill) ? info.skill : {};
    const freebuff = isRecord(info.freebuff) ? info.freebuff : {};
    const deepai = isRecord(info.deepai) ? info.deepai : {};
    return [
      {
        name: "Harbor skill",
        ready: Boolean(skill.installed && skill.mcpRegistered),
        state: skill.installed && skill.mcpRegistered ? "Installed" : skill.installed ? "MCP server not registered" : "Not installed",
        note: skill.installed && skill.mcpRegistered
          ? (textValue(skill.path) || "~/.agents/skills/harbor")
          : "Copies the harbor skill to ~/.agents/skills/harbor and registers its MCP server."
      },
      {
        name: "DeepAI Code",
        ready: Boolean(deepai.installed),
        state: deepai.installed ? "Found" : "Not installed",
        note: deepai.installed
          ? (textValue(deepai.appPath) || "Desktop app found")
          : "Runs role agents in separate DeepAI Code conversations."
      },
      {
        name: "Freebuff CLI",
        ready: Boolean(freebuff.cliInstalled),
        state: freebuff.cliInstalled ? "Found" : "Not installed",
        note: freebuff.cliInstalled
          ? (textValue(freebuff.cli) || "freebuff found")
          : "Installs with npm install -g freebuff. Run freebuff login once after install."
      },
      {
        name: "Freebuff MCP bridge",
        ready: Boolean(freebuff.mcpInstalled),
        state: freebuff.mcpInstalled ? ("Installed" + (textValue(freebuff.mcpVersion) ? " v" + textValue(freebuff.mcpVersion) : "")) : "Not installed",
        note: freebuff.mcpInstalled
          ? (textValue(freebuff.bridge) || "freebuff-mcp found")
          : "Installs with npm install -g freebuff-mcp for Freebuff chat and tasks."
      }
    ];
  }

  function paintDependenciesSection() {
    const body = dom.dependenciesBody;
    if (!body || !body.isConnected) return;
    const state = app.dependencies;
    const data = isRecord(state.data) ? state.data : null;
    body.replaceChildren();
    if (data) {
      const list = el("div", "dependency-list");
      dependencyRows(data).forEach(function (row) {
        const item = el("div", "dependency-row");
        item.appendChild(el("span", "dependency-dot" + (row.ready ? " is-ready" : " is-missing")));
        const copy = el("div", "dependency-copy");
        const nameLine = el("div", "dependency-name-line");
        nameLine.appendChild(el("span", "dependency-name", row.name));
        nameLine.appendChild(el("span", "dependency-state", row.state));
        copy.appendChild(nameLine);
        copy.appendChild(el("span", "dependency-note", row.note));
        item.appendChild(copy);
        list.appendChild(item);
      });
      body.appendChild(list);
    }
    const actions = el("div", "dependencies-actions");
    const button = el("button", "btn btn-sm dependencies-install-btn");
    button.type = "button";
    button.textContent = state.busy ? "Installing\u2026" : "Install dependencies";
    button.disabled = state.busy || state.loading || !data;
    button.addEventListener("click", function () { installDependencies(); });
    actions.appendChild(button);
    body.appendChild(actions);
    dom.dependenciesButton = button;
    let note = "";
    let tone = "";
    if (state.busy) {
      note = "Installing missing tools. DeepAI Code downloads its official installer and can take a few minutes.";
      tone = " is-pending";
    } else if (state.message || state.error) {
      const raw = state.message || state.error;
      note = /^(Could not reach|Harbor server|Cannot reach|Failed to fetch|NetworkError)/i.test(raw)
        ? "Could not reach the Harbor server. Check that Harbor is running, then try again."
        : raw;
      tone = state.tone === "error" || state.error ? " is-error" : "";
    } else if (state.loading && !data) {
      note = "Checking installed tools\u2026";
      tone = " is-pending";
    }
    if (note) {
      const status = el("p", "dependencies-status" + tone, note);
      attr(status, "role", "status");
      attr(status, "aria-live", "polite");
      body.appendChild(status);
    }
  }

  function buildDependenciesSection() {
    const section = el("section", "settings-card settings-dependencies");
    section.setAttribute("aria-labelledby", "dependenciesTitle");
    const head = el("div", "drawer-section-head");
    const title = el("h3", "setting-label", "Harbor skill and dependencies");
    title.id = "dependenciesTitle";
    head.appendChild(title);
    head.appendChild(el("p", "drawer-intro", "The Harbor skill runs coding work in DeepAI Code and Freebuff CLI. Install what is missing on this computer."));
    section.appendChild(head);
    const body = el("div", "dependencies-body");
    body.id = "dependenciesBody";
    section.appendChild(body);
    dom.dependenciesBody = body;
    dom.dependenciesButton = null;
    paintDependenciesSection();
    return section;
  }

  async function loadDependencies(force) {
    if (app.dependencies.loading) return;
    if (app.dependencies.loaded && !force && app.dependencies.data) {
      paintDependenciesSection();
      return;
    }
    app.dependencies.loading = true;
    if (!app.dependencies.data) {
      app.dependencies.error = "";
      paintDependenciesSection();
    }
    try {
      const payload = await requestJSON(DEPENDENCIES_URL);
      if (!isRecord(payload)) throw new Error("Harbor sent unexpected dependency data.");
      app.dependencies.data = payload;
      app.dependencies.loaded = true;
      app.dependencies.error = "";
    } catch (error) {
      app.dependencies.error = errorMessage(error) || "Could not check dependencies.";
    } finally {
      app.dependencies.loading = false;
      paintDependenciesSection();
    }
  }

  async function installDependencies() {
    if (app.dependencies.busy) return;
    app.dependencies.busy = true;
    app.dependencies.message = "";
    app.dependencies.tone = "";
    app.dependencies.error = "";
    paintDependenciesSection();
    try {
      const result = await requestJSON(DEPENDENCIES_INSTALL_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        timeoutMs: 900000,
        body: "{}"
      });
      if (!isRecord(result)) throw new Error("Harbor sent an unexpected install result.");
      app.dependencies.data = result;
      app.dependencies.loaded = true;
      app.dependencies.message = firstString(result.message, result.ok ? "Dependencies are ready." : "Some dependencies could not be installed.");
      app.dependencies.tone = result.ok ? "success" : "error";
      await loadState({ silent: true, force: true });
      await loadProviders();
    } catch (error) {
      app.dependencies.tone = "error";
      app.dependencies.message = errorMessage(error) || "Dependency install failed.";
    } finally {
      app.dependencies.busy = false;
      paintDependenciesSection();
      announce(app.dependencies.message || "Dependencies updated.");
    }
  }

  function termuxSetupCommands(token) {
    const value = textValue(token);
    return [
      "pkg install -y nodejs tmux curl proot-distro",
      "npm install -g @mbanucu/freebuff",
      "freebuff login",
      "curl -fsSL " + TERMUX_SETUP_SCRIPT_URL + " -o ~/harbor-termux-bridge.mjs",
      "node ~/harbor-termux-bridge.mjs setup --token " + (value || "<TOKEN>"),
      "node ~/harbor-termux-bridge.mjs deepai install",
      "termux-wake-lock",
      "node ~/harbor-termux-bridge.mjs run"
    ].join("\n");
  }

  function paintTermuxSection() {
    const body = byId("termuxBody");
    if (!body || !body.isConnected) return;
    const state = app.termux;
    const data = isRecord(state.data) ? state.data : null;
    body.replaceChildren();
    if (!data) {
      const status = el("p", "dependencies-status" + (state.error ? " is-error" : " is-pending"), state.error || (state.loading ? "Checking the Termux bridge\u2026" : "Termux bridge status is not available."));
      attr(status, "role", "status");
      body.appendChild(status);
      return;
    }
    const helper = isRecord(data.helper) ? data.helper : null;
    const rows = el("div", "dependency-list termux-status-list");
    function addRow(name, value, ok) {
      const item = el("div", "dependency-row");
      item.appendChild(el("span", "dependency-dot" + (ok ? " is-ready" : "")));
      const copy = el("div", "dependency-copy");
      const line = el("div", "dependency-name-line");
      line.appendChild(el("span", "dependency-name", name));
      line.appendChild(el("span", "dependency-state", value));
      copy.appendChild(line);
      item.appendChild(copy);
      rows.appendChild(item);
    }
    addRow("Helper", data.connected ? "Connected" : "Not connected", Boolean(data.connected));
    if (helper) {
      addRow("Freebuff CLI", textValue(helper.freebuffVersion) ? "v" + textValue(helper.freebuffVersion) : "version not reported", Boolean(helper.freebuffVersion));
      if (textValue(helper.root)) addRow("Task root", textValue(helper.root), true);
    }
    const deepai = isRecord(data.deepai) ? data.deepai : null;
    const deepaiInstalled = Boolean(deepai && (deepai.installed === true || deepai.running === true));
    if (deepai) {
      addRow("DeepAI Code", deepai.running ? ("Running" + (textValue(deepai.version) ? " · v" + textValue(deepai.version) : "")) : (deepaiInstalled ? "Not running" : "Not installed"), Boolean(deepai.running));
      if (deepai.running || deepaiInstalled) addRow("DeepAI account", deepai.authenticated ? "Signed in" : (deepai.running ? "Sign in needed" : "Not signed in"), Boolean(deepai.authenticated));
      if (textValue(deepai.error)) addRow("DeepAI note", textValue(deepai.error), false);
    }
    if (isRecord(data.activeTask)) {
      addRow("Active task", (textValue(data.activeTask.title) || "Freebuff task") + " · " + (textValue(data.activeTask.status) || "running"), true);
    }
    body.appendChild(rows);

    if (deepai) {
      const signInBlock = el("div", "termux-deepai-block");
      signInBlock.appendChild(el("p", "setting-label", "DeepAI sign-in"));
      const signInActions = el("div", "termux-deepai-actions");
      if (!deepaiInstalled) {
        signInBlock.appendChild(el("p", "setting-note", "DeepAI Code is not installed in Termux yet. Copy the setup commands below and run them in Termux. This downloads about 320 MB."));
      } else if (!deepai.running) {
        signInBlock.appendChild(el("p", "setting-note", "DeepAI Code is not running. In Termux, run: node ~/harbor-termux-bridge.mjs run. The helper starts DeepAI for you."));
        const checkAgain = el("button", "btn btn-sm", "Check again");
        checkAgain.type = "button";
        checkAgain.addEventListener("click", function () { loadTermuxStatus(true); });
        signInActions.appendChild(checkAgain);
      } else if (deepai.authenticated) {
        signInBlock.appendChild(el("p", "setting-note", "Signed in to your DeepAI account. Start a DeepAI chat or spawn DeepAI agents."));
      } else {
        const signInUrl = safeExternalUrl(textValue(deepai.pairingUrl));
        signInBlock.appendChild(el("p", "setting-note", "Open the link, sign in to your DeepAI account in the browser, then return to Harbor. Keep Termux open while the helper runs."));
        if (signInUrl) {
          const signInLink = el("a", "btn btn-sm", "Open DeepAI sign-in");
          signInLink.href = signInUrl;
          signInLink.target = "_blank";
          signInLink.rel = "noopener noreferrer";
          signInActions.appendChild(signInLink);
          const copyLink = el("button", "btn btn-sm", "Copy sign-in link");
          copyLink.type = "button";
          copyLink.addEventListener("click", async function () {
            const copied = await copyText(signInUrl);
            announce(copied ? "DeepAI sign-in link copied. Paste it in your browser." : "Copy failed.");
          });
          signInActions.appendChild(copyLink);
        } else {
          signInBlock.appendChild(el("p", "setting-note", "No sign-in link yet. In Termux, run: node ~/harbor-termux-bridge.mjs deepai restart. Then tap Check again."));
          const checkAgain = el("button", "btn btn-sm", "Check again");
          checkAgain.type = "button";
          checkAgain.addEventListener("click", function () { loadTermuxStatus(true); });
          signInActions.appendChild(checkAgain);
        }
      }
      if (signInActions.childElementCount) signInBlock.appendChild(signInActions);
      body.appendChild(signInBlock);
    }

    if (textValue(data.token)) {
      const tokenBlock = el("div", "termux-token-block");
      tokenBlock.appendChild(el("p", "setting-label", "Bridge token"));
      const tokenRow = el("div", "termux-token-row");
      tokenRow.appendChild(el("code", "termux-token", textValue(data.token)));
      const copyToken = el("button", "btn btn-sm", "Copy token");
      copyToken.type = "button";
      copyToken.addEventListener("click", async function () {
        const copied = await copyText(textValue(data.token));
        announce(copied ? "Bridge token copied." : "Copy failed.");
      });
      tokenRow.appendChild(copyToken);
      tokenBlock.appendChild(tokenRow);
      tokenBlock.appendChild(el("p", "setting-note", "Keep this token private. It lets a local helper in Termux talk to Harbor without your PIN. It works on this phone only."));
      body.appendChild(tokenBlock);
    }

    const commandsBlock = el("div", "termux-commands-block");
    const commandsHead = el("div", "termux-commands-head");
    commandsHead.appendChild(el("p", "setting-label", "Termux setup commands"));
    const copyCommands = el("button", "btn btn-sm", "Copy setup commands");
    copyCommands.type = "button";
    copyCommands.addEventListener("click", async function () {
      const copied = await copyText(termuxSetupCommands(data.token));
      app.termux.message = copied ? "Setup commands copied. Paste them in Termux." : "Copy failed.";
      app.termux.tone = copied ? "success" : "error";
      paintTermuxSection();
      announce(app.termux.message);
    });
    commandsHead.appendChild(copyCommands);
    commandsBlock.appendChild(commandsHead);
    commandsBlock.appendChild(el("pre", "termux-commands", termuxSetupCommands(data.token)));
    commandsBlock.appendChild(el("p", "setting-note", "The first commands install the Freebuff CLI for Termux (community build). Steps and limits: termux/README.md in the Harbor repository."));
    body.appendChild(commandsBlock);

    const actions = el("div", "dependencies-actions termux-actions");
    const refresh = el("button", "btn btn-sm", state.loading ? "Refreshing\u2026" : "Refresh");
    refresh.type = "button";
    refresh.disabled = state.loading || state.busy;
    refresh.addEventListener("click", function () { loadTermuxStatus(true); });
    actions.appendChild(refresh);
    const rotate = el("button", "btn btn-sm", "New token");
    rotate.type = "button";
    rotate.disabled = state.busy || state.loading;
    rotate.addEventListener("click", function () { rotateTermuxToken(); });
    actions.appendChild(rotate);
    body.appendChild(actions);

    const tasks = Array.isArray(data.recentTasks) ? data.recentTasks.slice(0, 5) : [];
    if (tasks.length) {
      const list = el("div", "termux-tasks");
      list.appendChild(el("p", "setting-label", "Recent Termux tasks"));
      tasks.forEach(function (task) {
        if (!isRecord(task)) return;
        const line = el("p", "termux-task-row");
        line.textContent = (textValue(task.title) || "Freebuff task") + " — " + (textValue(task.status) || "unknown") + (textValue(task.error) ? ": " + textValue(task.error) : "");
        list.appendChild(line);
      });
      body.appendChild(list);
    }

    const note = state.error || state.message;
    if (note) {
      const isNetwork = /^(Could not reach|Harbor server|Cannot reach|Failed to fetch|NetworkError)/i.test(note);
      const status = el("p", "dependencies-status" + (state.error || state.tone === "error" ? " is-error" : ""));
      attr(status, "role", "status");
      attr(status, "aria-live", "polite");
      status.textContent = isNetwork ? "Could not reach the Harbor server. Check that Harbor is running, then try again." : note;
      body.appendChild(status);
    }
  }

  async function loadTermuxStatus(force) {
    if (app.termux.loading) return;
    if (app.termux.loaded && !force && app.termux.data) {
      paintTermuxSection();
      return;
    }
    app.termux.loading = true;
    app.termux.error = "";
    if (!app.termux.data) paintTermuxSection();
    try {
      const payload = await requestJSON(TERMUX_STATUS_URL, { timeoutMs: 15000 });
      if (!isRecord(payload)) throw new Error("Harbor sent unexpected Termux bridge data.");
      app.termux.data = payload;
      app.termux.loaded = true;
    } catch (error) {
      app.termux.error = errorMessage(error) || "Could not check the Termux bridge.";
    } finally {
      app.termux.loading = false;
      paintTermuxSection();
    }
  }

  async function rotateTermuxToken() {
    const state = app.termux;
    if (state.busy) return;
    state.busy = true;
    state.message = "";
    state.error = "";
    paintTermuxSection();
    try {
      const result = await requestJSON(TERMUX_ROTATE_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        timeoutMs: 15000,
        body: "{}"
      });
      if (!isRecord(result)) throw new Error("Harbor sent unexpected Termux bridge data.");
      app.termux.data = result;
      app.termux.message = "New token made. Run setup again in Termux with the new commands, then restart the helper.";
      app.termux.tone = "success";
      announce(app.termux.message);
    } catch (error) {
      app.termux.tone = "error";
      app.termux.error = errorMessage(error) || "Could not replace the token.";
    } finally {
      state.busy = false;
      paintTermuxSection();
    }
  }

  function buildTermuxSection() {
    const section = el("section", "settings-card settings-termux");
    section.setAttribute("aria-labelledby", "termuxTitle");
    const head = el("div", "drawer-section-head");
    const title = el("h3", "setting-label", "Termux bridge (Freebuff and DeepAI on Android)");
    title.id = "termuxTitle";
    head.appendChild(title);
    head.appendChild(el("p", "drawer-intro", "Run Freebuff CLI and DeepAI Code inside Termux on the phone. Harbor starts tasks, shows them in Live agents, and reports their result."));
    section.appendChild(head);
    const body = el("div", "dependencies-body termux-body");
    body.id = "termuxBody";
    section.appendChild(body);
    return section;
  }

  function buildSettingsView(view) {
    dom.connectionsBody = null;
    dom.connectionsRail = null;
    dom.addProviderPanel = null;
    dom.providerChoices = null;
    dom.customProviderForm = null;
    dom.customProviderSubmit = null;
    dom.settingsScroll = null;
    dom.securityBody = null;
    dom.dependenciesBody = null;
    dom.dependenciesButton = null;
    const page = el("div", "settings-page");
    const intro = el("div", "settings-page-head");
    intro.appendChild(el("h2", "settings-page-title", "Settings"));
    intro.appendChild(el("p", "settings-page-copy", "Harbor settings, themes, model defaults, keybinds, security, and provider connections. Everything stays on this computer."));
    page.appendChild(intro);
    const template = byId("settingsTemplate");
    if (template && template.content) page.appendChild(template.content.cloneNode(true));
    const footnote = page.querySelector(".settings-footnote");
    const themes = buildThemesSection();
    const updates = buildUpdateSection();
    const prefs = buildPrefsSection();
    const keybinds = buildKeybindsSection();
    const connectionsCard = page.querySelector(".connections-card");
    const dependencies = buildDependenciesSection();
    if (connectionsCard) connectionsCard.after(dependencies);
    else if (footnote) page.insertBefore(dependencies, footnote);
    else page.appendChild(dependencies);
    const termuxSection = buildTermuxSection();
    dependencies.after(termuxSection);
    [themes, updates, prefs, keybinds].forEach(function (section) {
      if (footnote) page.insertBefore(section, footnote);
      else page.appendChild(section);
    });
    view.appendChild(page);
    dom.connectionsBody = page.querySelector("#connectionsBody");
    dom.connectionsRail = page.querySelector("#connectionsRail");
    dom.addProviderPanel = page.querySelector("#addProviderPanel");
    dom.providerChoices = page.querySelector("#providerChoices");
    dom.customProviderForm = page.querySelector("#customProviderForm");
    dom.customProviderSubmit = page.querySelector("#customProviderSubmit");
    hydrateIcons(page);
    applySidebarState(page);
    renderDrawer();
    renderSecuritySettings(page);
    loadDependencies(true);
    loadTermuxStatus(true);
    if (!app.providers) loadProviders();
  }

  async function addExistingProvider(provider) {
    if (app.providerActionBusy) return;
    app.providerActionBusy = true;
    renderDrawer();
    try {
      await requestJSON(CONNECTIONS_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ provider: provider.id }) });
      await loadState({ silent: true, force: true });
      announce(provider.name + " added.");
    } catch (error) { announce(errorMessage(error)); }
    finally { app.providerActionBusy = false; await loadProviders(); if (dom.connectionsBody && dom.connectionsBody.isConnected) renderDrawer(); }
  }

  async function submitCustomProvider(form) {
    if (app.providerActionBusy) return;
    const root = form || byId("customProviderForm");
    if (!root) return;
    const field = function (id) { return root.querySelector("#" + id) || byId(id); };
    const nameInput = field("customProviderName");
    const protocolSelect = field("customProviderProtocol");
    const urlInput = field("customProviderUrl");
    const keyInput = field("customProviderKey");
    const message = field("customProviderMessage");
    if (!nameInput || !urlInput || !keyInput || !message) return;
    const name = nameInput.value.trim();
    const protocol = protocolSelect ? protocolSelect.value : "openai";
    const baseUrl = urlInput.value.trim();
    const apiKey = keyInput.value.trim();
    message.hidden = false;
    message.className = "connection-message is-error";
    if (!name) { message.textContent = "Enter a provider name."; nameInput.focus(); return; }
    if (protocol !== "openai" && protocol !== "anthropic") { message.textContent = "Choose the OpenAI SDK or the Anthropic SDK."; return; }
    if (baseUrl && !/^https?:\/\//i.test(baseUrl)) { message.textContent = "Use a URL that starts with http:// or https://."; urlInput.focus(); return; }
    app.providerActionBusy = true;
    if (dom.customProviderSubmit) dom.customProviderSubmit.disabled = true;
    message.className = "connection-message is-pending";
    message.textContent = "Adding provider…";
    try {
      const result = await requestJSON(CONNECTIONS_URL, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: name, mode: "apiKey", protocol: protocol, baseUrl: baseUrl, apiKey: apiKey || undefined }) });
      if (result && result.ok === false) throw new Error(firstString(result.message, result.error) || "The server rejected the provider.");
      const addedId = textValue(result && result.connection && result.connection.id);
      root.reset();
      if (protocolSelect) { protocolSelect.value = "openai"; refreshSelectControl(protocolSelect); }
      message.className = "connection-message is-success";
      message.textContent = "Provider added.";
      if (addedId) {
        app.connectionsSelected = addedId;
        app.removeConfirm = null;
        app.connectionNotice.set(addedId, { tone: "success", text: "Provider added." });
      }
      await loadState({ silent: true, force: true });
      await loadProviders();
    } catch (error) {
      const target = message.isConnected ? message : (byId("customProviderMessage") || message);
      target.hidden = false;
      target.className = "connection-message is-error";
      target.textContent = errorMessage(error);
    } finally { app.providerActionBusy = false; if (dom.customProviderSubmit) dom.customProviderSubmit.disabled = false; if (dom.connectionsBody && dom.connectionsBody.isConnected) renderDrawer(); }
  }

  async function runConnectionAction(action, connection, key, card, messageNode, keyInput, urlInput, protocolInput) {
    if (app.connectionBusy.has(key)) return;
    const provider = textValue(connection.provider) || textValue(connection.id);
    const custom = connection.builtin === false || provider.indexOf("custom-") === 0;
    if (!provider) {
      app.connectionNotice.set(key, { tone: "error", text: "No provider id for this connection." });
      renderDrawer();
      return;
    }
    if (action === "save" && keyInput && !keyInput.value.trim() && !connection.configured && !connection.maskedKey && provider !== "opencode" && !custom) {
      app.connectionNotice.set(key, { tone: "error", text: "Add a key first." });
      messageNode.hidden = false;
      messageNode.className = "connection-message is-error";
      messageNode.textContent = "Add a key first.";
      keyInput.focus();
      return;
    }

    app.connectionBusy.add(key);
    card.classList.add("is-busy");
    card.querySelectorAll("input, button").forEach(function (control) { control.disabled = true; });
    messageNode.hidden = false;
    messageNode.className = "connection-message is-pending";
    messageNode.textContent = action === "save" ? "Saving…" : action === "remove" ? "Removing…" : action === "install-mcp" ? "Installing MCP bridge…" : "Testing…";

    const apiKey = keyInput ? keyInput.value.trim() : "";
    const baseUrl = urlInput ? urlInput.value.trim() : "";
    let notice = null;
    try {
      if (action === "save") {
        const result = await requestJSON(CONNECTIONS_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(Object.assign(
            { provider: provider, apiKey: apiKey || undefined, baseUrl: baseUrl },
            custom && protocolInput ? { protocol: protocolInput.value } : {}
          ))
        });
        if (result && result.ok === false) throw new Error(firstString(result.message, result.error) || "The server rejected the connection.");
        if (keyInput) keyInput.value = "";
        notice = { tone: "success", text: "Provider saved." };
      } else if (action === "test") {
        const result = await requestJSON(CONNECTIONS_URL + "/test", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ provider: provider })
        });
        const failed = !result || result.ok === false || /^(error|failed)$/i.test(textValue(result.status));
        const latency = result ? toNumber(result.latencyMs) : null;
        notice = {
          tone: failed ? "error" : "success",
          text: (firstString(result && result.message, result && result.error) ||
            (failed ? "Connection test failed." : "Connection test completed.")) +
            (latency === null ? "" : " (" + Math.max(0, Math.round(latency)) + " ms)")
        };
      } else if (action === "install-mcp") {
        const result = await requestJSON(MCP_FREEBUFF_INSTALL_URL, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          timeoutMs: 300000,
          body: "{}"
        });
        if (!result || result.ok === false) {
          throw new Error(firstString(result && result.error, result && result.message) || "MCP bridge install failed.");
        }
        const version = textValue(result.version);
        notice = {
          tone: "success",
          text: (result.alreadyInstalled ? "Freebuff MCP bridge is already installed" : "Freebuff MCP bridge installed") + (version ? " (v" + version + ")" : "") + "."
        };
      } else {
        await requestJSON(CONNECTIONS_URL + "/" + encodeURIComponent(provider), { method: "DELETE" });
        if (keyInput) keyInput.value = "";
        app.connectionNotice.delete(key);
        app.removeConfirm = null;
        if (app.connectionsSelected === key) app.connectionsSelected = null;
        notice = { tone: "success", text: "Provider removed." };
      }
      if (action !== "remove") app.connectionNotice.set(key, notice);
      await loadState({ silent: true, force: true });
      if (action === "remove" || action === "install-mcp") await loadProviders();
    } catch (error) {
      notice = { tone: "error", text: errorMessage(error) };
      app.connectionNotice.set(key, notice);
    } finally {
      app.connectionBusy.delete(key);
      if (dom.connectionsBody && dom.connectionsBody.isConnected) {
        renderDrawer();
        const cardNode = Array.from(dom.connectionsBody.querySelectorAll("[data-connection-key]")).find(function (node) {
          return node.getAttribute("data-connection-key") === key;
        });
        if (cardNode) {
          const focusTarget = cardNode.querySelector("button:not([disabled]), input:not([disabled])");
          if (focusTarget) focusTarget.focus({ preventScroll: true });
        }
      }
      announce(notice ? notice.text : "Done.");
    }
  }

  function errorMessage(error) {
    if (!error) return "Something went wrong.";
    if (typeof error === "string") return error;
    if (typeof error.message === "string" && error.message.trim()) return error.message.trim();
    return "That didn't work.";
  }

  async function requestJSON(url, options) {
    const config = Object.assign({}, options || {});
    config.cache = "no-store";
    config.credentials = "same-origin";
    config.headers = Object.assign({ Accept: "application/json" }, config.headers || {});
    const controller = typeof AbortController !== "undefined" ? new AbortController() : null;
    const timeoutMs = options && Number(options.timeoutMs) > 0 ? Number(options.timeoutMs) : 15000;
    let timeout = 0;
    if (controller) {
      config.signal = controller.signal;
      timeout = window.setTimeout(function () { controller.abort(); }, timeoutMs);
    }
    let response;
    try {
      response = await fetch(url, config);
    } catch (error) {
      if (error && error.name === "AbortError") throw new Error("The local server timed out.");
      throw new Error("No response from the local server.");
    } finally {
      window.clearTimeout(timeout);
    }
    const text = await response.text();
    let payload = null;
    if (text) {
      try { payload = JSON.parse(text); } catch (error) { payload = null; }
    }
    if (!response.ok) {
      const message = payload && (firstString(payload.error, payload.message) || (isRecord(payload.error) && firstString(payload.error.message)));
      if (response.status === 401 && !(options && options.skipAuthLock)) {
        window.setTimeout(function () { lockApp("Your session ended. Enter your PIN to unlock Harbor."); }, 0);
      }
      const requestError = new Error(message || "Request failed (" + response.status + ").");
      requestError.status = response.status;
      requestError.code = payload && payload.code;
      requestError.retryAfter = payload && payload.retryAfter;
      throw requestError;
    }
    if (text && payload === null && !(options && options.allowEmpty)) {
      throw new Error("The server sent back something unreadable.");
    }
    return payload;
  }

  async function loadState(options) {
    if (app.fetchPromise) {
      if (!(options && options.force)) return app.fetchPromise;
      await app.fetchPromise;
    }
    const hadData = Boolean(app.data);
    if (!app.data) {
      app.loading = true;
      renderAll();
    }
    app.fetchPromise = (async function () {
      try {
        const payload = await requestJSON(STATE_URL);
        if (!isRecord(payload)) throw new Error("The server sent unexpected data.");
        app.data = payload;
        app.error = null;
        return true;
      } catch (error) {
        app.error = errorMessage(error);
        return false;
      } finally {
        app.loading = false;
        app.fetchPromise = null;
      }
    })();
    const result = await app.fetchPromise;
    const settingsReady = app.section === "settings" && app.data && dom.connectionsBody && dom.connectionsBody.isConnected;
    const silent = Boolean(options && options.silent) && !(options && options.force);
    const chatHomeReady = app.section === "chat" && !app.chat.conversation && app.data;




    const typing = isTypingNow();
    const sameView = Boolean(app.data) && currentViewSignature() === app.renderedSignature;
    const keepContent = Boolean(app.data) && (sameView || (!(options && options.force) &&
      (typing || (silent && chatHomeReady) || settingsReady || (app.section === "chat" && app.chat.conversation))));
    if (keepContent) {
      renderTopbar();
      renderError();
    } else {
      renderAll({ preserveScroll: hadData });
    }
    return result;
  }

  function updateRefreshButton() {
    const label = dom.refreshBtn.querySelector(".btn-text");
    dom.refreshBtn.disabled = app.refreshing;
    dom.refreshBtn.classList.toggle("is-spinning", app.refreshing);
    attr(dom.refreshBtn, "aria-busy", String(app.refreshing));
    attr(dom.refreshBtn, "aria-label", app.refreshing ? "Refreshing" : "Refresh");
    if (label) label.textContent = app.refreshing ? "Refreshing" : "Refresh";
  }

  async function refreshData() {
    if (app.refreshing) return;
    app.refreshing = true;
    updateRefreshButton();
    try {
      await requestJSON(REFRESH_URL, { method: "POST", allowEmpty: true });
      const loaded = await loadState({ silent: true, force: true });
      announce(loaded ? "Updated." : "Refresh failed.");
    } catch (error) {
      app.error = errorMessage(error);
      renderAll({ preserveScroll: true });
      announce("Refresh failed.");
    } finally {
      app.refreshing = false;
      updateRefreshButton();
    }
  }

  function autoLoad() {
    if (!app.auth.unlocked || document.hidden || app.refreshing || app.fetchPromise) return;
    loadState({ silent: true });
  }

  function navigateTo(section, replace) {
    if (!Object.prototype.hasOwnProperty.call(VIEWS, section)) section = "overview";
    const changed = section !== app.section;
    app.section = section;
    const hash = "#" + section;
    if (window.location.hash !== hash) {
      if (replace) window.history.replaceState(null, "", hash);
      else window.history.pushState(null, "", hash);
    }
    closeMobileNav();
    if (app.spawn.open) closeSpawnDialog();
    if (section !== "chat") {
      app.chat.sessionOpen = false;
      app.chat.listOpen = false;
      document.body.classList.remove("chat-sidebar-open", "chat-drawer-open", "chat-session-open", "chat-panel-open");
    }
    renderAll();
    if ((section === "agents" || section === "chat") && !app.chat.conversations && !app.chat.loadingList) loadConversations();
    if (section === "settings") loadProviders();
    if (changed) {
      window.scrollTo(0, 0);
      dom.main.focus({ preventScroll: true });
    }
  }

  function applyHashRoute(replace) {
    const section = sectionFromHash();
    navigateTo(section, replace);
  }

  function openMobileNav() {
    app.navOpen = true;
    dom.nav.classList.add("is-open");
    document.body.classList.add("nav-open");
    attr(dom.navToggle, "aria-expanded", "true");
    attr(dom.navToggle, "aria-label", "Close navigation");
  }

  function closeMobileNav() {
    if (!app.navOpen) return;
    app.navOpen = false;
    dom.nav.classList.remove("is-open");
    document.body.classList.remove("nav-open");
    attr(dom.navToggle, "aria-expanded", "false");
    attr(dom.navToggle, "aria-label", "Open navigation");
  }

  function toggleMobileNav() {
    if (app.navOpen) closeMobileNav();
    else openMobileNav();
  }

  function openSettingsPage() {
    closeMobileNav();
    if (app.section === "settings") {
      renderContent();
      window.scrollTo(0, 0);
    } else {
      navigateTo("settings", false);
    }
    loadProviders();
  }

  function applySidebarState(scope) {
    const root = document.querySelector(".app");
    if (root) root.classList.toggle("is-sidebar-collapsed", Boolean(app.sidebarCollapsed));
    if (dom.sidebarToggle) {
      attr(dom.sidebarToggle, "aria-expanded", String(!app.sidebarCollapsed));
      attr(dom.sidebarToggle, "aria-label", app.sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar");
      dom.sidebarToggle.title = (app.sidebarCollapsed ? "Expand sidebar" : "Collapse sidebar") + " (" + keybindLabel("toggleSidebar") + ")";
    }
  }

  function setSidebarCollapsed(value, announceChange) {
    app.sidebarCollapsed = Boolean(value);
    saveSidebarCollapsed();
    applySidebarState();
    if (announceChange) announce(app.sidebarCollapsed ? "Sidebar folded." : "Sidebar expanded.");
  }

  function toggleSidebar() {
    if (window.innerWidth <= 980) {
      toggleMobileNav();
      return;
    }
    setSidebarCollapsed(!app.sidebarCollapsed, true);
  }

  function announce(message) {
    window.clearTimeout(app.announceTimer);
    dom.announcer.textContent = message;
    app.announceTimer = window.setTimeout(function () { dom.announcer.textContent = ""; }, 4000);
  }

  async function copyText(value) {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      try {
        await navigator.clipboard.writeText(value);
        return true;
      } catch (error) {

      }
    }
    const input = el("textarea");
    input.value = value;
    attr(input, "readonly", "");
    input.style.position = "fixed";
    input.style.left = "-9999px";
    input.style.top = "0";
    document.body.appendChild(input);
    input.select();
    let copied = false;
    try { copied = document.execCommand("copy"); } catch (error) { copied = false; }
    input.remove();
    return copied;
  }

  async function copyModelId(button, value) {
    const copied = await copyText(value);
    if (!copied) {
      announce("Copy failed. Select the identifier and copy it by hand.");
      return;
    }
    announce("Copied.");
    button.classList.add("is-copied");
    button.replaceChildren(makeIcon("check"));
    attr(button, "aria-label", "Copied");
    window.clearTimeout(button._copyTimer);
    button._copyTimer = window.setTimeout(function () {
      button.classList.remove("is-copied");
      button.replaceChildren(makeIcon("copy"));
      attr(button, "aria-label", "Copy model identifier " + value);
    }, 1600);
  }

  function liveSignature(agents) {
    return agents.map(function (agent) {
      const activity = isRecord(agent.activity) ? agent.activity : {};
      return [
        textValue(agent.id), isRunning(agent) ? "1" : "0", textValue(agent.lastMessage),
        textValue(activity.type), textValue(activity.title), textValue(activity.detail),
        changedFileList(agent).join(","), textValue(agent.modelName) || textValue(agent.model),
        textValue(agent.updatedAt) || textValue(agent.lastActivityAt) || ""
      ].join("|");
    }).join("~");
  }

  function updateLiveTimeDom() {
    const byId = new Map();
    sessionAgents().forEach(function (agent) { byId.set(textValue(agent.id), agent); });
    document.querySelectorAll("[data-live-agent-time]").forEach(function (label) {
      const host = label.closest("[data-live-agent]");
      const agent = host ? byId.get(host.getAttribute("data-live-agent")) : null;
      if (!agent) return;
      const latestActivity = agent.updatedAt || agent.lastActivityAt || agent.lastSeenAt;
      const activity = latestActivity || agent.startedAt;
      const activityDate = toDate(activity);
      if (!activityDate) return;
      if (label.getAttribute("data-live-agent-time") === "row") {
        const prefix = latestActivity ? "Last active " : "Started ";
        label.textContent = prefix + formatRelative(activity);
        label.title = prefix + formatTime(activityDate, { withDate: true });
        return;
      }
      label.textContent = formatRelative(activity);
      const cardTime = label.closest(".agent-card-time");
      if (cardTime) cardTime.title = formatTime(activityDate, { withDate: true });
    });
  }

  function updateLiveDom() {
    const byId = new Map();
    sessionAgents().forEach(function (agent) { byId.set(textValue(agent.id), agent); });
    document.querySelectorAll("[data-live-agent]").forEach(function (node) {
      const agent = byId.get(node.getAttribute("data-live-agent"));
      if (!agent) return;
      const running = isRunning(agent);
      node.classList.toggle("is-running", running);
      const liveLabel = agentStatusLabel(agent);
      node.querySelectorAll("[data-live-status]").forEach(function (label) { label.textContent = liveLabel; });
      node.querySelectorAll(".status-dot").forEach(function (dot) { dot.classList.toggle("is-live", running); });
      node.querySelectorAll("[data-live-model]").forEach(function (label) {
        const model = textValue(agent.modelName) || textValue(agent.model);
        if (model) label.textContent = model;
      });
      node.querySelectorAll("[data-live-last]").forEach(function (label) { label.textContent = agentLastMessage(agent); });
      node.querySelectorAll("[data-live-activity]").forEach(function (label) { label.textContent = agentActivityText(agent) || "No tool activity yet"; });
      node.querySelectorAll("[data-live-files]").forEach(function (box) { renderChangedFiles(box, changedFileList(agent)); });
    });
    updateLiveTimeDom();
  }

  function liveAgentKey(agent) {
    const provider = textValue(agent.provider) || textValue(agent.providerName).toLowerCase();
    const conversation = textValue(agent.conversationId) || textValue(agent.threadId) || textValue(agent.id);
    return provider + "::" + conversation;
  }

  async function fetchLive() {
    if (!app.auth.unlocked || document.hidden || app.livePromise) return;
    app.livePromise = (async function () {
      try {
        const payload = await requestJSON(LIVE_URL);
        if (!isRecord(payload) || !Array.isArray(payload.agents)) return;
        const data = app.data;
        if (!isRecord(data)) return;
        const existing = asArray(data.agents);
        const byKey = new Map(existing.map(function (agent) { return [liveAgentKey(agent), agent]; }));
        payload.agents.forEach(function (live) {
          if (!isRecord(live)) return;
          const key = liveAgentKey(live);
          if (!key || key === "::") return;
          if (byKey.has(key)) {
            const target = byKey.get(key);
            Object.keys(live).forEach(function (field) {
              if (field === "id" || live[field] === undefined) return;
              target[field] = live[field];
            });
          } else {
            existing.push(live);
            byKey.set(key, live);
          }
        });
        data.agents = existing;
        app.liveAt = Date.now();
        const signature = liveSignature(existing);
        if (signature !== app.liveSignature) {
          app.liveSignature = signature;
          updateLiveDom();
          if (app.section === "tree" && app.treeController) {
            app.treeController.update(treeState());
            updateTreeMeta();
          }
        } else {
          updateLiveTimeDom();
        }
      } catch (error) {

      } finally {
        app.livePromise = null;
      }
    })();
    return app.livePromise;
  }

  function startLivePolling() {
    let ticks = 0;
    app.pollTimers.push(window.setInterval(function () {
      if (!app.auth.unlocked || document.hidden) return;
      ticks += 1;
      fetchLive();
      if (app.section === "chat") {
        const conversation = app.chat.conversation;
        const live = Boolean(app.chat.sending || (conversation && (conversation.running || conversation.status === "running")));
        if (live || ticks % 5 === 0) refreshChat();
        if (ticks % 10 === 0) loadConversations(true);
      }
    }, LIVE_MS));
  }

  function updateInstallButton() {
    if (!dom.installBtn) return;
    dom.installBtn.hidden = !(app.installPrompt && !app.installed);
  }

  async function installApp() {
    if (!app.installPrompt) return;
    const prompt = app.installPrompt;
    app.installPrompt = null;
    updateInstallButton();
    try {
      prompt.prompt();
      const choice = await prompt.userChoice;
      announce(choice && choice.outcome === "accepted" ? "Installing Harbor\u2026" : "Install dismissed.");
    } catch (error) {
      announce("Install is not available right now.");
    }
  }

  function setupPWA() {
    window.addEventListener("beforeinstallprompt", function (event) {
      event.preventDefault();
      app.installPrompt = event;
      updateInstallButton();
    });
    window.addEventListener("appinstalled", function () {
      app.installed = true;
      app.installPrompt = null;
      updateInstallButton();
      announce("Harbor installed.");
    });
    if (window.matchMedia && window.matchMedia("(display-mode: standalone)").matches) app.installed = true;
    updateInstallButton();
    if ("serviceWorker" in navigator) {
      window.addEventListener("load", function () {
        navigator.serviceWorker.register("/sw.js").catch(function () {   });
      });
    }
  }

  function spawnFormFromPrefs() {
    const models = chatModelOptions("deepai");
    let model = textValue(app.prefs.deepaiModel);
    if (!models.some(function (item) { return item.id === model; })) model = models[0] ? models[0].id : "deepseek-v4.1-flash";
    const effort = effortForModel("deepai", model, app.prefs.deepaiEffort);
    return { provider: "deepai", prompt: "", count: 1, model: model, effort: effort, termux: false };
  }

  function spawnProviderId(value) {
    return textValue(value).toLowerCase() === "freebuff" ? "freebuff" : "deepai";
  }

  function spawnProviderName(value) {
    return spawnProviderId(value) === "deepai" ? "DeepAI" : "Freebuff";
  }

  function spawnCountValue(value) {
    const count = Math.round(Number(value));
    if (!Number.isFinite(count)) return 1;
    return Math.min(10, Math.max(1, count));
  }

  function spawnProviderInfo(status, provider) {
    if (!isRecord(status) || !isRecord(status.providers)) return null;
    return isRecord(status.providers[provider]) ? status.providers[provider] : null;
  }

  function spawnStatusText(provider, status) {
    const info = spawnProviderInfo(status, provider);
    if (!info) return spawnProviderName(provider) + ": status is not available yet.";
    if (info.helperReady === false) return spawnProviderName(provider) + ": unavailable. The local helper was not found.";
    if (provider === "deepai") {
      if (textValue(info.error)) return "DeepAI: " + textValue(info.error);
      if (!info.serverReady) return "DeepAI: the app is not open. Spawning will try to open it.";
      const free = toNumber(info.freeSlots) || 0;
      const running = toNumber(info.running) || 0;
      const maxSlots = Math.max(1, toNumber(info.max) || 10);
      if (free < 1) return "DeepAI: " + running + " of " + maxSlots + " agents are running. Wait for one to finish.";
      if (running > 0) return "DeepAI: " + running + " running, " + free + " of " + maxSlots + " slots free.";
      return "DeepAI: ready. " + maxSlots + " of " + maxSlots + " slots free.";
    }
    const termux = isRecord(info.termux) ? info.termux : null;
    if (info.busy) {
      if (termux && isRecord(termux.activeTask) && textValue(termux.activeTask.title)) {
        return "Freebuff: busy on Termux with \"" + textValue(termux.activeTask.title) + "\". One task runs at a time.";
      }
      return "Freebuff: busy. One task runs at a time; wait for it to finish.";
    }
    if (info.available) {
      if (termux && termux.connected && info.helperReady === false) return "Freebuff: ready on Termux. One task runs at a time.";
      if (termux && termux.connected) return "Freebuff: ready here and on Termux. One task runs at a time.";
      return "Freebuff: ready. One task runs at a time.";
    }
    if (info.helperReady === false) return "Freebuff: unavailable. Start the Termux bridge in Termux to run Freebuff on the phone.";
    return "Freebuff: unavailable.";
  }

  function updateSpawnUi() {
    const ui = app.spawn.ui;
    if (!ui || !ui.submit || !ui.submit.isConnected) return;
    const form = app.spawn.form || spawnFormFromPrefs();
    const provider = spawnProviderId(form.provider);
    const count = spawnCountValue(form.count);
    form.count = count;
    const info = spawnProviderInfo(app.spawn.status, provider);
    const termuxInfo = provider === "freebuff" && info && isRecord(info.termux) ? info.termux : null;
    const termuxConnected = Boolean(termuxInfo && termuxInfo.connected);
    const freebuffHere = Boolean(info && info.helperReady !== false);
    const useTermux = provider === "freebuff" && termuxConnected && (Boolean(form.termux) || !freebuffHere);
    if (provider === "freebuff" && termuxConnected) form.termux = useTermux;
    (ui.providerButtons || []).forEach(function (button) {
      const active = button.getAttribute("data-spawn-provider") === provider;
      button.classList.toggle("is-active", active);
      attr(button, "aria-pressed", String(active));
      button.disabled = app.spawn.busy;
    });
    if (ui.deepaiOptions) ui.deepaiOptions.hidden = provider !== "deepai";
    if (ui.termuxField) {
      const showTermux = provider === "freebuff" && termuxConnected;
      ui.termuxField.hidden = !showTermux;
      if (ui.termuxCheck) {
        ui.termuxCheck.disabled = app.spawn.busy || (showTermux && !freebuffHere);
        ui.termuxCheck.checked = showTermux ? useTermux : false;
      }
    }
    if (ui.prompt) {
      ui.prompt.placeholder = provider === "deepai" ? "What should the DeepAI agents work on?" : "What should the Freebuff agent work on?";
      ui.prompt.disabled = app.spawn.busy;
    }
    if (ui.promptHint) {
      const folder = textValue(app.spawn.status && app.spawn.status.projectFolder) || "HarborChats";
      const termuxRoot = textValue(termuxInfo && termuxInfo.root);
      ui.promptHint.textContent = provider === "deepai"
        ? "Starts real DeepAI Code chats. Each chat gets its own folder in " + folder + "."
        : useTermux
          ? "Starts one Freebuff task in Termux on the phone, in a new folder" + (termuxRoot ? " under " + termuxRoot : " under the Termux bridge root") + "."
          : "Starts one Freebuff task. It gets its own folder in " + folder + ".";
    }
    if (ui.close) ui.close.disabled = app.spawn.busy;
    if (ui.cancel) ui.cancel.disabled = app.spawn.busy;
    if (ui.countHint) {
      ui.countHint.textContent = count === 1 ? "Starts 1 chat." : count === 2 ? "Starts 2 separate chats." : "Starts a role team of " + count + " agents.";
    }
    if (ui.range) {
      if (Number(ui.range.value) !== count) ui.range.value = String(count);
      ui.range.disabled = app.spawn.busy;
    }
    if (ui.countInput) {
      if (Number(ui.countInput.value) !== count) ui.countInput.value = String(count);
      ui.countInput.disabled = app.spawn.busy;
    }
    if (ui.model) ui.model.disabled = app.spawn.busy;
    if (ui.effort) ui.effort.disabled = app.spawn.busy;
    if (ui.statusMark) {
      const meta = providerMeta(provider, spawnProviderName(provider));
      ui.statusMark.replaceChildren();
      ui.statusMark.appendChild(providerMark(null, meta.logo, meta.name, meta.shortName, { providerId: provider }));
    }
    if (ui.status) {
      ui.status.textContent = app.spawn.statusLoading
        ? "Checking " + spawnProviderName(provider) + "…"
        : app.spawn.statusError
          ? "Could not read spawn status: " + app.spawn.statusError
          : spawnStatusText(provider, app.spawn.status);
    }
    if (ui.error) {
      ui.error.hidden = !app.spawn.error;
      ui.error.textContent = app.spawn.error || "";
    }
    const freeSlots = info ? toNumber(info.freeSlots) : null;
    const hasGoal = Boolean(textValue(form.prompt));
    let reason = "";
    if (!hasGoal) reason = "Write a goal first.";
    else if (provider === "deepai" && info && info.helperReady === false) reason = "DeepAI is not available on this computer.";
    else if (provider === "freebuff" && info && info.busy) reason = "A Freebuff task is already running. Wait for it to finish.";
    else if (provider === "freebuff" && info && !info.available) reason = "Freebuff is not available. Start the Termux bridge in Termux, then try again.";
    else if (provider === "deepai" && info && (info.busy || freeSlots === 0)) reason = "DeepAI has no free slots. Wait for an agent to finish.";
    else if (provider === "deepai" && info && freeSlots !== null && count > freeSlots) reason = "Only " + freeSlots + " free slot" + (freeSlots === 1 ? "" : "s") + " left. Lower the count.";
    if (ui.blockNote) {
      ui.blockNote.hidden = !hasGoal || !reason || app.spawn.busy;
      ui.blockNote.textContent = hasGoal && reason ? reason : "";
    }
    ui.submit.disabled = app.spawn.busy || Boolean(reason);
    ui.submit.textContent = app.spawn.busy
      ? "Starting…"
      : provider === "deepai"
        ? "Spawn " + count + " DeepAI agent" + (count === 1 ? "" : "s")
        : useTermux ? "Run Freebuff on Termux" : "Spawn Freebuff agent";
    ui.submit.title = reason || "";
  }

  function buildSpawnResultView(result) {
    const wrap = el("div", "spawn-result");
    const launched = Array.isArray(result.launched) ? result.launched : [];
    const failed = Array.isArray(result.failed) ? result.failed : [];
    wrap.appendChild(el("p", "spawn-result-summary", textValue(result.message) || ("Spawned " + launched.length + " agents.")));
    if (isRecord(result.distribution)) {
      const parts = Object.keys(result.distribution).map(function (key) {
        const value = toNumber(result.distribution[key]);
        return value === null ? "" : spawnProviderName(key) + " " + value;
      }).filter(Boolean);
      if (parts.length) wrap.appendChild(el("p", "spawn-result-dist", parts.join(" · ")));
    }
    if (launched.length) {
      const list = el("div", "spawn-result-list");
      launched.forEach(function (item) {
        if (!isRecord(item)) return;
        const row = el("div", "spawn-result-item");
        const providerId = spawnProviderId(item.provider);
        const meta = providerMeta(item.provider, spawnProviderName(item.provider));
        const info = el("div", "spawn-result-info");
        const top = el("div", "spawn-result-top");
        top.appendChild(providerMark(null, meta.logo, meta.name, meta.shortName, { providerId: providerId }));
        top.appendChild(el("span", "spawn-result-title", textValue(item.title) || "Agent"));
        info.appendChild(top);
        const modelLabel = textValue(item.model) ? (chatModelName(item.provider, item.model) || textValue(item.model)) : "";
        const modelText = [modelLabel, textValue(item.effort)].filter(Boolean).join(" · ");
        if (modelText) info.appendChild(el("span", "spawn-result-model", modelText));
        if (item.note) info.appendChild(el("span", "spawn-result-note", textValue(item.note)));
        row.appendChild(info);
        if (item.threadId && (item.provider === "deepai" || item.provider === "opencode")) {
          const open = el("button", "btn btn-sm spawn-open-chat", "Open chat");
          open.type = "button";
          open.addEventListener("click", function () {
            closeSpawnDialog();
            openConversation(item.provider, item.threadId);
          });
          row.appendChild(open);
        } else {
          row.appendChild(el("span", "spawn-result-pending", textValue(item.status) || "running"));
        }
        list.appendChild(row);
      });
      wrap.appendChild(list);
    }
    if (failed.length) {
      const failList = el("div", "spawn-result-failed");
      failList.appendChild(el("h4", "spawn-result-failed-title", failed.length + " failed"));
      failed.forEach(function (item) {
        if (!isRecord(item)) return;
        failList.appendChild(el("p", "spawn-result-fail-row", spawnProviderName(item.provider) + (item.title ? " · " + textValue(item.title) : "") + " — " + textValue(item.error)));
      });
      wrap.appendChild(failList);
    }
    const actions = el("div", "spawn-result-actions");
    const again = el("button", "btn", "Spawn more");
    again.type = "button";
    again.addEventListener("click", function () {
      app.spawn.result = null;
      app.spawn.error = null;
      if (app.spawn.form) app.spawn.form.prompt = "";
      else app.spawn.form = spawnFormFromPrefs();
      drawSpawnDialog();
      loadSpawnStatus();
    });
    actions.appendChild(again);
    const close = el("button", "btn btn-primary", "Close");
    close.type = "button";
    close.addEventListener("click", closeSpawnDialog);
    actions.appendChild(close);
    wrap.appendChild(actions);
    return wrap;
  }

  function drawSpawnDialog() {
    const layer = byId("spawnLayer");
    if (!layer) return;
    const modal = layer.querySelector(".spawn-modal");
    if (!modal) return;
    modal.replaceChildren();
    const head = el("div", "spawn-head");
    const titleWrap = el("div");
    const title = el("h2", "spawn-title");
    title.id = "spawnTitle";
    title.appendChild(makeIcon("plus"));
    title.appendChild(el("span", "", "Agents"));
    titleWrap.appendChild(title);
    titleWrap.appendChild(el("p", "spawn-sub", "Spawn DeepAI agents or a Freebuff task here or on Termux."));
    head.appendChild(titleWrap);
    const close = el("button", "icon-btn spawn-close", "");
    close.type = "button";
    attr(close, "aria-label", "Close agent dialog");
    close.appendChild(makeIcon("close"));
    close.addEventListener("click", closeSpawnDialog);
    head.appendChild(close);
    modal.appendChild(head);
    if (app.spawn.result) {
      app.spawn.ui = null;
      modal.appendChild(buildSpawnResultView(app.spawn.result));
      return;
    }
    const form = app.spawn.form || spawnFormFromPrefs();
    form.provider = spawnProviderId(form.provider);
    form.count = spawnCountValue(form.count);
    const domForm = el("form", "spawn-form");
    domForm.addEventListener("submit", function (event) { event.preventDefault(); submitSpawn(); });

    const providers = el("div", "spawn-providers");
    attr(providers, "role", "group");
    attr(providers, "aria-label", "Agent provider");
    const providerButtons = [];
    [
      { id: "deepai", meta: "Up to 10 agents · role teams" },
      { id: "freebuff", meta: "One task at a time" }
    ].forEach(function (item) {
      const meta = providerMeta(item.id, spawnProviderName(item.id));
      const button = el("button", "spawn-provider");
      button.type = "button";
      attr(button, "data-spawn-provider", item.id);
      attr(button, "aria-pressed", String(form.provider === item.id));
      button.appendChild(providerMark(null, meta.logo, meta.name, meta.shortName, { providerId: item.id }));
      const copy = el("span", "spawn-provider-copy");
      copy.appendChild(el("span", "spawn-provider-name", meta.name));
      copy.appendChild(el("span", "spawn-provider-meta", item.meta));
      button.appendChild(copy);
      button.addEventListener("click", function () {
        if (app.spawn.busy) return;
        form.provider = item.id;
        updateSpawnUi();
      });
      providerButtons.push(button);
      providers.appendChild(button);
    });
    domForm.appendChild(providers);

    const promptField = el("label", "spawn-field");
    promptField.appendChild(el("span", "spawn-field-label", "Goal"));
    const prompt = el("textarea", "spawn-prompt");
    prompt.rows = 4;
    prompt.placeholder = "What should the agents work on?";
    prompt.value = form.prompt || "";
    promptField.appendChild(prompt);
    const promptHint = el("span", "spawn-field-hint", "");
    promptField.appendChild(promptHint);
    domForm.appendChild(promptField);
    prompt.addEventListener("input", function () { form.prompt = prompt.value; updateSpawnUi(); });

    const options = el("div", "spawn-options");
    const countField = el("div", "spawn-field spawn-count-field");
    countField.appendChild(el("span", "spawn-field-label", "Agents"));
    const countControls = el("span", "spawn-count-controls");
    const range = el("input", "spawn-range");
    range.type = "range";
    range.min = "1";
    range.max = "10";
    range.step = "1";
    range.value = String(form.count);
    attr(range, "aria-label", "Number of DeepAI agents");
    const countInput = el("input", "settings-input spawn-count");
    countInput.type = "number";
    countInput.min = "1";
    countInput.max = "10";
    countInput.step = "1";
    countInput.value = String(form.count);
    attr(countInput, "aria-label", "Number of DeepAI agents");
    countControls.appendChild(range);
    countControls.appendChild(countInput);
    countField.appendChild(countControls);
    const countHint = el("span", "spawn-field-hint", "");
    countField.appendChild(countHint);
    options.appendChild(countField);
    range.addEventListener("input", function () { form.count = spawnCountValue(range.value); updateSpawnUi(); });
    countInput.addEventListener("input", function () {
      const value = Number(countInput.value);
      if (Number.isInteger(value) && value >= 1 && value <= 10) { form.count = value; updateSpawnUi(); }
    });
    countInput.addEventListener("change", function () { form.count = spawnCountValue(countInput.value); updateSpawnUi(); });

    const modelField = el("label", "spawn-field");
    modelField.appendChild(el("span", "spawn-field-label", "Model"));
    const modelSelect = el("select", "settings-select spawn-model");
    const models = chatModelOptions("deepai");
    models.forEach(function (item) {
      const option = el("option", "", item.label);
      option.value = item.id;
      modelSelect.appendChild(option);
    });
    if (models.some(function (item) { return item.id === form.model; })) modelSelect.value = form.model;
    else if (models[0]) { modelSelect.value = models[0].id; form.model = models[0].id; }
    modelField.appendChild(modelSelect);
    options.appendChild(modelField);

    const effortField = el("label", "spawn-field");
    effortField.appendChild(el("span", "spawn-field-label", "Effort"));
    const effortSelect = el("select", "settings-select spawn-effort");
    form.effort = fillEffortSelect(effortSelect, "deepai", form.model, form.effort);
    effortField.appendChild(effortSelect);
    options.appendChild(effortField);
    modelSelect.addEventListener("change", function () {
      form.model = modelSelect.value;
      form.effort = fillEffortSelect(effortSelect, "deepai", form.model, form.effort);
      refreshSelectControl(modelSelect);
      updateSpawnUi();
    });
    effortSelect.addEventListener("change", function () { form.effort = effortSelect.value; updateSpawnUi(); });
    domForm.appendChild(options);

    const termuxField = el("label", "spawn-termux-field");
    termuxField.hidden = true;
    const termuxCheck = el("input", "spawn-termux-check");
    termuxCheck.type = "checkbox";
    termuxCheck.checked = Boolean(form.termux);
    termuxField.appendChild(termuxCheck);
    termuxField.appendChild(el("span", "", "Run on Termux (Freebuff CLI on the phone)"));
    domForm.appendChild(termuxField);
    termuxCheck.addEventListener("change", function () { form.termux = termuxCheck.checked; updateSpawnUi(); });

    const status = el("p", "spawn-provider-status");
    const statusMark = el("span", "spawn-status-mark");
    status.appendChild(statusMark);
    const statusText = el("span", "spawn-status-text", "Checking spawn status…");
    status.appendChild(statusText);
    domForm.appendChild(status);

    const blockNote = el("p", "spawn-block-note");
    blockNote.hidden = true;
    domForm.appendChild(blockNote);

    const error = el("p", "spawn-error");
    attr(error, "role", "alert");
    error.hidden = true;
    domForm.appendChild(error);

    const actions = el("div", "spawn-actions");
    const cancel = el("button", "btn", "Cancel");
    cancel.type = "button";
    cancel.addEventListener("click", closeSpawnDialog);
    actions.appendChild(cancel);
    const submit = el("button", "btn btn-primary spawn-submit", "Spawn agents");
    submit.type = "submit";
    actions.appendChild(submit);
    domForm.appendChild(actions);
    modal.appendChild(domForm);

    app.spawn.ui = {
      providerButtons: providerButtons,
      prompt: prompt,
      promptHint: promptHint,
      deepaiOptions: options,
      termuxField: termuxField,
      termuxCheck: termuxCheck,
      range: range,
      countInput: countInput,
      countHint: countHint,
      model: modelSelect,
      effort: effortSelect,
      statusMark: statusMark,
      status: statusText,
      blockNote: blockNote,
      error: error,
      close: close,
      cancel: cancel,
      submit: submit
    };
    updateSpawnUi();
  }

  async function loadSpawnStatus() {
    if (app.spawn.statusLoading) return;
    app.spawn.statusLoading = true;
    app.spawn.statusError = null;
    updateSpawnUi();
    try {
      const payload = await requestJSON(SPAWN_URL, { timeoutMs: 20000 });
      if (!isRecord(payload)) throw new Error("The server sent unexpected spawn data.");
      app.spawn.status = payload;
    } catch (error) {
      app.spawn.statusError = errorMessage(error);
    } finally {
      app.spawn.statusLoading = false;
      updateSpawnUi();
    }
  }

  async function submitSpawn() {
    if (app.spawn.busy) return;
    const form = app.spawn.form || spawnFormFromPrefs();
    const ui = app.spawn.ui;
    if (ui && ui.prompt && ui.prompt.isConnected) form.prompt = ui.prompt.value;
    const provider = spawnProviderId(form.provider);
    const count = provider === "deepai" ? spawnCountValue(form.count) : 1;
    app.spawn.error = null;
    const promptValue = textValue(form.prompt);
    if (!promptValue) {
      app.spawn.error = "Write a goal for the agent first.";
      updateSpawnUi();
      if (ui && ui.prompt) ui.prompt.focus();
      return;
    }
    app.spawn.busy = true;
    updateSpawnUi();
    try {
      const body = { provider: provider, prompt: promptValue };
      if (provider === "freebuff") {
        body.via = form.termux ? "termux" : "local";
      }
      if (provider === "deepai") {
        body.count = count;
        body.model = form.model;
        body.effort = form.effort;
      }
      const result = await requestJSON(SPAWN_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        timeoutMs: provider === "deepai" ? 300000 : 180000,
        body: JSON.stringify(body)
      });
      if (!isRecord(result)) throw new Error("The server sent unexpected spawn data.");
      app.spawn.busy = false;
      const wasOpen = app.spawn.open;
      const launched = Array.isArray(result.launched) ? result.launched : [];
      if (!launched.length) {
        const failed = Array.isArray(result.failed) && result.failed.length
          ? " " + result.failed.map(function (item) { return spawnProviderName(item.provider) + ": " + textValue(item.error); }).join(" · ")
          : "";
        app.spawn.error = (textValue(result.message) || "No agent was launched.") + failed;
        if (wasOpen) updateSpawnUi();
        return;
      }
      app.spawn.result = result;
      app.spawn.error = null;
      announce(result.message || "Agents started.");
      loadConversations(true);
      loadState({ silent: true, force: true });
      if (wasOpen) drawSpawnDialog();
    } catch (error) {
      app.spawn.busy = false;
      app.spawn.error = errorMessage(error);
      updateSpawnUi();
    }
  }

  function closeSpawnDialog() {
    if (!app.spawn.open || app.spawn.busy) return;
    app.spawn.open = false;
    app.spawn.busy = false;
    app.spawn.ui = null;
    const layer = byId("spawnLayer");
    if (layer) layer.remove();
    const target = app.spawn.previousFocus;
    app.spawn.previousFocus = null;
    if (target && target.isConnected && target.offsetParent !== null) target.focus({ preventScroll: true });
  }

  function openSpawnDialog() {
    closeMobileNav();
    app.spawn.open = true;
    app.spawn.error = null;
    app.spawn.result = null;
    app.spawn.previousFocus = document.activeElement;
    app.spawn.form = spawnFormFromPrefs();
    const existing = byId("spawnLayer");
    if (existing) existing.remove();
    const layer = el("div", "spawn-layer");
    layer.id = "spawnLayer";
    layer.addEventListener("mousedown", function (event) {
      if (event.target === layer) closeSpawnDialog();
    });
    const modal = el("div", "spawn-modal");
    attr(modal, "role", "dialog");
    attr(modal, "aria-modal", "true");
    attr(modal, "aria-labelledby", "spawnTitle");
    layer.appendChild(modal);
    document.body.appendChild(layer);
    drawSpawnDialog();
    loadSpawnStatus();
    window.requestAnimationFrame(function () {
      const prompt = modal.querySelector(".spawn-prompt");
      if (prompt) prompt.focus({ preventScroll: true });
    });
  }

  function trapSpawnFocus(event) {
    if (!app.spawn.open || event.key !== "Tab") return;
    const modal = document.querySelector("#spawnLayer .spawn-modal");
    if (!modal) return;
    const focusables = Array.from(modal.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')).filter(function (node) {
      return node.offsetParent !== null;
    });
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  function runKeybindAction(actionId) {
    if (actionId === "toggleSidebar") toggleSidebar();
    else if (actionId === "spawnAgents") openSpawnDialog();
    else if (actionId === "newChat") openNewChatHome();
    else if (actionId === "focusChat") focusChatInput();
    else if (actionId === "togglePanel") {
      if (app.section !== "chat") navigateTo("chat", false);
      else toggleChatPanel();
    } else if (actionId === "openSettings") openSettingsPage();
  }

  function focusChatInput() {
    if (app.section !== "chat") navigateTo("chat", false);
    window.requestAnimationFrame(function () {
      const target = document.querySelector(".chat-input") || document.querySelector(".chat-new-message");
      if (target) {
        target.focus({ preventScroll: false });
        if (typeof target.setSelectionRange === "function") {
          const end = target.value.length;
          target.setSelectionRange(end, end);
        }
      }
    });
  }

  function bindEvents() {
    document.addEventListener("click", function (event) {
      const target = event.target && event.target.closest ? event.target : null;
      if (target && target.closest(".chat-title-input")) return;
      const mediaAction = target ? target.closest("[data-media-action]") : null;
      if (mediaAction) {
        event.preventDefault();
        triggerMediaAction(mediaAction.getAttribute("data-media-action"));
        return;
      }
      const musicCollapse = target ? target.closest("#musicCollapse") : null;
      if (musicCollapse) {
        event.preventDefault();
        toggleMusicCollapsed();
        return;
      }
      const audioToggle = event.target.closest("[data-audio-toggle]");
      if (audioToggle) {
        if (app.audio.capturing || app.audio.starting) {
          stopAudioCapture();
        } else {
          app.audio.menuOpen = !app.audio.menuOpen;
          if (app.audio.menuOpen) app.audio.error = "";
          updateThemeAudioUi();
        }
        return;
      }
      const audioSource = event.target.closest("[data-audio-source]");
      if (audioSource) {
        startAudioCapture(audioSource.getAttribute("data-audio-source"));
        return;
      }
      const audioChoice = event.target.closest("[data-audio-bg-choice]");
      if (audioChoice) {
        chooseAudioBackground(audioChoice.getAttribute("data-audio-bg-choice"));
        return;
      }
      const audioStop = event.target.closest("[data-audio-stop]");
      if (audioStop) {
        stopAudioCapture();
        return;
      }
      const themeMore = event.target.closest("[data-theme-more]");
      if (themeMore) {
        const expanded = themeMore.getAttribute("aria-expanded") !== "true";
        app.themesExpanded = expanded;
        const section = themeMore.closest(".themes-section");
        if (section) {
          section.classList.toggle("is-expanded", expanded);
          section.querySelectorAll("[data-theme-extra]").forEach(function (card) {
            card.hidden = !expanded && card.getAttribute("data-theme-choice") !== app.theme;
          });
        }
        themeMore.setAttribute("aria-expanded", String(expanded));
        const label = themeMore.querySelector(".theme-more-text");
        if (label) label.textContent = expanded ? "Less" : "More";
        announce(expanded ? "All themes shown." : "Extra themes hidden.");
        return;
      }
      const themeChoice = event.target.closest("[data-theme-choice]");
      if (themeChoice) {
        const option = themeOption(themeChoice.getAttribute("data-theme-choice"));
        applyTheme(option.id, true);
        announce(option.name + " theme.");
        return;
      }
      const settingsButton = event.target.closest("[data-open-settings]");
      if (settingsButton) {
        event.preventDefault();
        openSettingsPage();
        return;
      }
      if (app.spawn.open && event.target === byId("spawnLayer")) {
        closeSpawnDialog();
        return;
      }
      const copyButton = event.target.closest("[data-copy]");
      if (copyButton) {
        copyModelId(copyButton, copyButton.getAttribute("data-copy"));
        return;
      }
      const retry = event.target.closest("[data-retry]");
      if (retry) {
        if (!app.fetchPromise) loadState({ silent: false });
        return;
      }
      const sectionLink = event.target.closest("[data-section]");
      if (sectionLink) {
        event.preventDefault();
        const section = sectionLink.getAttribute("data-section");
        if (section === app.section && window.location.hash === "#" + section) {
          closeMobileNav();
          window.scrollTo(0, 0);
        } else {
          navigateTo(section, false);
        }
        return;
      }
      if (app.navOpen && !dom.sidebar.contains(event.target)) closeMobileNav();
    });

    dom.navToggle.addEventListener("click", toggleMobileNav);
    if (dom.navBackdrop) dom.navBackdrop.addEventListener("click", closeMobileNav);
    if (dom.sidebarToggle) dom.sidebarToggle.addEventListener("click", toggleSidebar);
    if (dom.chatRailToggle) dom.chatRailToggle.addEventListener("click", function () {
      if (chatRailCompact()) return;
      setChatRailOpen(!app.chat.railOpen, { fromTopbar: true });
    });
    dom.refreshBtn.addEventListener("click", refreshData);
    if (dom.audioBgToggle) dom.audioBgToggle.addEventListener("click", toggleAudioBackground);
    if (dom.installBtn) dom.installBtn.addEventListener("click", installApp);
    document.addEventListener("submit", function (event) {
      const customForm = event.target && event.target.id === "customProviderForm" ? event.target : null;
      if (!customForm) return;
      event.preventDefault();
      submitCustomProvider(customForm);
    });
    document.addEventListener("change", function (event) {
      const autoToggle = event.target && event.target.closest ? event.target.closest("[data-audio-auto]") : null;
      if (autoToggle) setAudioAutoVisualizer(autoToggle.checked);
    });

    document.addEventListener("keydown", function (event) {
      if (event.defaultPrevented) return;
      if (event.key === "Escape") {
        if (app.spawn.open) {
          event.preventDefault();
          closeSpawnDialog();
        } else if (app.section === "chat" && app.chat.sessionOpen) {
          event.preventDefault();
          toggleChatPanel(false);
        } else if (app.section === "chat" && !chatRailCompact() && app.chat.railOpen && document.activeElement && document.activeElement.closest && document.activeElement.closest(".chat-sidebar")) {
          event.preventDefault();
          setChatRailOpen(false);
        } else if (app.section === "chat" && app.chat.listOpen) {
          event.preventDefault();
          setChatListOpen(false);
        } else if (app.navOpen) {
          event.preventDefault();
          closeMobileNav();
          dom.navToggle.focus();
        }
        return;
      }
      if (app.spawn.open) {
        trapSpawnFocus(event);
        return;
      }
      const target = event.target;
      if (target && target.classList && (target.classList.contains("keybind-input") || target.classList.contains("spawn-prompt") || target.classList.contains("chat-title-input"))) return;
      for (let index = 0; index < KEYBIND_ACTIONS.length; index += 1) {
        const action = KEYBIND_ACTIONS[index];
        const combo = keybindLabel(action.id);
        if (!eventMatchesCombo(event, combo)) continue;
        event.preventDefault();
        runKeybindAction(action.id);
        return;
      }
    });

    window.addEventListener("popstate", function () { applyHashRoute(true); });
    window.addEventListener("hashchange", function () {
      const section = sectionFromHash();
      if (section !== app.section) navigateTo(section, true);
    });
    window.addEventListener("resize", function () {
      if (window.innerWidth > 980) closeMobileNav();
      if (app.section === "chat") {
        applyChatRailState();
        scheduleChatJumpUpdate();
      }
      document.querySelectorAll(".chat-input, .chat-new-message").forEach(function (input) {
        input.placeholder = chatInputPlaceholder();
      });
    });
  }

  function authFailureMessage(error) {
    const kind = error && error.kind;
    if (kind === "outdated") return AUTH_OUTDATED_MESSAGE;
    if (kind === "network") return AUTH_NETWORK_MESSAGE;
    if (kind === "malformed") return AUTH_MALFORMED_MESSAGE;
    return textValue(error && error.message) || AUTH_STATUS_MESSAGE;
  }

  function authStatusPayload(payload) {
    return isRecord(payload) &&
      (typeof payload.configured === "boolean" || typeof payload.authenticated === "boolean");
  }

  async function fetchAuthStatus() {
    let response;
    try {
      response = await fetch(AUTH_STATUS_URL, {
        method: "GET",
        credentials: "same-origin",
        cache: "no-store",
        headers: { Accept: "application/json" }
      });
    } catch (cause) {
      const error = new Error(AUTH_NETWORK_MESSAGE);
      error.kind = "network";
      error.cause = cause;
      throw error;
    }

    let contentType = "";
    try {
      contentType = response.headers && typeof response.headers.get === "function"
        ? response.headers.get("content-type") || ""
        : "";
    } catch (error) { contentType = ""; }

    let text = "";
    try {
      text = await response.text();
    } catch (cause) {
      const error = new Error(AUTH_MALFORMED_MESSAGE);
      error.kind = "malformed";
      error.status = response.status;
      error.cause = cause;
      throw error;
    }

    const body = text.trim();
    let payload = null;
    if (body) {
      try { payload = JSON.parse(body); } catch (error) { payload = null; }
    }

    if (response.status === 404) {
      const error = new Error(AUTH_OUTDATED_MESSAGE);
      error.kind = "outdated";
      error.status = response.status;
      throw error;
    }

    const looksHtml = /text\/html|application\/xhtml\+xml/i.test(contentType) ||
      /^(?:<!doctype\s+html|<html\b|<)/i.test(body);
    if (looksHtml) {
      const error = new Error(AUTH_OUTDATED_MESSAGE);
      error.kind = "outdated";
      error.status = response.status;
      throw error;
    }

    if (body && payload === null) {
      const jsonLike = /^[{\[]/.test(body) || /[/+]json\b/i.test(contentType);
      const error = new Error(jsonLike ? AUTH_MALFORMED_MESSAGE : AUTH_OUTDATED_MESSAGE);
      error.kind = jsonLike ? "malformed" : "outdated";
      error.status = response.status;
      throw error;
    }

    if (isRecord(payload) && !authStatusPayload(payload)) {
      const error = new Error(AUTH_OUTDATED_MESSAGE);
      error.kind = "outdated";
      error.status = response.status;
      throw error;
    }

    if (!response.ok) {
      const message = isRecord(payload)
        ? firstString(
            isRecord(payload.error) ? payload.error.message : "",
            payload.error,
            payload.message,
            payload.detail
          )
        : "";
      const error = new Error(message || AUTH_STATUS_MESSAGE);
      error.kind = "server";
      error.status = response.status;
      throw error;
    }

    if (!authStatusPayload(payload)) {
      const error = new Error(AUTH_MALFORMED_MESSAGE);
      error.kind = "malformed";
      error.status = response.status;
      throw error;
    }
    return payload;
  }

  function stopPolling() {
    (app.pollTimers || []).forEach(function (id) { window.clearInterval(id); });
    app.pollTimers = [];
    app.auth.polling = false;
    app.media.started = false;
    app.media.loading = false;
    app.media.seq += 1;
    app.media.status = null;
    app.media.error = "";
    syncAudioBackground();
    updateThemeAudioUi();
    if (app.chatMenu) closeChatContextMenu(false);
  }

  function startPolling() {
    if (app.auth.polling) return;
    app.auth.polling = true;
    app.pollTimers.push(window.setInterval(autoLoad, POLL_MS));
    startLivePolling();
  }

  function showLock(status, message, options) {
    const info = isRecord(status) ? status : {};
    const opts = isRecord(options) ? options : {};
    const nextDeviceId = textValue(info.deviceId);
    if (nextDeviceId) app.auth.deviceId = nextDeviceId;
    app.auth.unlocked = false;
    app.auth.configured = info.configured !== false;
    app.auth.retryable = Boolean(opts.retryable);
    document.documentElement.classList.add("harbor-locked");
    if (!window.HarborLock || typeof window.HarborLock.show !== "function") {
      console.error("Harbor lock screen did not load. Reload the page.");
      return;
    }
    window.HarborLock.onUnlock = function (result) {
      app.auth.unlocked = true;
      app.auth.retryable = false;
      app.auth.deviceId = textValue(result && result.deviceId) || app.auth.deviceId;
      if (typeof window.HarborLock.hide === "function") window.HarborLock.hide();
      document.documentElement.classList.remove("harbor-locked");
      startApp();
    };
    window.HarborLock.onRetry = function () {
      return retryAuthStatus();
    };
    const lockState = {
      configured: app.auth.configured,
      error: app.auth.configured ? (message || "") : "",
      retryable: app.auth.retryable
    };
    if (app.auth.deviceId) lockState.deviceId = app.auth.deviceId;
    window.HarborLock.show(lockState);
  }

  async function retryAuthStatus() {
    if (app.auth.retrying || app.auth.unlocked) return;
    if (!document.documentElement.classList.contains("harbor-locked")) return;
    app.auth.retrying = true;
    if (window.HarborLock && typeof window.HarborLock.setError === "function") {
      window.HarborLock.setError("");
    }
    try {
      const status = await fetchAuthStatus();
      if (app.auth.unlocked) return;
      const deviceId = textValue(status.deviceId);
      if (deviceId) app.auth.deviceId = deviceId;
      app.auth.configured = status.configured !== false;
      app.auth.retryable = false;
      if (status.authenticated === true && status.configured !== false) {
        if (window.HarborLock && typeof window.HarborLock.hide === "function") window.HarborLock.hide();
        document.documentElement.classList.remove("harbor-locked");
        startApp();
        return;
      }
      showLock(status, "", { retryable: false });
    } catch (error) {
      if (app.auth.unlocked || !document.documentElement.classList.contains("harbor-locked")) return;
      showLock({ configured: true }, authFailureMessage(error), { retryable: true });
    } finally {
      app.auth.retrying = false;
    }
  }

  async function lockApp(message) {
    if (app.auth.locking) return;
    app.auth.locking = true;
    app.auth.unlocked = false;
    stopPolling();
    if (app.spawn.open) closeSpawnDialog();
    closeMobileNav();
    app.chat.sessionOpen = false;
    app.chat.listOpen = false;
    document.body.classList.remove("nav-open", "chat-sidebar-open", "chat-drawer-open", "chat-session-open", "chat-panel-open");
    app.data = null;
    app.error = null;
    app.loading = true;
    app.fetchPromise = null;
    app.chat.conversation = null;
    app.chat.conversations = null;
    app.chat.provider = null;
    app.chat.threadId = null;
    app.chat.error = null;
    app.chat.listError = null;
    app.chat.dom = null;
    app.chat.sending = false;
    app.chat.loading = false;
    app.chat.loadingList = false;
    app.chat.fetching = false;
    app.chat.modelBusy = false;
    app.newChat.busy = false;
    app.newChat.error = null;
    app.spawn.busy = false;
    if (dom.content) dom.content.replaceChildren();
    document.documentElement.classList.add("harbor-locked");
    let status = null;
    let failure = null;
    try {
      status = await fetchAuthStatus();
    } catch (error) {
      failure = error;
    }
    app.auth.locking = false;
    if (failure) {
      showLock({ configured: true }, authFailureMessage(failure), { retryable: true });
      return;
    }
    showLock(status, message || "");
  }

  function startApp() {
    app.auth.unlocked = true;
    if (!app.auth.started) {
      app.auth.started = true;
      applyTheme(app.theme, false);
      applySidebarState();
      setupPWA();
      bindEvents();
      setupAudioBackground();
    }
    if (!app.chat.queueReady) {
      app.chat.queueReady = true;
      loadChatQueues();
    }
    startPolling();
    startMediaPolling();
    renderAll();
    loadState();
    loadProviders();
    if (app.section === "agents" || app.section === "chat") loadConversations();
  }

  async function logout() {
    try {
      await requestJSON(AUTH_LOGOUT_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        allowEmpty: true,
        skipAuthLock: true,
        body: "{}"
      });
    } catch (error) {
      announce("Sign out failed: " + errorMessage(error));
      return;
    }
    stopPolling();
    app.auth.unlocked = false;
    document.documentElement.classList.add("harbor-locked");
    window.location.reload();
  }

  async function bootAuth() {
    let status = null;
    try {
      status = await fetchAuthStatus();
    } catch (error) {
      showLock({ configured: true }, authFailureMessage(error), { retryable: true });
      return;
    }
    app.auth.deviceId = textValue(status.deviceId);
    app.auth.configured = status.configured !== false;
    if (status.authenticated === true && status.configured !== false) {
      if (window.HarborLock && typeof window.HarborLock.hide === "function") window.HarborLock.hide();
      document.documentElement.classList.remove("harbor-locked");
      startApp();
      return;
    }
    showLock(status, "");
  }

  function init() {
    const ids = [
      ["pageTitle", "pageTitle"], ["liveDot", "liveDot"], ["liveLabel", "liveLabel"],
      ["generatedTime", "generatedTime"], ["syncState", "syncState"],
      ["refreshBtn", "refreshBtn"], ["installBtn", "installBtn"], ["audioBgToggle", "audioBgToggle"], ["chatRailToggle", "chatRailToggle"], ["errorRegion", "errorRegion"], ["content", "content"],
      ["main", "main"], ["sidebar", "sidebar"], ["nav", "primaryNav"], ["navToggle", "navToggle"], ["navBackdrop", "navBackdrop"],
      ["navSettings", "navSettings"], ["sidebarToggle", "sidebarToggle"],
      ["announcer", "announcer"]
    ];
    ids.forEach(function (entry) { dom[entry[0]] = byId(entry[1]); });
    hydrateIcons();
    applyTheme(app.theme, false);
    applyChatZoom(app.prefs.chatZoom);
    applySidebarState();
    applyMusicWidgetSetting();
    setupMusicWidgetDrag();
    bootAuth();
  }

  init();
})();
