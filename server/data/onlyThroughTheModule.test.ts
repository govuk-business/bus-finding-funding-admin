import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

const serverFolder = join(__dirname, '..')

/** Every TypeScript file in the website's code, except tests, with its path from server/ written with / */
function codeFiles(folder: string): Array<{ path: string; text: string }> {
  return readdirSync(folder, { withFileTypes: true }).flatMap(entry => {
    const path = join(folder, entry.name)
    if (entry.isDirectory()) {
      return codeFiles(path)
    }
    return entry.name.endsWith('.ts') && !entry.name.endsWith('.test.ts')
      ? [{ path: relative(serverFolder, path).split(sep).join('/'), text: readFileSync(path, 'utf8') }]
      : []
  })
}

/** Each rule: what must not appear, and the only files where it may */
const rules: Array<[string, RegExp, string[]]> = [
  [
    'calls another service',
    // An import of types only makes no call
    /\bfetch\s*\(|^import (?!type )[^\n]*from '(node:)?(https?|undici)'/m,
    ['data/fundingData/fundingDataApi.ts', 'data/validator/validatorApi.ts', 'signIn/notify.ts'],
  ],
  [
    'reads the API settings',
    /\bfundingApi\b|FUNDING_API_(URL|TOKEN)/,
    // missingFundingData only names the setting, to say it is not set
    ['config.ts', 'services/index.ts', 'data/fundingData/missingFundingData.ts'],
  ],
  ['reads who is signed in', /\bcurrentChangedBy\b/, ['utils/requestContext.ts', 'data/fundingData/fundingDataApi.ts']],
]

describe('the funding validator', () => {
  it('is the only part of the code that reads the validator settings, apart from the settings themselves', () => {
    const breaking = codeFiles(serverFolder)
      .filter(file => /config\.validator\b|FUNDING_VALIDATOR_(URL|TOKEN)/.test(file.text))
      .map(file => file.path)
      .filter(path => !['config.ts', 'services/index.ts'].includes(path))

    expect(breaking).toEqual([])
  })
})

describe('the funding data API', () => {
  it.each(rules)('is the only part of the code that %s', (_what, pattern, allowed) => {
    const breaking = codeFiles(serverFolder)
      .filter(file => pattern.test(file.text))
      .map(file => file.path)
      .filter(path => !allowed.includes(path))

    expect(breaking).toEqual([])
  })

  it('finds every file', () => {
    expect(codeFiles(serverFolder).map(file => file.path)).toEqual(
      expect.arrayContaining(['app.ts', 'data/fundingData/fundingDataApi.ts', 'signIn/setUpSignIn.ts']),
    )
  })
})
