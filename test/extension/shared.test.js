'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')
const { pathToFileURL } = require('node:url')
const path = require('node:path')

const relayShared = require('../../relay/lib/shared')

const extSharedPath = pathToFileURL(path.join(__dirname, '../../extension/lib/shared.js')).href

describe('extension/lib/shared', () => {
  it('stableStringify matches the relay implementation for all test vectors', async () => {
    const extShared = await import(extSharedPath)

    const vectors = [
      42,
      'hello',
      null,
      true,
      [3, 1, 2],
      { b: 2, a: 1 },
      { z: { y: 1, x: 2 }, a: [3, 1] },
      { mode: 'text_url', text: 'hi', url: 'https://example.com', pageTitle: 'Test' }
    ]

    for (const v of vectors) {
      assert.equal(
        extShared.stableStringify(v),
        relayShared.stableStringify(v),
        `mismatch for ${JSON.stringify(v)}`
      )
    }
  })

  it('sha256Hex matches the relay implementation for all test vectors', async () => {
    const extShared = await import(extSharedPath)

    const inputs = ['', 'hello', '{"a":1,"b":2}', 'a'.repeat(10000)]

    for (const input of inputs) {
      const ext = await extShared.sha256Hex(input)
      const relay = relayShared.sha256Hex(input)
      assert.equal(ext, relay, `hash mismatch for "${input.slice(0, 20)}"`)
    }
  })

  it('stableStringify skips undefined values', async () => {
    const extShared = await import(extSharedPath)
    const result = extShared.stableStringify({ a: 1, b: undefined, c: 'x' })
    assert.equal(result, '{"a":1,"c":"x"}')
  })
})
