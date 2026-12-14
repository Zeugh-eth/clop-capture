'use strict'

const Fastify = require('fastify')
const cors = require('@fastify/cors')
const swagger = require('@fastify/swagger')
const swaggerUi = require('@fastify/swagger-ui')
const { verifyRequest } = require('./auth')
const config = require('./config')
const { validatePayload } = require('./lib/validation')
const { sendToAgent } = require('./openclaw-client')
const { getRelayKeys, decryptPayload } = require('./encryption')

// --- Server Setup ---

const app = Fastify({
  logger: true,
  bodyLimit: 5 * 1024 * 1024 // 5MB for screenshots
})

const rateLimitBuckets = new Map()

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

function enforceRateLimit (request, reply) {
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

const authHeadersSchema = {
  type: 'object',
  required: ['x-signature', 'x-public-key', 'x-timestamp', 'x-nonce'],
  properties: {
    'x-signature': {
      type: 'string',
      description: 'Ed25519 signature of "{timestamp}.{nonce}.{sha256(body)}"'
    },
    'x-public-key': {
      type: 'string',
      description: 'SPKI-encoded Ed25519 public key (base64)'
    },
    'x-timestamp': {
      type: 'string',
      description: 'Unix timestamp in milliseconds (must be within 60s of server time)'
    },
    'x-nonce': {
      type: 'string',
      description: 'Unique nonce to prevent replay attacks (valid for 5 minutes)'
    }
  }
}

async function start () {
  // OpenAPI / Swagger
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'Clop Capture Relay API',
        description: 'Relay server that receives authenticated web captures from the Clop Chrome extension and forwards them to OpenClaw agents via webhook.\n\n' +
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
        version: '0.1.0',
        contact: {
          name: 'Clop Cabinet',
          url: 'https://github.com/Zeugh-eth/clop-capture'
        }
      },
      servers: [
        { url: 'http://localhost:3847', description: 'Local development' }
      ],
      tags: [
        { name: 'capture', description: 'Send web captures to an OpenClaw agent' },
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

  // Serve screenshots as static files
  await app.register(require('@fastify/static'), {
    root: require('node:path').join(__dirname, 'captures'),
    prefix: '/captures/',
    decorateReply: false
  })

  // --- Routes ---

  // Initialize relay encryption keys
  const relayKeys = getRelayKeys()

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
      description: 'Returns relay status, version, and configured agent.',
      response: {
        200: {
          type: 'object',
          properties: {
            status: { type: 'string', enum: ['ok'], description: 'Always "ok" if the server is running' },
            version: { type: 'string', description: 'Relay version' },
            agent: { type: 'string', description: 'Configured OpenClaw agent ID' },
            timestamp: { type: 'number', description: 'Server timestamp (Unix ms)' }
          }
        }
      }
    }
  }, async () => {
    return {
      status: 'ok',
      version: '0.1.0',
      agent: config.openclawAgent || 'cta',
      timestamp: Date.now()
    }
  })

  app.post('/api/chat', {
    schema: {
      tags: ['capture'],
      summary: 'Send a web capture to the agent',
      description: 'Accepts a signed capture payload from the Chrome extension, validates the Ed25519 signature, and forwards the content to the configured OpenClaw agent via webhook.\n\n' +
        'The agent receives the capture and responds through your existing chat channel (Telegram, Discord, etc.).',
      body: captureBodySchema,
      response: {
        200: {
          type: 'object',
          properties: {
            ok: { type: 'boolean', description: 'Whether the capture was delivered' },
            message: { type: 'string', description: 'Status message' },
            conversationId: { type: 'string', description: 'Conversation ID for session continuity' }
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
            error: { type: 'string', description: 'Gateway/agent communication error' }
          }
        }
      }
    }
  }, async (request, reply) => {
    const rateLimitResult = enforceRateLimit(request, reply)
    if (rateLimitResult) {
      return rateLimitResult
    }

    let body = request.body

    // Decrypt if encrypted
    if (body && body.encrypted === true) {
      try {
        body = decryptPayload(body, relayKeys.privateKey)
        request.body = body
      } catch (err) {
        app.log.warn({ err: err.message }, 'Decryption failed')
        reply.code(400)
        return { error: 'Decryption failed: ' + err.message }
      }
    }

    // Verify auth
    const auth = await verifyRequest({
      signature: request.headers['x-signature'],
      publicKey: request.headers['x-public-key'],
      timestamp: request.headers['x-timestamp'],
      nonce: request.headers['x-nonce'],
      body,
      allowedKeys: config.allowedPublicKeys || [],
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

    const validation = validatePayload(body)
    if (!validation.valid) {
      app.log.warn({
        mode: body && body.mode,
        errors: validation.errors
      }, 'Payload validation failed')
      reply.code(400)
      return { error: validation.errors.join(', ') }
    }

    try {
      const agentResponse = await sendToAgent({
        gatewayUrl: (config.openclawGateway || 'http://127.0.0.1:18789').replace(/^ws/, 'http'),
        hookToken: config.openclawHookToken,
        agent: config.openclawAgent || 'cta',
        mode: body.mode,
        text: body.text,
        url: body.url,
        pageTitle: body.pageTitle,
        screenshot: body.screenshot,
        prompt: body.prompt,
        relayPublicUrl: config.publicUrl || `http://${request.headers.host}`,
        sessionKey: body.conversationId ? `hook:capture:${body.conversationId}` : undefined,
        channel: config.deliveryChannel || 'last',
        timeoutMs: 30000
      })

      return {
        ok: true,
        message: agentResponse.message || 'Capture delivered',
        conversationId: body.conversationId
      }
    } catch (err) {
      app.log.error({
        err,
        mode: body.mode,
        messageSummary: summarizeErrorMessage(err.message)
      }, 'Failed to send to OpenClaw')
      reply.code(502)
      return { error: 'Failed to reach agent: ' + err.message }
    }
  })

  // --- Start ---

  const host = config.host || '0.0.0.0'
  const port = config.port || 3847

  await app.listen({ host, port })
  console.log(`\n🔧 Clop Capture Relay running on http://${host}:${port}`)
  console.log(`   API docs: http://${host}:${port}/docs`)
  console.log(`   Allowed keys: ${(config.allowedPublicKeys || []).length}`)
  console.log(`   Gateway: ${config.openclawGateway || 'http://127.0.0.1:18789'}`)
  console.log(`   Agent: ${config.openclawAgent || 'cta'}\n`)
}

start().catch((err) => {
  console.error('Failed to start relay:', err)
  process.exit(1)
})
