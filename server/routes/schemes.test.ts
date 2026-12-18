import request from 'supertest'
import logger from '../../logger'
import FakeFundingData from '../data/fundingData/fakeFundingData'
import FundingDataError from '../data/fundingData/fundingDataError'
import { exampleSchemes } from '../data/fundingData/exampleData'
import type { Scheme } from '../data/fundingData/types'
import { MOST_LISTED } from './schemes'
import { appWithAllRoutes, resetConfig, signedInAs } from './testutils/appSetup'

beforeEach(() => {
  ;(['info', 'warn', 'error'] as const).forEach(level => jest.spyOn(logger, level).mockImplementation())
})

afterEach(() => {
  jest.restoreAllMocks()
  resetConfig()
})

const decoded = (html: string) => html.replace(/&#39;/g, "'").replace(/&amp;/g, '&')

async function signedInWith(fundingData = new FakeFundingData(), level: 'view' | 'change' = 'view') {
  const { agent } = await signedInAs(level, {}, { fundingData })
  return { agent, fundingData }
}

describe('finding a scheme', () => {
  it('needs the person to be signed in', async () => {
    await request(appWithAllRoutes()).get('/schemes').expect(302).expect('Location', '/sign-in?returnUrl=%2Fschemes')
  })

  it('lists every scheme, open and closed, by name, for someone who can only view', async () => {
    const { agent } = await signedInWith()
    const page = await agent.get('/schemes').expect(200)
    const names = exampleSchemes().map(scheme => scheme.name)
    names.forEach(name => expect(decoded(page.text)).toContain(name))
    expect(page.text).toContain(`${names.length} schemes, open and closed.`)
    expect(page.text).toContain('Loaded from a workbook (one-platform-workbook)')
    const places = [...names].sort((a, b) => a.localeCompare(b, 'en-GB')).map(name => decoded(page.text).indexOf(name))
    expect(places).toEqual([...places].sort((a, b) => a - b))
  })

  it('finds a scheme by part of its name or its ID, whatever the case', async () => {
    const { agent } = await signedInWith()
    const [first, second] = exampleSchemes()
    const byName = await agent
      .get('/schemes')
      .query({ q: `  ${first.name.slice(2, 9).toUpperCase()} ` })
      .expect(200)
    expect(decoded(byName.text)).toContain(`/schemes/${first.id}`)
    expect(decoded(byName.text)).not.toContain(`/schemes/${second.id}"`)

    const byId = await agent.get('/schemes').query({ q: second.id }).expect(200)
    expect(byId.text).toContain(`/schemes/${second.id}`)
    expect(byId.text).toContain('1 scheme matches')
  })

  it('says when nothing matches', async () => {
    const { agent } = await signedInWith()
    const page = await agent.get('/schemes').query({ q: 'nothing like this' }).expect(200)
    expect(page.text).toContain('0 schemes match')
    expect(page.text).not.toContain('<table')
  })

  it('shows the search as text, not as part of the page', async () => {
    const { agent } = await signedInWith()
    const page = await agent.get('/schemes').query({ q: '<script>alert(1)</script>' }).expect(200)
    expect(page.text).not.toContain('<script>alert(1)')
  })

  it(`lists no more than ${MOST_LISTED}, and asks the person to search`, async () => {
    const many: Scheme[] = Array.from({ length: MOST_LISTED + 1 }, (_, place) => ({
      ...exampleSchemes()[0],
      id: `scheme_${String(place).padStart(3, '0')}`,
      name: `Scheme ${String(place).padStart(3, '0')}`,
    }))
    const { agent } = await signedInWith(new FakeFundingData(many))
    const page = await agent.get('/schemes').expect(200)
    expect(page.text).toContain(`Only the first ${MOST_LISTED} are shown`)
    expect(page.text).not.toContain(`/schemes/scheme_${MOST_LISTED}"`)
  })

  it('says the funding data cannot be reached if the API is down', async () => {
    const fundingData = new FakeFundingData()
    const { agent } = await signedInWith(fundingData)
    fundingData.failNextWith(new FundingDataError('unavailable', 'The funding data API could not be reached'))
    await agent.get('/schemes').expect(503)
  })
})

describe('seeing a scheme', () => {
  it('shows what Find funding shows, where it came from and its version', async () => {
    const { agent } = await signedInWith(new FakeFundingData(), 'change')
    const scheme = exampleSchemes()[0]
    const page = await agent.get(`/schemes/${scheme.id}`).expect(200)
    expect(decoded(page.text)).toContain(scheme.name)
    expect(page.text).toContain('Loaded from a workbook (one-platform-workbook)')
    expect(page.text).toMatch(/Version\s*<\/dt>\s*<dd class="govuk-summary-list__value">\s*1\s*</)
    expect(page.text).toContain('What Find funding shows')
    expect(page.text).toContain(`/schemes/${scheme.id}/history`)
  })

  it('says there is no such page for a scheme that does not exist', async () => {
    const { agent } = await signedInWith()
    const page = await agent.get('/schemes/no_such_scheme').expect(404)
    expect(page.text).toContain('Page not found')
  })

  it('says there is no such page for an ID that cannot be a scheme, such as a space', async () => {
    const fundingData = new FakeFundingData()
    const { agent } = await signedInWith(fundingData)
    const origins = jest.spyOn(fundingData, 'listSchemeOrigins')
    await agent.get('/schemes/%20').expect(404)
    expect(origins).not.toHaveBeenCalled()
  })

  it('shows what the API sends as text, not as part of the page', async () => {
    const scheme = { ...exampleSchemes()[0], name: '<b>Bold</b> & loud' }
    const { agent } = await signedInWith(new FakeFundingData([scheme]), 'change')
    for (const address of ['/schemes', `/schemes/${scheme.id}`, `/schemes/${scheme.id}/history`]) {
      // eslint-disable-next-line no-await-in-loop -- one page after another, in the same browser
      const page = await agent.get(address).expect(200)
      expect(page.text).not.toContain('<b>Bold</b>')
      expect(page.text).toContain('&lt;b&gt;Bold&lt;/b&gt; &amp; loud')
    }
  })
})

describe('who checked a scheme', () => {
  it('is never shown, on any of the pages', async () => {
    const fundingData = new FakeFundingData()
    const scheme = exampleSchemes()[0]
    const held = await fundingData.listSchemeOrigins()
    jest
      .spyOn(fundingData, 'listSchemeOrigins')
      .mockResolvedValue({ ...held, schemes: held.schemes.map(origin => ({ ...origin, checkedBy: 'A Checker' })) })
    const history = (await fundingData.getSchemeHistory(scheme.id))!
    jest.spyOn(fundingData, 'getSchemeHistory').mockResolvedValue({
      ...history,
      versions: history.versions.map(version => ({ ...version, checkedBy: 'A Checker' })),
    })
    const { agent } = await signedInWith(fundingData, 'change')
    for (const address of ['/schemes', `/schemes/${scheme.id}`, `/schemes/${scheme.id}/history`]) {
      // eslint-disable-next-line no-await-in-loop -- one page after another, in the same browser
      const page = await agent.get(address).expect(200)
      expect(page.text).not.toContain('A Checker')
    }
  })
})

describe('the history of a scheme', () => {
  it('needs the change level, because it can hold the addresses of the people who made each change', async () => {
    const { agent } = await signedInWith()
    const scheme = exampleSchemes()[0]
    await agent.get(`/schemes/${scheme.id}/history`).expect(403)
    const page = await agent.get(`/schemes/${scheme.id}`).expect(200)
    expect(page.text).not.toContain('/history')
  })

  it('shows each version, newest first, with what changed, when, and through which service', async () => {
    const fundingData = new FakeFundingData()
    const scheme = exampleSchemes()[0]
    await fundingData.changeScheme(scheme.id, { ...scheme, name: 'A new name' }, 1)
    const { agent } = await signedInWith(fundingData, 'change')

    const page = await agent.get(`/schemes/${scheme.id}/history`).expect(200)
    const text = decoded(page.text)
    expect(text).toContain('History of A new name')
    expect(text.indexOf('Version 2: Changed')).toBeGreaterThan(-1)
    expect(text.indexOf('Version 2: Changed')).toBeLessThan(text.indexOf('Version 1: Loaded into the database'))
    expect(text).toMatch(
      new RegExp(
        `Name</th>\\s*<td class="govuk-table__cell">\\s*${scheme.name}\\s*</td>\\s*<td class="govuk-table__cell">\\s*A new name`,
      ),
    )
    expect(text).toContain('What the scheme said after this change')
  })

  it('says the person was not recorded, as on Heroku', async () => {
    const fundingData = new FakeFundingData()
    const scheme = exampleSchemes()[0]
    await fundingData.changeScheme(scheme.id, { ...scheme, name: 'A new name' }, 1)
    const { agent } = await signedInWith(fundingData, 'change')
    const page = await agent.get(`/schemes/${scheme.id}/history`).expect(200)
    expect(page.text).toMatch(/By\s*<\/dt>\s*<dd class="govuk-summary-list__value">\s*Not recorded/)
  })

  it('says when nothing that is shown changed, and when a change was part of a set', async () => {
    const fundingData = new FakeFundingData()
    const scheme = exampleSchemes()[0]
    const history = (await fundingData.getSchemeHistory(scheme.id))!
    const [first] = history.versions
    jest.spyOn(fundingData, 'getSchemeHistory').mockResolvedValue({
      ...history,
      count: 2,
      versions: [{ ...first, version: 2, change: 'changed', changeSetId: 'a-set' }, first],
    })
    const { agent } = await signedInWith(fundingData, 'change')
    const page = await agent.get(`/schemes/${scheme.id}/history`).expect(200)
    expect(page.text).toContain('Nothing that is shown changed.')
    expect(page.text).toContain('As part of a set of changes, such as a workbook upload')
  })

  it('says there is no such page for a scheme that does not exist', async () => {
    const { agent } = await signedInWith(new FakeFundingData(), 'change')
    await agent.get('/schemes/no_such_scheme/history').expect(404)
  })
})
