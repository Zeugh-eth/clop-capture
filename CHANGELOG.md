# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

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


