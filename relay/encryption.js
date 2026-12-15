'use strict'

const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const KEYS_PATH = path.join(__dirname, 'x25519-keys.json')

/**
 * Get or generate the relay's X25519 keypair
 * Keys are stored in x25519-keys.json (gitignored)
 */
function getRelayKeys (keysPath = KEYS_PATH) {
  if (fs.existsSync(keysPath)) {
    const stored = JSON.parse(fs.readFileSync(keysPath, 'utf8'))
    return {
      privateKey: crypto.createPrivateKey({
        key: Buffer.from(stored.privateKey, 'base64'),
        format: 'der',
        type: 'pkcs8'
      }),
      publicKey: crypto.createPublicKey({
        key: Buffer.from(stored.publicKey, 'base64'),
        format: 'der',
        type: 'spki'
      }),
      publicKeyRaw: stored.publicKeyRaw
    }
  }

  // Generate new keypair
  const { privateKey, publicKey } = crypto.generateKeyPairSync('x25519')

  const privateDer = privateKey.export({ type: 'pkcs8', format: 'der' })
  const publicDer = publicKey.export({ type: 'spki', format: 'der' })

  // Raw public key is last 32 bytes of SPKI DER
  const publicKeyRaw = publicDer.subarray(publicDer.length - 32).toString('base64')

  const stored = {
    privateKey: privateDer.toString('base64'),
    publicKey: publicDer.toString('base64'),
    publicKeyRaw
  }

  fs.mkdirSync(path.dirname(keysPath), { recursive: true })
  fs.writeFileSync(keysPath, JSON.stringify(stored, null, 2), { mode: 0o600 })
  return {
    privateKey,
    publicKey,
    publicKeyRaw
  }
}

/**
 * Decrypt an encrypted payload from the extension
 * @param {object} envelope - {ephemeralPublicKey, iv, ciphertext} (all base64)
 * @param {crypto.KeyObject} relayPrivateKey - Relay's X25519 private key
 * @returns {object} Decrypted payload
 */
function decryptPayload (envelope, relayPrivateKey) {
  const { ephemeralPublicKey, iv, ciphertext } = envelope

  const ephemeralPubRaw = Buffer.from(ephemeralPublicKey, 'base64')
  const ivBuf = Buffer.from(iv, 'base64')
  const ciphertextBuf = Buffer.from(ciphertext, 'base64')

  // Import ephemeral public key
  // X25519 raw public key is 32 bytes, wrap in SPKI DER
  const spkiPrefix = Buffer.from('302a300506032b656e032100', 'hex') // X25519 SPKI header
  const ephemeralSpki = Buffer.concat([spkiPrefix, ephemeralPubRaw])
  const ephemeralPubKey = crypto.createPublicKey({
    key: ephemeralSpki,
    format: 'der',
    type: 'spki'
  })

  // Derive shared secret via ECDH
  const sharedSecret = crypto.diffieHellman({
    privateKey: relayPrivateKey,
    publicKey: ephemeralPubKey
  })

  // Derive AES key via HKDF (matching extension parameters)
  const aesKey = crypto.hkdfSync(
    'sha256',
    sharedSecret,
    Buffer.alloc(32), // static salt
    Buffer.from('clop-capture-v1'),
    32
  )

  // Decrypt with AES-256-GCM
  // Last 16 bytes of ciphertext is the auth tag
  const authTag = ciphertextBuf.subarray(ciphertextBuf.length - 16)
  const encrypted = ciphertextBuf.subarray(0, ciphertextBuf.length - 16)

  const decipher = crypto.createDecipheriv('aes-256-gcm', Buffer.from(aesKey), ivBuf)
  decipher.setAuthTag(authTag)

  const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()])
  return JSON.parse(decrypted.toString('utf8'))
}

module.exports = { getRelayKeys, decryptPayload }
