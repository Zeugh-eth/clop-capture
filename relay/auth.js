'use strict'

const { createPublicKey, verify } = require('node:crypto')
const { stableStringify, sha256Hex } = require('./lib/shared')

// Nonce dedup store (auto-cleans)
const seenNonces = new Map()

function cleanNonces (windowMs) {
  const cutoff = Date.now() - windowMs
  for (const [nonce, ts] of seenNonces) {
    if (ts < cutoff) seenNonces.delete(nonce)
  }
}

/**
 * Verify an incoming request's Ed25519 signature.
 *
 * @param {Object} opts
 * @param {string} opts.signature - Base64-encoded Ed25519 signature
 * @param {string} opts.publicKey - Base64-encoded SPKI public key
 * @param {string} opts.timestamp - Millisecond timestamp string
 * @param {string} opts.nonce - UUID nonce
 * @param {Object} opts.body - Request body object
 * @param {string[]} opts.allowedKeys - Array of allowed base64 SPKI public keys
 * @param {number} opts.timestampToleranceMs - Max age of timestamp (default 60000)
 * @param {number} opts.nonceWindowMs - Nonce dedup window (default 300000)
 * @returns {{ valid: boolean, error?: string }}
 */
async function verifyRequest (opts) {
  const {
    signature, publicKey, timestamp, nonce, body,
    allowedKeys,
    timestampToleranceMs = 60000,
    nonceWindowMs = 300000
  } = opts

  // 1. Check required fields
  if (!signature || !publicKey || !timestamp || !nonce) {
    return { valid: false, error: 'Missing auth headers' }
  }

  // 2. Check allowlist
  if (!allowedKeys.includes(publicKey)) {
    return { valid: false, error: 'Public key not authorized' }
  }

  // 3. Check timestamp
  const ts = parseInt(timestamp, 10)
  if (isNaN(ts) || Math.abs(Date.now() - ts) > timestampToleranceMs) {
    return { valid: false, error: 'Timestamp expired or invalid' }
  }

  // 4. Check nonce
  cleanNonces(nonceWindowMs)
  if (seenNonces.has(nonce)) {
    return { valid: false, error: 'Nonce already used' }
  }
  seenNonces.set(nonce, Date.now())

  // 5. Rebuild signed message
  const stableBody = stableStringify(body)
  const payloadHash = sha256Hex(stableBody)
  const signedText = timestamp + '.' + nonce + '.' + payloadHash

  // 6. Verify Ed25519 signature
  try {
    const publicKeyObject = createPublicKey({
      key: Buffer.from(publicKey, 'base64'),
      type: 'spki',
      format: 'der'
    })
    const sigBytes = Buffer.from(signature, 'base64')
    const msgBytes = Buffer.from(signedText, 'utf8')

    const valid = verify(null, msgBytes, publicKeyObject, sigBytes)
    if (!valid) {
      return { valid: false, error: 'Invalid signature' }
    }
  } catch (err) {
    return { valid: false, error: 'Signature verification failed: ' + err.message }
  }

  return { valid: true }
}

module.exports = { verifyRequest, stableStringify, sha256Hex }
