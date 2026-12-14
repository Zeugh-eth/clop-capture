#!/usr/bin/env node
'use strict'

const fs = require('node:fs')
const path = require('node:path')

const { resolveConfigPath } = require('./config')

const configPath = resolveConfigPath()

function loadConfig () {
  if (!fs.existsSync(configPath)) {
    // First run: start from the example (local mode, inbox destination).
    return JSON.parse(fs.readFileSync(path.join(__dirname, 'config.example.json'), 'utf8'))
  }
  return JSON.parse(fs.readFileSync(configPath, 'utf8'))
}

function saveConfig (config) {
  fs.mkdirSync(path.dirname(configPath), { recursive: true })
  fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n', { mode: 0o600 })
}

const [,, action, ...args] = process.argv

switch (action) {
case 'add': {
  const key = args[0]
  if (!key) {
    console.error('Usage: manage-keys.js add <base64-public-key>')
    process.exit(1)
  }
  const config = loadConfig()
  if (!config.allowedPublicKeys) config.allowedPublicKeys = []
  if (config.allowedPublicKeys.includes(key)) {
    console.log('Key already registered.')
  } else {
    config.allowedPublicKeys.push(key)
    saveConfig(config)
    console.log('✅ Key added. Total allowed keys:', config.allowedPublicKeys.length)
    console.log('   A running relay picks this up on the next request; no restart needed.')
  }
  break
}

case 'remove': {
  const key = args[0]
  if (!key) {
    console.error('Usage: manage-keys.js remove <base64-public-key>')
    process.exit(1)
  }
  const config = loadConfig()
  const before = (config.allowedPublicKeys || []).length
  config.allowedPublicKeys = (config.allowedPublicKeys || []).filter(k => k !== key)
  saveConfig(config)
  const removed = before - config.allowedPublicKeys.length
  console.log(removed ? '✅ Key removed.' : 'Key not found.')
  break
}

case 'list': {
  const config = loadConfig()
  const keys = config.allowedPublicKeys || []
  if (keys.length === 0) {
    console.log('No keys registered.')
  } else {
    console.log(`${keys.length} registered key(s):\n`)
    keys.forEach((k, i) => console.log(`  ${i + 1}. ${k.slice(0, 20)}...${k.slice(-8)}`))
  }
  break
}

default:
  console.log('Clop Capture Relay — Key Management\n')
  console.log('Usage:')
  console.log('  node manage-keys.js add <base64-public-key>')
  console.log('  node manage-keys.js remove <base64-public-key>')
  console.log('  node manage-keys.js list')
}
