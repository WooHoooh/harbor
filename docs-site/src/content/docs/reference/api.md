---
title: HTTP API
description: Auth gate rules, every API route, caching behavior and connection payloads.
sidebar:
  order: 4
---

All `/api` routes except `/api/version`, the `/api/auth/*` endpoints and the loopback-only `/api/setup*` endpoints return `401` until the request has a valid session.

`/api/setup/status` and `/api/setup` work before a PIN exists, but only from loopback without tunnel or proxy headers. `/api/setup/startup` needs an unlocked session.

## Routes

| Path | Method | Purpose |
| --- | --- | --- |
| `/api/version` | GET | `service`, `apiVersion`, `serverVersion`, `startedAt`, `pid` (no session needed) |
| `/api/auth/status` | GET | Whether a PIN is configured and whether this session is unlocked; also carries the identity fields above |
| `/api/auth/login` | POST | Verify the PIN and issue session and device cookies |
| `/api/auth/logout` | POST | Clear the session |
| `/api/auth/change-pin` | POST | Change the PIN for an unlocked session |
| `/api/setup/status` | GET | Setup state, device ID and Windows startup status (loopback only) |
| `/api/setup` | POST | Create the PIN and optionally enable Windows startup (loopback only; repeats need a session) |
| `/api/setup/startup` | POST | Turn Windows startup on or off for an unlocked session (loopback only; asks for UAC) |
| `/api/health` | GET | Server health, including the identity fields above |
| `/api/state` | GET | Agents, providers, usage, models, limits |
| `/api/connections` | GET | Connection status and masked keys |
| `/api/connections` | POST | Save a provider connection |
| `/api/connections/:id` | DELETE | Remove a saved connection |
| `/api/connections/test` | POST | Test one provider |
| `/api/mcp/freebuff` | GET | Freebuff MCP bridge status, version, path and whether automatic install is on |
| `/api/mcp/freebuff/install` | POST | Install the Freebuff MCP bridge with npm if it is missing |
| `/api/providers` | GET | All built-in and custom provider metadata, including inactive built-ins and custom model lists |
| `/api/chat/upload` | POST | Upload one chat attachment (`?name=` plus raw body, 12MB max) to `data/uploads/` |
| `/api/chat/send` | POST | Send a chat message, with optional `attachments` metadata |
| `/api/chat/interrupt` | POST | Stop a running DeepAI, OpenCode or custom provider reply |
| `/api/chat/new` | POST | Start a chat, with optional `attachments` metadata |
| `/api/media` | GET | Now-playing session from the Windows media session (title, artist, album, state, timing, controls) |
| `/api/media/art` | GET | Inline cover art data URL for `?title=` and `&artist=` (cached, looked up on YouTube Music with iTunes fallback) |
| `/api/media/action` | POST | Media control: `{ action: "playpause" \| "previous" \| "next" }` |
| `/api/audio/levels` | GET | Real system audio spectrum (48 bands, 0-255) for the background equalizer (Windows; authenticated) |
| `/api/agents/spawn` | GET | Spawn status for DeepAI and Freebuff (helpers, app, free slots, busy) |
| `/api/agents/spawn` | POST | Spawn agents: `{ provider, prompt, count?, model?, effort? }` |
| `/api/refresh` | POST | Clear the collector cache and rebuild state |

Dependency status and install routes are also available: `GET /api/dependencies` reports status, and `POST /api/dependencies/install` runs all dependency install steps. See [Harbor skill and dependencies](/harbor/docs/using-harbor/dependencies/).

## Static files and caching

Static files come from `public/`. `/` serves `index.html` and the lock screen; `/setup` serves `setup.html`.

- `/api/state`, `/api/live` and `/api/conversations` keep short in-memory caches (stale-while-revalidate) and warm them at start.
- JSON and static text files use gzip.
- Static files send `ETag`, `Last-Modified` and `304` responses.

## Server identity

`GET /api/auth/status`, `GET /api/health` and `GET /api/version` include `service`, `apiVersion`, `serverVersion`, `startedAt` and `pid`. The current API version is `2`.

```sh
curl -s http://127.0.0.1:5573/api/version
```

An older build returns `/api/auth/status` as 404 or without `apiVersion`, which means a stale server is still answering. See [Install and start](/harbor/docs/getting-started/installation/).

## Saving connections

`POST /api/connections` accepts `{ provider, apiKey?, baseUrl? }` to update or restore a built-in or existing custom provider. To add one, send `{ name, mode: "apiKey"|"local", baseUrl?, apiKey? }`. The response is `{ ok: true, connection }`; keys appear only as `maskedKey`.

- Custom provider checks request `GET {baseUrl}/models` with a bearer key when one is saved, and time out after 8 seconds.
- `/api/providers` returns custom providers with `models`, `modelsError` and `modelsSource`; model lists are cached for five minutes.
- Custom chat send and model switch calls use the same provider id and thread id as built-in chats. New custom chats get ids that start with `custom-`.
