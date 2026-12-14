# Development Guide

## Project Structure

```
clop-capture/
├── extension/              # Chrome extension (Manifest V3, ES modules)
│   ├── manifest.json       # Extension config, permissions, shortcuts
│   ├── background.js       # Service worker: menus, shortcuts, capture
│   ├── content.js          # Content script: overlay, toasts
│   ├── settings.html/js/css # Settings page
│   ├── lib/
│   │   ├── shared.js       # Shared utilities (stableStringify, sha256)
│   │   ├── crypto.js       # Ed25519 keypair + request signing
│   │   └── api.js          # Relay API communication
│   └── icons/              # Extension icons (16, 48, 128px)
├── relay/                  # Node.js relay server (Fastify)
│   ├── server.js           # HTTP server, routes, middleware
│   ├── auth.js             # Ed25519 signature verification
│   ├── openclaw-client.js  # Webhook client for OpenClaw gateway
│   ├── manage-keys.js      # CLI for key management
│   ├── config.js           # Configuration loader
│   └── lib/
│       ├── shared.js       # Shared utilities (mirrored from extension)
│       └── validation.js   # Payload validation
├── test/
│   ├── extension/          # Extension unit tests
│   │   ├── background.test.js
│   │   ├── content.test.js
│   │   ├── shared.test.js
│   │   └── puppeteer.test.js  # Chrome integration tests
│   ├── relay/              # Relay unit tests
│   │   ├── auth.test.js
│   │   ├── validation.test.js
│   │   ├── gateway.test.js
│   │   └── e2e.test.js
│   ├── fixtures/           # Test data
│   └── helpers/            # Mock servers
├── scripts/                # Build and validation scripts
└── docs/                   # Documentation
```

## Setup

```bash
# Clone the repo
git clone https://github.com/Zeugh-eth/clop-capture.git
cd clop-capture

# Install root dev dependencies (linting, testing)
npm install

# Install relay dependencies
cd relay && npm install && cd ..

# Load extension in Chrome
# 1. Open chrome://extensions
# 2. Enable Developer mode
# 3. Load unpacked → select extension/ folder
```

## Running Tests

```bash
# All tests (Node.js test runner)
npm test

# Relay tests only
npm run test:relay

# Extension tests (Puppeteer, requires Chrome)
npm run test:extension

# Single test file
node --test test/relay/auth.test.js

# With verbose output
node --test --test-reporter=spec test/relay/auth.test.js
```

### Test Categories

| Suite | Description | Runner |
|-------|-------------|--------|
| `test/relay/auth.test.js` | Ed25519 signature verification | Node.js |
| `test/relay/validation.test.js` | Payload validation | Node.js |
| `test/relay/gateway.test.js` | Webhook client + formatContent | Node.js |
| `test/relay/e2e.test.js` | Full relay integration | Node.js |
| `test/extension/shared.test.js` | Shared utilities (ES modules) | Node.js |
| `test/extension/background.test.js` | API helpers | Node.js |
| `test/extension/content.test.js` | Content script DOM | Node.js |
| `test/extension/puppeteer.test.js` | Chrome integration | Puppeteer |

## Linting

```bash
# Check for issues
npm run lint

# Auto-fix
npm run lint:fix

# Format with Prettier
npm run format
```

## Development Workflow

1. Make changes to extension or relay
2. For extension changes: reload the extension in Chrome
3. For relay changes: restart the dev server (`npm run relay:dev`)
4. Run tests: `npm test`
5. Run linter: `npm run lint`
6. Commit with conventional message: `feat:`, `fix:`, `docs:`, etc.

## Debugging

### Extension

1. Open `chrome://extensions`
2. Find Clop Capture → click "service worker" link
3. DevTools opens for background script
4. For content script: open any page → DevTools → Console

### Relay

```bash
# Relay uses Pino logger; set log level in Fastify config
# or check systemd logs for production:
journalctl -u clop-relay -f
```

## Key Management

```bash
cd relay

# List registered keys
node manage-keys.js list

# Add a new key
node manage-keys.js add MCowBQYDK2VwAyEA...

# Remove a key
node manage-keys.js remove MCowBQYDK2VwAyEA...
```

## Commit Messages

Use [Conventional Commits](https://www.conventionalcommits.org/):

```
feat: add screenshot compression
fix: handle empty selection gracefully
docs: update architecture diagram
test: add validation edge cases
chore: update dependencies
```
