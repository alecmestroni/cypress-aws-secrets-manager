// A full ARN holds the region, and the name with a hyphen and six random characters.
const ARN = /^arn:aws[\w-]*:secretsmanager:([^:]+):[^:]+:secret:(.+?)(?:-[A-Za-z0-9]{6})?$/

// [region, name]: a secret name is unique in its region only. The name and the ARN of one secret give one key,
// so they share the update lock, the published source and the local copy.
const secretKeyOf = ({ secretName, region }) => {
  const arn = ARN.exec(secretName)
  return arn ? [arn[1], arn[2]] : [region, secretName]
}

module.exports = { secretKeyOf }
