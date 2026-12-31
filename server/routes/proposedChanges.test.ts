import logger from '../../logger'
import { exampleSchemes } from '../data/fundingData/exampleData'
import FakeFundingData from '../data/fundingData/fakeFundingData'
import FundingDataError from '../data/fundingData/fundingDataError'
import type { Scheme } from '../data/fundingData/types'
import FakeValidator from '../data/validator/fakeValidator'
import type { ProposedChange, ProposedItem } from '../data/validator/types'
import ValidatorError from '../data/validator/validatorError'
import { today } from '../workbook/changes'
import { resetConfig, signedInAs } from './testutils/appSetup'
import formIn, { decoded } from './testutils/formIn'

beforeEach(() => {
  ;(['info', 'warn', 'error'] as const).forEach(level => jest.spyOn(logger, level).mockImplementation())
})

afterEach(() => {
  jest.restoreAllMocks()
  resetConfig()
})

/** The page as text to look through, with every run of spaces and new lines as one space */
const words = (html: string) => decoded(html).replace(/\s+/g, ' ')

const [loan] = exampleSchemes()
const id = '1a2b3c4d-0000-4000-8000-000000000001'
const address = `/proposed-changes/${id}`
const page = loan.url

const item = (mark: ProposedItem['mark'], published: unknown, ...values: Array<[unknown, string]>): ProposedItem => ({
  mark,
  published,
  values: values.map(([value, text]) => ({
    value,
    asRead: text,
    evidence: [{ address: page, text: `On the page: ${text}`, readBy: 'code', fetchedAt: '2026-12-30T10:01:00Z' }],
  })),
  problems: [],
})

const aChange = (changes: Partial<ProposedChange> = {}): ProposedChange => ({
  id,
  version: 2,
  state: 'waiting-for-review',
  schemeId: loan.id,
  schemeName: loan.name,
  address: page,
  reasons: ['page-changed'],
  closingDatePassed: null,
  pageGone: null,
  lastRead: null,
  foundAt: '2026-12-30T10:02:00Z',
  updatedAt: '2026-12-30T10:02:00Z',
  items: {
    closesOn: item('clear', null, ['2027-04-30', '30 April 2027']),
    amount: item('clear', loan.amount, [{ max: 300000 }, 'up to £300,000']),
    supportSpeed: item('unclear', loan.supportSpeed, [null, '<script>alert(1)</script>']),
    purposes: item('page-does-not-say', loan.purposes),
  },
  linesRemoved: ['Loans up to <b>£250,000</b>'],
  linesAdded: ['Loans up to £300,000', 'Closing date: 30 April 2027'],
  outOfDate: false,
  decision: null,
  ...changes,
})

async function signedInWith(change: ProposedChange | undefined = aChange(), level: 'view' | 'change' = 'change') {
  const validator = new FakeValidator()
  if (change) validator.proposedChanges.set(change.id, change)
  const fundingData = new FakeFundingData()
  const { agent } = await signedInAs(level, {}, { validator, fundingData })
  /** Sends the review's form as a browser would, with these changes */
  const sendForm = (html: string, changes: Record<string, string | string[]> = {}) =>
    agent
      .post(`${address}/review`)
      .type('form')
      .send({ ...formIn(html, `${address}/review`), ...changes })
  const review = async (changes: Record<string, string | string[]> = {}) =>
    sendForm((await agent.get(`${address}/review`).expect(200)).text, changes)
  /** The check page's form, ready to approve */
  const approval = async () => formIn((await agent.get(`${address}/check`).expect(200)).text, `${address}/approve`)
  const approve = async () =>
    agent
      .post(`${address}/approve`)
      .type('form')
      .send(await approval())
  const held = async () => (await fundingData.getScheme(loan.id))!
  const changeByOthers = async (changes: Partial<Scheme>) => {
    const { scheme, version } = await held()
    await fundingData.changeScheme(loan.id, { ...scheme, ...changes }, version)
  }
  const proposed = () => validator.proposedChanges.get(id)!
  return { agent, validator, fundingData, sendForm, review, approval, approve, held, changeByOthers, proposed }
}

describe('who can see and decide about proposed changes', () => {
  it('shows them to the view level, with no way to decide', async () => {
    const { agent } = await signedInWith(aChange(), 'view')

    expect((await agent.get('/').expect(200)).text).toContain('href="/proposed-changes"')
    expect((await agent.get('/proposed-changes').expect(200)).text).toContain(`href="${address}"`)
    const { text } = await agent.get(address).expect(200)
    expect(text).not.toContain(`${address}/review`)
    expect(text).not.toContain(`${address}/reject`)
    await agent.get(`${address}/review`).expect(403)
    await agent.get(`${address}/check`).expect(403)
    await agent.get(`${address}/reject`).expect(403)
  })

  it.each(['review', 'approve', 'record', 'reject'])('refuses to %s for the view level', async action => {
    const { agent, proposed, held } = await signedInWith(aChange(), 'view')
    const { _csrf } = formIn((await agent.get(address).expect(200)).text, '/sign-out')

    await agent.post(`${address}/${action}`).type('form').send({ _csrf, version: '2', reason: 'No' }).expect(403)

    expect(proposed().state).toBe('waiting-for-review')
    expect((await held()).version).toBe(1)
  })

  it('has no pages where the website has not been told where the validator is', async () => {
    const { agent } = await signedInAs('change')

    await agent.get('/proposed-changes').expect(404)
    expect((await agent.get('/').expect(200)).text).not.toContain('/proposed-changes')
  })
})

describe('the list of proposed changes', () => {
  it('says why each is there, and whether the scheme has changed since', async () => {
    const { agent, validator } = await signedInWith()
    const other = '1a2b3c4d-0000-4000-8000-000000000002'
    validator.proposedChanges.set(other, aChange({ id: other, schemeName: 'Another', items: {}, outOfDate: true }))

    const text = words((await agent.get('/proposed-changes').expect(200)).text)

    expect(text).toContain('The page has changed: Amount, Purposes, Closes on, How soon the money comes')
    expect(text).toContain('30 December 2026 at 10:02am')
    expect(text).toContain('The page has changed: only words the validator does not read as details')
    expect(text.match(/Scheme changed since/g)).toHaveLength(1)
  })

  it('says when there are none', async () => {
    const { agent } = await signedInWith(aChange({ state: 'withdrawn' }))
    expect((await agent.get('/proposed-changes').expect(200)).text).toContain('no changes waiting for review')
  })
})

describe('a proposed change', () => {
  it('shows what is published beside what the page says, and the lines that changed, as text only', async () => {
    const { agent } = await signedInWith()

    const { text } = await agent.get(address).expect(200)

    expect(words(text)).toMatch(
      /Closes on <\/th> <td [^>]*> No deadline <\/td> <td [^>]*> <p [^>]*> 30 April 2027 ?<\/p>/,
    )
    expect(words(text)).toContain('“On the page: up to £300,000”')
    expect(words(text)).toContain('The page no longer gives a value for this')
    expect(text).toContain(`href="${page}"`)
    expect(text).toContain('Loans up to &lt;b&gt;£250,000&lt;/b&gt;')
    expect(text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(text).not.toContain('<script>alert(1)')
  })

  it('shows the scheme as it is now once someone has changed it', async () => {
    const { agent, changeByOthers } = await signedInWith(aChange({ outOfDate: true }))
    await changeByOthers({ closesOn: '2027-02-01' })

    const text = words((await agent.get(address).expect(200)).text)

    expect(text).toContain('This scheme has been changed since this was found')
    expect(text).toContain('1 February 2027')
  })

  it('can only be rejected once the scheme is no longer published', async () => {
    const { agent } = await signedInWith(aChange({ schemeId: 'gone', outOfDate: true }))

    const { text } = await agent.get(address).expect(200)

    expect(text).toContain('This scheme is no longer in the published list')
    expect(text).not.toContain(`${address}/review`)
    expect(text).toContain(`${address}/reject`)
    await agent.get(`${address}/review`).expect(303).expect('Location', address)
  })

  it('shows what was published then, once it is decided, and that the words are no longer kept', async () => {
    const decision = { decidedBy: 'team-1', decidedAt: '2026-12-30T11:00:00Z', reason: null }
    const { agent, validator, changeByOthers } = await signedInWith(aChange({ state: 'approved', decision }))
    await changeByOthers({ closesOn: '2027-04-30' })

    const text = words((await agent.get(address).expect(200)).text)
    expect(text).toContain('Approved by team-1 on 30 December 2026 at 11:00am')
    expect(text).toContain('No deadline')
    expect(text).not.toContain('Review this change')

    validator.proposedChanges.set(
      id,
      aChange({ state: 'withdrawn', items: null, linesRemoved: null, linesAdded: null }),
    )
    const later = (await agent.get(address).expect(200)).text
    expect(later).toContain('There is no longer a reason for it')
    expect(later).toContain('What changed on the page is no longer kept')
  })

  it.each(['1a2b3c4d-0000-4000-8000-000000000009', 'not-an-id'])('gives "Page not found" for %s', async none => {
    const { agent } = await signedInWith()
    await agent.get(`/proposed-changes/${none}`).expect(404)
    await agent.get(`/proposed-changes/${none}/review`).expect(404)
    await agent.get(`/proposed-changes/${none}/reject`).expect(404)
  })
})

describe('reviewing a proposed change', () => {
  it('fills in what the page says clearly, and leaves the rest as it is published', async () => {
    const { agent } = await signedInWith()

    const { text } = await agent.get(`${address}/review`).expect(200)
    const form = formIn(text, `${address}/review`)

    expect(form).toMatchObject({ 'closesOn-day': '30', 'closesOn-month': '4', 'closesOn-year': '2027' })
    // The page gives no smallest amount. That does not mean there is none
    expect(form).toMatchObject({ amountMin: '25001', amountMax: '300000' })
    expect(form).toMatchObject({ supportSpeed: '1-to-3-months', purposes: loan.purposes })
    expect(form).not.toHaveProperty('checkedOn-day')
    expect(form).not.toHaveProperty('sourceType')
    expect(text).toContain('About the loan')
    expect(text).not.toContain('About the grant')
    expect(text).not.toContain('If it is a loan')
    expect(text).not.toContain('The pages give no value for this')

    const question = words(text)
      .split('app-review-question')
      .find(part => part.includes('id="amountMin"'))!
    expect(question).toContain('Published now: £25,001 to £250,000')
    expect(question).toContain('“On the page: up to £300,000”')
    const [filledIn, toDecide] = words(text).split('Left as published, for you to decide')
    expect(filledIn).toContain('href="#closesOn-day"')
    expect(toDecide.split('<form')[0]).toContain('href="#supportSpeed"')
    expect(toDecide.split('<form')[0]).toContain('href="#purposes"')
  })

  it('records today as when the status was checked, if the page gives a new one', async () => {
    const { agent } = await signedInWith(
      aChange({ items: { status: item('clear', 'open', ['closed-cyclical', 'Closed']) } }),
    )

    const form = formIn((await agent.get(`${address}/review`).expect(200)).text, `${address}/review`)

    expect(form.status).toBe('closed-cyclical')
    expect(form['statusCheckedOn-year']).toBe(today().slice(0, 4))
  })

  it('publishes nothing until it is approved, and then only what changed, as checked today', async () => {
    const { agent, fundingData, review, approve, held, proposed } = await signedInWith()
    const changeScheme = jest.spyOn(fundingData, 'changeScheme')

    const sent = await review()
    expect(sent.status).toBe(303)
    expect(sent.headers.location).toBe(`${address}/check`)
    const check = words((await agent.get(`${address}/check`).expect(200)).text)
    expect(check).toContain('£25,001 to £300,000')
    expect(check).toContain('30 April 2027')
    expect(check).not.toContain('>Purposes<')
    expect(changeScheme).not.toHaveBeenCalled()

    const approved = await approve()

    expect(approved.status).toBe(303)
    expect(approved.headers.location).toBe(`/schemes/${loan.id}`)
    expect(changeScheme).toHaveBeenCalledTimes(1)
    expect(changeScheme.mock.calls[0][1]).toEqual({
      ...loan,
      amount: { min: 25001, max: 300000 },
      closesOn: '2027-04-30',
      checkedOn: today(),
    })
    expect(changeScheme.mock.calls[0][2]).toBe(1)
    expect((await held()).version).toBe(2)
    expect(proposed()).toMatchObject({ state: 'approved', decision: { decidedBy: 'test-change', reason: null } })
    expect((await agent.get(`/schemes/${loan.id}`).expect(200)).text).toContain('The change is saved')
  })

  it('lets the person correct a value first, and shows it again when they come back', async () => {
    const { agent, review, approve, held } = await signedInWith()

    expect((await review({ amountMax: '275000', name: 'A better name' })).status).toBe(303)
    const back = formIn((await agent.get(`${address}/review?from=check`).expect(200)).text, `${address}/review`)
    expect(back).toMatchObject({ amountMax: '275000', name: 'A better name' })
    await approve()

    expect((await held()).scheme).toMatchObject({ amount: { max: 275000 }, name: 'A better name' })
  })

  it('can be approved with nothing to change but the day it was checked', async () => {
    const { agent, review, approve, held, proposed } = await signedInWith(aChange({ items: {} }))

    expect((await agent.get(address).expect(200)).text).toContain('None of the details the validator reads')
    expect((await review()).status).toBe(303)
    expect((await approve()).status).toBe(303)

    expect((await held()).scheme).toEqual({ ...loan, checkedOn: today() })
    expect(proposed().state).toBe('approved')
  })

  it('shows a mistake beside its question, with what was entered', async () => {
    const { review } = await signedInWith()

    const res = await review({ name: '', amountMax: 'lots' })

    expect(res.status).toBe(400)
    expect(res.text).toContain('href="#name"')
    expect(res.text).toMatch(/name="amountMax"[^>]*value="lots"/)
  })

  it('asks for a later date to check the scheme again if that has passed, since approving says it was checked today', async () => {
    const { agent, changeByOthers, sendForm, approve, held } = await signedInWith(aChange({ items: {} }))
    await changeByOthers({ reviewBy: '2026-01-10' })
    const { text } = await agent.get(`${address}/review`).expect(200)
    expect(words(text)).toContain('It was 10 January 2026')

    const res = await sendForm(text)
    expect(res.status).toBe(400)
    expect(res.text).toContain('Check again by: this date has passed')

    const none = { 'reviewBy-day': '', 'reviewBy-month': '', 'reviewBy-year': '' }
    expect((await sendForm(res.text, none)).status).toBe(303)
    await approve()
    expect((await held()).scheme.reviewBy ?? null).toBeNull()
  })

  it('shows the problems the API finds beside their questions, and can then be approved', async () => {
    const { fundingData, review, approve, approval, agent, proposed, sendForm } = await signedInWith()
    expect((await review({ url: 'http://www.example.com' })).status).toBe(303)
    const form = await approval()
    const problems = [{ field: 'url', code: 'https-only', message: 'must start with https://' }]
    jest.spyOn(fundingData, 'changeScheme').mockRejectedValueOnce(new FundingDataError('problems', '400', problems))

    const res = await agent.post(`${address}/approve`).type('form').send(form)

    expect(res.status).toBe(400)
    expect(res.text).toContain('Web page: must start with https://')
    expect(res.text).toContain('value="http://www.example.com"')
    expect(proposed().state).toBe('waiting-for-review')
    expect((await sendForm(res.text, { url: page })).status).toBe(303)
    expect((await approve()).status).toBe(303)
    expect(proposed().state).toBe('approved')
  })
})

describe('a review where something is out of the ordinary', () => {
  it('shows a problem about something it does not ask without a link', async () => {
    const { agent, fundingData, review, approval } = await signedInWith()
    await review()
    const form = await approval()
    const problems = [{ field: 'checkedOn', code: 'date', message: 'is in the future' }]
    jest.spyOn(fundingData, 'changeScheme').mockRejectedValueOnce(new FundingDataError('problems', '400', problems))

    const res = await agent.post(`${address}/approve`).type('form').send(form)

    expect(res.status).toBe(400)
    expect(res.text).toContain('Checked on: is in the future')
    expect(res.text).not.toContain('#checkedOn-day')
  })

  it('does not link to a page whose address is not secure', async () => {
    const { agent } = await signedInWith(aChange({ address: 'http://www.example.com' }))
    const { text } = await agent.get(`${address}/review`).expect(200)
    expect(text).not.toContain('>the page</a>')
  })
})

describe('a proposed change that is not as the person was shown it', () => {
  it('keeps what they changed if the scheme changed before they continued, and lists what both changed', async () => {
    const { agent, sendForm, changeByOthers, approve, held } = await signedInWith()
    const { text } = await agent.get(`${address}/review`).expect(200)
    await changeByOthers({ name: 'Their name', provider: 'Their provider' })

    const res = await sendForm(text, { name: 'My name', summary: 'My summary' })

    expect(res.status).toBe(409)
    const form = formIn(res.text, `${address}/review`)
    expect(form).toMatchObject({
      name: 'My name',
      summary: 'My summary',
      provider: 'Their provider',
      amountMax: '300000',
      schemeVersion: '2',
    })
    expect(words(res.text)).toContain('Name: Their name')
    expect(words(res.text)).not.toContain('Provider: Their provider')

    expect((await sendForm(res.text)).status).toBe(303)
    await approve()
    expect((await held()).scheme).toMatchObject({ name: 'My name', provider: 'Their provider' })
  })

  it('says if someone changed what was filled in from the page, and nothing about what only the page changed', async () => {
    const { agent, validator, sendForm, changeByOthers } = await signedInWith()
    const { text } = await agent.get(`${address}/review`).expect(200)
    await changeByOthers({ closesOn: '2027-02-01' })
    const items = { ...aChange().items, amount: item('clear', loan.amount, [{ max: 400000 }, 'up to £400,000']) }
    validator.proposedChanges.set(id, aChange({ version: 3, items }))

    const res = await sendForm(text, { amountMax: '275000' })

    expect(res.status).toBe(409)
    expect(formIn(res.text, `${address}/review`)).toMatchObject({ amountMax: '275000', 'closesOn-month': '4' })
    const banner = words(res.text).split('changed in the published scheme meanwhile')[1].split('</ul>')[0]
    expect(banner).toContain('Closes on: 1 February 2027')
    expect(banner).not.toContain('Amount')
  })

  it.each(['before', 'as'])('refuses an approval %s the scheme is changed by someone else', async when => {
    const { agent, fundingData, review, approval, changeByOthers, held, proposed } = await signedInWith()
    await review({ summary: 'My summary' })
    const form = await approval()
    if (when === 'before') await changeByOthers({ name: 'Their name' })
    else {
      const send = fundingData.changeScheme.bind(fundingData)
      jest.spyOn(fundingData, 'changeScheme').mockImplementationOnce(async (...args) => {
        await changeByOthers({ name: 'Their name' })
        return send(...args)
      })
    }

    const res = await agent.post(`${address}/approve`).type('form').send(form)

    expect(res.status).toBe(409)
    expect(formIn(res.text, `${address}/review`)).toMatchObject({ name: 'Their name', summary: 'My summary' })
    expect((await held()).scheme.summary).toBe(loan.summary)
    expect(proposed().state).toBe('waiting-for-review')
  })

  it('shows it again if the page changed again, with the newest value', async () => {
    const { agent, validator, review, approval, held } = await signedInWith()
    await review({ summary: 'My summary' })
    const form = await approval()
    const items = { closesOn: item('clear', null, ['2027-05-31', '31 May 2027']) }
    validator.proposedChanges.set(id, aChange({ version: 3, items }))

    await agent.get(`${address}/check`).expect(409)
    const res = await agent.post(`${address}/approve`).type('form').send(form)

    expect(res.status).toBe(409)
    expect(formIn(res.text, `${address}/review`)).toMatchObject({ 'closesOn-month': '5', summary: 'My summary' })
    expect((await held()).version).toBe(1)
  })

  it('publishes nothing if someone else has rejected it', async () => {
    const { agent, validator, review, approval, held } = await signedInWith()
    await review()
    const form = await approval()
    await validator.rejectProposedChange(id, 2, 'No', 'team-2')

    await agent.post(`${address}/approve`).type('form').send(form).expect(303).expect('Location', address)

    expect((await held()).version).toBe(1)
  })

  it('does not approve an earlier review from another tab', async () => {
    const { agent, review, approval, held } = await signedInWith()
    await review({ name: 'First' })
    const first = await approval()
    await review({ name: 'Second' })

    await agent.post(`${address}/approve`).type('form').send(first).expect(303).expect('Location', `${address}/check`)

    expect((await held()).version).toBe(1)
  })
})

describe('approving when something fails', () => {
  it('publishes once when the button is pressed twice', async () => {
    const { agent, fundingData, review, approval } = await signedInWith()
    await review()
    const form = await approval()
    const changeScheme = jest.spyOn(fundingData, 'changeScheme')
    const send = () => agent.post(`${address}/approve`).type('form').send(form)

    const results = await Promise.all([send(), send()])
    await send().expect(303)

    expect(results.map(result => result.status)).toEqual([303, 303])
    expect(changeScheme).toHaveBeenCalledTimes(1)
  })

  it('says so if it is published but not recorded, and can record it without undoing a correction', async () => {
    const { agent, validator, fundingData, review, approve, held, proposed } = await signedInWith()
    await review({ amountMax: '275000' })
    jest.spyOn(validator, 'approveProposedChange').mockRejectedValueOnce(new ValidatorError('unavailable', 'Not there'))

    const res = await approve()

    expect(res.status).toBe(303)
    expect(res.headers.location).toBe(address)
    expect((await held()).version).toBe(2)
    const { text } = await agent.get(address).expect(200)
    expect(text).toContain('Your change to the scheme is published')
    expect(text).toContain('could not record that you approved it')
    expect(text).not.toContain(`href="${address}/review"`)

    const changeScheme = jest.spyOn(fundingData, 'changeScheme')
    const form = formIn(text, `${address}/record`)
    await agent.post(`${address}/record`).type('form').send(form).expect(303).expect('Location', `/schemes/${loan.id}`)
    expect(changeScheme).not.toHaveBeenCalled()
    expect(proposed()).toMatchObject({ state: 'approved', decision: { decidedBy: 'test-change' } })
    expect((await held()).scheme.amount).toMatchObject({ max: 275000 })
    expect((await agent.get(address).expect(200)).text).not.toContain('Your change to the scheme is published')
  })

  it('asks for another review, and says so once, if the page changed again before the approval was recorded', async () => {
    const { agent, validator, review, approve } = await signedInWith()
    await review()
    jest.spyOn(validator, 'approveProposedChange').mockRejectedValueOnce(new ValidatorError('unavailable', 'Not there'))
    await approve()
    const form = formIn((await agent.get(address).expect(200)).text, `${address}/record`)
    validator.proposedChanges.set(id, aChange({ version: 3 }))

    await agent.post(`${address}/record`).type('form').send(form).expect(303).expect('Location', address)

    const { text } = await agent.get(address).expect(200)
    expect(text).toContain('there was something new to decide about since')
    expect(text).toContain(`href="${address}/review"`)
    expect((await agent.get(address).expect(200)).text).not.toContain('Your change to the scheme is published')
    await agent.post(`${address}/record`).type('form').send(form).expect(303).expect('Location', address)
  })

  it('can be tried again if the API does not answer', async () => {
    const { agent, fundingData, review, approval, proposed } = await signedInWith()
    await review()
    const form = await approval()
    jest.spyOn(fundingData, 'changeScheme').mockRejectedValueOnce(new FundingDataError('unavailable', 'Not there'))
    const send = () => agent.post(`${address}/approve`).type('form').send(form)

    expect((await send()).status).toBeGreaterThanOrEqual(500)
    expect(proposed().state).toBe('waiting-for-review')
    await send().expect(303).expect('Location', `/schemes/${loan.id}`)
    expect(proposed().state).toBe('approved')
  })
})

describe('rejecting a proposed change', () => {
  const reject = async (agent: Awaited<ReturnType<typeof signedInWith>>['agent'], reason: string) => {
    const form = formIn((await agent.get(`${address}/reject`).expect(200)).text, `${address}/reject`)
    return agent
      .post(`${address}/reject`)
      .type('form')
      .send({ ...form, reason })
  }

  it('needs a reason, records who and why, and leaves the scheme as it is', async () => {
    const { agent, held, proposed } = await signedInWith()

    expect((await reject(agent, ' ')).status).toBe(400)
    const long = await reject(agent, 'a'.repeat(501))
    expect(long.status).toBe(400)
    expect(long.text).toContain('Enter a reason of 500 characters or fewer')
    const res = await reject(agent, 'Only\r\nreworded')

    expect(res.status).toBe(303)
    expect(proposed()).toMatchObject({
      state: 'rejected',
      decision: { decidedBy: 'test-change', reason: 'Only\nreworded' },
    })
    expect((await held()).version).toBe(1)
    expect(words((await agent.get(address).expect(200)).text)).toContain('Rejected by test-change')
  })

  it('keeps the reason but rejects nothing if the page has changed again', async () => {
    const { agent, validator, proposed } = await signedInWith()
    const form = formIn((await agent.get(`${address}/reject`).expect(200)).text, `${address}/reject`)
    validator.proposedChanges.set(id, aChange({ version: 3 }))

    const res = await agent
      .post(`${address}/reject`)
      .type('form')
      .send({ ...form, reason: 'Only reworded' })

    expect(res.status).toBe(409)
    expect(res.text).toContain('it has not been rejected')
    expect(res.text).toContain('Only reworded')
    expect(proposed().state).toBe('waiting-for-review')
  })
})

describe('a scheme that may have closed', () => {
  const none = { items: {}, linesRemoved: [], linesAdded: [] }
  const lastRead = { readAt: '2026-12-23T09:00:00Z', lines: ['Growth <b>loan</b>', 'Apply by 31 January'] }
  const datePassed = (changes: Partial<ProposedChange> = {}) =>
    aChange({ ...none, reasons: ['closing-date-passed'], closingDatePassed: '2026-01-31', lastRead, ...changes })
  const gone = (changes: Partial<ProposedChange> = {}) =>
    aChange({
      ...none,
      reasons: ['page-gone'],
      pageGone: { sentToHomePage: false, foundAt: '2026-12-30T10:01:00Z' },
      lastRead,
      ...changes,
    })
  const inYears = (years: number) => String(Number(today().slice(0, 4)) + years)

  async function toClose(change: ProposedChange) {
    const all = await signedInWith(change)
    const close = `${address}/close`
    const decide = async (answers: Record<string, string>) =>
      all.agent
        .post(close)
        .type('form')
        .send({ ...formIn((await all.agent.get(close).expect(200)).text, close), ...answers })
    return { ...all, close, decide }
  }

  it('is on the list with each reason', async () => {
    const { agent } = await signedInWith(
      aChange({ reasons: ['page-changed', 'page-gone', 'closing-date-passed'], closingDatePassed: '2026-01-31' }),
    )

    const text = words((await agent.get('/proposed-changes').expect(200)).text)

    expect(text).toContain('The page has gone')
    expect(text).toContain('The closing date has passed: 31 January 2026')
    expect(text).toContain('The page has changed: Amount')
  })

  it('says why, and shows what the page last said as text only', async () => {
    const { agent } = await signedInWith(gone())

    const { text } = await agent.get(address).expect(200)

    expect(words(text)).toContain('The site says there is no such page. This was found on 30 December 2026')
    expect(words(text)).toContain('Read on 23 December 2026')
    expect(text).toContain('Growth &lt;b&gt;loan&lt;/b&gt;')
    expect(text).not.toContain('Details that differ')
    expect(text).not.toContain('Words that changed on the page')
    expect(text).toContain(`href="${address}/close"`)
    expect(text).toContain(`href="${address}/reject"`)
  })

  it.each([
    [{ pageGone: { sentToHomePage: true, foundAt: '2026-12-30T10:01:00Z' } }, 'sends the reader to its home page'],
    [{ lastRead: null }, 'The validator has not read this page before'],
    [{ lastRead: { readAt: '2026-12-23T09:00:00Z', lines: null } }, 'What it said is no longer kept'],
  ])('says what is known about the page: %j', async (changes, expected) => {
    const { agent } = await signedInWith(gone(changes))
    expect(words((await agent.get(address).expect(200)).text)).toContain(expected)
  })

  it('chooses nothing for the person, and needs an answer', async () => {
    const { agent, close, decide, held } = await toClose(datePassed())
    expect(formIn((await agent.get(close).expect(200)).text, close)).not.toHaveProperty('decision')

    const res = await decide({})

    expect(res.status).toBe(400)
    expect(res.text).toContain('href="#decision"')
    expect((await held()).version).toBe(1)
  })

  it.each(['closed-cyclical', 'closed-permanent'])('is closed as %s only once it is approved', async decision => {
    const { agent, decide, approve, held, proposed } = await toClose(datePassed())

    const res = await decide({ decision })
    expect(res.status).toBe(303)
    expect(res.headers.location).toBe(`${address}/check`)
    const { text } = await agent.get(`${address}/check`).expect(200)
    expect(text).toContain(`href="${address}/close?from=check"`)
    expect((await held()).scheme.status).toBe('open')

    expect((await approve()).status).toBe(303)

    expect((await held()).scheme).toEqual({
      ...loan,
      status: decision,
      statusCheckedOn: today(),
      checkedOn: today(),
    })
    expect(proposed()).toMatchObject({ state: 'approved', decision: { decidedBy: 'test-change' } })
  })

  it('shows the decision again when the person comes back to it', async () => {
    const { agent, close, decide } = await toClose(datePassed())
    await decide({ decision: 'closed-permanent' })
    const { text } = await agent.get(`${close}?from=check`).expect(200)
    const form = formIn(text, close)
    expect(form.decision).toBe('closed-permanent')
    // Not the published date and page, which the person did not enter
    expect(form['closesOn-day'] ?? '').toBe('')
    expect(form.url ?? '').toBe('')
  })

  it('says so if the scheme changed before the person came back to it', async () => {
    const { agent, close, decide, changeByOthers } = await toClose(datePassed())
    await decide({ decision: 'closed-permanent' })
    await changeByOthers({ name: 'Another name' })

    const { text } = await agent.get(`${close}?from=check`).expect(409)

    expect(text).toContain('nothing has been saved')
    expect(formIn(text, close).decision).toBe('closed-permanent')
  })

  it('stays open if the person says so, even if the page says it is closed', async () => {
    const { agent, decide } = await toClose(
      datePassed({
        reasons: ['page-changed', 'closing-date-passed'],
        items: { status: item('clear', 'open', ['closed-cyclical', 'Closed']) },
      }),
    )
    const res = await decide({ decision: 'open' })
    const { text } = await agent.get(res.headers.location).expect(200)
    expect(formIn(text, `${address}/review`).status).toBe('open')
  })

  it('can still be open, with a new closing date', async () => {
    const { decide, approve, held } = await toClose(datePassed())
    const passed = { decision: 'open', 'closesOn-day': '31', 'closesOn-month': '1', 'closesOn-year': '2026' }
    const refused = await decide(passed)
    expect(refused.status).toBe(400)
    expect(refused.text).toContain('The new closing date must be today or later')
    expect((await decide({ ...passed, 'closesOn-month': '13' })).text).toContain('must be a real date')

    expect((await decide({ ...passed, 'closesOn-year': inYears(1) })).status).toBe(303)
    await approve()

    expect((await held()).scheme).toMatchObject({
      status: 'open',
      statusCheckedOn: today(),
      closesOn: `${inYears(1)}-01-31`,
      url: loan.url,
    })
  })

  it('can still be open with no closing date', async () => {
    const { decide, approve, changeByOthers, held } = await toClose(datePassed())
    await changeByOthers({ closesOn: '2026-01-31' })

    expect((await decide({ decision: 'open' })).status).toBe(303)
    await approve()

    expect((await held()).scheme.closesOn ?? null).toBeNull()
  })

  it('can still be open at a new page, which cannot be the one that has gone', async () => {
    const { decide, approve, held } = await toClose(gone())
    expect((await decide({ decision: 'open' })).text).toContain('Enter the address of the scheme’s new web page')
    const notSecure = await decide({ decision: 'open', url: 'www.example.com/new' })
    expect(notSecure.status).toBe(400)
    expect(notSecure.text).toContain('must start with https://')
    const same = await decide({ decision: 'open', url: `${page}#apply` })
    expect(same.status).toBe(400)
    expect(words(same.text)).toContain('This is the page that has gone')

    expect((await decide({ decision: 'open', url: 'https://www.example.com/new' })).status).toBe(303)
    await approve()

    expect((await held()).scheme).toMatchObject({ status: 'open', url: 'https://www.example.com/new' })
  })

  it('has what changed on the page reviewed too, before it is approved', async () => {
    const { agent, decide, sendForm, approve, held } = await toClose(
      aChange({ reasons: ['page-changed', 'closing-date-passed'], closingDatePassed: '2026-01-31', lastRead }),
    )

    const res = await decide({ decision: 'closed-cyclical' })

    expect(res.headers.location).toBe(`${address}/review?from=check`)
    const { text } = await agent.get(res.headers.location).expect(200)
    const form = formIn(text, `${address}/review`)
    expect(form).toMatchObject({ status: 'closed-cyclical', amountMax: '300000' })
    expect(text).toContain('Words that changed on the page')

    // It cannot be approved by going straight to the check page
    await agent.get(`${address}/check`).expect(303).expect('Location', res.headers.location)
    await agent
      .post(`${address}/approve`)
      .type('form')
      .send({ ...form, check: 'none' })
      .expect(303)
    expect((await held()).version).toBe(1)
    expect((await sendForm(text)).headers.location).toBe(`${address}/check`)
    await approve()
    expect((await held()).scheme).toMatchObject({ status: 'closed-cyclical', amount: { max: 300000 } })
  })

  it('offers a closing date that the page now gives', async () => {
    const { agent, close } = await toClose(
      aChange({ reasons: ['page-changed', 'closing-date-passed'], closingDatePassed: '2026-01-31' }),
    )
    const form = formIn((await agent.get(close).expect(200)).text, close)
    expect(form).toMatchObject({ 'closesOn-day': '30', 'closesOn-month': '4', 'closesOn-year': '2027' })
    expect(form).not.toHaveProperty('decision')
  })

  it('asks for a later date to check it again if that has passed', async () => {
    const { decide, changeByOthers } = await toClose(datePassed())
    await changeByOthers({ reviewBy: '2026-01-10' })

    const res = await decide({ decision: 'closed-permanent' })

    expect(res.status).toBe(400)
    expect(res.text).toContain('Check again by: this date has passed')
    expect(formIn(res.text, `${address}/review`).status).toBe('closed-permanent')
  })

  it('saves nothing if the scheme or its page changed while the person was deciding', async () => {
    const { agent, close, changeByOthers, held } = await toClose(datePassed())
    const form = formIn((await agent.get(close).expect(200)).text, close)
    await changeByOthers({ name: 'Another name' })

    const res = await agent
      .post(close)
      .type('form')
      .send({ ...form, decision: 'closed-permanent' })

    expect(res.status).toBe(409)
    expect(res.text).toContain('nothing has been saved')
    expect(formIn(res.text, close).decision).toBe('closed-permanent')
    expect((await held()).scheme.status).toBe('open')
  })

  it('does not ask once someone has closed it', async () => {
    const { agent, close, changeByOthers } = await toClose(datePassed({ outOfDate: true }))
    await changeByOthers({ status: 'closed-permanent' })

    await agent.get(close).expect(303).expect('Location', address)
    const { text } = await agent.get(address).expect(200)
    expect(text).toContain('Someone has closed this scheme')
    expect(text).not.toContain(`href="${close}"`)
    expect(text).toContain(`href="${address}/review"`)
  })

  it('does not ask if only the page has changed', async () => {
    const { agent } = await signedInWith()
    await agent.get(`${address}/close`).expect(303).expect('Location', address)
  })

  it('is refused to the view level', async () => {
    const { agent } = await signedInWith(datePassed(), 'view')
    await agent.get(`${address}/close`).expect(403)
    const { _csrf } = formIn((await agent.get(address).expect(200)).text, '/sign-out')
    await agent
      .post(`${address}/close`)
      .type('form')
      .send({ _csrf, version: '2', schemeVersion: '1', decision: 'closed-permanent' })
      .expect(403)
  })

  it('can be rejected, which says when it would come back', async () => {
    const { agent } = await signedInWith(datePassed())
    expect(words((await agent.get(`${address}/reject`).expect(200)).text)).toContain('another closing date passes')
  })
})
