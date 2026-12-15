// X25519 ECDH + AES-256-GCM encryption for Clop Capture
// Each request uses an ephemeral key for forward secrecy

/**
 * Base64-encode bytes in chunks. Spreading a whole screenshot into one
 * String.fromCharCode call exceeds the engine's argument limit and throws.
 */
function bytesToBase64 (bytes) {
  const chunkSize = 0x8000
  let binary = ''
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize))
  }
  return btoa(binary)
}

/**
 * Import the relay's X25519 public key from raw base64
 * @param {string} base64Key - Base64-encoded raw public key (32 bytes)
 * @returns {Promise<CryptoKey>}
 */
export async function importRelayPublicKey (base64Key) {
  const raw = Uint8Array.from(atob(base64Key), c => c.charCodeAt(0))
  return crypto.subtle.importKey('raw', raw, { name: 'X25519' }, false, [])
}

/**
 * Encrypt a payload for the relay using X25519 ECDH + AES-256-GCM
 * @param {object} payload - The plaintext payload to encrypt
 * @param {CryptoKey} relayPublicKey - The relay's X25519 public key
 * @returns {Promise<{ephemeralPublicKey: string, iv: string, ciphertext: string}>}
 */
export async function encryptPayload (payload, relayPublicKey) {
  // Generate ephemeral X25519 keypair
  const ephemeral = await crypto.subtle.generateKey(
    { name: 'X25519' },
    false,
    ['deriveBits']
  )

  // Derive shared secret via ECDH
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'X25519', public: relayPublicKey },
    ephemeral.privateKey,
    256
  )

  // Derive AES-256-GCM key from shared secret via HKDF
  const sharedKeyMaterial = await crypto.subtle.importKey(
    'raw', sharedBits, { name: 'HKDF' }, false, ['deriveKey']
  )

  const aesKey = await crypto.subtle.deriveKey(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(32), // static salt (relay and extension agree)
      info: new TextEncoder().encode('clop-capture-v1')
    },
    sharedKeyMaterial,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt']
  )

  // Encrypt payload with AES-256-GCM
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const plaintext = new TextEncoder().encode(JSON.stringify(payload))
  const ciphertextBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    aesKey,
    plaintext
  )

  // Export ephemeral public key as raw bytes
  const ephemeralPubRaw = await crypto.subtle.exportKey('raw', ephemeral.publicKey)

  return {
    ephemeralPublicKey: bytesToBase64(new Uint8Array(ephemeralPubRaw)),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(ciphertextBuffer))
  }
}
