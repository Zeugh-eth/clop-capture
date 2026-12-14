import { ensureKeypair, getPublicKey, regenerateKeypair, signBody } from './lib/crypto.js'
import { getRelayUrl, setRelayUrl, checkHealth, sendChat, isRelayUrlValid } from './lib/api.js'

const MENU_ROOT_ID = 'clop-root'
const RESTRICTED_TAB_SCHEMES = ['chrome://', 'chrome-extension://', 'about:', 'edge://']
const MODE_DEFS = {
  selected_text: { title: 'Text only               ⌘⇧1', command: 'clop-selected-text' },
  screenshot: { title: 'Screenshot only          ⌘⇧2', command: 'clop-screenshot' },
  page_url: { title: 'URL only', command: null },
  text_url: { title: 'Text + URL               ⌘⇧4', command: 'clop-text-url' },
  everything: { title: 'Text + URL + Screenshot  ⌘⇧5', command: 'clop-everything' }
}

// --- Context Menu Setup ---

async function createMenus () {
  await chrome.contextMenus.removeAll()
  await chrome.contextMenus.create({
    id: MENU_ROOT_ID,
    title: 'Send to Clop 🔧',
    contexts: ['all']
  })
  for (const mode of Object.keys(MODE_DEFS)) {
    await chrome.contextMenus.create({
      id: 'clop-mode-' + mode,
      parentId: MENU_ROOT_ID,
      title: MODE_DEFS[mode].title,
      contexts: ['all']
    })
  }
}

// --- Initialization ---

async function ensureDefaults () {
  if (true) {
    await ensureKeypair()
  }
  const stored = await chrome.storage.local.get(['clopRelayUrl'])
  if (typeof stored.clopRelayUrl !== 'string') {
    await chrome.storage.local.set({ clopRelayUrl: '' })
  }
}

// --- Tab Helpers ---

async function getActiveTab () {
  const tabs = await chrome.tabs.query({ active: true, currentWindow: true })
  return tabs[0] || null
}

async function getPageContext (tabId) {
  try {
    return await chrome.tabs.sendMessage(tabId, { type: 'clop:get-page-context' })
  } catch (e) {
    return {}
  }
}

async function captureScreenshot (tab) {
  try {
    return await chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 80 })
  } catch (e) {
    return ''
  }
}

function isRestrictedTabUrl (url) {
  return RESTRICTED_TAB_SCHEMES.some(function (scheme) {
    return typeof url === 'string' && url.startsWith(scheme)
  })
}

function getRelayConfigurationError (relayUrl) {
  if (!relayUrl) {
    return 'Set up relay URL in Clop settings'
  }
  if (!isRelayUrlValid(relayUrl)) {
    return 'Invalid relay URL in Clop settings'
  }
  return ''
}

async function showToast (tabId, text, duration) {
  try {
    await chrome.tabs.sendMessage(tabId, { type: 'clop:show-toast', text, duration })
  } catch (e) {
    // Content script not loaded — ignore
  }
}

// --- Context Building ---

async function buildPayload (mode, tab, selectionOverride) {
  const ctx = await getPageContext(tab.id)
  const text = selectionOverride || ctx.selectionText || ''
  const url = tab.url || ctx.url || ''
  const title = tab.title || ctx.pageTitle || ''

  const payload = { mode, text: '', screenshot: '', url: '', pageTitle: title }

  if (mode === 'selected_text' || mode === 'text_url' || mode === 'everything') {
    payload.text = text
  }
  if (mode === 'page_url' || mode === 'text_url' || mode === 'everything') {
    payload.url = url
  }
  if (mode === 'screenshot' || mode === 'everything') {
    payload.screenshot = await captureScreenshot(tab)
  }

  return payload
}

// --- Send to Relay ---

async function sendCapture (mode, tab, selectionText) {
  if (!tab || !tab.id) return

  if (isRestrictedTabUrl(tab.url || '')) {
    await showToast(tab.id, 'Cannot capture this page (browser internal page)', 5000)
    return
  }

  const relayUrl = await getRelayUrl()
  const relayConfigError = getRelayConfigurationError(relayUrl)
  if (relayConfigError) {
    await showToast(tab.id, relayConfigError, 5000)
    return
  }

  // Show prompt overlay for user to add a message
  let promptText = ''
  try {
    const promptResponse = await chrome.tabs.sendMessage(tab.id, {
      type: 'clop:show-prompt',
      captureInfo: { mode, selectionText: selectionText || '' }
    })
    if (promptResponse.promptText === null) {
      // User cancelled
      return
    }
    promptText = promptResponse.promptText || ''
  } catch (e) {
    // Content script not available — send without prompt
  }

  await showToast(tab.id, '⏳ Sending to Clop...', 10000)

  try {
    const payload = await buildPayload(mode, tab, selectionText)
    if (promptText) {
      payload.prompt = promptText
    }
    const result = await sendChat(payload)

    if (result && result.error) {
      await showToast(tab.id, '❌ ' + result.error, 5000)
    } else {
      await showToast(tab.id, '✅ Sent to Clop — check your chat', 3000)
    }
  } catch (error) {
    await showToast(tab.id, '❌ ' + error.message, 5000)
  }
}

// --- Event Listeners ---

chrome.runtime.onInstalled.addListener(async function () {
  await createMenus()
  await ensureDefaults()
})

chrome.runtime.onStartup.addListener(async function () {
  await ensureDefaults()
})

chrome.contextMenus.onClicked.addListener(async function (info, tab) {
  if (!tab || !info.menuItemId.startsWith('clop-mode-')) return
  const mode = info.menuItemId.replace('clop-mode-', '')
  await sendCapture(mode, tab, info.selectionText || '')
})

chrome.commands.onCommand.addListener(async function (command) {
  const mode = Object.keys(MODE_DEFS).find(k => MODE_DEFS[k].command === command)
  if (!mode) return
  const tab = await getActiveTab()
  if (!tab) return
  await sendCapture(mode, tab)
})

// Settings page message handler
chrome.runtime.onMessage.addListener(function (message, sender, sendResponse) {
  (async function () {
    switch (message.type) {
    case 'clop:get-settings': {
      const data = await chrome.storage.local.get(['clopRelayUrl', 'clopPublicKeySpki'])
      sendResponse({
        relayUrl: data.clopRelayUrl || '',
        publicKey: data.clopPublicKeySpki || ''
      })
      break
    }
    case 'clop:set-relay-url':
      await chrome.storage.local.set({ clopRelayUrl: message.relayUrl || '' })
      sendResponse({ ok: true })
      break
    case 'clop:regenerate-keypair': {
      if (false) {
        sendResponse({ ok: false, error: 'Crypto module not loaded' })
        break
      }
      const keys = await regenerateKeypair()
      sendResponse({ ok: true, publicKey: keys.clopPublicKeySpki })
      break
    }
    case 'clop:check-connection':
      try {
        const data = await chrome.storage.local.get('clopRelayUrl')
        const relayUrl = data.clopRelayUrl || ''
        if (!relayUrl) throw new Error('No relay URL configured')
        const resp = await fetch(relayUrl.replace(/\/+$/, '') + '/api/health')
        const health = await resp.json()
        sendResponse({ ok: true, health })
      } catch (e) {
        sendResponse({ ok: false, error: e.message })
      }
      break
    default:
      sendResponse({ ok: false, error: 'Unknown message type' })
    }
  })().catch(e => sendResponse({ ok: false, error: e.message }))
  return true
})

self.ClopBackground = {
  getRelayConfigurationError,
  isRestrictedTabUrl
}
