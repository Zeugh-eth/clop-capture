'use strict'

import { stableStringify, sha256Hex } from './shared.js'

const PRIVATE_KEY_KEY = 'clopPrivateKeyPkcs8'
const PUBLIC_KEY_KEY = 'clopPublicKeySpki'

function arrayBufferToBase64 (buffer) {
  const bytes = new Uint8Array(buffer)
  let binary = ''
  for (let index = 0; index < bytes.length; index += 1) {
    binary += String.fromCharCode(bytes[index])
  }
  return btoa(binary)
}

function base64ToUint8Array (base64) {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index)
  }
  return bytes
}

async function importPrivateKey (pkcs8Base64) {
  return crypto.subtle.importKey(
    'pkcs8',
    base64ToUint8Array(pkcs8Base64),
    'Ed25519',
    false,
    ['sign']
  )
}

export async function importPublicKey (spkiBase64) {
  return crypto.subtle.importKey(
    'spki',
    base64ToUint8Array(spkiBase64),
    'Ed25519',
    true,
    ['verify']
  )
}

async function generateKeypair () {
  const keyPair = await crypto.subtle.generateKey(
    { name: 'Ed25519' },
    true,
    ['sign', 'verify']
  )

  const privateKey = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey)
  const publicKey = await crypto.subtle.exportKey('spki', keyPair.publicKey)
  const keys = {
    [PRIVATE_KEY_KEY]: arrayBufferToBase64(privateKey),
    [PUBLIC_KEY_KEY]: arrayBufferToBase64(publicKey)
  }
  await chrome.storage.local.set(keys)
  return keys
}

export async function ensureKeypair () {
  const stored = await chrome.storage.local.get([PRIVATE_KEY_KEY, PUBLIC_KEY_KEY])
  if (stored[PRIVATE_KEY_KEY] && stored[PUBLIC_KEY_KEY]) {
    return stored
  }
  return generateKeypair()
}

export async function regenerateKeypair () {
  return generateKeypair()
}

export async function getPublicKey () {
  const stored = await ensureKeypair()
  return stored[PUBLIC_KEY_KEY]
}

export async function signBody (body) {
  const stored = await ensureKeypair()
  const timestamp = String(Date.now())
  const nonce = crypto.randomUUID()
  const payloadHash = await sha256Hex(stableStringify(body))
  const signedText = timestamp + '.' + nonce + '.' + payloadHash
  const privateKey = await importPrivateKey(stored[PRIVATE_KEY_KEY])
  const signature = await crypto.subtle.sign(
    'Ed25519',
    privateKey,
    new TextEncoder().encode(signedText)
  )

  return {
    signature: arrayBufferToBase64(signature),
    publicKey: stored[PUBLIC_KEY_KEY],
    timestamp,
    nonce
  }
}

export { stableStringify, sha256Hex }
