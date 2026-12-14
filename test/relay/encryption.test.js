'use strict'

const { describe, it, before } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const path = require('node:path')
const fs = require('node:fs')

const { getRelayKeys, decryptPayload } = require('../../relay/encryption')

describe('relay/encryption', () => {
  let relayKeys

  before(() => {
    relayKeys = getRelayKeys()
  })

  it('generates and persists X25519 keys', () => {
    assert.ok(relayKeys.privateKey)
    assert.ok(relayKeys.publicKey)
    assert.ok(relayKeys.publicKeyRaw)
    assert.equal(Buffer.from(relayKeys.publicKeyRaw, 'base64').length, 32)
  })

  it('decrypts a properly encrypted payload', () => {
    const payload = { mode: 'selected_text', text: 'Hello, encrypted world!' }

    // Simulate extension-side encryption
    const ephemeral = crypto.generateKeyPairSync('x25519')
    const sharedSecret = crypto.diffieHellman({
      privateKey: ephemeral.privateKey,
      publicKey: relayKeys.publicKey
    })
    const aesKey = crypto.hkdfSync('sha256', sharedSecret, Buffer.alloc(32), Buffer.from('clop-capture-v1'), 32)
    const iv = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(aesKey), iv)
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(payload)), cipher.final()])
    const tag = cipher.getAuthTag()
    const ciphertext = Buffer.concat([encrypted, tag])

    const ephPubDer = ephemeral.publicKey.export({ type: 'spki', format: 'der' })
    const ephPubRaw = ephPubDer.subarray(ephPubDer.length - 32)

    const envelope = {
      ephemeralPublicKey: ephPubRaw.toString('base64'),
      iv: iv.toString('base64'),
      ciphertext: ciphertext.toString('base64')
    }

    const decrypted = decryptPayload(envelope, relayKeys.privateKey)
    assert.deepEqual(decrypted, payload)
  })

  it('fails on tampered ciphertext', () => {
    const ephemeral = crypto.generateKeyPairSync('x25519')
    const sharedSecret = crypto.diffieHellman({
      privateKey: ephemeral.privateKey,
      publicKey: relayKeys.publicKey
    })
    const aesKey = crypto.hkdfSync('sha256', sharedSecret, Buffer.alloc(32), Buffer.from('clop-capture-v1'), 32)
    const iv = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(aesKey), iv)
    const encrypted = Buffer.concat([cipher.update(JSON.stringify({ test: true })), cipher.final()])
    const tag = cipher.getAuthTag()
    const ciphertext = Buffer.concat([encrypted, tag])

    // Tamper with ciphertext
    const tamperedBuf = Buffer.from(ciphertext)
    tamperedBuf[0] ^= 0xff

    const ephPubDer = ephemeral.publicKey.export({ type: 'spki', format: 'der' })
    const ephPubRaw = ephPubDer.subarray(ephPubDer.length - 32)

    assert.throws(() => {
      decryptPayload({
        ephemeralPublicKey: ephPubRaw.toString('base64'),
        iv: iv.toString('base64'),
        ciphertext: tamperedBuf.toString('base64')
      }, relayKeys.privateKey)
    })
  })

  it('fails with wrong ephemeral key', () => {
    const ephemeral = crypto.generateKeyPairSync('x25519')
    const wrongEphemeral = crypto.generateKeyPairSync('x25519')

    // Encrypt with ephemeral, but send wrongEphemeral's public key
    const sharedSecret = crypto.diffieHellman({
      privateKey: ephemeral.privateKey,
      publicKey: relayKeys.publicKey
    })
    const aesKey = crypto.hkdfSync('sha256', sharedSecret, Buffer.alloc(32), Buffer.from('clop-capture-v1'), 32)
    const iv = crypto.randomBytes(12)
    const cipher = crypto.createCipheriv('aes-256-gcm', Buffer.from(aesKey), iv)
    const encrypted = Buffer.concat([cipher.update(JSON.stringify({ test: true })), cipher.final()])
    const tag = cipher.getAuthTag()
    const ciphertext = Buffer.concat([encrypted, tag])

    const wrongPubDer = wrongEphemeral.publicKey.export({ type: 'spki', format: 'der' })
    const wrongPubRaw = wrongPubDer.subarray(wrongPubDer.length - 32)

    assert.throws(() => {
      decryptPayload({
        ephemeralPublicKey: wrongPubRaw.toString('base64'),
        iv: iv.toString('base64'),
        ciphertext: ciphertext.toString('base64')
      }, relayKeys.privateKey)
    })
  })
})
