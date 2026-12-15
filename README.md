# Clop Capture

A Chrome extension for capturing web content and sending it to your own AI agent. Select text, grab screenshots, share URLs, and hand them to **OpenClaw**, **Hermes Agent**, **Claude Code**, Codex, or any MCP client.

```
┌──────────────────┐   signed +    ┌─────────────────┐       ┌─ inbox ──▶ clop-inbox MCP ──▶ Claude Code / Codex / Hermes
│ Chrome Extension │   encrypted   │   Clop relay    │ ──────┼─ openclaw ─▶ OpenClaw /hooks/agent
│   (your browser) │ ───────────▶  │ local or on VPS │       └─ hermes ───▶ Hermes webhook (/webhooks/<route>)
└──────────────────┘     :3847     └─────────────────┘
```

The relay is the same code everywhere. Run it on **this computer** (binds to 127.0.0.1 only, no TLS, no open port) or on **your server** (VPS). It hands each capture to one or more **destinations**.

## Features

- **5 capture modes**: Selected text, screenshot, page URL, text + URL, or everything
- **Keyboard shortcuts**: Quick capture without right-clicking
- **Prompt overlay**: Add context before sending ("summarize this", "translate to Spanish")
- **Ed25519 signatures + X25519/AES-256-GCM encryption** on every capture
- **Pluggable destinations**: local inbox + MCP server, OpenClaw, Hermes. Turn on several at once.
- **Rate limiting**: 30 requests/minute per key
- **OpenAPI docs**: Self-documenting API at `/docs`

## Prerequisites

- **Node.js** ≥ 20.0.0
- **Chrome** or Chromium-based browser
- One agent: Claude Code / Codex / any MCP client, [Hermes Agent](https://github.com/NousResearch/hermes-agent), or [OpenClaw](https://docs.openclaw.ai)

## Pick your setup

|                 | **Claude Code / Codex / MCP** | **Hermes Agent** | **OpenClaw** |
|-----------------|-------------------------------|------------------|--------------|
| **Local** (this computer) | [A1](#a1-local--claude-code-codex-or-any-mcp-client) inbox + `clop-inbox` MCP | [A2](#a2-local--hermes) MCP (pull) or webhook (push) | [A3](#a3-local--openclaw) `openclaw` destination |
| **VPS** (your server) | inbox on the VPS, MCP server where the agent runs (same machine) | [B1](#b1-vps--hermes-or-openclaw) `hermes` destination | [B1](#b1-vps--hermes-or-openclaw) `openclaw` destination |

Every setup has the same three steps: **run the relay**, **load the extension and pair it**, **connect your agent**.

### Step 1: load the extension (all setups)

1. Clone this repo: `git clone https://github.com/Zeugh-eth/clop-capture.git`
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, pick the `extension/` folder.
3. Open the extension's **Settings** (right-click the icon → Options).
4. Click **This computer** (fills `http://127.0.0.1:3847`) or **My server** (type `https://your-vps.example.com`), then **Save**.
5. Click **Copy Public Key**. You pair this key with the relay below.

### A1. Local + Claude Code, Codex, or any MCP client

```bash
cd clop-capture/relay
npm install
node manage-keys.js add <PASTE_PUBLIC_KEY>   # pair the browser (creates relay/config.json)
npm run local                                 # relay on 127.0.0.1:3847, destination: inbox
```

Captures land in `~/.clop/inbox` and stay there until you delete them ([how to delete](SECURITY.md#deleting-captures)). Connect the MCP server:

```bash
# Claude Code
claude mcp add clop-inbox -- node /absolute/path/to/clop-capture/relay/mcp-server.js

# Codex (~/.codex/config.toml)
[mcp_servers.clop-inbox]
command = "node"
args = ["/absolute/path/to/clop-capture/relay/mcp-server.js"]
```

Then ask your agent: *"check my Clop inbox"*. Tools: `list_captures`, `get_capture` (returns the screenshot as an image), `mark_done`. Resources: `clop://inbox`, `clop://capture/<id>`. Claude Desktop, Cursor and other MCP clients use the same `command` + `args`.

**Custom inbox folder:** set `dir` on the `inbox` destination in `relay/config.json`; the MCP server reads the same file. If the relay uses another config file (`CLOP_CONFIG` / `--config`) or `CLOP_INBOX_DIR` (must be an absolute path), the MCP client doesn't see that setting, so add `--config <file>` or `--dir <folder>` after `mcp-server.js` in the MCP command.

### A2. Local + Hermes

**Pull (simplest):** run A1's relay, then add the MCP server to `~/.hermes/config.yaml` and run `/reload mcp` (or restart Hermes):

```yaml
mcp_servers:
  clop-inbox:
    command: "node"
    args: ["/absolute/path/to/clop-capture/relay/mcp-server.js"]
```

**Push (Hermes reacts to each capture):** turn on the Hermes webhook gateway (`hermes gateway setup`, or `WEBHOOK_ENABLED=true` in `~/.hermes/.env`; default port 8644), create a route, and point the relay at it:

```bash
SECRET=$(openssl rand -hex 32); echo "$SECRET"
hermes webhook subscribe clop --prompt "{text}" --description "Clop Capture" --secret "$SECRET"
```

`relay/config.json`:

```json
{
  "allowedPublicKeys": ["<your key>"],
  "destinations": [
    { "type": "inbox" },
    { "type": "hermes", "url": "http://127.0.0.1:8644", "route": "clop", "secret": "<the $SECRET above>" }
  ]
}
```

The relay signs each POST with Hermes' generic V2 scheme (`X-Webhook-Timestamp` + `X-Webhook-Signature-V2` = hex HMAC-SHA256 of `<timestamp>.<body>`). The body has `text` (the capture as plain text, used by `--prompt "{text}"`) plus `url`, `pageTitle`, `prompt`, `captureText`, `mode`, and `screenshotUrl` when the relay has a public URL. Add `--deliver telegram --deliver-chat-id <id>` to have Hermes answer in a chat.

### A3. Local + OpenClaw

Enable hooks in `openclaw.json` (`"hooks": { "enabled": true, "token": "<token>" }`), restart the gateway, then:

```json
{
  "allowedPublicKeys": ["<your key>"],
  "destinations": [
    { "type": "openclaw", "gateway": "http://127.0.0.1:18789", "hookToken": "<token>", "agent": "main" }
  ]
}
```

`npm run local`. The agent answers in your last active channel (`"channel": "last"`, or set `telegram`, `discord`, ...).

### B1. VPS + Hermes or OpenClaw

On the VPS:

```bash
git clone https://github.com/Zeugh-eth/clop-capture.git
cd clop-capture/relay && npm install
cp examples/config.vps-openclaw.json config.json   # or examples/config.vps-hermes.json
# edit config.json: hookToken/agent (OpenClaw) or secret/route (Hermes), and publicUrl
node manage-keys.js add <PASTE_PUBLIC_KEY>
npm run remote          # or: sudo cp clop-relay.service /etc/systemd/system/ && sudo systemctl enable --now clop-relay
```

Put it behind HTTPS (e.g. Caddy: `your-vps.example.com { reverse_proxy 127.0.0.1:3847 }`) and set `"publicUrl": "https://your-vps.example.com"`. If you expose port 3847 directly instead, open it (`sudo ufw allow 3847/tcp`, plus your cloud firewall). In the extension, click **My server** and enter the URL.

Remote mode **requires encryption**: the relay rejects plaintext captures, and the extension never falls back to plaintext for a non-local relay.

For **Claude Code / Codex with a VPS relay**, use the `inbox` destination on the VPS and run your agent (with the MCP line from A1) on the VPS too, or keep the relay local (A1).

## Relay configuration

Settings come from `relay/config.example.json` (defaults), then `relay/config.json` (or the file in `CLOP_CONFIG`), then `CLOP_*` environment variables. Later sources win, including for destination settings, so you can keep credentials out of the file. An environment variable for a destination type that appears more than once in `destinations` is an error, because it would apply to all of them.

| Option | Default | Description |
|--------|---------|-------------|
| `mode` | `"local"` | `local`: binds to 127.0.0.1/localhost/::1 only (refuses anything else), plaintext allowed, signatures still checked. `remote`: binds `0.0.0.0` by default, encryption required. |
| `port` | 3847 | HTTP port |
| `host` | by mode | Bind address |
| `publicUrl` | — | Public base URL, used in screenshot links sent to OpenClaw/Hermes |
| `allowedPublicKeys` | [] | Paired browser keys (SPKI base64). Read on every request; no restart needed. If the list is missing or the file is unreadable, all captures are rejected. |
| `destinations` | `[{ "type": "inbox" }]` | Where captures go. One or more of the entries below. |
| `requireEncryption` | `true` in remote | Reject plaintext captures |
| `dataDir` | `relay/` | Relay key (`x25519-keys.json`) and public screenshots (`captures/`) |
| `rateLimitPerMinute` | 30 | Per key |
| `timestampToleranceMs` / `nonceWindowMs` | 60000 / 300000 | Replay protection |

Destinations:

| `type` | Fields | Notes |
|--------|--------|-------|
| `inbox` (aliases `claude-code`, `mcp`) | `dir` (default `~/.clop/inbox`; a relative path starts at the config file's folder) | Read by `relay/mcp-server.js` |
| `openclaw` | `gateway`, `hookToken`, `agent` (required), `channel` (`"last"`), `to` | Same `/hooks/agent` call as before |
| `hermes` | `url` (`http://127.0.0.1:8644`), `route` (`clop`), `secret` (required), `linkScreenshots` | Hermes webhook adapter |

Environment: `CLOP_MODE`, `CLOP_HOST`, `CLOP_PORT`, `CLOP_PUBLIC_URL`, `CLOP_CONFIG`, `CLOP_DATA_DIR`, `CLOP_INBOX_DIR`, `CLOP_DESTINATIONS` (e.g. `inbox,hermes`), `CLOP_OPENCLAW_GATEWAY`, `CLOP_OPENCLAW_HOOK_TOKEN`, `CLOP_OPENCLAW_AGENT`, `CLOP_HERMES_URL`, `CLOP_HERMES_ROUTE`, `CLOP_HERMES_SECRET`. CLI flags: `node server.js --local | --remote [--config <file>] [--port <n>] [--destinations inbox,openclaw]`.

The relay answers `200` when at least one destination accepted the capture, with per-destination results in `destinations`, and `502` naming each destination when all failed.

**Older configs** with any top-level `openclawGateway` / `openclawHookToken` / `openclawAgent` / `deliveryChannel` and no `destinations` become one `openclaw` destination, with the old defaults for whatever they leave out. A `host` of `0.0.0.0` means remote mode. If an older config sets neither `host` nor `mode`, the relay refuses to start until you add one: `"mode": "remote"` for a server (listens on 0.0.0.0 as before, encryption required) or `"mode": "local"` for this computer only.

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
4. Ed25519 signature authenticates the encrypted envelope, exactly as sent
5. Relay verifies the signature over that envelope first, then decrypts
6. Timestamps must be within 60 seconds; nonces prevent replay attacks
7. No silent plaintext fallback: if encryption fails, the capture is not sent. Plaintext is only possible to a relay on this machine (loopback) that offers no key, and remote relays reject it.

**Encrypted over plain HTTP**: Traffic between your browser and VPS is encrypted at the application layer using X25519 ECDH + AES-256-GCM. Network sniffers see only encrypted blobs. Each request uses a fresh ephemeral key on the browser side. The relay's X25519 key is still fetched on first use (trust on first use), so use HTTPS for a VPS relay until pairing pins the key (see the roadmap).

## Development

```bash
# Install dev dependencies
npm install

# Run relay locally (127.0.0.1, inbox destination)
npm run relay:local

# Run the clop-inbox MCP server on stdio
npm run relay:mcp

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

1. Check relay is running: `curl http://127.0.0.1:3847/api/health` (or your VPS URL). The response lists the active destinations.
2. Verify relay URL in extension settings
3. Check browser console for errors (right-click extension icon → Inspect)

### "Invalid signature" / "Public key not authorized"

1. Ensure your public key is registered: `node manage-keys.js list`
2. Check system clocks are synced (timestamps must be within 60s)
3. Verify the correct public key is copied (SPKI base64 format)

### "Connection refused"

1. Local: start the relay with `npm run local` in `relay/`.
2. VPS: check the firewall allows port 3847 (`sudo ufw allow 3847`) or your HTTPS proxy, and that `mode` is `remote` (local mode only listens on 127.0.0.1).
3. Test from the relay machine: `curl http://localhost:3847/api/health`

### "Can't encrypt for this relay" / "Encryption required"

The extension couldn't get or use the relay's encryption key, so it did not send the capture. Check the relay URL and that `/api/public-key` answers. If the relay's key was regenerated, try again; the extension drops the stale key.

### "Failed to deliver: openclaw: ..." / "hermes: ..."

The relay is fine but that destination refused the capture. For OpenClaw check `hookToken` and `agent`; for Hermes check the route name, `secret`, and that the webhook gateway is running (`curl http://127.0.0.1:8644/health`).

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
