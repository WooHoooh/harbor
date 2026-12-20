---
title: Agents
description: Spawn DeepAI agents or a Freebuff task from Chat, and understand how agent nodes are kept.
sidebar:
  order: 3
---

`+ Agents` (the **Agents** button in Chat, or Alt+A) spawns DeepAI agents or a Freebuff task and shows the started chats and any failures.

## DeepAI

DeepAI starts real DeepAI Code chats in the local app. Each chat or role team gets a new folder under `HarborChats`.

- Pick 1 to 10 agents, a model and an effort.
- Count 1 or 2 starts separate chats. Count 3 to 10 starts a role team through the Harbor skill helper (`deepai-swarm.mjs`).
- Up to 10 DeepAI agents run at once.
- Each started chat has an **Open chat** button and also appears in Chat.
- The dialog shows the app status and free slots before you spawn.

## Freebuff

Freebuff starts one local Freebuff task at a time in a new folder under `HarborChats`. The chat appears in Chat when Freebuff creates it.

OpenCode is not offered in `+ Agents`.

## Agent tree behavior

The Agents view keeps a tree of agent nodes. Inactive agent nodes are hidden after 45 minutes unless they are pinned in the browser. Renamed, pinned and deleted nodes are kept in browser storage.

Live agent rows come from process scanning on Windows and from DeepAI and Freebuff state files. See [Live agent detection](/harbor/docs/reference/live-agents/) for the collector details.

## Helper requirements

DeepAI and Freebuff agent helpers are optional local scripts and are not included in the repository. Without them, those providers are hidden from Chat or report the missing helper. See [Harbor skill and dependencies](/harbor/docs/using-harbor/dependencies/).
