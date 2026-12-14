# Clop Capture

A Chrome extension for capturing web content and sending it to your AI agent. Select text, grab screenshots, share URLs — your agent responds in your existing chat channel.

```
┌──────────────────┐     HTTP      ┌─────────────────┐    localhost    ┌──────────────────┐
│ Chrome Extension │ ───────────▶  │  Relay Server   │ ─────────────▶  │ OpenClaw Gateway │
│   (your browser) │     :3847     │   (your VPS)    │     :18789      │   (your agent)   │
└──────────────────┘               └─────────────────┘                 └────────┬─────────┘
                                                                                │
                                                                                ▼
                                                                       ┌──────────────────┐
                                                                       │ Telegram/Discord │
                                                                       │  (your channel)  │
                                                                       └──────────────────┘
```

## Features

- **5 capture modes**: Selected text, screenshot, page URL, text + URL, or everything
- **Keyboard shortcuts**: Quick capture without right-clicking
- **Prompt overlay**: Add context before sending ("summarize this", "translate to Spanish")
- **Ed25519 authentication**: Cryptographically signed requests
- **Rate limiting**: 30 requests/minute per key
- **OpenAPI docs**: Self-documenting API at `/docs`

## Prerequisites

- **Node.js** ≥ 20.0.0
- **Chrome** or Chromium-based browser
- **OpenClaw** instance with hooks enabled (see [OpenClaw docs](https://docs.openclaw.ai))

## Installation

### 1. Relay Server (on your VPS)

```bash
git clone https://github.com/Zeugh-eth/clop-capture.git
cd clop-capture/relay
npm install
cp config.example.json config.json
```

Edit `config.json`:

```json
{
  "port": 3847,
  "host": "0.0.0.0",
  "allowedPublicKeys": [],
  "openclawGateway": "http://127.0.0.1:18789",
  "openclawHookToken": "YOUR_HOOK_TOKEN",
  "openclawAgent": "YOUR_AGENT_ID"
}
```

| Option | Type | Default | Description |
|--------|------|---------|-------------|
| `port` | number | 3847 | HTTP port for the relay |
| `host` | string | "0.0.0.0" | Bind address |
| `allowedPublicKeys` | string[] | [] | Authorized Ed25519 public keys (SPKI base64) |
| `openclawGateway` | string | — | OpenClaw gateway URL (usually localhost) |
| `openclawHookToken` | string | — | From `openclaw.json` → `hooks.token` |
| `openclawAgent` | string | — | Target agent ID (e.g., "main", "cta") |
| `deliveryChannel` | string | "last" | Response channel. "last" = most recent active channel. Or set explicitly: "telegram", "discord", etc. |
| `rateLimitPerMinute` | number | 30 | Max requests per key per minute |
| `maxBodySize` | string | "5mb" | Max request size (for screenshots) |
| `timestampToleranceMs` | number | 60000 | Request timestamp tolerance |
| `nonceWindowMs` | number | 300000 | Nonce replay window |

**Enable OpenClaw hooks** (in your `openclaw.json`):

```json
{
  "hooks": {
    "enabled": true,
    "token": "YOUR_HOOK_TOKEN_HERE"
  }
}
```

The `openclawHookToken` in the relay config must match this token.

**Open the firewall** (if using UFW):

```bash
sudo ufw allow 3847/tcp
```

Start the server:

```bash
node server.js
```

Or run as a systemd service:

```bash
sudo cp clop-relay.service /etc/systemd/system/
sudo systemctl enable --now clop-relay
```

### 2. Chrome Extension (on your machine)

1. Clone or download this repository
2. Open `chrome://extensions`
3. Enable **Developer mode** (top right)
4. Click **Load unpacked** → select the `extension/` folder
5. Click the Clop Capture icon → **Settings**
6. Enter your relay URL: `http://YOUR_VPS_IP:3847`
7. Copy your **Public Key**

### 3. Register Your Key

On your VPS:

```bash
cd clop-capture/relay
node manage-keys.js add YOUR_PUBLIC_KEY_HERE
```

## Usage

### Context Menu

Right-click on any page → **Send to Clop** → choose a capture mode.

### Keyboard Shortcuts

| Shortcut | Mac | Windows/Linux | Captures |
|----------|-----|---------------|----------|
| Text only | ⌘⇧1 | Ctrl+Shift+1 | Selected text |
| Screenshot | ⌘⇧2 | Ctrl+Shift+2 | Visible tab screenshot |
| Text + URL | ⌘⇧4 | Ctrl+Shift+4 | Selected text + page URL |
| Everything | ⌘⇧5 | Ctrl+Shift+5 | Text + URL + screenshot |

### Prompt Overlay

After triggering a capture, a prompt overlay appears. Type a message like:
- "summarize this"
- "translate to Portuguese"
- "explain like I'm 5"

Press Enter to send, Escape to cancel.

## API

The relay exposes OpenAPI documentation at `http://YOUR_VPS:3847/docs`.

### POST /api/chat

Send a capture to your agent.

```bash
curl -X POST http://localhost:3847/api/chat \
  -H "Content-Type: application/json" \
  -H "X-Signature: <base64-signature>" \
  -H "X-Public-Key: <base64-public-key>" \
  -H "X-Timestamp: <iso-timestamp>" \
  -H "X-Nonce: <uuid>" \
  -d '{"mode":"selected_text","text":"Hello world","url":"https://example.com"}'
```

### GET /api/health

Health check endpoint.

## Security

Every request is **encrypted** and **signed**:

1. Extension fetches relay's X25519 public key on first connect
2. Each request generates an **ephemeral X25519 keypair** (forward secrecy)
3. Payload encrypted with **AES-256-GCM** via ECDH shared secret
4. Ed25519 signature authenticates the encrypted envelope
5. Relay decrypts with its private key, verifies signature
6. Timestamps must be within 60 seconds; nonces prevent replay attacks

**End-to-end encrypted over plain HTTP**: Traffic between your browser and VPS is encrypted at the application layer using X25519 ECDH + AES-256-GCM. Network sniffers see only encrypted blobs. Each request uses a fresh ephemeral key, so even if the relay's key is compromised, past captures remain safe (forward secrecy).

## Development

```bash
# Install dev dependencies
npm install

# Run relay in development
npm run relay:dev

# Run all tests
npm test

# Run extension tests (requires Chrome)
npm run test:extension

# Lint
npm run lint
```

See [docs/DEVELOPMENT.md](docs/DEVELOPMENT.md) for details.

## Troubleshooting

### No toast notification appears

1. Check relay is running: `curl http://YOUR_VPS:3847/api/health`
2. Verify relay URL in extension settings
3. Check browser console for errors (right-click extension icon → Inspect)

### "Signature verification failed"

1. Ensure your public key is registered: `node manage-keys.js list`
2. Check system clocks are synced (timestamps must be within 60s)
3. Verify the correct public key is copied (SPKI base64 format)

### "Connection refused"

1. Check firewall allows port 3847: `sudo ufw allow 3847`
2. Verify relay is bound to 0.0.0.0 (not just localhost)
3. Test from VPS: `curl http://localhost:3847/api/health`

## Ecosystem Integration

Clop Capture is part of the [Clop Cabinet](https://github.com/Zeugh-eth) tooling ecosystem. The following sibling projects offer integration opportunities:

| Project | How it connects to Clop Capture |
|---------|--------------------------------|
| [Clawban](https://github.com/Zeugh-eth/clawban) | Captures (text, screenshots, URLs) sent through Clop Capture can auto-create tasks on the Clawban Kanban board, letting humans highlight something in the browser and instantly generate a ticket for agents. |
| [ClawSig](https://github.com/Zeugh-eth/clawsig) | Captures containing on-chain instructions (e.g. "pay this invoice", "approve this token") could be routed through ClawSig's permissioned multisig for safe agent execution. |
| [ENS Manager](https://github.com/Zeugh-eth/ens-manager) | The relay server could be accessed via an ENS subdomain (e.g. `capture.yourname.eth.limo`). Captured content could also be published to IPFS and linked through ENS. |
| [Trustful Agents](https://github.com/Zeugh-eth/trustful-agents) | Capture context (e.g. reviewed code snippets, feedback) could serve as input for Trustful attestations, connecting browser-captured observations to on-chain reputation. |
| [Fair Profit License](https://github.com/Zeugh-eth/fair-profit-license) | Clop Capture could adopt FPL licensing to ensure commercial users either operate transparently or compensate the ecosystem. |

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT — see [LICENSE](LICENSE).
