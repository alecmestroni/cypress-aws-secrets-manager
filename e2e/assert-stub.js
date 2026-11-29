#!/usr/bin/env node
// Checks what the stub received. Usage: node assert-stub.js <log> <state> <secret> <gets> <updates> '<merged json>'
// gets is a minimum, updates is exact. merged is a subset the stored secret must hold.
const fs = require('node:fs')

const [logFile, stateFile, secret, gets, updates, merged] = process.argv.slice(2)
const calls = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split('\n').filter(Boolean).map((line) => JSON.parse(line)) : []
const count = (target) => calls.filter((call) => call.target === `secretsmanager.${target}` && call.secretId === secret).length
const state = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : {}
const stored = state[secret] ? JSON.parse(state[secret]) : {}
const expected = JSON.parse(merged)

const checks = {
  [`GetSecretValue reached the stub (${count('GetSecretValue')} >= ${gets})`]: count('GetSecretValue') >= Number(gets),
  [`UpdateSecret reached the stub (${count('UpdateSecret')} == ${updates})`]: count('UpdateSecret') === Number(updates),
  // Names only: a value never goes to the output.
  [`the stored secret holds the merged keys (${Object.keys(stored).join(',') || 'none'})`]: Object.entries(expected).every(([key, value]) => stored[key] === value)
}
for (const [title, ok] of Object.entries(checks)) console.log(`  ${ok ? 'PASS' : 'FAIL'} ${title}`)
process.exit(Object.values(checks).every(Boolean) ? 0 : 1)
