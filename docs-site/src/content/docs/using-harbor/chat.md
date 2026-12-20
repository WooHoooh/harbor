---
title: Chat
description: Chat with DeepAI, OpenCode, Freebuff and custom providers. Queue messages, attach files and control replies.
sidebar:
  order: 2
---

Chat runs DeepAI, OpenCode, Freebuff and custom provider models in one workspace. This page covers the layout, models, attachments, message queue and reply controls.

## Layout

The chat workspace is full-bleed below the header: no outer window card, no inset frame and no cramped horizontal split. The Chat header is a little shorter than other pages on desktop.

- On desktop, **Hide chats** and **Show chats** in the header fold and reopen the conversations rail. The floating **Chats** button is mobile-only.
- The sidebar collapses and expands with an animation. Sessions and usage open in a slide-in drawer.
- On phones, the shell header is one compact row, the chat header is one slim row with icon-only actions, and the composer is one toolbar row. Sessions and usage open in a slide-in drawer.
- On narrow screens and short landscape viewports the layout stacks and keeps the composer reachable.

## Providers and model picker

The model picker lists each provider that is set up, with effort where the provider supports it. Custom providers use the OpenAI SDK (`/chat/completions`) or the Anthropic SDK (`/v1/messages`). Their chat list is stored in `data/custom-chats.json` on this machine.

Harbor loads custom models from the provider's models endpoint. If that endpoint is blocked (for example an IP allowlist error) or returns no chat models, Harbor tries the gateway's public `/api/pricing` list and shows the API error under the model picker in Chat. Select-like controls use custom dropdowns instead of native `<select>` elements.

See [Connections and settings](/harbor/docs/using-harbor/connections/) for provider keys, base URLs and custom provider setup.

## Working folders

New DeepAI and Freebuff chats get their own working folder under `HarborChats`, next to the Harbor folder. On this computer, for example: `C:\Users\flsyz\HarborChats\deepai\<chat>` and `C:\Users\flsyz\HarborChats\freebuff\<chat>`. Agents start in that folder, so they do not work in the Harbor app folder.

Set `HARBOR_CHATS_DIR` to use a different base folder. Chats that already exist keep their current folder.

DeepAI replies shown in Harbor have advertising and tracking links removed (such as `trygravity.ai` click links), along with the broken sign-up label left by the removed link. When a new DeepAI chat starts without a custom title, Harbor asks DeepAI to generate a title from the conversation through the local MCP `regenerate_title` action. The first message stays as the fallback title if title generation is unavailable.

If you scroll up while a reply is still running, new tool activity stays in place and does not move your view. Scroll back to the bottom or press **Jump to latest** to follow new output again.

## Attachments

The `+` button in the composer and on the new-chat form attaches files such as PNG, DOCX, PDF and text. You can also paste an image into the chat box or drag and drop files onto it. Images show a thumbnail in the attachment tray.

- Files upload to `data/uploads/` (12 MB each, 8 per message) and their local paths are added to the prompt so the agent can read them.
- Files are stored only on this machine; nothing is sent until you press **Send** or **Start chat**.

For custom providers:

- Text attachments are sent inline when the file is text.
- PNG, JPG, GIF and WebP images up to 5 MB each are sent as image blocks, so the model must accept image input.
- Other files are not sent to the API provider.

## Queue and interrupt

While a reply is running, the composer stays open. Press Enter or the **Queue** button to queue a message above the composer. The queue is saved in this browser for each conversation.

Each queued message has **Send now**, **Edit** and **Delete**. **Clear all** removes the queue.

- **Send now** interrupts a running reply and sends that message at once.
- **Interrupt** stops the running reply without sending the queue.
- Queued messages send one at a time when the reply finishes. After **Interrupt**, the queue waits until you send a message or press **Send now**.

Interrupt stops DeepAI, OpenCode and custom provider replies. Freebuff replies cannot be interrupted from Harbor yet.

## Replies and message actions

Replies render Markdown: headings, bold, italic, strikethrough, links, bullet and numbered lists, task lists, tables, quotes, inline code, and fenced code blocks with a **Copy** button.

- **Rename:** use the title pencil, the context menu, or `POST /api/chat/title`.
- **Right-click the message list:** copy a message or the chat, select all, rename, expand or collapse details, scroll to the latest message, and zoom the conversation (80–160%, saved per browser).
