# Copilot collector notes

`collectors/copilot.mjs` reads GitHub Copilot CLI local usage directly from:

- `$COPILOT_HOME/session-state/<session-id>/events.jsonl` (default `~/.copilot/session-state`)
- On this machine: `C:/Users/flsyz/.copilot/session-state/2e33a61b-8b49-402b-af45-8ef4381914f1/events.jsonl`

`ccusage@20.1.3` (native `@ccusage/ccusage-win32-x64` binary) resolves the same location via `COPILOT_HOME` / `/.copilot`, `/session-state/`, `/events.jsonl`. Its Copilot source paths only include that session-state directory; `~/.copilot/session-store.db` has session text but no token usage, and `AppData/Local/copilot` only holds disposable settings caches.

## Events used

- `session.usage_record` (`data.usage`): per-request incremental usage with `model`, `inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`, `reasoningTokens`, `reasoningEffort`, `modelDisplayName`.
  - `inputTokens` is the full prompt count including cached tokens, so uncached input per record is `inputTokens - cacheReadTokens - cacheWriteTokens`.
  - Summing records reproduces ccusage's totals: input 12, output 2156, cacheRead 60215, cacheWrite 28088, total 90471.
- `session.usage_checkpoint` / `session.shutdown`: cumulative `accountingSnapshot.tokenDetails` used as a fallback when no usage records exist, and as a cross-check. On this machine the sums match exactly.
- Cost: `totalNanoAiu` from the latest accounting snapshot, converted as `totalNanoAiu / 1e11` (519,235,000 -> 0.00519235 USD), matching ccusage's `storedCost` and `totalCost`. If no accounting snapshot exists, `costUsd` is `null`.

## ccusage comparison (2026-12-16)

`bun x ccusage@20.1.3 copilot daily --json` reports one day `2026-12-06`:

- inputTokens 12, outputTokens 2156, cacheCreationTokens 28088, cacheReadTokens 60215, totalTokens 90471
- messageCount 4, model `gpt-6-luna`, totalCost 0.00519235

The collector reports the same totals, cost, model, and one session. No real Copilot quota/rate-limit data exists in local session events, so `limits` stays empty.
