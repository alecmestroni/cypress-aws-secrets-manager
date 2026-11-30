// An ARN holds the region, the account and the resource: the name, then a hyphen and six random characters
// in a full ARN. A name can also end in a hyphen and six characters, so only a full ARN of AWS can lose them.
const ARN = /^arn:aws[\w-]*:secretsmanager:([^:]+):([^:]+):secret:(.+)$/
const SUFFIX = /-[A-Za-z0-9]{6}$/

const parseArn = (text) => {
  const match = typeof text === 'string' ? ARN.exec(text) : null
  return match ? { region: match[1], account: match[2], resource: match[3] } : undefined
}

// [region, name]: the key of the update lock. A secret of the same name in another account gets the same key:
// its update only waits for the other one.
const secretKeyOf = ({ secretName, region }) => {
  const arn = parseArn(secretName)
  return arn ? [arn.region, arn.resource.replace(SUFFIX, '')] : [region, secretName]
}

// A name names a secret of the account of the login, and only AWS knows that account. So this process keeps the
// full ARN that AWS gave for each name, and for each ARN as it was written.
const resolved = new Map()
const inputKey = ({ secretName, region }) => (parseArn(secretName) ? secretName : JSON.stringify([region, secretName]))

const rememberArn = (source, arn) => {
  if (typeof source?.secretName === 'string' && parseArn(arn)) resolved.set(inputKey(source), arn)
}
const resolvedArnOf = (source) => (typeof source?.secretName === 'string' ? resolved.get(inputKey(source)) : undefined)

// What a call names. A name: its region and name, and its full ARN once AWS gave it. An ARN: the full ARN that
// AWS gave for it, else the ARN as written. Undefined when the call names no secret.
const referenceOf = (source) => {
  const { secretName, region } = source ?? {}
  if (typeof secretName !== 'string') return undefined
  const arn = resolvedArnOf(source)
  if (parseArn(secretName)) return { arn: arn ?? secretName }
  return typeof region === 'string' ? { region, name: secretName, arn } : undefined
}

// Two ARNs are one secret when they are equal. Two names are one secret in the same region: both name a secret of
// the account of the login. A name whose ARN is not known is never the secret of an ARN: it can be another account.
const sameSecret = (a, b) => {
  if (!a || !b) return false
  if (a.arn && b.arn) return a.arn === b.arn
  return a.name !== undefined && b.name !== undefined && a.region === b.region && a.name === b.name
}

// The name of the secret that a full ARN of AWS names. Undefined for any other text.
const nameOfFullArn = (arn) => {
  const parsed = parseArn(arn)
  return parsed && SUFFIX.test(parsed.resource) ? parsed.resource.replace(SUFFIX, '') : undefined
}

// Test helper: forgets the ARNs, as a new process would.
const resetResolved = () => resolved.clear()

module.exports = { parseArn, secretKeyOf, rememberArn, resolvedArnOf, referenceOf, sameSecret, nameOfFullArn, resetResolved }
