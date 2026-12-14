'use strict'

const VALID_MODES = ['selected_text', 'screenshot', 'page_url', 'text_url', 'everything']

const REQUIRED_FIELDS_BY_MODE = {
  selected_text: ['text'],
  screenshot: ['screenshot'],
  page_url: ['url'],
  text_url: ['text', 'url'],
  everything: ['text', 'screenshot', 'url']
}

const STRING_FIELDS = ['text', 'screenshot', 'url', 'pageTitle', 'conversationId']

function validatePayload (payload) {
  const errors = []
  const candidate = payload && typeof payload === 'object' ? payload : {}

  for (const field of STRING_FIELDS) {
    if (field in candidate && typeof candidate[field] !== 'string') {
      errors.push(`${field} must be a string`)
    }
  }

  if (!VALID_MODES.includes(candidate.mode)) {
    errors.push('mode must be one of selected_text, screenshot, page_url, text_url, everything')
  } else {
    for (const field of REQUIRED_FIELDS_BY_MODE[candidate.mode]) {
      if (!(field in candidate) || candidate[field] === '') {
        errors.push(`${field} is required`)
      }
    }
  }

  if (typeof candidate.text === 'string' && Buffer.byteLength(candidate.text, 'utf8') > 102400) {
    errors.push('text must be 102400 bytes or smaller')
  }

  if (typeof candidate.screenshot === 'string' && Buffer.byteLength(candidate.screenshot, 'utf8') > 5242880) {
    errors.push('screenshot must be 5242880 bytes or smaller')
  }

  if (typeof candidate.pageTitle === 'string' && candidate.pageTitle.length > 1000) {
    errors.push('pageTitle must be 1000 characters or fewer')
  }

  if (typeof candidate.url === 'string' && candidate.url.length > 2048) {
    errors.push('url must be 2048 characters or fewer')
  }

  return {
    valid: errors.length === 0,
    errors
  }
}

module.exports = { validatePayload }
