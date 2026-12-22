import fs from "node:fs";

function patch(file, edits) {
  let text = fs.readFileSync(file, "utf8");
  for (const [before, after] of edits) {
    const first = text.indexOf(before);
    if (first < 0) throw new Error("Patch text not found in " + file);
    if (text.indexOf(before, first + 1) >= 0) throw new Error("Patch text is not unique in " + file);
    text = text.slice(0, first) + after + text.slice(first + before.length);
  }
  fs.writeFileSync(file, text);
}

patch("public/app.js", [[
`    const attach = buildChatAttachButton(newFileInput);
    attach.classList.add("chatgpt-attach");
    actions.appendChild(attach);
    const submit = el("button", "chat-new-submit chatgpt-send");`,
`    const attach = buildChatAttachButton(newFileInput);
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
    const submit = el("button", "chat-new-submit chatgpt-send");`
]]);

patch("public/ui-refresh.css", [
  [
`  grid-template-columns: auto minmax(0, 1fr) auto;
  grid-template-areas:
    "attachments attachments attachments"
    "input input input"
    "attach pickers send"
    "note note note"
    "error error error";`,
`  grid-template-columns: auto auto minmax(0, 1fr) auto;
  grid-template-areas:
    "attachments attachments attachments attachments"
    "input input input input"
    "attach agents pickers send"
    "note note note note"
    "error error error error";`
  ],
  [
`.chat-home.is-chatgpt-home .chatgpt-composer .chatgpt-attach .icon {
  width: 14px;
  height: 14px;
}
`,
`.chat-home.is-chatgpt-home .chatgpt-composer .chatgpt-attach .icon {
  width: 14px;
  height: 14px;
}

.chat-home.is-chatgpt-home .chatgpt-composer .chatgpt-composer-actions > .chat-home-agents {
  grid-area: agents;
  order: initial;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  height: 32px;
  min-height: 32px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: 999px;
  background: transparent;
  color: var(--text-2);
  font: 12px var(--sans);
  white-space: nowrap;
}

.chat-home.is-chatgpt-home .chatgpt-composer .chatgpt-composer-actions > .chat-home-agents:hover {
  border-color: var(--line-strong);
  background: var(--panel-soft);
  color: var(--text);
}

.chat-home.is-chatgpt-home .chatgpt-composer .chat-home-agents .icon {
  width: 14px;
  height: 14px;
}

@media (max-width: 640px) {
  .chat-home.is-chatgpt-home .chatgpt-composer .chatgpt-composer-actions > .chat-home-agents {
    width: 34px;
    min-width: 34px;
    height: 34px;
    min-height: 34px;
    padding: 0;
  }

  .chat-home.is-chatgpt-home .chatgpt-composer .chat-home-agents span {
    display: none;
  }
}
`
  ]
]);

patch("android/app/build.gradle.kts", [[
`        versionCode = 2
        versionName = "1.0.1"`,
`        versionCode = 3
        versionName = "1.0.2"`
]]);

patch("public/sw.js", [["const CACHE = 'harbor-shell-v39';", "const CACHE = 'harbor-shell-v40';"]]);

patch("termux/README.md", [[
"1. In Harbor, open **Chat** and tap the **+ Agents** button (or press `Alt+A`).",
"1. In Harbor, open **Chat** and tap the **Agents** button in the composer (or\n   press `Alt+A`)."
]]);

console.log("Home Agents button patch applied.");
