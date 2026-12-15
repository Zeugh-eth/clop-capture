#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const Fastify = require('fastify')
const cors = require('@fastify/cors')
const swagger = require('@fastify/swagger')
const swaggerUi = require('@fastify/swagger-ui')
const { verifyRequest } = require('./auth')
const { loadConfig } = require('./config')
const { validatePayload } = require('./lib/validation')
const { normalizeCapture } = require('./lib/capture')
const { buildDestinations, deliverAll } = require('./destinations')
const { getRelayKeys, decryptPayload } = require('./encryption')

const VERSION = '0.1.0'

function truncatePublicKey (publicKey) {
  if (typeof publicKey !== 'string' || publicKey.length === 0) {
    return 'unknown'
  }
  return publicKey.slice(0, 8)
}

function summarizeErrorMessage (message) {
  if (typeof message !== 'string' || message.length === 0) {
    return 'Unknown gateway error'
  }
  return message.split('\n')[0].slice(0, 160)
}

function enforceRateLimit (config, rateLimitBuckets, request, reply) {
  const maxRequests = config.rateLimitPerMinute || 30
  const key = request.headers['x-public-key'] || request.ip
  const now = Date.now()
  const windowMs = 60 * 1000
  const existing = rateLimitBuckets.get(key)

  if (!existing || now >= existing.resetAt) {
    rateLimitBuckets.set(key, {
      count: 1,
      resetAt: now + windowMs
    })
    return null
  }

  if (existing.count >= maxRequests) {
    reply.code(429)
    return { error: 'Rate limit exceeded' }
  }

  existing.count += 1
  return null
}

// --- OpenAPI Schemas ---

const captureBodySchema = {
  type: 'object',
  oneOf: [
    {
      required: ['mode'],
      properties: {
        mode: {
          type: 'string',
          description: 'Capture mode: selected_text, screenshot, page_url, text_url, or full_context'
        },
        text: { type: 'string', description: 'Selected or full page text content' },
        url: { type: 'string', description: 'URL of the captured page' },
        pageTitle: { type: 'string', description: 'Title of the captured page' },
        screenshot: { type: 'string', description: 'Base64-encoded screenshot' },
        prompt: { type: 'string', description: 'User prompt/message' },
        conversationId: { type: 'string', description: 'Optional conversation ID' }
      }
    },
    {
      required: ['encrypted', 'ephemeralPublicKey', 'iv', 'ciphertext'],
      properties: {
        encrypted: { type: 'boolean', const: true, description: 'Indicates encrypted payload' },
        ephemeralPublicKey: { type: 'string', description: 'Ephemeral X25519 public key (base64)' },
        iv: { type: 'string', description: 'AES-GCM initialization vector (base64)' },
        ciphertext: { type: 'string', description: 'Encrypted payload (base64)' }
      }
    }
  ]
}

/**
 * Allowed keys are read from the config file on every request, so adding or
 * removing a key takes effect without a restart. Fails closed: if the file is
 * gone, unreadable, or has no valid allowedPublicKeys array, nobody is allowed.
 */
function makeAllowedKeysGetter (config, log) {
  const file = config.configPath
  if (!file) return () => config.allowedPublicKeys || []
  return function getAllowedKeys () {
    try {
      const keys = JSON.parse(fs.readFileSync(file, 'utf8')).allowedPublicKeys
      if (Array.isArray(keys)) return keys
      log.warn('No allowedPublicKeys array in the relay config: rejecting all captures')
    } catch (err) {
      log.warn({ err: err.message }, 'Cannot read allowedPublicKeys from the relay config: rejecting all captures')
    }
    return []
  }
}

/**
 * Build the relay app without listening. Used by start() and by tests.
 * @param {object} [opts]
 * @param {object} [opts.config] - already-loaded config (default: loadConfig())
 * @param {object} [opts.env]
 * @param {boolean|object} [opts.logger]
 */
async function buildApp ({ config = loadConfig(), env = process.env, logger = true } = {}) {
  const destinations = buildDestinations(config.destinations, { env })
  const rateLimitBuckets = new Map()

  const app = Fastify({
    logger,
    bodyLimit: 5 * 1024 * 1024 // 5MB for screenshots
  })
  const getAllowedKeys = makeAllowedKeysGetter(config, app.log)
  app.decorate('clopConfig', config)
  app.decorate('clopDestinations', destinations)

  // OpenAPI / Swagger
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'Clop Capture Relay API',
        description: 'Relay server that receives authenticated web captures from the Clop Chrome extension and delivers them to the configured destinations (local inbox + MCP, OpenClaw, Hermes).\n\n' +
          '## Authentication\n\n' +
          'Every request must be signed with an Ed25519 keypair. The extension generates this automatically.\n\n' +
          '**Signature format:** `sign(timestamp + "." + nonce + "." + sha256(body))`\n\n' +
          '**Headers required:**\n' +
          '- `x-signature` — Ed25519 signature (base64)\n' +
          '- `x-public-key` — SPKI public key (base64)\n' +
          '- `x-timestamp` — Unix ms timestamp\n' +
          '- `x-nonce` — Unique per-request nonce\n\n' +
          '## Rate Limiting\n\n' +
          'Default: 30 requests per minute per public key.',
        version: VERSION,
        contact: {
          name: 'Clop Cabinet',
          url: 'https://github.com/Zeugh-eth/clop-capture'
        }
      },
      servers: [
        { url: 'http://localhost:3847', description: 'Local development' }
      ],
      tags: [
        { name: 'capture', description: 'Send web captures to the configured destinations' },
        { name: 'status', description: 'Server health and status' }
      ]
    }
  })

  await app.register(swaggerUi, {
    routePrefix: '/docs',
    uiConfig: {
      docExpansion: 'list',
      deepLinking: true
    }
  })

  // CORS
  await app.register(cors, {
    origin: true,
    methods: ['GET', 'POST']
  })

  // Serve screenshots publicly only when a push destination links to them
  // (OpenClaw, Hermes). Inbox-only relays never expose screenshots over HTTP.
  if (destinations.some(d => d.needsPublicCaptures)) {
    const capturesDir = path.join(config.dataDir, 'captures')
    fs.mkdirSync(capturesDir, { recursive: true })
    await app.register(require('@fastify/static'), {
      root: capturesDir,
      prefix: '/captures/',
      decorateReply: false
    })
  }

  // --- Routes ---

  // Initialize relay encryption keys
  const relayKeys = getRelayKeys(path.join(config.dataDir, 'x25519-keys.json'))

  app.get('/api/public-key', {
    schema: {
      tags: ['status'],
      summary: 'Get relay encryption public key',
      description: 'Returns the relay X25519 public key for end-to-end encryption. The extension uses this to encrypt payloads before sending.',
      response: {
        200: {
          type: 'object',
          properties: {
            publicKey: { type: 'string', description: 'X25519 public key (raw, base64)' },
            algorithm: { type: 'string', description: 'Key exchange algorithm' }
          }
        }
      }
    }
  }, async () => {
    return {
      publicKey: relayKeys.publicKeyRaw,
      algorithm: 'X25519-ECDH-AES-256-GCM'
    }
  })

  app.get('/api/health', {
    schema: {
      tags: ['status'],
      summary: 'Health check',
      description: 'Returns relay status, version, mode, and active destinations.',
      response: {
        200: {
          type: 'object',
          properties: {
            status: { type: 'string', enum: ['ok'], description: 'Always "ok" if the server is running' },
            version: { type: 'string', description: 'Relay version' },
            agent: { type: 'string', description: 'Configured OpenClaw agent ID (when the openclaw destination is on)' },
            mode: { type: 'string', enum: ['local', 'remote'] },
            encryptionRequired: { type: 'boolean' },
            destinations: { type: 'array', items: { type: 'string' } },
            timestamp: { type: 'number', description: 'Server timestamp (Unix ms)' }
          }
        }
      }
    }
  }, async () => {
    const openclaw = destinations.find(d => d.type === 'openclaw')
    return {
      status: 'ok',
      version: VERSION,
      agent: openclaw ? openclaw.cfg.agent : undefined,
      mode: config.mode,
      encryptionRequired: config.requireEncryption,
      destinations: destinations.map(d => d.name),
      timestamp: Date.now()
    }
  })

  app.post('/api/chat', {
    schema: {
      tags: ['capture'],
      summary: 'Send a web capture to the configured destinations',
      description: 'Accepts a signed capture payload from the Chrome extension, verifies the Ed25519 signature over the body exactly as sent (the encrypted envelope when encrypted), decrypts it, and delivers it to every configured destination.\n\n' +
        'Returns 200 when at least one destination accepted the capture, with per-destination results.',
      body: captureBodySchema,
      response: {
        200: {
          type: 'object',
          properties: {
            ok: { type: 'boolean', description: 'Whether the capture was delivered' },
            message: { type: 'string', description: 'Status message' },
            conversationId: { type: 'string', description: 'Conversation ID for session continuity' },
            destinations: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  name: { type: 'string' },
                  type: { type: 'string' },
                  ok: { type: 'boolean' },
                  message: { type: 'string' },
                  error: { type: 'string' }
                }
              }
            }
          }
        },
        400: {
          type: 'object',
          properties: {
            error: { type: 'string', description: 'Validation error details' }
          }
        },
        401: {
          type: 'object',
          properties: {
            error: { type: 'string', description: 'Authentication failure reason' }
          }
        },
        429: {
          type: 'object',
          properties: {
            error: { type: 'string', description: 'Rate limit exceeded' }
          }
        },
        502: {
          type: 'object',
          properties: {
            error: { type: 'string', description: 'Every destination failed; names each one' },
            destinations: { type: 'array', items: { type: 'object', additionalProperties: true } }
          }
        }
      }
    }
  }, async (request, reply) => {
    const rateLimitResult = enforceRateLimit(config, rateLimitBuckets, request, reply)
    if (rateLimitResult) {
      return rateLimitResult
    }

    const wireBody = request.body

    // Verify the signature over the body exactly as the extension signed and
    // sent it. For encrypted captures that is the envelope, so this runs
    // before decryption (and we never decrypt for unauthenticated callers).
    const auth = await verifyRequest({
      signature: request.headers['x-signature'],
      publicKey: request.headers['x-public-key'],
      timestamp: request.headers['x-timestamp'],
      nonce: request.headers['x-nonce'],
      body: wireBody,
      allowedKeys: getAllowedKeys(),
      timestampToleranceMs: config.timestampToleranceMs || 60000,
      nonceWindowMs: config.nonceWindowMs || 300000
    })

    if (!auth.valid) {
      app.log.warn({
        publicKey: truncatePublicKey(request.headers['x-public-key']),
        error: auth.error
      }, 'Auth failed')
      reply.code(401)
      return { error: auth.error }
    }

    let body = wireBody
    if (body && body.encrypted === true) {
      try {
        body = decryptPayload(body, relayKeys.privateKey)
      } catch (err) {
        app.log.warn({ err: err.message }, 'Decryption failed')
        reply.code(400)
        return { error: 'Decryption failed: ' + err.message }
      }
    } else if (config.requireEncryption) {
      reply.code(400)
      return { error: 'Encryption required: this relay only accepts encrypted captures' }
    }

    const validation = validatePayload(body)
    if (!validation.valid) {
      app.log.warn({
        mode: body && body.mode,
        errors: validation.errors
      }, 'Payload validation failed')
      reply.code(400)
      return { error: validation.errors.join(', ') }
    }

    const capture = normalizeCapture(body)
    const results = await deliverAll(destinations, capture, {
      config,
      relayPublicUrl: (config.publicUrl || `http://${request.headers.host}`).replace(/\/+$/, '')
    })
    const delivered = results.filter(r => r.ok)
    const failed = results.filter(r => !r.ok)

    for (const f of failed) {
      app.log.error({
        destination: f.name,
        mode: body.mode,
        messageSummary: summarizeErrorMessage(f.error)
      }, `Failed to deliver to ${f.name}`)
    }

    if (delivered.length === 0) {
      reply.code(502)
      return {
        error: 'Failed to deliver: ' + failed.map(f => `${f.name}: ${f.error}`).join('; '),
        destinations: results
      }
    }

    let message = delivered.length === 1 ? delivered[0].message : `Delivered to ${delivered.map(d => d.name).join(', ')}`
    if (failed.length > 0) {
      message += ` (failed: ${failed.map(f => `${f.name}: ${f.error}`).join('; ')})`
    }
    return {
      ok: true,
      message,
      conversationId: body.conversationId,
      destinations: results
    }
  })

  return app
}

function parseArgs (argv) {
  const env = { ...process.env }
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '--local') env.CLOP_MODE = 'local'
    else if (arg === '--remote') env.CLOP_MODE = 'remote'
    else if (arg === '--config') env.CLOP_CONFIG = argv[++i]
    else if (arg === '--port') env.CLOP_PORT = argv[++i]
    else if (arg === '--destinations') env.CLOP_DESTINATIONS = argv[++i]
    else if (arg === '--help' || arg === '-h') {
      console.log('Usage: clop-relay [--local | --remote] [--config <file>] [--port <n>] [--destinations inbox,openclaw,hermes]')
      process.exit(0)
    }
  }
  return env
}

async function start (argv = process.argv.slice(2)) {
  const env = parseArgs(argv)
  const config = loadConfig({ env })
  const app = await buildApp({ config, env })
  const { host, port } = config

  await app.listen({ host, port })
  const dests = app.clopDestinations
  console.log(`\n🔧 Clop Capture Relay (${config.mode} mode) running on http://${host}:${port}`)
  console.log(`   API docs: http://${host}:${port}/docs`)
  console.log(`   Allowed keys: ${(config.allowedPublicKeys || []).length}`)
  console.log(`   Encryption required: ${config.requireEncryption}`)
  for (const d of dests) {
    const detail = d.type === 'openclaw'
      ? `gateway ${d.cfg.gateway}, agent ${d.cfg.agent}`
      : d.type === 'inbox' ? d.cfg.dir : d.type === 'hermes' ? `${d.cfg.url}/webhooks/${d.cfg.route}` : ''
    console.log(`   Destination: ${d.name} (${detail})`)
  }
  console.log('')
  if (config.mode === 'remote' && !config.publicUrl) {
    console.warn('   Warning: remote mode without publicUrl; put the relay behind HTTPS and set publicUrl.')
  }
  return app
}

module.exports = { buildApp, start, VERSION }

if (require.main === module) {
  start().catch((err) => {
    console.error('Failed to start relay:', err.message)
    process.exit(1)
  })
}
