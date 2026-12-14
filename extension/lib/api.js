'use strict'

import { signBody } from './crypto.js'
import { importRelayPublicKey, encryptPayload } from './encryption.js'

function normalizeRelayUrl (relayUrl) {
  const trimmed = (relayUrl || '').trim().replace(/\/+$/, '')
  if (!trimmed) {
    throw new Error('Relay URL is not configured')
  }

  let parsedUrl
  try {
    parsedUrl = new URL(trimmed)
  } catch (error) {
    throw new Error('Relay URL must be a valid http(s) URL')
  }

  if (!/^https?:$/.test(parsedUrl.protocol)) {
    throw new Error('Relay URL must use http or https')
  }

  return parsedUrl.toString().replace(/\/$/, '')
}

export function isRelayUrlValid (relayUrl) {
  try {
    normalizeRelayUrl(relayUrl)
    return true
  } catch (error) {
    return false
  }
}

export async function getRelayUrl () {
  const stored = await chrome.storage.local.get(['clopRelayUrl'])
  return (stored.clopRelayUrl || '').trim()
}

export async function setRelayUrl (relayUrl) {
  await chrome.storage.local.set({ clopRelayUrl: relayUrl.trim() })
}

/**
 * Fetch and cache the relay's X25519 encryption public key
 */
export async function fetchRelayEncryptionKey (relayUrl) {
  const baseUrl = normalizeRelayUrl(relayUrl)
  const response = await fetch(baseUrl + '/api/public-key', {
    method: 'GET',
    cache: 'no-store'
  })
  if (!response.ok) {
    return null // Relay doesn't support encryption
  }
  const data = await response.json()
  return data.publicKey || null
}

async function getRelayEncryptionKey () {
  const stored = await chrome.storage.local.get(['clopRelayEncryptionKey', 'clopRelayEncryptionKeyUrl'])
  const relayUrl = await getRelayUrl()

  // Re-fetch if URL changed or key missing
  if (stored.clopRelayEncryptionKey && stored.clopRelayEncryptionKeyUrl === relayUrl) {
    return stored.clopRelayEncryptionKey
  }

  const key = await fetchRelayEncryptionKey(relayUrl)
  if (key) {
    await chrome.storage.local.set({
      clopRelayEncryptionKey: key,
      clopRelayEncryptionKeyUrl: relayUrl
    })
  }
  return key
}

export async function checkHealth (relayUrl) {
  const baseUrl = normalizeRelayUrl(relayUrl)
  const response = await fetch(baseUrl + '/api/health', {
    method: 'GET',
    cache: 'no-store'
  })
  if (!response.ok) {
    throw new Error('Relay health check failed')
  }
  return response.json()
}

export async function sendChat (payload) {
  const relayUrl = normalizeRelayUrl(await getRelayUrl())

  const body = {
    mode: payload.mode,
    text: payload.text || '',
    screenshot: payload.screenshot || '',
    url: payload.url || '',
    pageTitle: payload.pageTitle || ''
  }
  if (payload.prompt) {
    body.prompt = payload.prompt
  }
  if (payload.conversationId) {
    body.conversationId = payload.conversationId
  }

  // Encrypt payload if relay supports it
  let sendBody = body
  const encryptionKey = await getRelayEncryptionKey()
  if (encryptionKey) {
    try {
      const relayPubKey = await importRelayPublicKey(encryptionKey)
      const encrypted = await encryptPayload(body, relayPubKey)
      sendBody = { encrypted: true, ...encrypted }
    } catch (err) {
      console.warn('Encryption failed, sending plaintext:', err.message)
      // Fall back to plaintext
    }
  }

  const auth = await signBody(sendBody)
  const response = await fetch(relayUrl + '/api/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Signature': auth.signature,
      'X-Public-Key': auth.publicKey,
      'X-Timestamp': auth.timestamp,
      'X-Nonce': auth.nonce
    },
    body: JSON.stringify(sendBody)
  })

  const data = await response.json().catch(function () {
    return {}
  })

  if (!response.ok) {
    throw new Error(data.error || data.detail || 'Relay request failed')
  }

  return data
}

export { normalizeRelayUrl }
