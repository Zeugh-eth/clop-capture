# Roadmap: easy install for any agent

**Goal:** anyone can add Clop Capture to their browser in a few minutes and send captures to their own agent: Hermes Agent, OpenClaw, Grok, Claude (Claude Code, Claude Desktop or the API), Codex, or anything else.

This is a map, not a spec. Effort estimates are rough working hours for one developer who already knows the codebase.

**Status (2026-12):** items 1–3 of the ranked to-do (§6) are done: the encryption signature fix, the destination interface (OpenClaw, inbox, Hermes), and the local inbox + `clop-inbox` MCP server with a localhost relay mode. Items marked ✅ below are implemented; everything else is still open.

---

## 1. Install today: what a new user has to do

The current path assumes the user already runs OpenClaw on a VPS and is comfortable with SSH.

| # | Step | Time | Where people get stuck |
|---|------|------|------------------------|
| 1 | Get a VPS (if they don't have one) | 10–30 min | Cost, provider choice, SSH keys. Non-technical users stop here. |
| 2 | Install Node ≥ 20 on the VPS | 5 min | Distro packages are often older than Node 20. |
| 3 | `git clone`, `npm install`, `cp config.example.json config.json` | 5 min | Fine for developers. |
| 4 | Fill `config.json`: gateway URL, hook token, agent ID | 5–10 min | Has to find `hooks.token` in `openclaw.json`. The agent ID silently defaults to `cta` (a personal agent name) when left out. |
| 5 | Turn on OpenClaw hooks (`hooks.enabled`, `hooks.token`) and restart the gateway | 5–10 min | **Only works for OpenClaw.** Every other agent has no path at all. |
| 6 | Open port 3847 (`ufw allow 3847/tcp`), start the relay, set up systemd | 5–10 min | The relay listens on plain HTTP on `0.0.0.0`. There's no TLS and no domain. Cloud firewalls (Hetzner, AWS security groups) are a second layer that `ufw` doesn't cover. |
| 7 | `chrome://extensions` → Developer mode → Load unpacked → `extension/` | 2–3 min | Chrome shows a "developer mode extensions" warning on every start. Unpacked extensions don't auto-update. |
| 8 | Open Settings, paste the relay URL, copy the public key | 1–2 min | You have to find the options page yourself. Until you do, the extension fails silently. |
| 9 | SSH back in: `node manage-keys.js add <key>`, then restart the relay | 3–5 min | The key is about 60 base64 characters that you copy from the browser into an SSH session. Config is read only at startup, so a restart is needed. |
| 10 | First capture | — | Errors show as short toasts ("Public key not authorized", "Failed to reach agent: Gateway returned 401"), with no hint about what to fix. |

**Total:** about 45–90 minutes for a developer who already has a VPS and OpenClaw. For anyone without OpenClaw there is no path.

### Problems found in the code that would hurt public users

These are not part of the install flow, but users will hit them. They should be fixed before or with the first public release.

- ✅ **Done.** **Encrypted requests probably fail signature checks.** The extension signs the encrypted envelope (`sendBody` in `extension/lib/api.js`). The relay decrypts first and then checks the signature against the *decrypted* body (`relay/server.js`, `/api/chat`). The hashes won't match, so every encrypted capture should come back 401. The relay tests only exercise plaintext bodies and `decryptPayload` on its own, so the test suite misses this. Confirm with an end-to-end test and fix it: verify against the envelope that was signed, or sign the plaintext.
- ✅ **Done.** **Silent plaintext fallback.** If encryption throws, or `/api/public-key` isn't reachable, the extension sends plaintext without telling the user.
- **Trust-on-first-use relay key over HTTP.** The relay's X25519 key is fetched over plain HTTP on first use. An attacker on the network can swap in their own key. Pairing (§5) should pin it.
- **Screenshots are public and never deleted.** `/captures/<uuid>.jpg` is served with no auth, and old files are never cleaned up. The UUID is the only protection, and the URL is pasted into chat channels.
- **`minimum_chrome_version: 122`** is probably too low for Ed25519 and X25519 in WebCrypto without a flag. Check this against Chrome's release notes and raise the version if needed.
- **CORS `origin: true`** lets any website call the relay from a browser. The signature check still protects `/api/chat`, but the CORS policy should be narrowed to the extension's origin.

---

## 2. Browser distribution

### Chrome Web Store (do first)

| Item | Status | Work |
|------|--------|------|
| Developer account | — | One-time $5 fee and identity verification. |
| **Permission review** | `host_permissions: <all_urls>` and a content script on `<all_urls>` | These permissions trigger an in-depth review and the scary "read and change all your data on all websites" warning. Change it to: `activeTab` + `scripting` (inject `content.js` on demand when a shortcut or menu item fires), and `captureVisibleTab` under `activeTab`. Ask for the relay's origin through `optional_host_permissions` at pairing time. This cuts review time and the install warning. **3–5 h** |
| Single-purpose statement | — | "Send selected web content to your own AI agent." |
| Privacy policy | none | Required, because the extension handles page content. Host it on GitHub Pages: what is captured (only on user action), where it goes (only the user's configured destination), no analytics, no third parties. **1 h** |
| Data-use disclosures | — | Store form: "website content", "user activity" (on user action only). Not sold, not used for anything unrelated. |
| Icons and listing art | 16/48/128 icons exist | Add 3–5 screenshots at 1280×800, a 440×280 small promo tile, and an optional marquee image. **2–3 h** |
| Packaging script | `scripts/package-extension.sh` zips `extension/` | Add: stamp the version from `package.json`, run `validate` and `lint` first, keep stray files out, and add a GitHub Action that builds the zip on tag and uploads it with `chrome-webstore-upload`. **2–3 h** |
| Description and branding | Says "OpenClaw agent" | Rewrite in agent-neutral wording once destinations exist (§3). |

### Edge Add-ons (cheap, do with Chrome)

The same MV3 zip works. The developer account is free. Expect about 1 h of listing work.

### Firefox (later)

MV3 works, but `background.service_worker` doesn't. Add `background.scripts` for Firefox, test WebCrypto Ed25519 and X25519 there (supported only in recent versions), and set `browser_specific_settings.gecko.id`. Expect 4–6 h including AMO review fixes.

---

## 3. Agent-agnostic delivery: pluggable destinations

### Design

✅ **Implemented** in `relay/destinations/` (OpenClaw, inbox, Hermes). What shipped differs slightly from the sketch below: adapters export `resolveConfig(cfg, { env })` instead of `validateConfig`, the MCP tool is `mark_done` rather than `ack_capture`, and the inbox is one JSON file per capture (no SQLite). It runs as `node relay/mcp-server.js`; `npx clop-capture mcp` needs an npm publish (not done). Hermes push uses its webhook adapter (`/webhooks/<route>`, generic V2 HMAC); Hermes pull uses the MCP server. See `docs/ARCHITECTURE.md`.

Before this change `relay/openclaw-client.js` was hard-wired into `/api/chat`. Replace it with a small interface:

```js
// relay/destinations/<name>.js
module.exports = {
  name: 'webhook',
  validateConfig (cfg) { /* throw on bad config */ },
  async deliver (capture, cfg) { /* -> { ok, message } */ }
}
```

- `capture` is a normalized object: `{ id, mode, text, url, pageTitle, prompt, screenshot: { mime, base64 | url }, createdAt, conversationId }`.
- `config.destinations` is a list (for example `[{ type: 'openclaw', ... }, { type: 'inbox' }]`). The relay delivers to each one and reports the result per destination.
- Move `formatContent()` into a shared `formatAsText(capture)` helper for destinations that only take text.
- OpenClaw becomes one destination (`openclaw`), with no behavior change.
- This code is transport-agnostic, so the same module works inside a local relay (§4) or a remote one.

### Destinations and what the agent side needs

| Destination | How it works | What the agent side needs | Works for | Effort |
|-------------|--------------|---------------------------|-----------|--------|
| **Inbox + MCP server** (pull) | The relay writes each capture to a local inbox (a JSONL file or SQLite, with screenshots as files). A small stdio MCP server, `clop-inbox`, exposes the tools `list_captures`, `get_capture` (returns the image as MCP image content), and `ack_capture`. It can also expose a `clop://inbox` resource. | One line of MCP config, for example `claude mcp add clop -- npx clop-capture mcp`, or the same entry in Claude Desktop's or Codex's MCP config. Nothing else. | Claude Code, Claude Desktop, Codex, Hermes Agent, Cursor, any MCP client | 6–8 h |
| **Generic webhook** (push) | `POST` the JSON capture to a URL, with an optional `Authorization` header and an HMAC signature header (`X-Clop-Signature`). | An HTTP endpoint. n8n, Zapier, Hermes or OpenClaw hooks, or a 20-line script. | Anything that accepts HTTP; OpenClaw by preset | 2–3 h |
| **Local-only mode** (no VPS) | The extension talks to `http://127.0.0.1:<port>` on the user's own machine. The local relay writes to the inbox above. | Run `npx clop-capture` (or have the MCP server start the listener itself, so it is a single process). | Any local agent: Claude Code, Codex, Hermes | Included in the inbox work, plus 2 h for the extension preset |
| **Telegram / Discord** (fallback) | Send a formatted message and a photo through the bot API (Telegram `sendMessage`/`sendPhoto`) or a Discord webhook. | A bot token and chat ID, or a Discord webhook URL. Works when the agent already reads that channel (OpenClaw, Hermes), or simply as a "send to my phone" feature. | Humans, and agents that listen on chat | 2–3 h each |
| **OpenAI-compatible API** (direct) | Call `/v1/chat/completions` (or `/v1/responses`) with the capture as text plus `image_url`, then show the answer in the page overlay. | An API key and base URL. This also covers Grok (xAI is OpenAI-compatible), OpenRouter, local Ollama, and LM Studio. | Grok, GPT, local models | 3–4 h, plus 3 h for the response overlay |
| **Anthropic Messages API** (direct) | `POST /v1/messages` with text and an `image` content block (base64). | An Anthropic API key. | Claude (API) | 2–3 h (shares the overlay with the item above) |
| **OpenClaw** (current) | The existing `/hooks/agent` client, moved behind the interface. | Hooks enabled and the token, as today. | OpenClaw | 1–2 h to refactor |

The direct-API destinations make Clop Capture a "chat with this page" tool rather than an agent hand-off. They are useful, but they're a different product. Keys would sit in the relay, or in the extension if calls go straight from the browser, and the extension would need to show replies inline. Keep them for "later".

### Ship first (recommended minimal path)

**Local-only inbox + MCP server.** Together with the destination interface and OpenClaw as one destination, this is about 12–16 h.

Why this first:

- One install covers Claude Code, Claude Desktop, Codex and Hermes Agent, plus OpenClaw through the existing destination. It needs no VPS, no open port, no TLS and no SSH key registration.
- Captures never leave the user's machine. That makes the privacy story in the store listing very simple.
- The agent pulls on its own terms ("check my Clop inbox"), so no channel or agent-specific hook API is needed.

The generic webhook is the obvious second step. It is about 3 h and opens up every remote setup, including OpenClaw on a VPS, n8n and Hermes webhooks.

---

## 4. Relay hosting

| Option | User effort | Notes |
|--------|-------------|-------|
| ✅ **Local mode** (partly) | `npm run local` in `relay/`; `npx` needs an npm publish, MCP auto-start not done | Best default. Localhost only, nothing exposed. Local relay plus local inbox. |
| **One-command Docker** | `docker run -p 3847:3847 -v clop:/data ghcr.io/zeugh-eth/clop-capture` | Needs a Dockerfile, a GHCR publish workflow, env-var config (`CLOP_DESTINATIONS`, etc.), and state in `/data` (keys, allowlist, inbox). Ship a `compose.yml` with Caddy for automatic HTTPS on a domain. About 4–5 h. |
| Fly.io / Railway | Click to deploy plus a volume | Uses the same Docker image. Mostly a `fly.toml` and a template. About 2 h each once Docker exists. Good for people without a VPS. |
| Cloudflare Workers | Click to deploy | Needs a rewrite: no Fastify, no file system, so storage moves to KV or R2. WebCrypto Ed25519 and X25519 are available there. About 12–16 h. Nice in the long run (free, HTTPS, global), but it means maintaining two runtimes. |
| Current (`git clone` + systemd) | 30+ min | Keep it documented for power users. |

**Recommendation:** local mode as the default. For remote setups, use **one-command Docker with a Caddy compose file**, and reuse the same image for Fly and Railway templates. Skip Workers until there is demand.

---

## 5. Onboarding UX

### First-run flow in the extension

1. When the extension is installed, `chrome.runtime.onInstalled` opens a **Welcome / Setup** tab. Today the user has to find the options page themselves.
2. **"Where should captures go?"** Show three cards:
   - *This computer (recommended)*: localhost relay plus MCP inbox. Show the one command to copy, then poll `http://127.0.0.1:3847/api/health` until it answers, with a live "waiting for relay…" state.
   - *My server*: paste the relay URL, or scan a pairing code.
   - *Advanced*: webhook, Telegram/Discord, or a direct API key.
3. **Pairing instead of manual key registration.** These replace step 9 of today's install:
   - The relay prints a short-lived pairing code and a QR code on startup or with `clop pair` (for example `ABCD-1234`, valid for 10 minutes). The QR encodes `clop://pair?url=…&code=…&relayKey=<x25519 fingerprint>`.
   - The extension posts its Ed25519 public key to `POST /api/pair` with the code. The relay adds the key to the allowlist and saves it. No restart is needed, because the allowlist is reloaded from storage.
   - The extension **pins the relay's X25519 key** from the pairing data. That fixes the trust-on-first-use problem, and from then on the extension refuses plaintext.
   - In local mode, pairing can be automatic: localhost plus a one-time code shown in the terminal.
4. **Test capture.** A "Send test" button that sends a small payload and shows which destinations accepted it.

### Defaults

- ✅ Destination: local inbox. Port: 3847, bound to `127.0.0.1` in local mode (not `0.0.0.0`).
- ✅ (partly) No silent plaintext fallback; remote relays require encryption. Key pinning via pairing is still open.
- Screenshots: stored in the inbox, deleted automatically after N days (default 7), and never served publicly in local mode.
- ✅ Agent ID: no personal default (`cta`) for the new `destinations` config; the `openclaw` destination requires it. Old top-level configs that leave it out get `main`, as the old example config supplied.
- Shortcuts: keep the current ones, and link to `chrome://extensions/shortcuts` from setup, since Chrome drops shortcuts that conflict with others.

### Error messages (current → proposed)

| Today | Proposed |
|-------|----------|
| "Relay URL is not configured" (toast) | "Clop isn't set up yet. **Open setup**" (opens the setup tab) |
| "Public key not authorized" | "This browser isn't paired with your relay. Run `clop pair` on the relay and enter the code." |
| "Timestamp expired or invalid" | "Your computer's clock is off by more than 60 s. Sync the clock and try again." |
| "Failed to reach agent: Gateway returned 401" | "Relay is up, but **OpenClaw** rejected it: check `hooks.token`." Name the destination that failed. |
| `fetch` TypeError / connection refused | "Can't reach the relay at `<url>`. Is it running? (local: run `npx clop-capture`)" |
| Encryption failed → silent plaintext | "Can't encrypt for this relay. Capture not sent. Re-pair to fix." |

---

## 6. Ranked to-do (max 10)

### Do first

| # | Item | Effort |
|---|------|--------|
| 1 | ✅ **Fix the encrypted-request signature mismatch** and the silent plaintext fallback. Add an end-to-end test with encryption on. | 2–3 h |
| 2 | ✅ **Destination interface** (`relay/destinations/`). Move OpenClaw behind it, and add a list of destinations to the config. | 3–4 h |
| 3 | ✅ **Local inbox + `clop-inbox` MCP server** (list, get, ack, image content), runnable as `npx clop-capture mcp`, with a localhost relay mode. | 8–10 h |
| 4 | **Onboarding: welcome tab + pairing code** (`/api/pair`, allowlist hot-reload, relay key pinning, clear error messages). | 6–8 h |
| 5 | **Chrome Web Store readiness**: trim permissions (`activeTab` + `scripting` + optional host permissions), privacy policy, listing art, version-stamped packaging plus release workflow, then submit Chrome and Edge. | 8–10 h |

### Later

| # | Item | Effort |
|---|------|--------|
| 6 | Generic webhook destination with an HMAC-signed body. | 2–3 h |
| 7 | One-command Docker image + Caddy `compose.yml`, plus Fly/Railway templates. | 5–7 h |
| 8 | Screenshot hardening: authenticated or expiring URLs, TTL cleanup, narrower CORS. | 2–3 h |
| 9 | Telegram and Discord fallback destinations. | 4–5 h |
| 10 | Direct API destinations (OpenAI-compatible covering Grok, plus Anthropic) with an in-page response overlay; then Firefox port. | 10–14 h |

**"Do first" total:** about 27–35 h. After that, a new user can install from the Chrome Web Store, run one command, add one MCP line to Claude Code, Codex or Hermes, and send a capture in under 5 minutes, with no VPS.
