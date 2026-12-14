'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const { createHash } = require('node:crypto')

const { verifyRequest, stableStringify, sha256Hex } = require('../../relay/auth')
const {
  publicKeySpkiBase64,
  signTextBase64
} = require('../fixtures/keys/test-keypair')

function buildSignedRequest (body, overrides = {}) {
  const timestamp = overrides.timestamp || String(Date.now())
  const nonce = overrides.nonce || `nonce-${Math.random().toString(16).slice(2)}`
  const publicKey = overrides.publicKey || publicKeySpkiBase64
  const payloadHash = sha256Hex(stableStringify(body))
  const signedText = `${timestamp}.${nonce}.${payloadHash}`
  const signature = overrides.signature || signTextBase64(signedText)

  return {
    signature,
    publicKey,
    timestamp,
    nonce,
    body,
    allowedKeys: overrides.allowedKeys || [publicKeySpkiBase64],
    timestampToleranceMs: overrides.timestampToleranceMs || 60000,
    nonceWindowMs: overrides.nonceWindowMs || 300000
  }
}

describe('relay/auth verifyRequest', () => {
  it('accepts a valid Ed25519 signature', async () => {
    const body = { mode: 'selected_text', text: 'hello', conversationId: 'conv-1' }
    const result = await verifyRequest(buildSignedRequest(body))
    assert.deepEqual(result, { valid: true })
  })

  it('rejects an invalid signature', async () => {
    const body = { mode: 'selected_text', text: 'hello', conversationId: 'conv-2' }
    const result = await verifyRequest(buildSignedRequest(body, {
      signature: Buffer.alloc(64, 7).toString('base64'),
      nonce: 'nonce-invalid-signature'
    }))

    assert.equal(result.valid, false)
    assert.match(result.error, /Invalid signature|Signature verification failed/)
  })

  it('rejects an expired timestamp older than 60 seconds', async () => {
    const body = { mode: 'selected_text', text: 'old request', conversationId: 'conv-3' }
    const result = await verifyRequest(buildSignedRequest(body, {
      timestamp: String(Date.now() - 60001),
      nonce: 'nonce-expired'
    }))

    assert.deepEqual(result, {
      valid: false,
      error: 'Timestamp expired or invalid'
    })
  })

  it('rejects a replayed nonce within the configured window', async () => {
    const body = { mode: 'selected_text', text: 'replay me', conversationId: 'conv-4' }
    const request = buildSignedRequest(body, { nonce: 'nonce-replayed' })

    const first = await verifyRequest(request)
    const second = await verifyRequest(request)

    assert.deepEqual(first, { valid: true })
    assert.deepEqual(second, {
      valid: false,
      error: 'Nonce already used'
    })
  })

  it('rejects an unknown public key before signature verification', async () => {
    const body = { mode: 'selected_text', text: 'unknown key', conversationId: 'conv-5' }
    const result = await verifyRequest(buildSignedRequest(body, {
      allowedKeys: [],
      nonce: 'nonce-unknown-key'
    }))

    assert.deepEqual(result, {
      valid: false,
      error: 'Public key not authorized'
    })
  })

  it('returns a missing auth headers error when required headers are absent', async () => {
    const result = await verifyRequest({
      signature: '',
      publicKey: '',
      timestamp: '',
      nonce: '',
      body: { mode: 'selected_text', text: 'missing headers', conversationId: 'conv-6' },
      allowedKeys: [publicKeySpkiBase64]
    })

    assert.deepEqual(result, {
      valid: false,
      error: 'Missing auth headers'
    })
  })

  it('parses and verifies standard SPKI Ed25519 public keys exported by node:crypto', async () => {
    const body = {
      mode: 'page_url',
      url: 'https://example.com/verify-spki',
      pageTitle: 'SPKI Parsing',
      conversationId: 'conv-7'
    }
    const result = await verifyRequest(buildSignedRequest(body, {
      nonce: 'nonce-spki-parse'
    }))

    assert.deepEqual(result, { valid: true })
  })
})

describe('relay/auth shared helpers', () => {
  it('stableStringify produces deterministic output for nested objects', () => {
    const left = {
      z: 1,
      a: {
        list: [{ y: 2, x: 1 }, { b: true, a: false }],
        value: null
      }
    }
    const right = {
      a: {
        value: null,
        list: [{ x: 1, y: 2 }, { a: false, b: true }]
      },
      z: 1
    }

    const expected = '{"a":{"list":[{"x":1,"y":2},{"a":false,"b":true}],"value":null},"z":1}'
    assert.equal(stableStringify(left), expected)
    assert.equal(stableStringify(right), expected)
  })

  it('sha256Hex returns the expected digest for fixed test vectors', () => {
    assert.equal(
      sha256Hex(''),
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    )
    assert.equal(
      sha256Hex('hello world'),
      createHash('sha256').update('hello world').digest('hex')
    )
    assert.equal(
      sha256Hex(stableStringify({ b: 2, a: 1 })),
      '43258cff783fe7036d8a43033f830adfc60ec037382473548ac742b888292777'
    )
  })
})
