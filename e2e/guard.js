#!/usr/bin/env node
// Fails when one of our packages in a consumer lockfile did not come from a local file tarball.
// Why: the four names are unpublished, so a registry copy would be someone else's code.
// Usage: node guard.js <consumer dir> <required name> [<required name> ...]
// A required name must be in the lockfile. Any of the four names, when present, must be a file: path.
const fs = require('node:fs')
const path = require('node:path')

const [dir, ...required] = process.argv.slice(2)
const names = ['aws-secrets-manager-core', 'cypress-aws-secrets-manager', 'mocha-aws-secrets-manager', 'playwright-aws-secrets-manager']
const lock = JSON.parse(fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8'))
const entries = Object.entries(lock.packages ?? {})
const problems = []

for (const name of names) {
  const found = entries.filter(([key]) => key === `node_modules/${name}` || key.endsWith(`/node_modules/${name}`))
  if (found.length === 0 && required.includes(name)) problems.push(`${name}: not in the lockfile`)
  for (const [key, entry] of found) {
    const resolved = entry.resolved
    if (typeof resolved !== 'string' || !resolved.startsWith('file:')) problems.push(`${key}: resolved is ${resolved ?? 'missing'}, not a file: path`)
    else if (/^file:.*:\/\//.test(resolved)) problems.push(`${key}: resolved looks like a URL (${resolved})`)
    const installed = path.join(dir, key, 'package.json')
    const version = fs.existsSync(installed) ? JSON.parse(fs.readFileSync(installed, 'utf8')).version : 'not installed'
    console.log(`  ${name} ${version} <- ${resolved ?? 'no resolved'}`)
  }
}
if (problems.length > 0) {
  console.error(`GUARD FAILED: a package of ours did not come from a local tarball.\n  ${problems.join('\n  ')}`)
  process.exit(1)
}
console.log('  guard ok: every package of ours comes from a local file: tarball')
