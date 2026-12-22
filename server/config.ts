const production = process.env.NODE_ENV === 'production'

function get(name: string, fallback: string, options = { requireInProduction: false }): string {
  const value = process.env[name]
  if (value) {
    return value
  }
  if (!production || !options.requireInProduction) {
    return fallback
  }
  throw new Error(`Missing env var ${name}`)
}

const requiredInProduction = { requireInProduction: true }

/**
 * Every setting comes from an environment variable and is read here, so the website can move from Heroku to Kubernetes
 * without a change to the code. Each is described in "Settings" in README.md.
 */
export default {
  buildNumber: get('BUILD_NUMBER', 'local', requiredInProduction),
  gitRef: get('GIT_REF', 'local', requiredInProduction),
  branchName: get('GIT_BRANCH', 'local', requiredInProduction),
  production,
  port: Number(get('PORT', '3000')),
  // Only "false" turns it off, so a mistake in the setting cannot leave the website open to plain HTTP
  httpsOnly: get('HTTPS_ONLY', String(production)) !== 'false',
  staticResourceCacheDuration: '1h',
  environmentName: get('ENVIRONMENT_NAME', ''),
  log: {
    level: get('LOG_LEVEL', 'info'),
    format: get('LOG_FORMAT', production ? 'ecs' : 'text'),
  },
  signIn: {
    // Signs the session cookie, and makes the fingerprint of each sign-in code
    sessionSecret: get('SESSION_SECRET', 'local-session-secret-not-for-production', requiredInProduction),
    // Who can sign in, and at which level. Personal data, so it is only ever a secret setting. See "Who can sign in" in
    // README.md. Locally, two made-up people.
    staffList: get(
      'STAFF_LIST',
      '[{"ref":"local-change","email":"change@example.com","level":"change"},' +
        '{"ref":"local-view","email":"view@example.com","level":"view"}]',
      requiredInProduction,
    ),
  },
  redis: {
    // Where sessions and checked workbooks are kept, so that they survive a restart and are shared by every copy of the
    // website. Heroku sets it. Without it on a laptop, they are kept in memory. See "Where things are kept" in README.md
    url: get('REDIS_URL', '', requiredInProduction),
    // Heroku Redis's certificates cannot be checked against a certificate authority, so Heroku's instructions are to
    // turn that check off. Heroku sets DYNO on every process it runs. Elsewhere, such as ElastiCache on AWS, they are
    // checked
    checkCertificates: get('DYNO', '') === '',
  },
  fundingApi: {
    // Without it on a laptop, made-up schemes are used. When deployed without it, pages that need the API say to try
    // again later, until the website has its token (FF-242)
    url: get('FUNDING_API_URL', ''),
    token: get('FUNDING_API_TOKEN', ''),
    // The same setting as the API's. Only "true" sends the signed-in person's address with each change
    recordWhoMadeChanges: get('RECORD_WHO_MADE_CHANGES', 'false') === 'true',
  },
  validator: {
    // Where the funding validator is, and the website's token for it. Without them the website offers no checks: their
    // pages are not linked and give "Page not found". See "Checks of funding pages" in README.md
    url: get('FUNDING_VALIDATOR_URL', ''),
    token: get('FUNDING_VALIDATOR_TOKEN', ''),
  },
  notify: {
    // Without a key, locally, a code is written to the log instead of being sent
    apiKey: get('NOTIFY_API_KEY', '', requiredInProduction),
    signInTemplateId: get('NOTIFY_SIGN_IN_TEMPLATE_ID', '', requiredInProduction),
  },
}
