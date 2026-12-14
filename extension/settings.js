(function () {
  'use strict'

  const relayInput = document.getElementById('relay-url')
  const publicKeyInput = document.getElementById('public-key')
  const statusDot = document.getElementById('connection-status')
  const statusLabel = document.getElementById('connection-label')

  function setStatus (state, label) {
    statusDot.dataset.state = state
    statusLabel.textContent = label
  }

  async function ensureKeypairFromSettings () {
    // If no keypair exists, generate one directly from the settings page
    const stored = await chrome.storage.local.get(['clopPublicKeySpki', 'clopPrivateKeyPkcs8'])
    if (stored.clopPublicKeySpki && stored.clopPrivateKeyPkcs8) {
      return stored.clopPublicKeySpki
    }

    // Generate Ed25519 keypair
    const keyPair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])

    const publicKeyRaw = await crypto.subtle.exportKey('spki', keyPair.publicKey)
    const privateKeyRaw = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey)

    const pubB64 = btoa(String.fromCharCode(...new Uint8Array(publicKeyRaw)))
    const privB64 = btoa(String.fromCharCode(...new Uint8Array(privateKeyRaw)))

    await chrome.storage.local.set({
      clopPublicKeySpki: pubB64,
      clopPrivateKeyPkcs8: privB64
    })

    return pubB64
  }

  async function loadSettings () {
    const publicKey = await ensureKeypairFromSettings()
    const data = await chrome.runtime.sendMessage({ type: 'clop:get-settings' })
    relayInput.value = data.relayUrl || ''
    publicKeyInput.value = publicKey || data.publicKey || ''
    if (relayInput.value) {
      document.getElementById('check-connection').click()
    } else {
      setStatus('error', 'Relay URL missing')
    }
  }

  const LOCAL_RELAY_URL = 'http://127.0.0.1:3847'

  document.getElementById('preset-local').addEventListener('click', function () {
    relayInput.value = LOCAL_RELAY_URL
    setStatus('', 'Local relay selected: Save, then Check Connection')
  })

  document.getElementById('preset-remote').addEventListener('click', function () {
    if (!relayInput.value || relayInput.value === LOCAL_RELAY_URL) {
      relayInput.value = 'https://'
    }
    relayInput.focus()
    setStatus('', 'Enter your relay URL, then Save')
  })

  document.getElementById('save-settings').addEventListener('click', async function () {
    await chrome.runtime.sendMessage({
      type: 'clop:set-relay-url',
      relayUrl: relayInput.value
    })
    setStatus('', 'Saved')
  })

  document.getElementById('check-connection').addEventListener('click', async function () {
    setStatus('', 'Checking')
    const result = await chrome.runtime.sendMessage({ type: 'clop:check-connection' })
    if (result.ok) {
      setStatus('ok', 'Connected')
      return
    }
    setStatus('error', result.error || 'Disconnected')
  })

  document.getElementById('copy-public-key').addEventListener('click', async function () {
    await navigator.clipboard.writeText(publicKeyInput.value)
  })

  document.getElementById('regenerate-keypair').addEventListener('click', async function () {
    const confirmed = window.confirm('Regenerate the Clop keypair? Requests signed with the old public key will stop working.')
    if (!confirmed) {
      return
    }

    // Generate new keypair directly
    const keyPair = await crypto.subtle.generateKey('Ed25519', true, ['sign', 'verify'])
    const publicKeyRaw = await crypto.subtle.exportKey('spki', keyPair.publicKey)
    const privateKeyRaw = await crypto.subtle.exportKey('pkcs8', keyPair.privateKey)
    const pubB64 = btoa(String.fromCharCode(...new Uint8Array(publicKeyRaw)))
    const privB64 = btoa(String.fromCharCode(...new Uint8Array(privateKeyRaw)))

    await chrome.storage.local.set({
      clopPublicKeySpki: pubB64,
      clopPrivateKeyPkcs8: privB64
    })

    publicKeyInput.value = pubB64
    setStatus('', 'New keypair generated')
  })

  loadSettings()
}())
