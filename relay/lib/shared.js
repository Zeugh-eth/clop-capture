'use strict'

const { createHash } = require('node:crypto')

function stableStringify (value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return '[' + value.map(stableStringify).join(',') + ']'
  const keys = Object.keys(value).sort()
  const parts = []
  for (const k of keys) {
    if (value[k] === undefined) continue
    parts.push(JSON.stringify(k) + ':' + stableStringify(value[k]))
  }
  return '{' + parts.join(',') + '}'
}

function sha256Hex (input) {
  return createHash('sha256').update(input).digest('hex')
}

module.exports = { stableStringify, sha256Hex }
