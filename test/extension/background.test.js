'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const path = require('node:path')

// We can't easily VM-load the background.js anymore since it's an ES module
// that imports from other modules and uses chrome.* APIs.
// Instead, test the exported logic indirectly through the library modules.

const extCryptoPath = pathToFileURL(path.join(__dirname, '../../extension/lib/crypto.js')).href
const extApiPath = pathToFileURL(path.join(__dirname, '../../extension/lib/api.js')).href

describe('extension/background helpers (via lib modules)', () => {
  it('isRelayUrlValid accepts valid http/https URLs', async () => {
    const { isRelayUrlValid } = await import(extApiPath)
    assert.equal(isRelayUrlValid('http://localhost:3847'), true)
    assert.equal(isRelayUrlValid('https://relay.example.com'), true)
    assert.equal(isRelayUrlValid('http://192.168.1.1:3847'), true)
  })

  it('isRelayUrlValid rejects invalid URLs', async () => {
    const { isRelayUrlValid } = await import(extApiPath)
    assert.equal(isRelayUrlValid(''), false)
    assert.equal(isRelayUrlValid('not-a-url'), false)
    assert.equal(isRelayUrlValid('ftp://example.com'), false)
    assert.equal(isRelayUrlValid('ws://example.com'), false)
  })

  it('normalizeRelayUrl strips trailing slashes', async () => {
    const { normalizeRelayUrl } = await import(extApiPath)
    assert.equal(normalizeRelayUrl('http://localhost:3847/'), 'http://localhost:3847')
    assert.equal(normalizeRelayUrl('https://relay.example.com///'), 'https://relay.example.com')
  })

  it('normalizeRelayUrl throws on empty or invalid URLs', async () => {
    const { normalizeRelayUrl } = await import(extApiPath)
    assert.throws(() => normalizeRelayUrl(''), /not configured/)
    assert.throws(() => normalizeRelayUrl('ftp://bad'), /http or https/)
  })
})
