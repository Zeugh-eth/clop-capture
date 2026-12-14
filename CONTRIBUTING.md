# Contributing to Clop Capture

Thanks for your interest in contributing! Here's how to get started.

## Development Setup

1. Fork and clone the repository
2. Install dependencies:
   ```bash
   npm install
   cd relay && npm install && cd ..
   ```
3. Load the extension in Chrome (see README)
4. Start the relay in dev mode: `npm run relay:dev`

## Making Changes

1. Create a feature branch: `git checkout -b feat/your-feature`
2. Make your changes
3. Run tests: `npm test`
4. Run linter: `npm run lint`
5. Commit with a descriptive message

## Commit Messages

Use conventional commits:

- `feat:` New feature
- `fix:` Bug fix
- `docs:` Documentation only
- `test:` Adding or updating tests
- `chore:` Maintenance (deps, config, etc.)

## Pull Requests

1. Push your branch to your fork
2. Open a PR against `master`
3. Fill out the PR template
4. Wait for review

## Code Style

- JavaScript (ES2022+), no TypeScript
- ESLint + Prettier for formatting
- Node.js built-in test runner (no Jest/Mocha)
- Fastify for the relay server

## Testing

```bash
# All tests
npm test

# Relay tests only
npm run test:relay

# Extension tests (needs Chrome)
npm run test:extension

# Specific test file
node --test test/relay/auth.test.js
```

## Project Structure

```
clop-capture/
├── extension/          # Chrome extension (Manifest V3)
│   ├── background.js   # Service worker
│   ├── content.js      # Content script
│   ├── settings.*      # Settings page
│   └── lib/            # Shared utilities
├── relay/              # Node.js relay server
│   ├── server.js       # Fastify HTTP server
│   ├── auth.js         # Ed25519 verification
│   └── openclaw-client.js
├── test/               # Test suites
└── docs/               # Documentation
```

## Questions?

Open an issue or reach out on the [OpenClaw Discord](https://discord.com/invite/clawd).
