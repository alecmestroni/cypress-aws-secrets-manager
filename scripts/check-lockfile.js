#!/usr/bin/env node
// Fails when a lockfile in this repository would install one of our packages from a registry.
// Run it before `npm ci`: a registry copy is not the code under test, and the names were free on npm.
const fs = require('fs')
const path = require('path')

const OURS = ['aws-secrets-manager-core', 'cypress-aws-secrets-manager', 'mocha-aws-secrets-manager', 'playwright-aws-secrets-manager']
const root = path.join(__dirname, '..')

// Every package-lock.json outside node_modules, so a new test project is checked too.
function findLockfiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    if (entry.name === 'node_modules' || entry.name === '.git') return []
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) return findLockfiles(full)
    return entry.name === 'package-lock.json' ? [full] : []
  })
}

// A workspace package and a file: dependency are both links. Anything else came from a registry.
function problemsIn(lockfile) {
  const { packages = {} } = JSON.parse(fs.readFileSync(lockfile, 'utf8'))
  return Object.entries(packages)
    .filter(([key, entry]) => OURS.includes(key.split('node_modules/').pop()) && entry.link !== true)
    .map(([key, entry]) => `${path.relative(root, lockfile)}: "${key}" resolves to ${entry.resolved ?? 'a registry version'}`)
}

const lockfiles = findLockfiles(root)
const problems = lockfiles.flatMap(problemsIn)
if (problems.length > 0) {
  console.error('Our packages must come from this repository, never from a registry:')
  for (const problem of problems) console.error(`  ${problem}`)
  console.error('A dependency range that the workspace version does not satisfy makes npm fetch from the registry.')
  process.exit(1)
}
console.log(`Checked ${lockfiles.length} lockfile(s): our packages are local links.`)
