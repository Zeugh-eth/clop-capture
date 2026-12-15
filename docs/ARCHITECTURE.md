# Architecture

## Components

### Chrome Extension (`extension/`)

Manifest V3 extension. No build step, no dependencies, vanilla ES modules.

| File | Purpose |
|------|---------|
| `manifest.json` | Extension config, permissions, shortcuts |
| `background.js` | Service worker: context menus, command routing, screenshot capture |
| `content.js` | Content script: text selection, prompt overlay, toast notifications |
| `lib/crypto.js` | Ed25519 keypair generation, request signing (Web Crypto API) |
| `lib/api.js` | Relay API communication layer |
| `lib/shared.js` | Utilities shared with relay (stableStringify, sha256) |
| `settings.html/js/css` | Settings page: relay URL, public key |
| `icons/` | Extension icons (16, 48, 128px) |

### Relay Server (`relay/`)

Node.js HTTP server using Fastify.

| File | Purpose |
|------|---------|
| `server.js` | HTTP routes, auth, decryption, delivery fan-out. `buildApp()` for tests, `--local`/`--remote` CLI |
| `auth.js` | Ed25519 signature verification |
| `config.js` | Config loader: defaults → `config.json`/`$CLOP_CONFIG` → `CLOP_*` env; local/remote mode |
| `destinations/` | Destination adapters: `openclaw.js`, `inbox.js`, `hermes.js`, registry in `index.js` |
| `openclaw-client.js` | Webhook client for the OpenClaw gateway (used by `destinations/openclaw.js`) |
| `mcp-server.js` | `clop-inbox` stdio MCP server over the local inbox |
| `manage-keys.js` | CLI for public key management (hot-reloaded by the relay) |
| `lib/capture.js` | Normalized capture object + plain-text formatting |
| `lib/inbox.js` | File-based inbox (one JSON + one image per capture) |
| `lib/screenshots.js` | Save screenshots for public links |
| `lib/shared.js` | Shared utilities (same as extension) |
| `lib/validation.js` | Payload validation |

## Data Flow

1. User triggers capture (right-click menu or keyboard shortcut)
2. `background.js` captures context (text/screenshot/URL based on mode)
3. Prompt overlay appears in `content.js` — user types optional message
4. `lib/api.js` encrypts the payload for the relay, then signs the encrypted envelope with Ed25519 (via `lib/crypto.js`)
5. Request sent to the relay (local: `http://127.0.0.1:3847`; remote: your VPS)
6. Relay rate limits, verifies the signature over the envelope as received, decrypts, validates
7. Relay delivers the capture to every configured destination in parallel:
   - `inbox`: writes `~/.clop/inbox/<id>.json` (+ image); `mcp-server.js` exposes it to Claude Code, Codex, Hermes, any MCP client
   - `openclaw`: `POST /hooks/agent` on the gateway; the agent replies in your chat channel
   - `hermes`: `POST /webhooks/<route>` on the Hermes webhook gateway, signed with HMAC (generic V2)
8. Relay returns 200 if at least one destination accepted it, with per-destination results

### Destination interface

```js
// relay/destinations/<name>.js
module.exports = {
  type: 'name',
  aliases: [],                          // optional
  envVars: [],                          // optional: env vars that override this adapter's config
  resolveConfig (cfg, { env }) {},      // -> resolved config; throw on bad config (checked at startup)
  async deliver (capture, cfg, ctx) {}, // -> { ok, message }; throw on failure
  needsPublicCaptures: false            // or fn(cfg): relay serves /captures/ for screenshot links
}
```

`capture` is `{ id, createdAt, mode, text, url, pageTitle, prompt, conversationId, screenshot: { mime, base64 } | null }`. `ctx` is `{ config, relayPublicUrl }`.

```
┌─────────────┐  encrypted  ┌─────────────┐  localhost  ┌─────────────┐     ┌─────────────┐
│  Extension  │────────────▶│    Relay    │────────────▶│   Gateway   │────▶│    Agent    │
│ background  │   :3847     │   (VPS)     │             │  (OpenClaw) │     │             │
└─────────────┘             └─────────────┘             └─────────────┘     └──────┬──────┘
      │                            │                                               │
      │                            │                                               ▼
      │                            │                                       ┌─────────────┐
      │                            └──────────────────────────────────────▶│  Telegram   │
      │                                   (screenshots served)             └─────────────┘
      ▼
┌─────────────┐
│   content   │  ← Prompt overlay, toast notifications
└─────────────┘
```

## Capture Modes

| Mode | Sends | Shortcut |
|------|-------|----------|
| `selected_text` | Selected text only | Ctrl+Shift+1 |
| `screenshot` | Visible tab JPEG | Ctrl+Shift+2 |
| `page_url` | URL only | (context menu) |
| `text_url` | Text + URL | Ctrl+Shift+4 |
| `everything` | Text + URL + screenshot | Ctrl+Shift+5 |

## Authentication

Ed25519 public-key cryptography:

1. **Keypair generation**: Extension creates Ed25519 keypair on first run
2. **Request signing**: Each request includes timestamp, nonce, and signature
3. **Signature verification**: Relay verifies using registered public keys
4. **Replay protection**: Nonces tracked for 5-minute window

### Request Headers

| Header | Content |
|--------|---------|
| `X-Signature` | Base64-encoded Ed25519 signature |
| `X-Public-Key` | Base64-encoded SPKI public key |
| `X-Timestamp` | ISO 8601 timestamp |
| `X-Nonce` | UUID v4 |

### Signed Payload

The signature covers a SHA-256 hash of:
```
stableStringify(body) + timestamp + nonce
```

`stableStringify` ensures consistent key ordering for reproducible hashes.

## Screenshots

1. Extension captures visible tab as JPEG (`chrome.tabs.captureVisibleTab`)
2. Base64 data URI sent to relay in request body
3. **inbox**: saved next to the capture JSON in the inbox folder, returned by `get_capture` as MCP image content. Never served over HTTP.
4. **openclaw / hermes**: saved to `<dataDir>/captures/` with a UUID filename and served via `/captures/:filename`; the message carries the URL instead of the base64 blob. The static route only exists when one of these destinations is on.

## End-to-End Encryption

All capture payloads are encrypted in transit using X25519 ECDH + AES-256-GCM:

1. Relay generates a persistent X25519 keypair on first start (stored in `x25519-keys.json`)
2. Extension fetches relay's public key via `GET /api/public-key` (cached in `chrome.storage.local`)
3. For each request, extension generates an **ephemeral X25519 keypair**
4. ECDH shared secret derived from ephemeral private + relay public key
5. HKDF extracts AES-256-GCM key from shared secret (salt: zeros, info: `clop-capture-v1`)
6. Payload encrypted; ephemeral public key, IV, and ciphertext sent in envelope
7. Relay derives same shared secret (relay private + ephemeral public), decrypts
8. Ed25519 signature covers the encrypted envelope; the relay verifies it **before** decrypting

**Key compromise**: each request uses a fresh ephemeral key on the browser side, but the relay's key is long-lived, so anyone holding `x25519-keys.json` can decrypt recorded captures. Protect that file (it is written with mode 0600).

**No plaintext fallback**: if encryption fails, the extension does not send. It only sends plaintext to a loopback relay that offers no key. Remote relays (`mode: "remote"`) reject plaintext with 400; local relays accept it but still require a valid signature.

## Rate Limiting

- 30 requests per minute per public key
- Configurable via `rateLimitPerMinute` in config
- 429 response when exceeded
