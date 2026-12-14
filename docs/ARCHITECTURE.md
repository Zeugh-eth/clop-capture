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
| `server.js` | HTTP routes, middleware, static file serving |
| `auth.js` | Ed25519 signature verification |
| `openclaw-client.js` | Webhook client for OpenClaw gateway |
| `manage-keys.js` | CLI for public key management |
| `config.js` | Configuration loader |
| `lib/shared.js` | Shared utilities (same as extension) |
| `lib/validation.js` | Payload validation |

## Data Flow

1. User triggers capture (right-click menu or keyboard shortcut)
2. `background.js` captures context (text/screenshot/URL based on mode)
3. Prompt overlay appears in `content.js` — user types optional message
4. `lib/api.js` signs the request with Ed25519 (via `lib/crypto.js`)
5. Request sent to relay server over HTTP
6. Relay verifies signature, rate limits, validates payload
7. Relay forwards to OpenClaw gateway via `POST /hooks/agent`
8. Gateway routes message to configured agent
9. Agent processes and responds via configured channel (Telegram, Discord, etc.)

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
3. Relay saves to `captures/` directory with UUID filename
4. Relay serves screenshots via `/captures/:filename` static route
5. Message to agent includes screenshot URL instead of base64 blob
6. Agent can forward URL to Telegram/Discord as an image

## End-to-End Encryption

All capture payloads are encrypted in transit using X25519 ECDH + AES-256-GCM:

1. Relay generates a persistent X25519 keypair on first start (stored in `x25519-keys.json`)
2. Extension fetches relay's public key via `GET /api/public-key` (cached in `chrome.storage.local`)
3. For each request, extension generates an **ephemeral X25519 keypair**
4. ECDH shared secret derived from ephemeral private + relay public key
5. HKDF extracts AES-256-GCM key from shared secret (salt: zeros, info: `clop-capture-v1`)
6. Payload encrypted; ephemeral public key, IV, and ciphertext sent in envelope
7. Relay derives same shared secret (relay private + ephemeral public), decrypts
8. Ed25519 signature covers the encrypted envelope (authentication layer)

**Forward secrecy**: Each request uses a unique ephemeral key. Compromising the relay's long-term key doesn't expose past captures.

**Graceful fallback**: If the relay doesn't expose `/api/public-key`, the extension sends plaintext (for backward compatibility with older relays).

## Rate Limiting

- 30 requests per minute per public key
- Configurable via `rateLimitPerMinute` in config
- 429 response when exceeded
