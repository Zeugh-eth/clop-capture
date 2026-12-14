'use strict'

const fs = require('node:fs')
const path = require('node:path')

const exampleConfigPath = path.join(__dirname, 'config.example.json')
const configPath = path.join(__dirname, 'config.json')

function readJsonFile (filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, 'utf8'))
  } catch (error) {
    console.error(`Failed to read ${path.basename(filePath)}: ${error.message}`)
    process.exit(1)
  }
}

function validateConfig (config, sourcePath) {
  const errors = []

  if (!Number.isInteger(config.port) || config.port <= 0) {
    errors.push('port must be a positive integer')
  }

  if (!Array.isArray(config.allowedPublicKeys)) {
    errors.push('allowedPublicKeys must be an array')
  }

  if (typeof config.openclawGateway !== 'string' || config.openclawGateway.trim() === '') {
    errors.push('openclawGateway must be a non-empty string')
  }

  if (errors.length > 0) {
    console.error(`Invalid relay config in ${path.basename(sourcePath)}:`)
    for (const error of errors) {
      console.error(`- ${error}`)
    }
    process.exit(1)
  }
}

function loadConfig () {
  if (!fs.existsSync(exampleConfigPath)) {
    console.error('Missing relay/config.example.json')
    process.exit(1)
  }

  const defaults = readJsonFile(exampleConfigPath)

  if (!fs.existsSync(configPath)) {
    console.warn('relay/config.json not found; using config.example.json defaults.')
    validateConfig(defaults, exampleConfigPath)
    return defaults
  }

  const overrides = readJsonFile(configPath)
  const config = { ...defaults, ...overrides }
  validateConfig(config, configPath)
  return config
}

module.exports = loadConfig()
