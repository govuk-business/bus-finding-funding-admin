import type config from './config'

const originalEnv = process.env

const deployed = {
  NODE_ENV: 'production',
  BUILD_NUMBER: '12',
  GIT_REF: 'abc123',
  GIT_BRANCH: 'main',
  SESSION_SECRET: 'a-long-random-secret',
  STAFF_LIST: '[]',
  NOTIFY_API_KEY: 'key',
  NOTIFY_SIGN_IN_TEMPLATE_ID: 'template',
  REDIS_URL: 'rediss://redis.example.com:6379',
}

function configFrom(env: Record<string, string>): typeof config {
  process.env = env
  let loaded: { default: typeof config } | undefined
  jest.isolateModules(() => {
    loaded = jest.requireActual('./config')
  })
  return loaded!.default
}

afterEach(() => {
  process.env = originalEnv
})

describe('config', () => {
  it('needs no settings on a laptop', () => {
    expect(configFrom({})).toMatchObject({ port: 3000, httpsOnly: false, log: { format: 'text' } })
  })

  it('is safe by default when it is deployed', () => {
    expect(configFrom(deployed)).toMatchObject({ httpsOnly: true, production: true, log: { format: 'ecs' } })
  })

  it.each([
    'BUILD_NUMBER',
    'GIT_REF',
    'GIT_BRANCH',
    'SESSION_SECRET',
    'STAFF_LIST',
    'NOTIFY_API_KEY',
    'NOTIFY_SIGN_IN_TEMPLATE_ID',
    'REDIS_URL',
  ])('does not start without %s when it is deployed', name => {
    expect(() => configFrom({ ...deployed, [name]: '' })).toThrow(`Missing env var ${name}`)
  })

  it.each([
    ['LOG_FORMAT', 'json'],
    ['LOG_LEVEL', 'loud'],
  ])('does not start with an unknown %s', (name, value) => {
    process.env = { ...deployed, [name]: value }

    jest.isolateModules(() => {
      expect(() => jest.requireActual('../logger')).toThrow(`Invalid ${name}`)
    })
  })

  it('checks the certificates of an encrypted connection to Redis, except on Heroku, whose certificates cannot be', () => {
    expect(configFrom(deployed).redis.checkCertificates).toBe(true)
    expect(configFrom({ ...deployed, DYNO: 'web.1' }).redis.checkCertificates).toBe(false)
  })

  it.each([
    ['false', false],
    ['true', true],
    ['no', true],
  ])('reads HTTPS_ONLY=%s', (value, expected) => {
    expect(configFrom({ ...deployed, HTTPS_ONLY: value }).httpsOnly).toBe(expected)
  })
})
