// Runs in the runner, after the load and before the workers start: it gives a key a value of its own and removes one.
module.exports = async () => {
  process.env.E2E_USER = 'from-global-setup'
  delete process.env.E2E_TOKEN
}
