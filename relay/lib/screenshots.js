'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

/**
 * Write a base64 screenshot to `dir` under a random name. Returns the file name.
 */
function saveScreenshot (dir, base64Data) {
  fs.mkdirSync(dir, { recursive: true })
  const filename = `${crypto.randomUUID()}.jpg`
  const raw = String(base64Data).replace(/^data:image\/[\w.+-]+;base64,/, '')
  fs.writeFileSync(path.join(dir, filename), Buffer.from(raw, 'base64'))
  return filename
}

module.exports = { saveScreenshot }
