import logger from '../../logger'
import FakeFundingData from '../data/fundingData/fakeFundingData'
import FundingDataError from '../data/fundingData/fundingDataError'
import { exampleSchemes } from '../data/fundingData/exampleData'
import { csrfTokenIn, resetConfig, signedInAs } from './testutils/appSetup'

beforeEach(() => {
  ;(['info', 'warn', 'error'] as const).forEach(level => jest.spyOn(logger, level).mockImplementation())
})

afterEach(() => {
  jest.restoreAllMocks()
  resetConfig()
})

type Agent = Awaited<ReturnType<typeof signedInAs>>['agent']

/** A new grant, as the form sends it, with only what is needed */
const NEW_GRANT = {
  id: 'example_new_grant',
  type: 'grant',
  name: 'Example New Grant',
  provider: 'Example Council',
  summary: 'Money for small businesses to buy equipment.',
  url: 'https://www.example.com/new-grant',
  status: 'open',
  'checkedOn-day': '18',
  'checkedOn-month': '12',
  'checkedOn-year': '2026',
  eligibility: 'Based in Derbyshire\nFewer than 50 staff',
}

async function signedIn(level: 'change' | 'view' = 'change') {
  const fundingData = new FakeFundingData()
  const { agent } = await signedInAs(level, {}, { fundingData })
  return { agent, fundingData }
}

async function sendNew(agent: Agent, values: Record<string, string | string[]>) {
  const page = await agent.get('/schemes/new').expect(200)
  return agent
    .post('/schemes/new')
    .type('form')
    .send({ ...values, _csrf: csrfTokenIn(page.text) })
}

const saveForm = (html: string) => ({ _csrf: csrfTokenIn(html), check: /name="check" value="([^"]+)"/.exec(html)?.[1] })

describe('adding a scheme', () => {
  it('is only for the change level', async () => {
    const { agent } = await signedIn('view')
    await agent.get('/schemes/new').expect(403)
    const list = await agent.get('/schemes').expect(200)
    expect(list.text).not.toContain('Add a scheme')
  })

  it('shows the whole scheme to check, then adds it, entered by hand, so that it is listed', async () => {
    const { agent, fundingData } = await signedIn()
    const res = await sendNew(agent, {
      ...NEW_GRANT,
      interestRate: 'Not kept, because it is a grant',
      contribution: 'Half',
    })
    expect(res.status).toBe(303)
    expect(res.headers.location).toBe('/schemes/new/check')

    const check = await agent.get('/schemes/new/check').expect(200)
    expect(check.text).toContain('Example New Grant')
    expect(check.text).toContain('Entered by hand')
    expect(check.text).toContain('Fewer than 50 staff')
    expect(await fundingData.getScheme(NEW_GRANT.id)).toBeUndefined()

    await agent
      .post('/schemes/new/save')
      .type('form')
      .send(saveForm(check.text))
      .expect(303)
      .expect('Location', `/schemes/${NEW_GRANT.id}`)
    const added = await fundingData.getScheme(NEW_GRANT.id)
    expect(added?.scheme).toMatchObject({
      id: NEW_GRANT.id,
      type: 'grant',
      name: 'Example New Grant',
      checkedOn: '2026-12-18',
      eligibility: ['Based in Derbyshire', 'Fewer than 50 staff'],
      contribution: 'Half',
    })
    expect(added?.scheme).not.toHaveProperty('interestRate')
    const origins = await fundingData.listSchemeOrigins({ id: NEW_GRANT.id })
    expect(origins.schemes[0].origin).toEqual({ kind: 'entered-by-hand' })

    const page = await agent.get(`/schemes/${NEW_GRANT.id}`).expect(200)
    expect(page.text).toContain('The scheme is added')
    const list = await agent.get('/schemes').expect(200)
    expect(list.text).toContain('Example New Grant')
  })

  it('needs an ID in the right form, a type, and what every scheme needs', async () => {
    const { agent } = await signedIn()
    const res = await sendNew(agent, { id: 'Not An ID', name: 'Half done' })
    expect(res.status).toBe(400)
    ;['#id', '#type', '#provider', '#summary', '#url', '#status', '#checkedOn-day', '#eligibility'].forEach(href =>
      expect(res.text).toContain(`href="${href}"`),
    )
    expect(res.text).not.toContain('href="#name"')
    expect(res.text).toContain('value="Half done"')
  })

  it('refuses an ID that is already used', async () => {
    const { agent } = await signedIn()
    const res = await sendNew(agent, { ...NEW_GRANT, id: exampleSchemes()[0].id })
    expect(res.status).toBe(400)
    expect(res.text).toContain('There is already a scheme with this ID')
  })

  it('refuses an ID the API says was used before, and shows the API’s other problems by their fields', async () => {
    const { agent, fundingData } = await signedIn()
    expect((await sendNew(agent, NEW_GRANT)).status).toBe(303)
    const check = await agent.get('/schemes/new/check').expect(200)

    fundingData.failNextWith(new FundingDataError('exists', 'The funding data API returned 409'))
    const used = await agent.post('/schemes/new/save').type('form').send(saveForm(check.text))
    expect(used.status).toBe(409)
    expect(used.text).toContain('There is already a scheme with this ID')
    expect(used.text).toContain('value="Example New Grant"')

    // Refused, so it is no longer waiting to be added
    await agent
      .post('/schemes/new/save')
      .type('form')
      .send(saveForm(check.text))
      .expect(303)
      .expect('Location', '/schemes/new')

    expect((await sendNew(agent, NEW_GRANT)).status).toBe(303)
    const checkAgain = await agent.get('/schemes/new/check').expect(200)
    fundingData.failNextWith(
      new FundingDataError('problems', 'The funding data API returned 400', [
        { field: 'url', code: 'https-only', message: 'must start with https://' },
      ]),
    )
    const problems = await agent.post('/schemes/new/save').type('form').send(saveForm(checkAgain.text))
    expect(problems.status).toBe(400)
    expect(problems.text).toContain('Web page: must start with https://')
  })

  it('adds it once, however many times the button is pressed', async () => {
    const { agent, fundingData } = await signedIn()
    expect((await sendNew(agent, NEW_GRANT)).status).toBe(303)
    const check = await agent.get('/schemes/new/check').expect(200)
    const add = jest.spyOn(fundingData, 'addScheme')
    const send = () => agent.post('/schemes/new/save').type('form').send(saveForm(check.text))
    const results = await Promise.all([send(), send()])
    expect(results.map(result => result.status)).toEqual([303, 303])
    await send().expect(303).expect('Location', `/schemes/${NEW_GRANT.id}`)
    expect(add).toHaveBeenCalledTimes(1)
  })

  it('goes back from the check page with what the person entered, and starts empty otherwise', async () => {
    const { agent } = await signedIn()
    expect((await sendNew(agent, NEW_GRANT)).status).toBe(303)
    const back = await agent.get('/schemes/new?from=check').expect(200)
    expect(back.text).toContain('value="Example New Grant"')
    expect(back.text).toMatch(/value="grant" checked/)
    const fresh = await agent.get('/schemes/new').expect(200)
    expect(fresh.text).not.toContain('Example New Grant')
  })

  it('does not take "new" as an ID, because that is the address of the page', async () => {
    const { agent } = await signedIn()
    const res = await sendNew(agent, { ...NEW_GRANT, id: 'new' })
    expect(res.status).toBe(400)
    expect(res.text).toContain('The ID cannot be')
  })
})
