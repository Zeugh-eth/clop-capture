#!/usr/bin/env node
'use strict'

const fs = require('fs')
const path = require('path')

console.log('🔍 Validating version consistency...\n')

const rootDir = path.join(__dirname, '..')
const manifestPath = path.join(rootDir, 'extension', 'manifest.json')
const relayPackagePath = path.join(rootDir, 'relay', 'package.json')

let allPassed = true

// Read manifest.json
let manifestVersion
try {
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
  manifestVersion = manifest.version
  console.log(`📦 Extension manifest.json: ${manifestVersion}`)
} catch (err) {
  console.error(`❌ Failed to read ${manifestPath}: ${err.message}`)
  allPassed = false
}

// Read relay/package.json
let relayVersion
try {
  const relayPackage = JSON.parse(fs.readFileSync(relayPackagePath, 'utf8'))
  relayVersion = relayPackage.version
  console.log(`📦 Relay package.json:      ${relayVersion}`)
} catch (err) {
  console.error(`❌ Failed to read ${relayPackagePath}: ${err.message}`)
  allPassed = false
}

// Compare versions
if (manifestVersion && relayVersion) {
  if (manifestVersion === relayVersion) {
    console.log('\n✅ Versions match!')
  } else {
    console.error(`\n❌ Version mismatch!
  Extension: ${manifestVersion}
  Relay:     ${relayVersion}
  
  Please update both to the same version.`)
    allPassed = false
  }
}

process.exit(allPassed ? 0 : 1)
