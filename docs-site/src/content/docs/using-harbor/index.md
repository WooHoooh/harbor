---
title: Dashboard
description: What Harbor shows, how spend is estimated, and how to read usage totals.
sidebar:
  order: 1
---

Harbor puts running agents, token usage, costs, models, provider connections and limits on one page. This section covers the dashboard and spend estimates; the other pages cover [Chat](/harbor/docs/using-harbor/chat/), [Agents](/harbor/docs/using-harbor/agents/), [appearance and audio](/harbor/docs/using-harbor/appearance/), [connections and settings](/harbor/docs/using-harbor/connections/), and [dependencies](/harbor/docs/using-harbor/dependencies/).

## Layout

Dashboard, Agents, Usage, Models, Limits, and Settings use the full width of the main area, so cards and grids stretch on wide screens. Chat messages, page intros, and help text keep a readable measure.

Open Settings from the sidebar or the top bar. The same drawer holds the theme switch, an Updates button, and the Connections rail. See [Connections and settings](/harbor/docs/using-harbor/connections/).

## Model spend

The Dashboard has a Model spend card with one combined **Spent & saved** value for all providers.

- **Freebuff** contributes its account saved value against API prices.
- **DeepAI** is estimated at current Claude Code API list prices (Claude Sonnet 5.5: $2 input, $10 output and $0.10 cache read per 1M tokens) from DeepAI's local `usage-model-rates.json`.
- **Any other provider** without a reported USD cost is estimated at its own model API list prices.
- Reported costs from local providers and `ccusage` are used when present.

Provider rows show each contribution and mark estimated values.

## Usage ranges

The Usage token chart has quick ranges (**1D**, **7D**, **Months**, **90D**, **Years**) and a **Custom** range with From and To dates.

Custom ranges use UTC days and allow up to 731 days. Reversed dates adjust themselves, and the chart, totals, average and provider breakdown all use the selected dates.

## Where the numbers come from

Harbor reads local files, databases and runtimes, and shows a provider only when its data exists on this machine. See [Data sources](/harbor/docs/reference/data-sources/) for the default paths and read-only rules.
