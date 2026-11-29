describe('cypress-aws-secrets-manager against a real secret', () => {
  it('reads the secret values with cy.env()', () => {
    cy.env(['username', 'password']).then(({ username, password }) => {
      cy.task('matchesExpected', { username, password }, { log: false }).should('equal', true)
    })
  })

  it('keeps the secrets out of Cypress.expose()', () => {
    expect(Cypress.expose('password')).to.equal(undefined)
  })

  it('updates the secret with the updateSecret task', () => {
    cy.env(['E2E_RUN']).then(({ E2E_RUN }) => {
      cy.task('updateSecret', { rotated: `rotated-${E2E_RUN}` }, { log: false }).its('VersionId').should('be.a', 'string')
    })
  })
})
