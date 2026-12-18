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
  notify: {
    // Without a key, locally, a code is written to the log instead of being sent
    apiKey: get('NOTIFY_API_KEY', '', requiredInProduction),
    signInTemplateId: get('NOTIFY_SIGN_IN_TEMPLATE_ID', '', requiredInProduction),
  },
}
