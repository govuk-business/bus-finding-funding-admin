import request from 'supertest'
import logger from '../../logger'
import FakeFundingData from '../data/fundingData/fakeFundingData'
import FundingDataError from '../data/fundingData/fundingDataError'
import { exampleLists, exampleSchemes } from '../data/fundingData/exampleData'
import { toForm } from '../schemes/form'
import { appWithAllRoutes, csrfTokenIn, resetConfig, signedInAs } from './testutils/appSetup'

beforeEach(() => {
  ;(['info', 'warn', 'error'] as const).forEach(level => jest.spyOn(logger, level).mockImplementation())
})

afterEach(() => {
  jest.restoreAllMocks()
  resetConfig()
})

const loan = exampleSchemes()[0]
const lists = exampleLists()
const SAVE_BUTTON = /Save the changes/

type Agent = Awaited<ReturnType<typeof signedInAs>>['agent']

async function signedIn(level: 'change' | 'view' = 'change') {
  const fundingData = new FakeFundingData()
  const { agent } = await signedInAs(level, {}, { fundingData })
  return { agent, fundingData }
}

/** Sends the change form, with the scheme's own values and the changes given */
async function sendChange(agent: Agent, changes: Record<string, string | string[]>, id = loan.id) {
  const page = await agent.get(`/schemes/${id}/change`).expect(200)
  const version = /name="version" value="(\d+)"/.exec(page.text)![1]
  return agent
    .post(`/schemes/${id}/change`)
    .type('form')
    .send({ ...toForm(loan, null, lists), ...changes, _csrf: csrfTokenIn(page.text), version })
}

/** What the check page's save button sends */
const saveForm = (html: string) => ({ _csrf: csrfTokenIn(html), check: /name="check" value="([^"]+)"/.exec(html)?.[1] })

async function save(agent: Agent, id = loan.id) {
  const check = await agent.get(`/schemes/${id}/check`).expect(200)
  return agent.post(`/schemes/${id}/save`).type('form').send(saveForm(check.text))
}

describe('who can change a scheme', () => {
  it('needs the person to be signed in', async () => {
    await request(appWithAllRoutes()).get(`/schemes/${loan.id}/change`).expect(302)
  })

  it.each(['change', 'close', 'check'])('refuses the %s page to someone who can only view', async page => {
    const { agent } = await signedIn('view')
    await agent.get(`/schemes/${loan.id}/${page}`).expect(403)
    const scheme = await agent.get(`/schemes/${loan.id}`).expect(200)
    expect(scheme.text).not.toContain('Change this scheme')
  })
})

describe('changing a scheme', () => {
  it('shows the form filled in with the scheme as it is', async () => {
    const { agent } = await signedIn()
    const page = await agent.get(`/schemes/${loan.id}/change`).expect(200)
    expect(page.text).toContain(`value="${loan.name}"`)
    expect(page.text).toContain('About the loan')
    expect(page.text).not.toContain('About the grant')
    expect(page.text).toMatch(/name="checkedOn-year"[^>]*value="2026"/)
  })

  it('shows what will change, and saves it only when the person confirms', async () => {
    const { agent, fundingData } = await signedIn()
    const sent = await sendChange(agent, { name: 'A better name' })
    expect(sent.status).toBe(303)
    expect(sent.headers.location).toBe(`/schemes/${loan.id}/check`)

    const check = await agent.get(`/schemes/${loan.id}/check`).expect(200)
    expect(check.text).toMatch(
      new RegExp(
        `Name</th>\\s*<td class="govuk-table__cell">\\s*${loan.name}\\s*</td>\\s*<td class="govuk-table__cell">\\s*A better name`,
      ),
    )
    expect(check.text).not.toContain('>Amount<')
    expect((await fundingData.getScheme(loan.id))?.scheme.name).toBe(loan.name)

    await agent.post(`/schemes/${loan.id}/save`).type('form').send(saveForm(check.text)).expect(303)
    const saved = await fundingData.getScheme(loan.id)
    expect(saved).toMatchObject({ version: 2, scheme: { ...loan, name: 'A better name' } })

    const page = await agent.get(`/schemes/${loan.id}`).expect(200)
    expect(page.text).toContain('The change is saved')
    const again = await agent.get(`/schemes/${loan.id}`).expect(200)
    expect(again.text).not.toContain('The change is saved')
  })

  it('changes nothing it was not asked to, and keeps what the form does not show', async () => {
    const fundingData = new FakeFundingData([{ ...loan, areas: { localAuthorities: [] }, sectors: [] }])
    const { agent } = await signedInAs('change', {}, { fundingData })
    const change = jest.spyOn(fundingData, 'changeScheme')
    expect((await sendChange(agent, { name: 'A better name', sectors: [], localAuthorities: '' })).status).toBe(303)
    expect((await save(agent)).status).toBe(303)
    const sent = change.mock.calls[0][1]
    expect(sent).toEqual({ ...loan, areas: { localAuthorities: [] }, sectors: [], name: 'A better name' })
    expect(sent).not.toHaveProperty('sourceType')
  })

  it('shows each problem next to its field, and keeps what the person entered', async () => {
    const { agent } = await signedIn()
    const res = await sendChange(agent, { name: ' ', 'checkedOn-day': '31', 'checkedOn-month': '2', amountMin: 'lots' })
    expect(res.status).toBe(400)
    expect(res.text).toContain('Error: Change')
    expect(res.text).toContain('href="#name"')
    expect(res.text).toContain('href="#checkedOn-day"')
    expect(res.text).toContain('href="#amountMin"')
    expect(res.text).toContain('Checked on must be a real date')
    expect(res.text).toMatch(/name="amountMin"[^>]*value="lots"/)
  })

  it('shows the problems the API finds when saving, next to their fields', async () => {
    const { agent, fundingData } = await signedIn()
    expect((await sendChange(agent, { url: 'http://www.example.com' })).status).toBe(303)
    const check = await agent.get(`/schemes/${loan.id}/check`).expect(200)
    fundingData.failNextWith(
      new FundingDataError('problems', 'The funding data API returned 400', [
        { field: 'url', code: 'https-only', message: 'must start with https://' },
        { code: 'whole', message: 'Something about the whole scheme' },
      ]),
    )
    const res = await agent.post(`/schemes/${loan.id}/save`).type('form').send(saveForm(check.text))
    expect(res.status).toBe(400)
    expect(res.text).toContain('href="#url"')
    expect(res.text).toContain('Web page: must start with https://')
    expect(res.text).toContain('Something about the whole scheme')
    expect(res.text).toContain('value="http://www.example.com"')
  })

  it('does not overwrite a change someone else made since the form was shown, and shows the latest version', async () => {
    const { agent, fundingData } = await signedIn()
    const page = await agent.get(`/schemes/${loan.id}/change`).expect(200)
    await fundingData.changeScheme(loan.id, { ...loan, name: 'Changed by someone else' }, 1)
    const res = await agent
      .post(`/schemes/${loan.id}/change`)
      .type('form')
      .send({ ...toForm(loan, null, lists), name: 'Mine', _csrf: csrfTokenIn(page.text), version: '1' })
      .expect(409)
    expect(res.text).toContain('Someone else changed this scheme while you were working on it')
    expect(res.text).toContain('value="Changed by someone else"')
    expect((await fundingData.getScheme(loan.id))?.scheme.name).toBe('Changed by someone else')
  })

  it('does not overwrite a change someone else made between the check and the save', async () => {
    const { agent, fundingData } = await signedIn()
    expect((await sendChange(agent, { name: 'Mine' })).status).toBe(303)
    const check = await agent.get(`/schemes/${loan.id}/check`).expect(200)
    await fundingData.changeScheme(loan.id, { ...loan, name: 'Changed by someone else' }, 1)
    const res = await agent.post(`/schemes/${loan.id}/save`).type('form').send(saveForm(check.text))
    expect(res.status).toBe(409)
    expect(res.text).toContain('Someone else changed this scheme')
    expect((await fundingData.getScheme(loan.id))?.scheme.name).toBe('Changed by someone else')
  })

  it('saves once, however many times the button is pressed', async () => {
    const { agent, fundingData } = await signedIn()
    expect((await sendChange(agent, { name: 'Mine' })).status).toBe(303)
    const check = await agent.get(`/schemes/${loan.id}/check`).expect(200)
    const change = jest.spyOn(fundingData, 'changeScheme')
    const send = () => agent.post(`/schemes/${loan.id}/save`).type('form').send(saveForm(check.text))
    await send().expect(303)
    await send().expect(303).expect('Location', `/schemes/${loan.id}`)
    expect(change).toHaveBeenCalledTimes(1)
  })

  it('says there is nothing to save when nothing shown has changed', async () => {
    const { agent } = await signedIn()
    expect((await sendChange(agent, {})).status).toBe(303)
    const check = await agent.get(`/schemes/${loan.id}/check`).expect(200)
    expect(check.text).toContain('there is nothing to save')
    expect(check.text).not.toMatch(SAVE_BUTTON)
  })

  it('takes local authorities and counties by name, one to a line', async () => {
    const { agent, fundingData } = await signedIn()
    const change = jest.spyOn(fundingData, 'changeScheme')
    expect(
      (await sendChange(agent, { countries: 'England', localAuthorities: 'amber valley\nE07000033\n' })).status,
    ).toBe(303)
    expect((await save(agent)).status).toBe(303)
    expect(change.mock.calls[0][1].areas).toEqual({
      countries: ['England'],
      localAuthorities: ['E07000032', 'E07000033'],
    })
  })

  it('says which local authorities it does not know', async () => {
    const { agent } = await signedIn()
    const res = await sendChange(agent, { localAuthorities: 'Amber Valley\nNowhere at all' })
    expect(res.status).toBe(400)
    expect(res.text).toContain('Nowhere at all is not on the list. Check the spelling, or use its code')
  })

  it('goes back from the check page to the form with what the person entered', async () => {
    const { agent } = await signedIn()
    expect((await sendChange(agent, { name: 'Mine' })).status).toBe(303)
    const check = await agent.get(`/schemes/${loan.id}/check`).expect(200)
    expect(check.text).toContain(`/schemes/${loan.id}/change?from=check`)
    const back = await agent.get(`/schemes/${loan.id}/change?from=check`).expect(200)
    expect(back.text).toContain('value="Mine"')
  })

  it('starts again from the scheme as it is after the person cancels', async () => {
    const { agent } = await signedIn()
    expect((await sendChange(agent, { name: 'Mine' })).status).toBe(303)
    const page = await agent.get(`/schemes/${loan.id}/change`).expect(200)
    expect(page.text).toContain(`value="${loan.name}"`)
  })

  it('shows one ticked box as ticked, and not others whose code contains it', async () => {
    const { agent } = await signedIn()
    const res = await sendChange(agent, { sectors: 'specialist-engineering', name: '' })
    expect(res.status).toBe(400)
    expect(res.text).toMatch(/value="specialist-engineering" checked/)
    expect(res.text).not.toMatch(/value="engineering" checked/)
  })

  it('shows "Not known" as chosen where there is no answer', async () => {
    const { agent } = await signedIn()
    const page = await agent.get(`/schemes/${loan.id}/change`).expect(200)
    expect(page.text).toMatch(/name="premisesRequired" type="radio" value="" checked/)
    expect(page.text).toMatch(/name="supportSpeed" type="radio" value="1-to-3-months" checked/)
    expect(page.text).not.toMatch(/name="supportSpeed" type="radio" value="" checked/)
  })

  it('does not show a change to save once someone else has changed the scheme', async () => {
    const { agent, fundingData } = await signedIn()
    expect((await sendChange(agent, { name: 'Mine' })).status).toBe(303)
    await fundingData.changeScheme(loan.id, { ...loan, name: 'Changed by someone else' }, 1)
    const check = await agent.get(`/schemes/${loan.id}/check`).expect(409)
    expect(check.text).toContain('Someone else changed this scheme')
    expect(check.text).not.toMatch(SAVE_BUTTON)
  })

  it('does not save a different change from a check page in another tab', async () => {
    const { agent, fundingData } = await signedIn()
    expect((await sendChange(agent, { name: 'First' })).status).toBe(303)
    const firstCheck = await agent.get(`/schemes/${loan.id}/check`).expect(200)
    expect((await sendChange(agent, { name: 'Second' })).status).toBe(303)
    const change = jest.spyOn(fundingData, 'changeScheme')
    await agent
      .post(`/schemes/${loan.id}/save`)
      .type('form')
      .send(saveForm(firstCheck.text))
      .expect(303)
      .expect('Location', `/schemes/${loan.id}/check`)
    expect(change).not.toHaveBeenCalled()
  })

  it('saves once when the button is pressed twice before the first has finished', async () => {
    const { agent, fundingData } = await signedIn()
    expect((await sendChange(agent, { name: 'Mine' })).status).toBe(303)
    const check = await agent.get(`/schemes/${loan.id}/check`).expect(200)
    const change = jest.spyOn(fundingData, 'changeScheme')
    const send = () => agent.post(`/schemes/${loan.id}/save`).type('form').send(saveForm(check.text))
    const results = await Promise.all([send(), send()])
    expect(results.map(result => result.status)).toEqual([303, 303])
    expect(change).toHaveBeenCalledTimes(1)
  })

  it('says there is no such page for a scheme that does not exist', async () => {
    const { agent } = await signedIn()
    await agent.get('/schemes/no_such_scheme/change').expect(404)
  })
})

describe('closing a scheme', () => {
  async function sendClose(agent: Agent, values: Record<string, string>) {
    const page = await agent.get(`/schemes/${loan.id}/close`).expect(200)
    return agent
      .post(`/schemes/${loan.id}/close`)
      .type('form')
      .send({ ...values, _csrf: csrfTokenIn(page.text), version: '1' })
  }

  it('closes it with the status chosen, the date checked and the scheme that replaces it', async () => {
    jest.useFakeTimers({ now: new Date('2026-12-18T12:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] })
    const { agent, fundingData } = await signedIn()
    const replacement = exampleSchemes()[1].id
    expect((await sendClose(agent, { status: 'closed-permanent', replacedBy: replacement })).status).toBe(303)
    const check = await agent.get(`/schemes/${loan.id}/check`).expect(200)
    expect(check.text).toContain('Closed permanently')
    expect(check.text).toContain(`/schemes/${loan.id}/close?from=check`)
    const back = await agent.get(`/schemes/${loan.id}/close?from=check`).expect(200)
    expect(back.text).toMatch(/value="closed-permanent" checked/)
    await agent.post(`/schemes/${loan.id}/save`).type('form').send(saveForm(check.text)).expect(303)

    const { scheme } = (await fundingData.getScheme(loan.id))!
    expect(scheme).toMatchObject({ status: 'closed-permanent', statusCheckedOn: '2026-12-18', replacedBy: replacement })
    // Before the clock is put back, because a sign-in made on the date set would otherwise have ended
    const list = await agent.get('/schemes').expect(200)
    jest.useRealTimers()
    expect(list.text).toContain('Closed permanently')
  })

  it('needs the status, and a replacement that exists and is not the scheme itself', async () => {
    const { agent } = await signedIn()
    const none = await sendClose(agent, { replacedBy: 'no_such_scheme' })
    expect(none.status).toBe(400)
    expect(none.text).toContain('href="#status"')
    expect(none.text).toContain('There is no scheme with that ID')
    const itself = await sendClose(agent, { status: 'closed-cyclical', replacedBy: loan.id })
    expect(itself.status).toBe(400)
    expect(itself.text).toContain('A scheme cannot replace itself')
  })

  it('says a closed scheme is already closed, and does not offer to close it', async () => {
    const closed = exampleSchemes().find(scheme => scheme.status === 'closed-cyclical')!
    const { agent } = await signedIn()
    const page = await agent.get(`/schemes/${closed.id}/close`).expect(200)
    expect(page.text).toContain('This scheme is already closed')
    const schemePage = await agent.get(`/schemes/${closed.id}`).expect(200)
    expect(schemePage.text).not.toContain('Close this scheme')
  })
})
