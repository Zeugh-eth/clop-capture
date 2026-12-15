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
- The allowlist is read from the config file on every request. If the list is removed or the file can't be read, every capture is rejected
- Signatures are verified against a hash of the request body as sent (the encrypted envelope), before decryption
- Timestamps must be within 60 seconds of server time
- Nonces prevent replay attacks (5-minute window)
- Rate limiting prevents abuse (30 req/min per key)

### Data Flow

1. Extension encrypts the capture for the relay and signs the encrypted request
2. Relay verifies the signature against the registered public keys, then decrypts
3. Relay delivers the capture to each configured destination: the local inbox (the default), OpenClaw, or Hermes

### Data stored on the relay machine

| What | Where | Contents | Kept |
|------|-------|----------|------|
| Inbox captures (`inbox` destination, on by default) | `~/.clop/inbox/`, or the configured `dir` / `CLOP_INBOX_DIR` | Captured text, page URL and title, your message, time, conversation ID, and the screenshot | **Until you delete them** |
| Linked screenshots (`openclaw` and `hermes` destinations) | `relay/captures/`, or `<dataDir>/captures/` | Screenshot images, served without authentication at an unguessable URL | **Until you delete them** |
| Config | `relay/config.json` or `CLOP_CONFIG` | Registered public keys and destination credentials | Until you change it |
| Relay encryption key | `relay/x25519-keys.json`, or `<dataDir>/x25519-keys.json` | The private key that decrypts captures | Until you delete it |

There is no automatic expiry yet. Captures are stored **unencrypted**. The inbox folder is created readable only by your user (0700) and its files are 0600. Inbox captures are never served over HTTP, but any MCP client you connect to `clop-inbox` can read them. OpenClaw and Hermes keep their own copies of what they receive, under their own policies.

### Deleting captures

`mark_done` only hides a capture from the default list. It does **not** delete it. To delete, remove the files (change the path if you use a custom inbox):

```bash
# One capture: its JSON record and its screenshot share the same ID
rm ~/.clop/inbox/<capture-id>.*

# Captures not modified in the last 7 days (marking one done counts as a change)
find ~/.clop/inbox -type f -mtime +7 -delete

# The whole inbox
rm -r ~/.clop/inbox

# Screenshots linked to OpenClaw or Hermes (run in the repo; their links stop working)
rm relay/captures/*.jpg
```

The relay recreates the inbox folder on the next capture. To stop storing captures, remove the `inbox` destination from the config.

## Acknowledgments

We appreciate responsible disclosure and will credit reporters in release notes (unless you prefer to remain anonymous).
