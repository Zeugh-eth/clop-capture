'use strict'

const http = require('node:http')

class MockRelay {
  constructor () {
    this.server = null
    this.requests = []
    this.port = null
  }

  async start () {
    if (this.server) {
      return this.url()
    }

    this.server = http.createServer(async (req, res) => {
      const url = new URL(req.url, 'http://127.0.0.1')

      if (req.method === 'GET' && url.pathname === '/api/health') {
        this.sendJson(res, 200, {
          status: 'ok',
          version: '0.1.0',
          agent: 'test',
          timestamp: Date.now()
        })
        return
      }

      if (req.method === 'POST' && url.pathname === '/api/chat') {
        const body = await this.readJsonBody(req)
        this.requests.push({
          method: req.method,
          url: req.url,
          headers: req.headers,
          body
        })
        this.sendJson(res, 200, {
          response: 'test response',
          conversationId: body.conversationId
        })
        return
      }

      this.sendJson(res, 404, { error: 'Not found' })
    })

    await new Promise((resolve, reject) => {
      this.server.once('error', reject)
      this.server.listen(0, '127.0.0.1', () => {
        this.port = this.server.address().port
        this.server.off('error', reject)
        resolve()
      })
    })

    return this.url()
  }

  async stop () {
    if (!this.server) return
    await new Promise((resolve, reject) => {
      this.server.close(error => {
        if (error) {
          reject(error)
          return
        }
        resolve()
      })
    })
    this.server = null
    this.port = null
  }

  getRequests () {
    return this.requests.slice()
  }

  url () {
    if (!this.port) {
      throw new Error('Mock relay has not been started')
    }
    return `http://127.0.0.1:${this.port}`
  }

  sendJson (res, statusCode, body) {
    res.writeHead(statusCode, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(body))
  }

  readJsonBody (req) {
    return new Promise((resolve, reject) => {
      const chunks = []
      req.on('data', chunk => chunks.push(chunk))
      req.on('end', () => {
        const raw = Buffer.concat(chunks).toString('utf8')
        if (!raw) {
          resolve({})
          return
        }
        try {
          resolve(JSON.parse(raw))
        } catch (error) {
          reject(error)
        }
      })
      req.on('error', reject)
    })
  }
}

module.exports = {
  MockRelay
}
