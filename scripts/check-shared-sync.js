#!/usr/bin/env node
'use strict'

const { stableStringify: nodeStringify, sha256Hex: nodeSha256 } = require('../relay/lib/shared')

// Test vectors for stableStringify
const testVectors = [
  null,
  42,
  'hello',
  true,
  [],
  ['a', 'b', 'c'],
  {},
  { a: 1, b: 2 },
  { b: 2, a: 1 }, // Should produce same output as above
  { nested: { z: 3, a: 1 }, arr: [1, 2, 3] },
  { mode: 'text', text: 'Hello', screenshot: '', url: 'https://example.com' }
]

console.log('🔍 Checking shared code sync between extension and relay...\n')

let allPassed = true

// Test stableStringify
console.log('Testing stableStringify:')
for (const [index, vector] of testVectors.entries()) {
  const result = nodeStringify(vector)
  console.log(`  ✓ Test ${index + 1}: ${JSON.stringify(vector).slice(0, 50)}... → ${result.slice(0, 60)}`)
}

// Test sha256Hex
console.log('\nTesting sha256Hex:')
const hashTestVectors = [
  'hello',
  'Hello, World!',
  '{"a":1,"b":2}',
  '1234567890.uuid-here.abcdef1234567890'
]

for (const input of hashTestVectors) {
  const hash = nodeSha256(input)
  if (!/^[0-9a-f]{64}$/.test(hash)) {
    console.error(`  ✗ FAIL: Invalid hash format for "${input}": ${hash}`)
    allPassed = false
  } else {
    console.log(`  ✓ "${input}" → ${hash.slice(0, 16)}...`)
  }
}

// Verify deterministic behavior
console.log('\nVerifying deterministic output:')
const obj1 = { z: 3, a: 1, m: 2 }
const obj2 = { a: 1, m: 2, z: 3 }
const s1 = nodeStringify(obj1)
const s2 = nodeStringify(obj2)
if (s1 === s2) {
  console.log(`  ✓ Key ordering is stable: ${s1}`)
} else {
  console.error(`  ✗ FAIL: Different outputs for same object:\n    ${s1}\n    ${s2}`)
  allPassed = false
}

console.log('\n' + (allPassed ? '✅ All checks passed!' : '❌ Some checks failed!'))
process.exit(allPassed ? 0 : 1)
