# Security Policy

## Supported Versions

| Version | Supported          |
| ------- | ------------------ |
| 0.1.x   | :white_check_mark: |

## Reporting a Vulnerability

If you discover a security vulnerability, please report it privately:

1. **Do not** open a public issue
2. Open a [private security advisory](https://github.com/Zeugh-eth/clop-capture/security/advisories/new) on GitHub, or DM on the [OpenClaw Discord](https://discord.com/invite/clawd)
3. Include:
   - Description of the vulnerability
   - Steps to reproduce
   - Potential impact
   - Suggested fix (if any)

We will respond within 48 hours and work with you to understand and address the issue.

## Security Model

### Extension

- Keypairs are generated locally using Web Crypto API
- Private keys never leave the browser (stored in `chrome.storage.local`)
- All requests are signed with Ed25519

### Relay

- Only registered public keys are accepted
- Signatures are verified against a hash of the request body
- Timestamps must be within 60 seconds of server time
- Nonces prevent replay attacks (5-minute window)
- Rate limiting prevents abuse (30 req/min per key)

### Data Flow

1. Extension signs request with private key
2. Relay verifies signature with public key
3. Relay forwards to OpenClaw gateway on localhost
4. Gateway processes and routes to configured channel

No data is stored persistently on the relay except:
- Registered public keys (in `config.json`)
- Temporary screenshot files (manual cleanup; auto-expiry planned)

## Acknowledgments

We appreciate responsible disclosure and will credit reporters in release notes (unless you prefer to remain anonymous).
