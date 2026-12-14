'use strict'

const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const { loadConfig } = require('../../relay/config')
const { buildApp } = require('../../relay/server')

/**
 * Start a relay in-process on a random loopback port, with config, keys,
 * captures and inbox in a throwaway directory.
 *
 * @param {object} userConfig - contents of the user config file
 * @returns {Promise<{ app, baseUrl, tmpDir, configPath, inboxDir, config, close }>}
 */
async function startRelay (userConfig = {}, { env: extraEnv = {} } = {}) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'clop-test-'))
  const configPath = path.join(tmpDir, 'config.json')
  const inboxDir = path.join(tmpDir, 'inbox')
  fs.writeFileSync(configPath, JSON.stringify({ port: 3847, host: '127.0.0.1', ...userConfig }, null, 2))

  const env = { CLOP_DATA_DIR: tmpDir, CLOP_INBOX_DIR: inboxDir, ...extraEnv }
  const config = loadConfig({ env, configPath })
  const app = await buildApp({ config, env, logger: false })
  await app.listen({ host: '127.0.0.1', port: 0 })
  const { port } = app.server.address()

  return {
    app,
    config,
    baseUrl: `http://127.0.0.1:${port}`,
    tmpDir,
    configPath,
    inboxDir,
    async close () {
      await app.close()
      fs.rmSync(tmpDir, { recursive: true, force: true })
    }
  }
}

/** Minimal in-memory stand-in for chrome.storage.local, enough for extension/lib. */
function installChromeStub () {
  const store = {}
  globalThis.chrome = {
    storage: {
      local: {
        async get (keys) {
          const list = Array.isArray(keys) ? keys : [keys]
          const out = {}
          for (const k of list) if (k in store) out[k] = store[k]
          return out
        },
        async set (obj) { Object.assign(store, obj) },
        async remove (keys) {
          for (const k of Array.isArray(keys) ? keys : [keys]) delete store[k]
        }
      }
    }
  }
  return store
}

module.exports = { startRelay, installChromeStub }
