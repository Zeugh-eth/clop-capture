'use strict'

const http = require('node:http')

/**
 * Mock OpenClaw gateway that serves /hooks/agent endpoint.
 * Replaces the old WebSocket-based mock.
 */
class MockGateway {
  constructor (options = {}) {
    this.requestedPort = options.port || 0
    this.port = null
    this.url = null
    this.server = null
    this.requests = []
    this.hookToken = options.hookToken || 'mock-hook-token'
    this.responseStatus = options.responseStatus || 200
    this.responseBody = options.responseBody || {}
    this.responseFactory = options.responseFactory || null
    this.delay = options.delay || 0
  }

  async start () {
    if (this.server) return this

    this.server = http.createServer((req, res) => {
      let body = ''
      req.on('data', c => { body += c })
      req.on('end', () => {
        const entry = {
          method: req.method,
          url: req.url,
          headers: req.headers,
          body: body ? JSON.parse(body) : null
        }
        this.requests.push(entry)

        const respond = () => {
          let status = this.responseStatus
          let responseBody = this.responseBody

          if (this.responseFactory) {
            const result = this.responseFactory(entry, this.requests.length - 1)
            if (result && typeof result === 'object') {
              status = result.status || status
              responseBody = result.body || responseBody
            }
          }

          res.writeHead(status, { 'Content-Type': 'application/json' })
          res.end(typeof responseBody === 'string' ? responseBody : JSON.stringify(responseBody))
        }

        if (this.delay > 0) setTimeout(respond, this.delay)
        else respond()
      })
    })

    await new Promise((resolve, reject) => {
      this.server.listen(this.requestedPort, '127.0.0.1', resolve)
      this.server.once('error', reject)
    })

    const address = this.server.address()
    this.port = address.port
    this.url = `http://127.0.0.1:${this.port}`

    return this
  }

  getMessages () {
    return this.requests.filter(r => r.url === '/hooks/agent').map(r => r.body)
  }

  getLastMessage () {
    const messages = this.getMessages()
    return messages[messages.length - 1]
  }

  getRequests () {
    return this.requests.slice()
  }

  setResponseFactory (factory) {
    this.responseFactory = factory
  }

  async stop () {
    if (!this.server) return
    await new Promise((resolve) => this.server.close(resolve))
    this.server = null
    this.port = null
    this.url = null
    this.requests = []
  }
}

module.exports = { MockGateway }
