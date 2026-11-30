// One test per bug that the review of the published 3.0.3 found. The plugin over the real core: AWS is mocked,
// the file system is real.
const fs = require('fs')
const os = require('os')
const path = require('path')
const { mockClient } = require('aws-sdk-client-mock')
const { SecretsManagerClient, GetSecretValueCommand, UpdateSecretCommand } = require('@aws-sdk/client-secrets-manager')
const { getSecretFromAWS, updateSecret } = require('../../src/index')
const { lockPathFor, recordPathFor } = require('../../../core/src/lock')

const sm = mockClient(SecretsManagerClient)
const config = { secretName: 'team/app', region: 'eu-west-2' }
let output
let tmp
let used

const printed = () => output.join('\n')

beforeEach(() => {
  sm.reset()
  output = []
  used = []
  for (const method of ['log', 'info', 'warn', 'error']) {
    jest.spyOn(console, method).mockImplementation((...args) => output.push(args.join(' ')))
  }
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'casm-cypress-'))
})

afterEach(() => {
  jest.restoreAllMocks()
  for (const options of used) {
    fs.rmSync(recordPathFor(lockPathFor(options)), { force: true })
    fs.rmSync(lockPathFor(options), { recursive: true, force: true })
  }
  fs.rmSync(tmp, { recursive: true, force: true })
})

// One secret, with its versions, as Secrets Manager answers.
const storeOf = (secretName, value) => {
  const arn = `arn:aws:secretsmanager:eu-west-2:111111111111:secret:${secretName}-AbCdEf`
  const versions = [{ id: 'v0', text: JSON.stringify(value) }]
  sm.on(GetSecretValueCommand).callsFake(async ({ VersionId }) => {
    const version = VersionId ? versions.find(({ id }) => id === VersionId) : versions.at(-1)
    return { ARN: arn, SecretString: version.text, VersionId: version.id, CreatedDate: new Date(1_700_000_000_000 + versions.indexOf(version) * 1000) }
  })
  sm.on(UpdateSecretCommand).callsFake(async ({ SecretString }) => {
    versions.push({ id: `v${versions.length}`, text: SecretString })
    return { ARN: arn, VersionId: versions.at(-1).id }
  })
  return { current: () => JSON.parse(versions.at(-1).text) }
}

it('F8: an object for AWS_SECRETS_LOCAL_DIR gets "not an object"', async () => {
  const err = await getSecretFromAWS({ AWS_SSO_STRATEGY: 'unset', AWS_SECRETS_LOCAL_DIR: { dir: '.secrets' }, AWS_SECRET_MANAGER_CONFIG: config }, tmp).catch((e) => e)

  expect(err.message).toContain('AWS_SECRETS_LOCAL_DIR must be a folder name, not an object.')
  expect(sm.calls()).toHaveLength(0)
})

it('F7: a list for AWS_SSO_STRATEGY gets a message that shows a list', async () => {
  const err = await getSecretFromAWS({ AWS_SSO_STRATEGY: ['unset'], AWS_SECRET_MANAGER_CONFIG: config }, tmp).catch((e) => e)

  expect(err.message).toContain('Invalid strategy: a list. Use one of: profile, default, unset, credentials, multi.')
  expect(err.message).not.toContain('Invalid strategy "unset"')
  expect(sm.calls()).toHaveLength(0)
})

it.each(['EU-WEST-2', 'eu_west_2'])('F2: with multi, the region %s gets a message on the region, and no login error', async (region) => {
  const err = await getSecretFromAWS({ AWS_SECRET_MANAGER_CONFIG: { ...config, region } }, tmp).catch((e) => e)

  expect(err.message).toContain(`"region" must be an AWS region name, such as eu-west-1, not "${region}".`)
  expect(printed()).not.toContain('All login attempts have been exhausted')
  expect(sm.calls()).toHaveLength(0)
})

it('F4: an update whose local copy cannot be written returns, says that AWS has the new value, and names the copy', async () => {
  const secretName = `review-303/lc-file-${process.pid}`
  used.push({ secretName, region: 'eu-west-2' })
  const store = storeOf(secretName, { k: 'old' })
  fs.writeFileSync(path.join(tmp, 'lc-file'), 'not a folder')
  const env = { AWS_SSO_STRATEGY: 'unset', AWS_SECRETS_LOCAL_DIR: 'lc-file', AWS_SECRET_MANAGER_CONFIG: { ...config, secretName } }

  await expect(updateSecret(env, { k: 'new' }, tmp)).resolves.toMatchObject({ VersionId: 'v1' })

  expect(store.current()).toEqual({ k: 'new' })
  expect(printed()).toContain('could not be written')
  expect(printed()).not.toContain('Error updating secret')
})

it('F6: the record of the update in the temp folder holds no account ID and no name', async () => {
  const secretName = `review-303/record-${process.pid}`
  used.push({ secretName, region: 'eu-west-2' })
  storeOf(secretName, { k: 'old' })

  await updateSecret({ AWS_SSO_STRATEGY: 'unset', AWS_SECRET_MANAGER_CONFIG: { ...config, secretName } }, { k: 'new' }, tmp)

  const text = fs.readFileSync(recordPathFor(lockPathFor({ secretName, region: 'eu-west-2' })), 'utf8')
  expect(text).not.toContain('111111111111')
  expect(text).not.toContain(secretName)
})
