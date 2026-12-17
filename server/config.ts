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
  // One password for everyone, until staff can sign in (FF-241)
  sitePassword: get('SITE_PASSWORD', '', requiredInProduction),
}
