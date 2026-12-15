'use strict'

const crypto = require('node:crypto')

const DATA_URI_RE = /^data:(image\/[\w.+-]+);base64,/

/**
 * Turn a validated /api/chat body into the normalized capture object that
 * destination adapters receive.
 */
function normalizeCapture (body, { now = Date.now() } = {}) {
  let screenshot = null
  if (typeof body.screenshot === 'string' && body.screenshot !== '') {
    const match = body.screenshot.match(DATA_URI_RE)
    screenshot = {
      mime: match ? match[1] : 'image/jpeg',
      base64: body.screenshot.replace(DATA_URI_RE, '')
    }
  }

  return {
    id: crypto.randomUUID(),
    createdAt: new Date(now).toISOString(),
    mode: body.mode,
    text: body.text || '',
    url: body.url || '',
    pageTitle: body.pageTitle || '',
    prompt: body.prompt || '',
    conversationId: body.conversationId || '',
    screenshot
  }
}

/**
 * Plain-text rendering for destinations that only take text.
 * `screenshotRef` is a URL or path the agent can use to fetch the image.
 */
function formatAsText (capture, { screenshotRef } = {}) {
  let content = '[capture:browser-extension]'
  if (capture.url) content += `\nURL: ${capture.url}`
  if (capture.pageTitle) content += `\nPage: ${capture.pageTitle}`
  if (capture.prompt) content += `\nMessage: ${capture.prompt}`
  if (capture.text) content += `\nText: ${capture.text}`
  if (screenshotRef) content += `\nScreenshot: ${screenshotRef}`
  content += `\nMode: ${capture.mode}`
  return content
}

module.exports = { normalizeCapture, formatAsText }
