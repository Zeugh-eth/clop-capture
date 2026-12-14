'use strict'

const { describe, it } = require('node:test')
const assert = require('node:assert/strict')

const { invalidPayloads, validPayloads } = require('../fixtures/payloads/samples')

function loadValidation () {
  return require('../../relay/lib/validation.js')
}

function validatePayload (payload) {
  return loadValidation().validatePayload(payload)
}

describe('relay/lib/validation validatePayload', () => {
  it('accepts valid payloads for each capture mode', () => {
    for (const payload of Object.values(validPayloads)) {
      assert.deepEqual(validatePayload(payload), { valid: true, errors: [] })
    }
  })

  it('rejects payloads missing mode-specific required fields', () => {
    for (const payload of [
      invalidPayloads.missingRequiredText,
      invalidPayloads.missingRequiredScreenshot,
      invalidPayloads.missingRequiredUrl
    ]) {
      const result = validatePayload(payload)
      assert.equal(result.valid, false)
      assert.ok(Array.isArray(result.errors))
      assert.ok(result.errors.length > 0)
    }
  })

  it('rejects a text field larger than 100KB', () => {
    const result = validatePayload(invalidPayloads.oversizedText)
    assert.deepEqual(result, {
      valid: false,
      errors: ['text must be 102400 bytes or smaller']
    })
  })

  it('rejects a screenshot payload larger than 5MB', () => {
    const result = validatePayload(invalidPayloads.oversizedScreenshot)
    assert.deepEqual(result, {
      valid: false,
      errors: ['screenshot must be 5242880 bytes or smaller']
    })
  })

  it('rejects an unsupported capture mode', () => {
    const result = validatePayload(invalidPayloads.invalidMode)
    assert.deepEqual(result, {
      valid: false,
      errors: ['mode must be one of selected_text, screenshot, page_url, text_url, everything']
    })
  })

  it('enforces a pageTitle maximum length of 1000 characters', () => {
    const result = validatePayload(invalidPayloads.tooLongPageTitle)
    assert.deepEqual(result, {
      valid: false,
      errors: ['pageTitle must be 1000 characters or fewer']
    })
  })

  it('enforces a URL maximum length of 2048 characters', () => {
    const result = validatePayload(invalidPayloads.tooLongUrl)
    assert.deepEqual(result, {
      valid: false,
      errors: ['url must be 2048 characters or fewer']
    })
  })

  it('rejects non-string fields for text, screenshot, url, pageTitle, and conversationId', () => {
    const payload = {
      mode: 'everything',
      text: 123,
      screenshot: ['not-a-string'],
      url: { href: 'https://example.com' },
      pageTitle: false,
      conversationId: 99
    }

    const result = validatePayload(payload)
    assert.deepEqual(result, {
      valid: false,
      errors: [
        'text must be a string',
        'screenshot must be a string',
        'url must be a string',
        'pageTitle must be a string',
        'conversationId must be a string'
      ]
    })
  })
})
