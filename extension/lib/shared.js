'use strict'

export function stableStringify (value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }

  if (Array.isArray(value)) {
    return '[' + value.map(stableStringify).join(',') + ']'
  }

  const keys = Object.keys(value).sort()
  const parts = []
  for (const key of keys) {
    if (value[key] === undefined) continue
    parts.push(JSON.stringify(key) + ':' + stableStringify(value[key]))
  }
  return '{' + parts.join(',') + '}'
}

export async function sha256Hex (input) {
  const bytes = new TextEncoder().encode(input)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), function (byte) {
    return byte.toString(16).padStart(2, '0')
  }).join('')
}
