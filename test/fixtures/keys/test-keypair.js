'use strict'

const { generateKeyPairSync, createPrivateKey, createPublicKey, sign } = require('node:crypto')

// TEST-ONLY KEY. This fixed seed is a public, deterministic test vector used by the
// unit and e2e tests. It is not, and must never be, used as a real relay or extension key.
const seed = Buffer.from('00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff', 'hex')

const { privateKey, publicKey } = generateKeyPairSync('ed25519', { seed })

const privateKeyPkcs8Base64 = privateKey.export({
  type: 'pkcs8',
  format: 'der'
}).toString('base64')

const publicKeySpkiBase64 = publicKey.export({
  type: 'spki',
  format: 'der'
}).toString('base64')

function getPrivateKeyObject () {
  return createPrivateKey({
    key: Buffer.from(privateKeyPkcs8Base64, 'base64'),
    type: 'pkcs8',
    format: 'der'
  })
}

function getPublicKeyObject () {
  return createPublicKey({
    key: Buffer.from(publicKeySpkiBase64, 'base64'),
    type: 'spki',
    format: 'der'
  })
}

function signTextBase64 (text) {
  return sign(null, Buffer.from(text, 'utf8'), getPrivateKeyObject()).toString('base64')
}

module.exports = {
  seed: seed.toString('hex'),
  privateKeyPkcs8Base64,
  publicKeySpkiBase64,
  getPrivateKeyObject,
  getPublicKeyObject,
  signTextBase64
}
