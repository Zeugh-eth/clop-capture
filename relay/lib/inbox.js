'use strict'

const fs = require('node:fs')
const path = require('node:path')

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

const EXT_BY_MIME = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
}

function writeAtomic (filePath, data) {
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`
  fs.writeFileSync(tmp, data, { mode: 0o600 })
  fs.renameSync(tmp, filePath)
}

/**
 * File-based capture inbox. One JSON file per capture, plus the screenshot
 * as a separate image file. Shared by the relay (writer) and the clop-inbox
 * MCP server (reader).
 *
 *   <dir>/<id>.json   { id, createdAt, status, mode, text, url, ..., screenshotFile }
 *   <dir>/<id>.jpg
 */
class Inbox {
  constructor (dir) {
    this.dir = dir
  }

  ensureDir () {
    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 })
  }

  _jsonPath (id) {
    if (!ID_RE.test(String(id))) throw new Error(`Invalid capture id: ${id}`)
    return path.join(this.dir, `${id}.json`)
  }

  add (capture) {
    this.ensureDir()
    const record = { ...capture, status: 'new', screenshot: undefined }
    delete record.screenshot
    if (capture.screenshot && capture.screenshot.base64) {
      const ext = EXT_BY_MIME[capture.screenshot.mime] || 'jpg'
      const screenshotFile = `${capture.id}.${ext}`
      writeAtomic(path.join(this.dir, screenshotFile), Buffer.from(capture.screenshot.base64, 'base64'))
      record.screenshotFile = screenshotFile
      record.screenshotMime = capture.screenshot.mime
    }
    writeAtomic(this._jsonPath(capture.id), JSON.stringify(record, null, 2))
    return record
  }

  get (id) {
    const p = this._jsonPath(id)
    if (!fs.existsSync(p)) return null
    return JSON.parse(fs.readFileSync(p, 'utf8'))
  }

  screenshotPath (record) {
    if (!record || !record.screenshotFile) return null
    return path.join(this.dir, path.basename(record.screenshotFile))
  }

  readScreenshot (record) {
    const p = this.screenshotPath(record)
    if (!p || !fs.existsSync(p)) return null
    return fs.readFileSync(p).toString('base64')
  }

  /**
   * @param {object} [opts]
   * @param {'new'|'done'|'all'} [opts.status='new']
   * @param {number} [opts.limit=20]
   * @returns {object[]} newest first
   */
  list ({ status = 'new', limit = 20 } = {}) {
    if (!fs.existsSync(this.dir)) return []
    const records = []
    for (const name of fs.readdirSync(this.dir)) {
      if (!name.endsWith('.json')) continue
      try {
        const rec = JSON.parse(fs.readFileSync(path.join(this.dir, name), 'utf8'))
        if (status === 'all' || rec.status === status) records.push(rec)
      } catch {}
    }
    records.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    return records.slice(0, limit)
  }

  markDone (id) {
    const rec = this.get(id)
    if (!rec) return null
    rec.status = 'done'
    rec.doneAt = new Date().toISOString()
    writeAtomic(this._jsonPath(id), JSON.stringify(rec, null, 2))
    return rec
  }
}

module.exports = { Inbox }
