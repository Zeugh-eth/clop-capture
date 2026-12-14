'use strict'

const { describe, it, before } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')

class FakeElement {
  constructor (tagName) {
    this.tagName = tagName
    this.children = []
    this.parentNode = null
    this.style = {}
    this.attributes = {}
    this.dataset = {}
    this.textContent = ''
    this.id = ''
    this.type = ''
    this.isConnected = false
    this.listeners = {}
  }

  appendChild (child) {
    child.parentNode = this
    child.isConnected = true
    this.children.push(child)
    return child
  }

  remove () {
    if (!this.parentNode) return
    const index = this.parentNode.children.indexOf(this)
    if (index >= 0) {
      this.parentNode.children.splice(index, 1)
    }
    this.parentNode = null
    this.isConnected = false
  }

  addEventListener (type, handler) {
    this.listeners[type] = handler
  }

  click () {
    if (this.listeners.click) {
      this.listeners.click({ target: this })
    }
  }

  setAttribute (name, value) {
    this.attributes[name] = value
  }

  get offsetHeight () {
    return 0
  }
}

function loadContentHelpers () {
  const source = fs.readFileSync(path.join(__dirname, '../../extension/content.js'), 'utf8')
  const root = new FakeElement('html')
  const context = {
    chrome: {
      runtime: {
        onMessage: {
          addListener: function () {}
        }
      }
    },
    document: {
      createElement: function (tagName) {
        return new FakeElement(tagName)
      },
      documentElement: root,
      title: 'Test page'
    },
    location: {
      href: 'https://example.com'
    },
    self: {},
    setTimeout,
    clearTimeout,
    window: {
      getSelection: function () {
        return { toString: function () { return '' } }
      }
    }
  }

  vm.createContext(context)
  vm.runInContext(source, context)
  return {
    helpers: context.self.ClopContent,
    root
  }
}

describe('extension/content toast lifecycle', () => {
  let helpers
  let root

  before(() => {
    const loaded = loadContentHelpers()
    helpers = loaded.helpers
    root = loaded.root
  })

  it('removes the toast element from the DOM after fade out', async () => {
    helpers.showToast('Temporary message', 10)
    assert.equal(root.children.length, 1)

    await new Promise(resolve => setTimeout(resolve, 350))

    assert.equal(root.children.length, 0)
    assert.equal(helpers.getToastElement(), null)
  })

  it('renders a close button and removes the toast when clicked', async () => {
    helpers.showToast('Dismiss me', 1000)

    const toast = helpers.getToastElement()
    assert.equal(toast.children.length, 2)
    assert.equal(toast.children[1].textContent, '×')

    toast.children[1].click()
    await new Promise(resolve => setTimeout(resolve, 350))

    assert.equal(root.children.length, 0)
    assert.equal(helpers.getToastElement(), null)
  })
})
