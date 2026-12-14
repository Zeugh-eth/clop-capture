'use strict'

// End-to-end: the real extension code (extension/lib/api.js, crypto.js,
// encryption.js) sends captures to a real relay over HTTP.
//
// Regression for roadmap item 1: the extension signs the encrypted envelope,
// so the relay must verify the envelope (not the decrypted body). Before the
// fix every encrypted capture came back 401 "Invalid signature".

const { describe, it, before, after, beforeEach } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { pathToFileURL } = require('node:url')

const { startRelay, installChromeStub } = require('../helpers/relay-harness')
const { stableStringify, sha256Hex } = require('../../relay/lib/shared')
const { publicKeySpkiBase64, signTextBase64 } = require('../fixtures/keys/test-keypair')
const { validPayloads, smallScreenshot } = require('../fixtures/payloads/samples')
const { Inbox } = require('../../relay/lib/inbox')

const extDir = path.join(__dirname, '../../extension/lib')
const importExt = (name) => import(pathToFileURL(path.join(extDir, name)).href)

function signedHeaders (body) {
  const timestamp = String(Date.now())
  const nonce = `nonce-${Math.random().toString(16).slice(2)}`
  const signedText = `${timestamp}.${nonce}.${sha256Hex(stableStringify(body))}`
  return {
    'content-type': 'application/json',
    'x-signature': signTextBase64(signedText),
    'x-public-key': publicKeySpkiBase64,
    'x-timestamp': timestamp,
    'x-nonce': nonce
  }
}

async function encryptForRelay (baseUrl, body) {
  const { importRelayPublicKey, encryptPayload } = await importExt('encryption.js')
  const { publicKey } = await (await fetch(`${baseUrl}/api/public-key`)).json()
  const encrypted = await encryptPayload(body, await importRelayPublicKey(publicKey))
  return { encrypted: true, ...encrypted }
}

/** Register the extension's freshly generated key by editing the config file (hot reload). */
async function pairExtension (relay) {
  const { getPublicKey } = await importExt('crypto.js')
  const key = await getPublicKey()
  const cfg = JSON.parse(fs.readFileSync(relay.configPath, 'utf8'))
  cfg.allowedPublicKeys = [key]
  fs.writeFileSync(relay.configPath, JSON.stringify(cfg))
  return key
}

for (const mode of ['remote', 'local']) {
  describe(`encrypted capture end to end (${mode} mode)`, { concurrency: false }, () => {
    let relay
    let store

    before(async () => {
      relay = await startRelay({ mode, allowedPublicKeys: [], destinations: [{ type: 'inbox' }] })
    })
    after(async () => { await relay.close() })
    beforeEach(async () => {
      store = installChromeStub()
      store.clopRelayUrl = relay.baseUrl
    })

    it('extension sendChat encrypts, signs the envelope, and the relay accepts it', async () => {
      await pairExtension(relay)
      const { sendChat } = await importExt('api.js')

      const data = await sendChat({
        mode: 'everything',
        text: 'secret page text',
        url: 'https://example.com/a',
        pageTitle: 'A page',
        screenshot: smallScreenshot,
        prompt: 'summarize this'
      })

      assert.equal(data.ok, true)
      assert.equal(data.destinations[0].name, 'inbox')
      assert.equal(data.destinations[0].ok, true)

      const [rec] = new Inbox(relay.inboxDir).list()
      assert.equal(rec.text, 'secret page text')
      assert.equal(rec.prompt, 'summarize this')
      assert.ok(rec.screenshotFile)
    })

    it('the encrypted request on the wire really is encrypted', async () => {
      await pairExtension(relay)
      const { sendChat } = await importExt('api.js')
      const realFetch = globalThis.fetch
      let sent
      globalThis.fetch = async (url, init) => {
        if (String(url).endsWith('/api/chat')) sent = JSON.parse(init.body)
        return realFetch(url, init)
      }
      try {
        await sendChat({ mode: 'selected_text', text: 'do-not-leak-me' })
      } finally {
        globalThis.fetch = realFetch
      }
      assert.equal(sent.encrypted, true)
      assert.ok(!JSON.stringify(sent).includes('do-not-leak-me'))
    })

    it('rejects an envelope whose ciphertext was changed after signing', async () => {
      const envelope = await encryptForRelay(relay.baseUrl, validPayloads.selected_text)
      const headers = signedHeaders(envelope)
      const tampered = { ...envelope, iv: Buffer.alloc(12, 7).toString('base64') }
      fs.writeFileSync(relay.configPath, JSON.stringify({ ...JSON.parse(fs.readFileSync(relay.configPath, 'utf8')), allowedPublicKeys: [publicKeySpkiBase64] }))

      const res = await fetch(`${relay.baseUrl}/api/chat`, { method: 'POST', headers, body: JSON.stringify(tampered) })
      assert.equal(res.status, 401)
      assert.equal((await res.json()).error, 'Invalid signature')
    })

    it('rejects a signature computed over the decrypted body (the old, broken contract)', async () => {
      fs.writeFileSync(relay.configPath, JSON.stringify({ ...JSON.parse(fs.readFileSync(relay.configPath, 'utf8')), allowedPublicKeys: [publicKeySpkiBase64] }))
      const envelope = await encryptForRelay(relay.baseUrl, validPayloads.selected_text)
      const headers = signedHeaders(validPayloads.selected_text)
      const res = await fetch(`${relay.baseUrl}/api/chat`, { method: 'POST', headers, body: JSON.stringify(envelope) })
      assert.equal(res.status, 401)
      assert.equal((await res.json()).error, 'Invalid signature')
    })

    it('accepts an envelope signed by an allowlisted key (signature over the envelope)', async () => {
      const envelope = await encryptForRelay(relay.baseUrl, validPayloads.text_url)
      const res = await fetch(`${relay.baseUrl}/api/chat`, { method: 'POST', headers: signedHeaders(envelope), body: JSON.stringify(envelope) })
      assert.equal(res.status, 200)
    })
  })
}

describe('plaintext policy', () => {
  it('remote mode refuses a correctly signed plaintext capture', async () => {
    const relay = await startRelay({ mode: 'remote', allowedPublicKeys: [publicKeySpkiBase64], destinations: [{ type: 'inbox' }] })
    try {
      const body = validPayloads.selected_text
      const res = await fetch(`${relay.baseUrl}/api/chat`, { method: 'POST', headers: signedHeaders(body), body: JSON.stringify(body) })
      assert.equal(res.status, 400)
      assert.match((await res.json()).error, /Encryption required/)
    } finally {
      await relay.close()
    }
  })

  it('local mode accepts a signed plaintext capture but still checks the signature', async () => {
    const relay = await startRelay({ mode: 'local', allowedPublicKeys: [publicKeySpkiBase64], destinations: [{ type: 'inbox' }] })
    try {
      const body = validPayloads.selected_text
      const ok = await fetch(`${relay.baseUrl}/api/chat`, { method: 'POST', headers: signedHeaders(body), body: JSON.stringify(body) })
      assert.equal(ok.status, 200)

      const bad = await fetch(`${relay.baseUrl}/api/chat`, {
        method: 'POST',
        headers: { ...signedHeaders(body), 'x-signature': Buffer.alloc(64, 1).toString('base64') },
        body: JSON.stringify(body)
      })
      assert.equal(bad.status, 401)
    } finally {
      await relay.close()
    }
  })

  it('extension refuses to send plaintext to a non-loopback relay with no encryption key', async () => {
    const store = installChromeStub()
    store.clopRelayUrl = 'https://your-vps.example.com'
    const { sendChat } = await importExt('api.js')
    const realFetch = globalThis.fetch
    const calls = []
    globalThis.fetch = async (url) => {
      calls.push(String(url))
      return new Response('not found', { status: 404 })
    }
    try {
      await assert.rejects(sendChat({ mode: 'selected_text', text: 'x' }), /Capture not sent/)
    } finally {
      globalThis.fetch = realFetch
    }
    assert.ok(!calls.some(u => u.endsWith('/api/chat')), 'no capture request may be sent')
  })

  it('extension refuses to send when encryption itself fails (no silent fallback)', async () => {
    const store = installChromeStub()
    store.clopRelayUrl = 'http://127.0.0.1:1'
    store.clopRelayEncryptionKey = Buffer.from('not-a-key').toString('base64') // not a valid X25519 key
    store.clopRelayEncryptionKeyUrl = 'http://127.0.0.1:1'
    const { sendChat } = await importExt('api.js')
    await assert.rejects(sendChat({ mode: 'selected_text', text: 'x' }), /Can't encrypt for this relay/)
    assert.equal(store.clopRelayEncryptionKey, undefined, 'bad cached key is dropped')
  })
})
