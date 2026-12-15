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

export const DEFAULT_LOCAL_RELAY_URL = 'http://127.0.0.1:3847'

const LOOPBACK_HOSTNAMES = ['127.0.0.1', 'localhost', '[::1]']

/**
 * True when the relay runs on this machine. Only then may a capture go out
 * unencrypted (and only if the relay doesn't offer an encryption key).
 */
export function isLoopbackRelay (relayUrl) {
  try {
    return LOOPBACK_HOSTNAMES.includes(new URL(normalizeRelayUrl(relayUrl)).hostname)
  } catch (error) {
    return false
  }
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

async function clearRelayEncryptionKey () {
  await chrome.storage.local.remove(['clopRelayEncryptionKey', 'clopRelayEncryptionKeyUrl'])
}

async function getRelayEncryptionKey () {
  const stored = await chrome.storage.local.get(['clopRelayEncryptionKey', 'clopRelayEncryptionKeyUrl'])
  const relayUrl = await getRelayUrl()

  // Re-fetch if URL changed or key missing
  if (stored.clopRelayEncryptionKey && stored.clopRelayEncryptionKeyUrl === relayUrl) {
    return stored.clopRelayEncryptionKey
  }

  let key = null
  try {
    key = await fetchRelayEncryptionKey(relayUrl)
  } catch (error) {
    key = null
  }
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

  // Always encrypt when the relay offers a key. There is no silent plaintext
  // fallback: if encryption fails the capture is not sent. A relay that
  // offers no key is only accepted on this machine (loopback).
  let sendBody = body
  const encryptionKey = await getRelayEncryptionKey()
  if (encryptionKey) {
    try {
      const relayPubKey = await importRelayPublicKey(encryptionKey)
      const encrypted = await encryptPayload(body, relayPubKey)
      sendBody = { encrypted: true, ...encrypted }
    } catch (err) {
      await clearRelayEncryptionKey()
      throw new Error(`Can't encrypt for this relay (${err.message}). Capture not sent.`)
    }
  } else if (!isLoopbackRelay(relayUrl)) {
    throw new Error(`Can't get the relay's encryption key from ${relayUrl}. Capture not sent.`)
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
    if (response.status === 400 && /^Decryption failed/.test(data.error || '')) {
      // Relay key probably rotated: drop the cached key so the next try refetches.
      await clearRelayEncryptionKey()
    }
    throw new Error(data.error || data.detail || 'Relay request failed')
  }

  return data
}

export { normalizeRelayUrl }
