'use strict'

const smallScreenshot = 'data:image/jpeg;base64,' + Buffer.from('fixture-image').toString('base64')

const validPayloads = {
  selected_text: {
    mode: 'selected_text',
    text: 'Selected line from the page',
    conversationId: 'conv-selected-text'
  },
  screenshot: {
    mode: 'screenshot',
    screenshot: smallScreenshot,
    conversationId: 'conv-screenshot'
  },
  page_url: {
    mode: 'page_url',
    url: 'https://example.com/articles/testing',
    pageTitle: 'Testing Article',
    conversationId: 'conv-page-url'
  },
  text_url: {
    mode: 'text_url',
    text: 'Quoted paragraph from the article',
    url: 'https://example.com/articles/testing',
    pageTitle: 'Testing Article',
    conversationId: 'conv-text-url'
  },
  everything: {
    mode: 'everything',
    text: 'Everything capture text',
    screenshot: smallScreenshot,
    url: 'https://example.com/articles/testing',
    pageTitle: 'Testing Article',
    conversationId: 'conv-everything'
  }
}

const invalidPayloads = {
  missingRequiredText: {
    mode: 'selected_text',
    conversationId: 'invalid-missing-text'
  },
  missingRequiredScreenshot: {
    mode: 'screenshot',
    conversationId: 'invalid-missing-screenshot'
  },
  missingRequiredUrl: {
    mode: 'page_url',
    pageTitle: 'Title only',
    conversationId: 'invalid-missing-url'
  },
  invalidMode: {
    mode: 'unknown_mode',
    text: 'Unsupported mode',
    conversationId: 'invalid-mode'
  },
  nonStringText: {
    mode: 'selected_text',
    text: 42,
    conversationId: 'invalid-non-string-text'
  },
  oversizedText: {
    mode: 'selected_text',
    text: 'x'.repeat(100 * 1024 + 1),
    conversationId: 'invalid-oversized-text'
  },
  oversizedScreenshot: {
    mode: 'screenshot',
    screenshot: 'data:image/jpeg;base64,' + 'A'.repeat(5 * 1024 * 1024 + 1),
    conversationId: 'invalid-oversized-screenshot'
  },
  tooLongPageTitle: {
    mode: 'page_url',
    url: 'https://example.com/articles/testing',
    pageTitle: 't'.repeat(1001),
    conversationId: 'invalid-page-title'
  },
  tooLongUrl: {
    mode: 'page_url',
    url: 'https://example.com/' + 'a'.repeat(2048),
    pageTitle: 'Too long URL',
    conversationId: 'invalid-url-length'
  },
  nonStringUrl: {
    mode: 'page_url',
    url: { href: 'https://example.com' },
    pageTitle: 'Bad URL type',
    conversationId: 'invalid-url-type'
  }
}

module.exports = {
  smallScreenshot,
  validPayloads,
  invalidPayloads
}
