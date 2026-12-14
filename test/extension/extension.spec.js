'use strict'

const fs = require('node:fs/promises')
const http = require('node:http')
const os = require('node:os')
const path = require('node:path')
const crypto = require('node:crypto')
const { test, expect, chromium } = require('@playwright/test')
const { MockRelay } = require('./helpers/mock-relay')

const extensionPath = path.resolve(__dirname, '../../extension')

// Requires Google Chrome (not Playwright Chromium) for MV3 extension support
// Set CHROME_PATH env var if Chrome is not at /usr/bin/google-chrome
// Skip with SKIP_EXTENSION_E2E=true if Chrome is not available
const skipTests = process.env.SKIP_EXTENSION_E2E === 'true'
const describeOrSkip = skipTests ? test.describe.skip : test.describe

describeOrSkip('Clop extension', () => {
  test('starts the service worker and exposes the settings message API', async () => {
    const app = await launchExtension()

    try {
      const serviceWorker = await app.getServiceWorker()
      const extensionId = app.getExtensionId()
      const settingsPage = await app.openSettingsPage()

      expect(extensionId).toMatch(/^[a-p]{32}$/)

      const state = await settingsPage.evaluate(async () => {
        return {
          manifest: chrome.runtime.getManifest(),
          settings: await chrome.runtime.sendMessage({ type: 'clop:get-settings' })
        }
      })

      expect(serviceWorker.url()).toContain(`/background.js`)
      expect(state.manifest.options_page).toBe('settings.html')
      expect(state.settings.relayUrl).toBe('')
      expect(state.settings.publicKey).toMatch(/^[A-Za-z0-9+/=]+$/)
    } finally {
      await app.close()
    }
  })

  test('opens the settings page and shows a generated public key', async () => {
    const app = await launchExtension()

    try {
      const settingsPage = await app.openSettingsPage()

      await expect(settingsPage.locator('#relay-url')).toBeVisible()

      const publicKey = await settingsPage.locator('#public-key').inputValue()
      expect(publicKey).not.toBe('')
      expect(publicKey).toMatch(/^[A-Za-z0-9+/=]+$/)
    } finally {
      await app.close()
    }
  })

  test('saves the relay URL and keeps it after reload', async () => {
    const app = await launchExtension()

    try {
      const settingsPage = await app.openSettingsPage()
      const relayUrl = 'http://127.0.0.1:45678'

      await settingsPage.locator('#relay-url').fill(relayUrl)
      await settingsPage.locator('#save-settings').click()
      await expect(settingsPage.locator('#connection-label')).toHaveText('Saved')

      await settingsPage.reload()
      await expect(settingsPage.locator('#relay-url')).toHaveValue(relayUrl)
    } finally {
      await app.close()
    }
  })

  test('shows a connection error when the relay URL is empty or invalid', async () => {
    const app = await launchExtension()

    try {
      const settingsPage = await app.openSettingsPage()

      await settingsPage.locator('#relay-url').fill('')
      await settingsPage.locator('#save-settings').click()
      await settingsPage.locator('#check-connection').click()
      await expect(settingsPage.locator('#connection-label')).toHaveText('Relay URL is not configured')

      await settingsPage.locator('#relay-url').fill('not-a-url')
      await settingsPage.locator('#save-settings').click()
      await settingsPage.locator('#check-connection').click()
      await expect(settingsPage.locator('#connection-label')).toHaveText('Relay URL must be a valid http(s) URL')
    } finally {
      await app.close()
    }
  })

  test('copies the public key to the clipboard', async () => {
    const app = await launchExtension()

    try {
      const settingsPage = await app.openSettingsPage()
      const publicKey = await settingsPage.locator('#public-key').inputValue()

      await settingsPage.locator('#copy-public-key').click()

      await expect.poll(async () => {
        return settingsPage.evaluate(async () => navigator.clipboard.readText())
      }).toBe(publicKey)
    } finally {
      await app.close()
    }
  })

  test('regenerates the keypair after confirmation', async () => {
    const app = await launchExtension()

    try {
      const settingsPage = await app.openSettingsPage()
      const originalKey = await settingsPage.locator('#public-key').inputValue()

      settingsPage.once('dialog', dialog => dialog.accept())
      await settingsPage.locator('#regenerate-keypair').click()

      await expect(settingsPage.locator('#connection-label')).toHaveText('New keypair generated')
      const nextKey = await settingsPage.locator('#public-key').inputValue()

      expect(nextKey).not.toBe('')
      expect(nextKey).not.toBe(originalKey)
    } finally {
      await app.close()
    }
  })

  test('shows a toast, auto-dismisses it, and supports the close button', async () => {
    const pageServer = await startPageServer()
    const app = await launchExtension()

    try {
      const page = await app.context.newPage()
      await page.goto(pageServer.url('/toast'))

      await page.bringToFront()
      const tab = await app.findTab(page)

      await app.serviceWorker.evaluate(async ({ tabId }) => {
        await chrome.tabs.sendMessage(tabId, {
          type: 'clop:show-toast',
          text: 'Toast message',
          duration: 150
        })
      }, { tabId: tab.id })

      await expect(page.locator('#clop-toast')).toContainText('Toast message')
      await expect(page.locator('#clop-toast')).toBeHidden({ timeout: 2000 })

      await app.serviceWorker.evaluate(async ({ tabId }) => {
        await chrome.tabs.sendMessage(tabId, {
          type: 'clop:show-toast',
          text: 'Dismiss me',
          duration: 5000
        })
      }, { tabId: tab.id })

      await expect(page.locator('#clop-toast')).toContainText('Dismiss me')
      await page.getByRole('button', { name: 'Dismiss notification' }).click()
      await expect(page.locator('#clop-toast')).toBeHidden({ timeout: 2000 })
    } finally {
      await app.close()
      await pageServer.stop()
    }
  })

  test('sends a signed capture to the configured relay and shows success feedback', async () => {
    const relay = new MockRelay()
    const pageServer = await startPageServer()
    const app = await launchExtension()

    try {
      const relayUrl = await relay.start()
      const settingsPage = await app.openSettingsPage()
      await settingsPage.locator('#relay-url').fill(relayUrl)
      await settingsPage.locator('#save-settings').click()
      await settingsPage.locator('#check-connection').click()
      await expect(settingsPage.locator('#connection-label')).toHaveText('Connected')

      const page = await app.context.newPage()
      await page.goto(pageServer.url('/capture'))
      await page.locator('#selection-target').selectText()
      await page.bringToFront()
      await page.keyboard.press('Control+Shift+1')

      await expect(page.locator('#clop-toast')).toContainText('Sent to Clop', { timeout: 10_000 })

      await expect.poll(() => relay.getRequests().length).toBe(1)
      const request = relay.getRequests()[0]

      expect(request.body).toMatchObject({
        mode: 'selected_text',
        text: 'Selected capture text for relay verification.',
        url: '',
        screenshot: '',
        pageTitle: 'Capture Fixture'
      })
      expect(request.headers['x-signature']).toMatch(/^[A-Za-z0-9+/=]+$/)
      expect(request.headers['x-public-key']).toMatch(/^[A-Za-z0-9+/=]+$/)
      expect(request.headers['x-timestamp']).toMatch(/^\d+$/)
      expect(request.headers['x-nonce']).toMatch(
        /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
      )

      const signedText = [
        request.headers['x-timestamp'],
        request.headers['x-nonce'],
        sha256Hex(stableStringify(request.body))
      ].join('.')
      const publicKey = crypto.createPublicKey({
        key: Buffer.from(request.headers['x-public-key'], 'base64'),
        format: 'der',
        type: 'spki'
      })
      const verified = crypto.verify(
        null,
        Buffer.from(signedText),
        publicKey,
        Buffer.from(request.headers['x-signature'], 'base64')
      )

      expect(verified).toBe(true)
    } finally {
      await app.close()
      await relay.stop()
      await pageServer.stop()
    }
  })

  test('returns settings over messages and regenerates the keypair on request', async () => {
    const app = await launchExtension()

    try {
      const settingsPage = await app.openSettingsPage()
      const initialSettings = await settingsPage.evaluate(async () => {
        return chrome.runtime.sendMessage({ type: 'clop:get-settings' })
      })
      const regenerated = await settingsPage.evaluate(async () => {
        return chrome.runtime.sendMessage({ type: 'clop:regenerate-keypair' })
      })
      const refreshedSettings = await settingsPage.evaluate(async () => {
        return chrome.runtime.sendMessage({ type: 'clop:get-settings' })
      })

      expect(initialSettings.publicKey).toMatch(/^[A-Za-z0-9+/=]+$/)
      expect(regenerated.ok).toBe(true)
      expect(regenerated.publicKey).toMatch(/^[A-Za-z0-9+/=]+$/)
      expect(regenerated.publicKey).not.toBe(initialSettings.publicKey)
      expect(refreshedSettings.publicKey).toBe(regenerated.publicKey)
    } finally {
      await app.close()
    }
  })
})

async function launchExtension () {
  const userDataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'clop-extension-'))
  let context

  try {
    context = await chromium.launchPersistentContext(userDataDir, {
      executablePath: process.env.CHROME_PATH || '/usr/bin/google-chrome',
      headless: false,
      ignoreDefaultArgs: [
        '--disable-extensions',
        '--disable-component-extensions-with-background-pages'
      ],
      args: [
        '--headless=new',
        '--no-sandbox',
        '--disable-gpu',
        `--disable-extensions-except=${extensionPath}`,
        `--load-extension=${extensionPath}`
      ]
    })
  } catch (error) {
    await fs.rm(userDataDir, { recursive: true, force: true })

    const message = error instanceof Error ? error.message : String(error)
    throw new Error(
      `Failed to launch Playwright Chromium for extension tests. ` +
      `This usually means the bundled Chromium binary is missing or could not start. ` +
      `Run "npx playwright install chromium" if needed. Original error: ${message}`
    )
  }

  let serviceWorker
  try {
    serviceWorker = await waitForServiceWorker(context, { timeout: 10_000 })
  } catch (error) {
    const pages = context.pages().map(page => page.url())
    const workers = context.serviceWorkers().map(worker => worker.url())

    await context.close()
    await fs.rm(userDataDir, { recursive: true, force: true })

    const message = error instanceof Error ? error.message : String(error)
    throw new Error(
      `Extension service worker did not appear within 10000ms. ` +
      `Loaded extension path: ${extensionPath}. ` +
      `Open pages: ${pages.length > 0 ? pages.join(', ') : '(none)'}. ` +
      `Observed service workers: ${workers.length > 0 ? workers.join(', ') : '(none)'}. ` +
      `Original error: ${message}`
    )
  }

  const extensionId = new URL(serviceWorker.url()).host

  return {
    context,
    serviceWorker,
    getExtensionId () {
      return extensionId
    },
    async getServiceWorker () {
      return waitForServiceWorker(context)
    },
    async openSettingsPage () {
      const existing = context.pages().find(page => page.url() === `chrome-extension://${extensionId}/settings.html`)
      if (existing) {
        await existing.waitForLoadState('domcontentloaded')
        return existing
      }

      const page = await context.newPage()
      try {
        await page.goto(`chrome-extension://${extensionId}/settings.html`)
      } catch (error) {
        await page.close()
        const pagePromise = context.waitForEvent('page')
        const triggerPage = await context.newPage()
        await triggerPage.goto('about:blank')
        await triggerPage.evaluate(async () => {
          await chrome.runtime.openOptionsPage()
        })
        await triggerPage.close()
        const fallbackPage = await pagePromise
        await fallbackPage.waitForLoadState('domcontentloaded')
        return fallbackPage
      }
      await page.waitForLoadState('domcontentloaded')
      return page
    },
    async findTab (page) {
      const result = await serviceWorker.evaluate(async () => {
        const tabs = await chrome.tabs.query({ active: true, lastFocusedWindow: true })
        const match = tabs[0]
        if (!match || !match.id) return null
        return {
          id: match.id,
          url: match.url,
          title: match.title,
          windowId: match.windowId
        }
      })

      if (!result) {
        throw new Error(`No tab found for ${page.url()}`)
      }
      return result
    },
    async close () {
      await context.close()
      await fs.rm(userDataDir, { recursive: true, force: true })
    }
  }
}

async function waitForServiceWorker (context, { timeout = 10_000 } = {}) {
  const existing = context.serviceWorkers()[0]
  if (existing) {
    return existing
  }
  return context.waitForEvent('serviceworker', { timeout })
}

async function startPageServer () {
  const server = http.createServer((req, res) => {
    if (req.url === '/capture') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Capture Fixture</title></head>
  <body>
    <p id="selection-target">Selected capture text for relay verification.</p>
  </body>
</html>`)
      return
    }

    if (req.url === '/toast') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
      res.end(`<!doctype html>
<html lang="en">
  <head><meta charset="utf-8"><title>Toast Fixture</title></head>
  <body>
    <p>Toast fixture</p>
  </body>
</html>`)
      return
    }

    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    res.end('Not found')
  })

  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })

  const port = server.address().port

  return {
    url (pathname) {
      return `http://127.0.0.1:${port}${pathname}`
    },
    async stop () {
      await new Promise((resolve, reject) => {
        server.close(error => {
          if (error) {
            reject(error)
            return
          }
          resolve()
        })
      })
    }
  }
}

function stableStringify (value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }

  if (Array.isArray(value)) {
    return '[' + value.map(stableStringify).join(',') + ']'
  }

  const keys = Object.keys(value).sort()
  return '{' + keys.map(key => JSON.stringify(key) + ':' + stableStringify(value[key])).join(',') + '}'
}

function sha256Hex (input) {
  return crypto.createHash('sha256').update(input).digest('hex')
}
