# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- **Encrypted captures were rejected with 401.** The extension signs the encrypted envelope, but the relay verified the signature against the decrypted body. The relay now verifies the envelope as received, before decrypting.
- **No more silent plaintext fallback.** If encryption fails, or a non-local relay offers no key, the extension refuses to send and says so.

- **Large screenshots failed to send.** Encrypting more than roughly 100 KB overflowed the engine's argument limit.
- **Removing `allowedPublicKeys` now revokes access.** A missing or unreadable allowlist rejects every capture instead of keeping the previous list.
- **Older OpenClaw configs** without a gateway URL go to OpenClaw again, not the inbox. Ones with neither `host` nor `mode` stop at startup with migration steps instead of silently moving to 127.0.0.1.
- **The MCP server reads the inbox `dir` from the relay config** (or `--config` / `--dir`).
- **`CLOP_OPENCLAW_*`, `CLOP_HERMES_*` and `CLOP_INBOX_DIR` override the config file**, as documented.
- `SECURITY.md` now lists what the relay stores, for how long, and how to delete it.

### Added

- **Local mode**: `npm run local` runs the relay on 127.0.0.1 only (refuses other interfaces). Remote mode (`--remote`, or `mode: "remote"`) requires encryption.
- **Pluggable destinations** (`relay/destinations/`): `openclaw` (unchanged behavior), `inbox` (alias `claude-code`, `mcp`), and `hermes` (Hermes webhook gateway, generic V2 HMAC). Several can be on at once; per-destination results in the response.
- **`clop-inbox` MCP server** (`relay/mcp-server.js`): `list_captures`, `get_capture` (with screenshot image), `mark_done`, and `clop://` resources, for Claude Code, Codex, Hermes and any MCP client.
- `CLOP_*` environment overrides, `CLOP_CONFIG`, `CLOP_DATA_DIR`, `CLOP_INBOX_DIR`.
- Allowlist hot reload: `manage-keys.js add` works without restarting the relay.
- Extension settings: "This computer" / "My server" presets.

### Changed

- Default config is local mode with the inbox destination. Old configs with top-level `openclaw*` fields keep working.
- Screenshots are only served at `/captures/` when a push destination (OpenClaw, Hermes) needs links.

## [0.1.0] - 2026-03-20

### Added

- **Chrome extension** with 5 capture modes:
  - Selected text only
  - Screenshot only
  - Page URL only
  - Text + URL
  - Everything (text + URL + screenshot)
- **Keyboard shortcuts**: Ctrl+Shift+1/2/4/5 (Mac: ⌘⇧)
- **Prompt overlay**: Type a message before sending ("summarize", "translate", etc.)
- **Ed25519 authentication**: Cryptographically signed requests using Web Crypto API
- **Relay server**: Fastify-based HTTP server with:
  - Signature verification
  - Rate limiting (30 req/min per key)
  - Payload validation
  - OpenAPI documentation at `/docs`
- **Screenshot URL serving**: Screenshots saved to disk and served via HTTP
- **OpenClaw webhook integration**: `POST /hooks/agent` for agent routing
- **Key management CLI**: `manage-keys.js add/remove/list`
- **Systemd service**: `clop-relay.service` for production deployment
- **Test suites**: Node.js unit tests + Puppeteer Chrome integration tests

### Technical

- Chrome Manifest V3 with ES modules (no build step)
- Fastify with @fastify/swagger, @fastify/static, @fastify/rate-limit
- @noble/ed25519 for relay-side signature verification
- Puppeteer for headless Chrome extension testing

### Security

- Ed25519 public-key authentication
- Timestamp validation (60s tolerance)
- Nonce replay protection (5-minute window)
- Public key allowlist
- Request size limits (5MB for screenshots)


