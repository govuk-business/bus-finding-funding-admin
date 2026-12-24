import logger from '../../logger'
import FakeFundingData from '../data/fundingData/fakeFundingData'
import FakeValidator from '../data/validator/fakeValidator'
import type { AiReading, Draft, DraftItem } from '../data/validator/types'
import FundingDataError from '../data/fundingData/fundingDataError'
import ValidatorError from '../data/validator/validatorError'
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

const draftId = '1a2b3c4d-0000-4000-8000-000000000001'
const page = 'https://www.example.org/growth-grant'
const review = `/drafts/${draftId}/review`

const evidence = (text: string) => ({ address: page, text, readBy: 'code', fetchedAt: '2026-12-22T10:01:00Z' })
const item = (mark: DraftItem['mark'], ...values: Array<[value: unknown, text: string]>): DraftItem => ({
  mark,
  values: values.map(([value, text]) => ({ value, asRead: text, evidence: [evidence(`On the page: ${text}`)] })),
  problems: [],
  correction: null,
  answered: false,
})

function aDraft(changes: Partial<Draft> = {}): Draft {
  const undecided = item('for-person-to-decide')
  const notSaid = item('page-does-not-say')
  return {
    id: draftId,
    version: 3,
    state: 'waiting-for-review',
    pages: [{ checkId: '1a2b3c4d-0000-4000-8000-000000000002', address: page, fetchedAt: '2026-12-22T10:01:00Z' }],
    builtAt: '2026-12-22T10:02:00Z',
    likelyMatches: {
      published: [{ id: 'old-grant', name: 'Old Growth Grant', provider: 'Example Council', reason: 'similar-name' }],
      waitingForReview: [],
    },
    items: {
      id: undecided,
      type: item('clear', ['grant', 'Grant']),
      name: item('clear', ['Growth Grant', 'Growth Grant']),
      provider: item('clear', ['Example Council', 'Example Council']),
      summary: item('clear', ['Money to grow', 'Money to grow']),
      url: item('clear', [page, page]),
      status: item('clear', ['open', 'Open']),
      checkedOn: undecided,
      eligibility: undecided,
      sectors: undecided,
      purposes: undecided,
      businessStages: undecided,
      legalStructures: undecided,
      areas: notSaid,
      amount: item('unclear', [{ max: 5000 }, 'up to £5,000'], [null, '<script>alert(1)</script>']),
      closesOn: notSaid,
      supportSpeed: item('unclear', ['1-to-3-months', '6 weeks']),
      replacedBy: undecided,
    },
    parts: [
      {
        heading: 'Who can apply',
        mayAnswer: ['sectors', 'eligibility'],
        evidence: evidence('Small <b>firms</b> only'),
      },
    ],
    suggestedId: 'example-council-growth-grant',
    missing: ['eligibility'],
    ...changes,
  }
}

async function signedInWith(draft: Draft | undefined, level: 'view' | 'change' = 'change') {
  const validator = new FakeValidator()
  if (draft) validator.drafts.set(draft.id, draft)
  const fundingData = new FakeFundingData()
  const { agent } = await signedInAs(level, {}, { validator, fundingData })
  /** Opens the review and sends its form back as a browser would, with these changes */
  const send = async (changes: Record<string, string | string[] | undefined> = {}) => {
    const { text } = await agent.get(review).expect(200)
    return agent
      .post(review)
      .type('form')
      .send({ ...formIn(text, review), next: 'later', ...changes })
  }
  const held = () => validator.drafts.get(draftId)!
  return { agent, validator, fundingData, send, held }
}

const EVERY_BLANK = {
  eligibility: 'Based in Derbyshire',
  blank: ['sectors', 'purposes', 'businessStages', 'legalStructures', 'areas', 'amountMin', 'amountMax', 'closesOn'],
  supportSpeed: '',
}

describe('reviewing a draft', () => {
  it('is offered from the draft, and only to the change level', async () => {
    const change = await signedInWith(aDraft())
    const view = await signedInWith(aDraft(), 'view')

    expect((await change.agent.get(`/drafts/${draftId}`).expect(200)).text).toContain(`href="${review}"`)
    expect((await view.agent.get(`/drafts/${draftId}`).expect(200)).text).not.toContain(`href="${review}"`)
    await view.agent.get(review).expect(403)
    await view.agent.get(`${review}/check`).expect(403)
    await view.agent.get(`/drafts/${draftId}/pages/new`).expect(403)
  })

  it('shows each question with what was found beside it, as text only', async () => {
    const { agent } = await signedInWith(aDraft())

    const { text } = await agent.get(review).expect(200)
    const questions = words(text).split('app-review-question')
    const question = (id: string) => questions.find(part => part.includes(`id="${id}"`))!

    expect(question('name')).toContain('“On the page: Growth Grant”')
    expect(question('name')).toContain(`href="${page}"`)
    expect(question('sectors')).toContain('May help: Who can apply')
    expect(question('sectors')).toContain('Open to every sector')
    expect(question('replacedBy')).toContain('The pages give no value for this.')
    expect(question('id')).toContain('Suggested from the provider and the name')
    expect(question('amountMin')).toContain('Unclear')
    expect(question('amountMin')).toContain('No smallest amount')
    expect(question('amountMin')).toContain('No largest amount')
    expect(text).not.toContain('<script>alert(1)')
    expect(text).not.toContain('<b>firms')
    expect(text).toContain('Small &lt;b&gt;firms&lt;/b&gt; only')
    expect(text).toContain('Old Growth Grant')
    expect(text).not.toContain('name="sourceType"')
  })

  it('has the same hints and choices as the form that adds a scheme, but does not choose "Not known" for something unclear', async () => {
    const { agent } = await signedInWith(aDraft())
    const notKnown = (html: string, name: string) =>
      new RegExp(`name="${name}" type="radio" value=""( checked)?> <label [^>]*> Not known </label>`).exec(words(html))

    const reviewed = (await agent.get(review).expect(200)).text
    const added = (await agent.get('/schemes/new').expect(200)).text

    ;[reviewed, added].forEach(html => {
      expect(html).toContain('For example, 27 3 2026')
      expect(notKnown(html, 'premisesTenure')?.[1]).toBe(' checked')
      expect(notKnown(html, 'supportSpeed')).not.toBeNull()
    })
    expect(notKnown(reviewed, 'supportSpeed')![1]).toBeUndefined()
    expect(notKnown(added, 'supportSpeed')![1]).toBe(' checked')
    expect(added).toContain('Leave them all unticked if it is open to any')
    expect(added).not.toContain('app-review-question')
    expect(added).not.toContain('name="blank"')
  })

  it('saves the answers with the draft, and shows them again', async () => {
    const { agent, send, held } = await signedInWith(aDraft())

    await send({ name: 'Better name', blank: 'closesOn', amountMax: '5000' }).then(res => {
      expect(res.status).toBe(303)
      expect(res.headers.location).toBe(review)
    })

    expect(held().version).toBe(4)
    expect(held().items.name.correction).toBe('Better name')
    expect(held().items.closesOn).toMatchObject({ answered: true, correction: null })
    expect(held().items.amount.correction).toEqual({ max: 5000 })
    expect(held().items.sectors.answered).toBe(false)
    expect(held().items.provider.answered).toBe(false)
    const { text } = await agent.get(review).expect(200)
    expect(text).toContain('Your answers are saved')
    expect(formIn(text, review)).toMatchObject({
      name: 'Better name',
      blank: 'closesOn',
      amountMax: '5000',
      version: '4',
    })
    expect((await agent.get(review)).text).not.toContain('Your answers are saved')
    const draft = words((await agent.get(`/drafts/${draftId}`)).text)
    expect(draft).toContain('Draft: Better name')
    expect(draft).toMatch(/> Better name <\/td> <td [^>]*>A person’s answer</)
    expect(draft).toMatch(/> No deadline <\/td> <td [^>]*>A person’s answer</)
    expect(draft).toContain('Smallest amount: not answered yet<br>Largest amount: £5,000')
    expect(draft).toContain('Carry on with the review')
  })

  it('shows what is wrong beside the question, keeps what was entered and saves nothing', async () => {
    const { send, held } = await signedInWith(aDraft())

    const res = await send({ name: 'Better name', sectors: ['technology'], blank: ['sectors'] })

    expect(res.status).toBe(400)
    expect(res.text).toContain('Error: Review the draft')
    expect(words(res.text)).toContain('Sectors: give a value or tick “Open to every sector”, not both')
    expect(formIn(res.text, review)).toMatchObject({ name: 'Better name', sectors: 'technology', blank: 'sectors' })
    expect(held().version).toBe(3)
  })

  it('does not save over a draft that has changed, and shows what is saved now', async () => {
    const { agent, validator, held } = await signedInWith(aDraft())
    const mine = formIn((await agent.get(review)).text, review)
    await validator.saveAnswers(draftId, 3, { name: 'Their name', closesOn: null })

    const res = await agent
      .post(review)
      .type('form')
      .send({ ...mine, name: 'My name', next: 'later' })

    expect(res.status).toBe(409)
    expect(res.text).toContain('This draft changed while you were working on it')
    expect(words(res.text)).toContain('Name: Their name')
    // Not touched by this person, so theirs is in the form and is not lost
    expect(words(res.text)).not.toContain('Closes on: No deadline')
    expect(formIn(res.text, review)).toMatchObject({ name: 'My name', version: '4', blank: 'closesOn' })
    expect(held().items.name.correction).toBe('Their name')

    await agent
      .post(review)
      .type('form')
      .send({ ...formIn(res.text, review), next: 'later' })
      .expect(303)
    expect(held().items.name.correction).toBe('My name')
    expect(held().items.closesOn).toMatchObject({ answered: true, correction: null })
  })

  it('shows what a new page says when it arrives while the form is open, and does not undo it', async () => {
    const before = aDraft()
    before.items.status = item('page-does-not-say')
    const { agent, validator, send, held } = await signedInWith(before)
    const mine = formIn((await agent.get(review)).text, review)
    // A browser sends nothing for choices where none is chosen
    expect(mine).not.toHaveProperty('status')
    const added = aDraft({ version: 4 })
    added.items.closesOn = item('clear', ['2027-03-31', '31 March 2027'])
    validator.drafts.set(draftId, added)

    const res = await agent
      .post(review)
      .type('form')
      .send({ ...mine, name: 'My name', next: 'later' })
    expect(res.status).toBe(409)
    expect(formIn(res.text, review)).toMatchObject({ name: 'My name', 'closesOn-year': '2027', status: 'open' })
    await agent
      .post(review)
      .type('form')
      .send({ ...formIn(res.text, review), next: 'later' })
      .expect(303)

    expect(held().items.name.correction).toBe('My name')
    expect(held().items.closesOn.answered).toBe(false)
    expect(held().items.status.answered).toBe(false)
    expect((await send()).status).toBe(303)
  })

  it('does not save over a draft that changes while the answers are being saved', async () => {
    const { validator, send } = await signedInWith(aDraft())
    jest.spyOn(validator, 'saveAnswers').mockImplementationOnce(async () => {
      validator.drafts.set(draftId, aDraft({ version: 9 }))
      throw new ValidatorError('changed', 'The funding validator returned 409')
    })

    const res = await send({ name: 'My name' })

    expect(res.status).toBe(409)
    expect(formIn(res.text, review)).toMatchObject({ name: 'My name', version: '9' })
  })

  it('is only for a draft that is waiting for review', async () => {
    const decided = await signedInWith(aDraft({ state: 'approved', likelyMatches: null }))

    await decided.agent.get(review).expect(303).expect('Location', `/drafts/${draftId}`)
    await decided.agent.get(`${review}/check`).expect(303)
    await decided.agent.get(`/drafts/${draftId}/pages/new`).expect(303)
    expect((await decided.agent.get(`/drafts/${draftId}`)).text).not.toContain('Review this draft')
    const none = await signedInWith(undefined)
    await none.agent.get(review).expect(404)
    await none.agent.get('/drafts/not-an-id/review').expect(404)
  })
})

describe('the check page', () => {
  it('lists what is still to be answered, and never shows a blank with no answer as one that was meant', async () => {
    const { agent, send } = await signedInWith(aDraft())

    const res = await send({ next: 'check' })
    expect(res.headers.location).toBe(`${review}/check`)
    const text = words((await agent.get(`${review}/check`).expect(200)).text)

    expect(text).toContain('Still to be answered (10)')
    expect(text).toContain(`href="${review}#closesOn-day"`)
    expect(text).toContain('Closes on: give a value, or tick “No deadline”')
    expect(text).toContain('How soon the money comes: choose one, or “Not known”')
    expect(text).toContain('Enter at least one eligibility statement')
    expect(text).not.toMatch(/No deadline <\/dd>/)
    expect(text).not.toMatch(/The whole of the UK <\/dd>/)
    expect(text).toContain('Old Growth Grant')
  })

  it('shows the scheme once everything has an answer, and only then offers to approve it', async () => {
    const { agent, send } = await signedInWith(aDraft())
    expect((await agent.get(`${review}/check`).expect(200)).text).not.toContain('Approve and publish')
    await send({ ...EVERY_BLANK, next: 'check' })

    const text = words((await agent.get(`${review}/check`).expect(200)).text)

    expect(text).toContain('Everything that is needed has an answer')
    expect(text).not.toContain('Still to be answered')
    expect(text).toMatch(/No deadline <\/dd>/)
    expect(text).toMatch(/The whole of the UK <\/dd>/)
    expect(text).toContain('Based in Derbyshire')
    expect(text).toContain(`action="/drafts/${draftId}/approve"`)
    expect(text).toContain('Approve and publish')
  })

  it('says when the ID is one the funding data API has already', async () => {
    const { agent, send, fundingData } = await signedInWith(aDraft())
    const [{ id }] = (await fundingData.listSchemes()).schemes
    await send({ ...EVERY_BLANK, id, next: 'check' })

    const { text } = await agent.get(`${review}/check`).expect(200)

    expect(text).toContain('Still to be answered (1)')
    expect(text).toContain('There is already a scheme with this ID')
  })
})

const approve = `/drafts/${draftId}/approve`
const finish = `/drafts/${draftId}/publish`
const reject = `/drafts/${draftId}/reject`
const schemeId = 'example-council-growth-grant'

/** A draft with every question answered, and its check page's form sent as a browser would */
async function readyToApprove() {
  const all = await signedInWith(aDraft())
  await all.send({ ...EVERY_BLANK, next: 'check' })
  const form = formIn((await all.agent.get(`${review}/check`).expect(200)).text, approve)
  const press = () => all.agent.post(approve).type('form').send(form)
  /** Presses "Finish publishing" on the draft's page */
  const pressFinish = async () => {
    const { text } = await all.agent.get(`/drafts/${draftId}`).expect(200)
    return all.agent.post(finish).type('form').send(formIn(text, finish))
  }
  const published = async () =>
    (await all.fundingData.listSchemeOrigins({ kind: 'validator' })).schemes.map(({ id }) => id)
  return { ...all, form, press, pressFinish, published }
}

const unavailable = () => new FundingDataError('unavailable', 'The funding data API did not answer in time')

describe('approving a draft', () => {
  it('publishes the scheme with the validator as its origin, and records who approved it', async () => {
    const { agent, press, fundingData, validator, held } = await readyToApprove()

    const res = await press()

    expect(res.status).toBe(303)
    expect(res.headers.location).toBe(`/schemes/${schemeId}`)
    expect((await agent.get(`/schemes/${schemeId}`).expect(200)).text).toContain('The scheme is added')
    const { scheme } = (await fundingData.getScheme(schemeId))!
    expect(scheme).toMatchObject({ name: 'Growth Grant', type: 'grant', status: 'open', url: page })
    expect(scheme.sectors ?? null).toBeNull()
    const [origin] = (await fundingData.listSchemeOrigins({ id: schemeId })).schemes
    expect(origin.origin).toEqual({ kind: 'validator', reference: page })
    expect(validator.decisions).toEqual(['approve', 'published'])
    expect(held().state).toBe('approved')
    expect(held().decision).toMatchObject({ decidedBy: 'test-change', schemeId })
    const draft = words((await agent.get(`/drafts/${draftId}`).expect(200)).text)
    expect(draft).toContain('Approved by test-change on')
    expect(draft).toContain(`href="/schemes/${schemeId}"`)
    expect(draft).not.toContain('Review this draft')
    expect(draft).not.toContain('Still needed before it can be published')
  })

  it('records the approval before anything is published', async () => {
    const { press, fundingData, validator } = await readyToApprove()
    const recorded: string[][] = []
    const add = fundingData.addScheme.bind(fundingData)
    jest.spyOn(fundingData, 'addScheme').mockImplementation(scheme => {
      recorded.push([...validator.decisions])
      return add(scheme)
    })

    await press()

    expect(recorded).toEqual([['approve']])
  })

  it('publishes nothing if the approval cannot be recorded', async () => {
    const { press, validator, published, held } = await readyToApprove()
    jest.spyOn(validator, 'approveDraft').mockRejectedValueOnce(new ValidatorError('unavailable', 'It is down'))

    expect((await press()).status).toBe(503)

    expect(await published()).toEqual([])
    expect(held().state).toBe('waiting-for-review')
  })

  it('makes one scheme when the button is pressed twice', async () => {
    const { press, published, held } = await readyToApprove()

    const both = await Promise.all([press(), press()])
    const again = await press()

    expect(both.map(({ status }) => status)).not.toContain(500)
    expect(again.status).toBe(303)
    expect(again.headers.location).toBe(`/drafts/${draftId}`)
    expect(await published()).toEqual([schemeId])
    expect(held().state).toBe('approved')
  })

  it('is refused while anything is still to be answered, whatever is sent', async () => {
    const { agent, fundingData, held } = await signedInWith(aDraft())
    const { _csrf } = formIn((await agent.get(review)).text, review)

    const res = await agent.post(approve).type('form').send({ _csrf, version: '3' })

    expect(res.status).toBe(400)
    expect(res.text).toContain('Still to be answered (10)')
    expect((await fundingData.listSchemeOrigins({ kind: 'validator' })).schemes).toEqual([])
    expect(held().state).toBe('waiting-for-review')
  })

  it('is refused if the draft has changed since the person looked at it', async () => {
    const { press, held, validator, published } = await readyToApprove()
    validator.drafts.set(draftId, { ...held(), version: 9 })

    const res = await press()

    expect(res.status).toBe(409)
    expect(res.text).toContain('This draft changed while you were looking at it')
    expect(formIn(res.text, approve).version).toBe('9')
    expect(await published()).toEqual([])
  })

  it('is refused if the draft changes while it is being approved', async () => {
    const { press, held, validator, published } = await readyToApprove()
    jest.spyOn(validator, 'approveDraft').mockImplementationOnce(async () => {
      validator.drafts.set(draftId, { ...held(), version: 9 })
      throw new ValidatorError('changed', '409')
    })

    const res = await press()

    expect(res.status).toBe(409)
    expect(res.text).toContain('This draft changed while you were looking at it')
    expect(await published()).toEqual([])
  })

  it('shows each problem the API finds beside its question, and leaves the draft open', async () => {
    const { press, fundingData, held, send, validator } = await readyToApprove()
    jest.spyOn(fundingData, 'addScheme').mockRejectedValueOnce(
      new FundingDataError('problems', '400', [
        { field: 'summary', code: 'too-long', message: 'It must be 300 characters or fewer' },
        { code: 'other', message: 'Something about the whole scheme' },
      ]),
    )

    const res = await press()

    expect(res.status).toBe(400)
    const text = words(res.text)
    expect(text).toContain('<a href="#summary">Summary: It must be 300 characters or fewer</a>')
    expect(text).toContain('id="summary-error"')
    expect(text).toContain('Something about the whole scheme')
    expect(formIn(res.text, review)).toMatchObject({ eligibility: 'Based in Derbyshire' })
    expect(held()).toMatchObject({ state: 'waiting-for-review', decision: null })
    expect(validator.decisions).toEqual(['approve', 'not-published'])
    expect((await send({ summary: 'Shorter', next: 'check' })).status).toBe(303)
  })

  it('leaves the draft open when another scheme has taken the ID meanwhile', async () => {
    const { press, fundingData, held } = await readyToApprove()
    jest.spyOn(fundingData, 'addScheme').mockImplementationOnce(async () => {
      jest.spyOn(fundingData, 'listSchemeOrigins').mockResolvedValueOnce({
        count: 1,
        schemes: [{ id: schemeId, version: 1, origin: { kind: 'entered-by-hand' } }],
      } as never)
      throw new FundingDataError('exists', '409')
    })

    const res = await press()

    expect(res.status).toBe(409)
    expect(res.text).toContain('There is already a scheme with this ID')
    expect(held().state).toBe('waiting-for-review')
  })

  it('asks for another ID when another draft was approved with this one', async () => {
    const { press, validator, published } = await readyToApprove()
    const other = '1a2b3c4d-0000-4000-8000-000000000009'
    const decision = { decidedBy: 'test-change', decidedAt: '2026-12-23T09:00:00Z', schemeId }
    validator.drafts.set(other, aDraft({ id: other, state: 'being-published', decision }))

    const res = await press()

    expect(res.status).toBe(400)
    expect(words(res.text)).toContain(
      '<a href="#id">Another draft has been approved with this ID. Choose another ID</a>',
    )
    expect(await published()).toEqual([])
  })

  it('can be finished when the API did not answer, and the scheme was not saved', async () => {
    const { agent, press, pressFinish, fundingData, published, held } = await readyToApprove()
    jest.spyOn(fundingData, 'addScheme').mockRejectedValueOnce(unavailable())

    const res = await press()

    expect(res.headers.location).toBe(`/drafts/${draftId}`)
    expect(held().state).toBe('being-published')
    const { text } = await agent.get(`/drafts/${draftId}`).expect(200)
    expect(text).toContain('This draft is approved, but not yet known to be published')
    expect(text).not.toContain(`href="${review}"`)
    await agent.get(review).expect(303)

    expect((await pressFinish()).headers.location).toBe(`/schemes/${schemeId}`)
    expect(await published()).toEqual([schemeId])
    expect(held().state).toBe('approved')
  })

  it('can be finished when the API did not answer, and the scheme was saved', async () => {
    const { press, pressFinish, fundingData, published, held } = await readyToApprove()
    const add = fundingData.addScheme.bind(fundingData)
    jest.spyOn(fundingData, 'addScheme').mockImplementationOnce(async scheme => {
      await add(scheme)
      throw unavailable()
    })
    await press()
    expect(held().state).toBe('being-published')

    expect((await pressFinish()).headers.location).toBe(`/schemes/${schemeId}`)

    expect(await published()).toEqual([schemeId])
    expect(held().state).toBe('approved')
  })

  it('can be finished when the validator could not be told that the scheme is published', async () => {
    const { press, pressFinish, validator, published, held } = await readyToApprove()
    jest.spyOn(validator, 'draftPublished').mockRejectedValueOnce(new ValidatorError('unavailable', 'It is down'))

    expect((await press()).headers.location).toBe(`/drafts/${draftId}`)
    expect(held().state).toBe('being-published')
    await pressFinish()

    expect(await published()).toEqual([schemeId])
    expect(held().state).toBe('approved')
  })

  it('does not open the draft again when its scheme is published, even if the API would refuse it now', async () => {
    const { press, pressFinish, fundingData, published, held } = await readyToApprove()
    const add = fundingData.addScheme.bind(fundingData)
    jest
      .spyOn(fundingData, 'addScheme')
      .mockImplementationOnce(async scheme => {
        await add(scheme)
        throw unavailable()
      })
      .mockRejectedValueOnce(
        new FundingDataError('problems', '400', [{ field: 'checkedOn', code: 'x', message: 'No' }]),
      )
    await press()

    expect((await pressFinish()).headers.location).toBe(`/schemes/${schemeId}`)

    expect(await published()).toEqual([schemeId])
    expect(held().state).toBe('approved')
  })

  it('stays as it is when the API cannot say whose scheme it has', async () => {
    const { press, fundingData, held } = await readyToApprove()
    jest.spyOn(fundingData, 'addScheme').mockRejectedValueOnce(new FundingDataError('exists', '409'))
    jest.spyOn(fundingData, 'listSchemeOrigins').mockRejectedValueOnce(unavailable())

    expect((await press()).headers.location).toBe(`/drafts/${draftId}`)

    expect(held().state).toBe('being-published')
  })

  it('publishes with the day it was approved as the day it was checked, however late it is finished', async () => {
    const { press, pressFinish, validator, fundingData, held } = await readyToApprove()
    jest.spyOn(fundingData, 'addScheme').mockRejectedValueOnce(unavailable())
    await press()
    // Half past midnight in the UK, on the next day
    validator.drafts.set(draftId, { ...held(), decision: { ...held().decision!, decidedAt: '2026-06-30T23:30:00Z' } })

    await pressFinish()

    expect((await fundingData.getScheme(schemeId))!.scheme.checkedOn).toBe('2026-07-01')
  })

  it('makes one scheme when two people finish at once', async () => {
    const { press, pressFinish, fundingData, published, held } = await readyToApprove()
    jest.spyOn(fundingData, 'addScheme').mockRejectedValueOnce(unavailable())
    await press()

    const both = await Promise.all([pressFinish(), pressFinish()])

    expect(both.map(({ status }) => status)).toEqual([303, 303])
    expect(await published()).toEqual([schemeId])
    expect(held().state).toBe('approved')
  })

  it('shows the problems even if someone else has just opened the draft again', async () => {
    const { press, fundingData, validator, held } = await readyToApprove()
    jest.spyOn(fundingData, 'addScheme').mockImplementationOnce(async () => {
      await validator.draftNotPublished(draftId, held().version)
      throw new FundingDataError('problems', '400', [{ field: 'url', code: 'x', message: 'Not https' }])
    })

    const res = await press()

    expect(res.status).toBe(400)
    expect(res.text).toContain('Not https')
  })

  it('gives as much of a very long address as the API takes for where the scheme came from', async () => {
    const long = `https://www.example.org/${'a'.repeat(600)}`
    const { agent, send, fundingData } = await signedInWith(
      aDraft({ pages: [{ checkId: draftId, address: long, fetchedAt: '2026-12-22T10:01:00Z' }] }),
    )
    await send({ ...EVERY_BLANK, next: 'check' })
    const form = formIn((await agent.get(`${review}/check`)).text, approve)

    await agent.post(approve).type('form').send(form).expect(303)

    const [{ origin }] = (await fundingData.listSchemeOrigins({ id: schemeId })).schemes
    expect(origin).toEqual({ kind: 'validator', reference: long.slice(0, 500) })
  })

  it('opens the draft again when finishing shows that the API will not take the scheme', async () => {
    const { press, pressFinish, fundingData, held } = await readyToApprove()
    jest
      .spyOn(fundingData, 'addScheme')
      .mockRejectedValueOnce(unavailable())
      .mockRejectedValueOnce(
        new FundingDataError('problems', '400', [{ field: 'url', code: 'x', message: 'Not https' }]),
      )
    await press()

    const res = await pressFinish()

    expect(res.status).toBe(400)
    expect(res.text).toContain('Not https')
    expect(held().state).toBe('waiting-for-review')
  })

  it('finishes only a draft that is being published, and only for the change level', async () => {
    const { agent, fundingData } = await signedInWith(aDraft())
    const add = jest.spyOn(fundingData, 'addScheme')
    const { _csrf } = formIn((await agent.get(review)).text, review)
    const missing = finish.replace(draftId, '1a2b3c4d-0000-4000-8000-00000000000f')

    expect((await agent.post(finish).type('form').send({ _csrf })).headers.location).toBe(`/drafts/${draftId}`)
    expect((await agent.post(missing).type('form').send({ _csrf })).status).toBe(404)
    expect(add).not.toHaveBeenCalled()

    const decision = { decidedBy: 'test-change', decidedAt: '2026-12-23T09:00:00Z', schemeId }
    const view = await signedInWith(aDraft({ state: 'being-published', decision }), 'view')
    const { text } = await view.agent.get(`/drafts/${draftId}`).expect(200)
    expect(text).toContain('not yet known to be published')
    expect(text).not.toContain('Finish publishing')
  })
})

describe('deciding about a draft', () => {
  it.each([approve, finish, reject])('needs the change level and the form’s token: %s', async path => {
    const view = await signedInWith(aDraft(), 'view')
    const change = await signedInWith(aDraft())
    const { _csrf } = formIn((await view.agent.get('/')).text, '/sign-out')

    const notAllowed = await view.agent.post(path).type('form').send({ _csrf, version: '3', reason: 'No' })
    const noToken = await change.agent.post(path).type('form').send({ version: '3', reason: 'No' })

    expect([notAllowed.status, noToken.status]).toEqual([403, 403])
    expect(view.validator.decisions).toEqual([])
    expect(change.validator.decisions).toEqual([])
  })
})

describe('rejecting a draft', () => {
  const opened = async () => {
    const all = await signedInWith(aDraft())
    const form = formIn((await all.agent.get(reject).expect(200)).text, reject)
    const press = (reason: string) =>
      all.agent
        .post(reject)
        .type('form')
        .send({ ...form, reason })
    return { ...all, press }
  }

  it('is offered on the draft and on its check page, to the change level only', async () => {
    const { agent } = await signedInWith(aDraft())
    const view = await signedInWith(aDraft(), 'view')

    expect((await agent.get(`/drafts/${draftId}`)).text).toContain(`href="${reject}"`)
    expect((await agent.get(`${review}/check`)).text).toContain(`href="${reject}"`)
    expect((await view.agent.get(`/drafts/${draftId}`)).text).not.toContain(`href="${reject}"`)
    await view.agent.get(reject).expect(403)
  })

  it('records who and why, and shows it as text only', async () => {
    const { agent, press, held } = await opened()

    const res = await press(' It is for <b>lenders</b>,\r\nnot businesses ')

    expect(res.status).toBe(303)
    expect(res.headers.location).toBe(`/drafts/${draftId}`)
    expect(held().state).toBe('rejected')
    expect(held().decision).toMatchObject({
      decidedBy: 'test-change',
      reason: 'It is for <b>lenders</b>,\nnot businesses',
    })
    const { text } = await agent.get(`/drafts/${draftId}`).expect(200)
    expect(words(text)).toContain('Rejected by test-change on')
    expect(text).toContain('It is for &lt;b&gt;lenders&lt;/b&gt;,<br>')
    await agent.get(reject).expect(303)
  })

  it('needs a reason, that is not too long', async () => {
    const { press, held } = await opened()

    const none = await press(' \r\n ')
    const long = await press('a'.repeat(501))

    expect(none.status).toBe(400)
    expect(none.text).toContain('Enter why you are rejecting it')
    expect(long.status).toBe(400)
    expect(long.text).toContain('Enter a reason of 500 characters or fewer')
    expect(long.text).toContain('a'.repeat(501))
    expect(held().state).toBe('waiting-for-review')
    // A new line counts once, as the validator counts it
    expect((await press(`${'a'.repeat(249)}\r\n${'a'.repeat(250)}`)).status).toBe(303)
  })

  it('keeps the reason when the validator will not take it, and says why', async () => {
    const { press, validator } = await opened()
    jest.spyOn(validator, 'rejectDraft').mockRejectedValueOnce(new ValidatorError('not-allowed', '400', 'Say more'))

    const res = await press('No')

    expect(res.status).toBe(400)
    expect(res.text).toContain('Say more')
    expect(formIn(res.text, reject).reason).toBe('No')
  })

  it('works when the funding data API is down', async () => {
    const { agent, fundingData, validator } = await signedInWith(aDraft())
    jest.spyOn(fundingData, 'getLists').mockRejectedValue(unavailable())
    const form = formIn((await agent.get(reject).expect(200)).text, reject)

    await agent
      .post(reject)
      .type('form')
      .send({ ...form, reason: 'Not a scheme' })
      .expect(303)

    expect(validator.decisions).toEqual(['reject'])
  })

  it('is not recorded if the draft has changed, before or while it is sent', async () => {
    const { press, held, validator } = await opened()
    jest.spyOn(validator, 'rejectDraft').mockImplementationOnce(async () => {
      validator.drafts.set(draftId, { ...held(), version: 8 })
      throw new ValidatorError('changed', '409')
    })

    const [during, before] = [await press('Not a scheme'), await press('Not a scheme')]

    ;[during, before].forEach(res => {
      expect(res.status).toBe(409)
      expect(res.text).toContain('This draft changed while you were working on it')
      expect(formIn(res.text, reject)).toMatchObject({ version: '8', reason: 'Not a scheme' })
    })
    expect(held().state).toBe('waiting-for-review')
  })
})

describe('what the AI reader suggested', () => {
  const sentence = (text: string) => ({ ...evidence(text), readBy: 'ai' })
  const suggested = (mark: DraftItem['mark'], ...values: Array<[value: unknown, text: string]>): DraftItem => ({
    ...item(mark),
    values: values.map(([value, text]) => ({ value, asRead: null, evidence: [sentence(text)] })),
  })
  const reading = (changes: Partial<AiReading> = {}): AiReading => ({
    address: page,
    fetchedAt: '2026-12-22T10:01:00Z',
    outcome: 'read',
    readAt: '2026-12-22T10:01:30Z',
    model: 'example-model',
    pageKind: 'one-scheme',
    pageKindWords: null,
    amount: { said: 'given', words: null },
    areas: { said: 'given', words: null },
    sectors: { said: 'given', words: null },
    ...changes,
  })
  /** A draft as the validator builds one with its AI reader switched on: what it suggests is never marked clear */
  const withSuggestions = (changes: Partial<Draft> = {}) =>
    aDraft({
      items: {
        ...aDraft().items,
        sectors: suggested('for-person-to-decide', [['manufacturing'], 'For <b>makers</b> and manufacturers.']),
        areas: suggested('unclear', [{ countries: ['Wales'] }, 'For businesses based in Wales.']),
        amount: suggested('unclear', [{ min: 2000, max: 25000 }, 'Grants of £2,000 to £25,000.']),
      },
      aiReadings: [reading()],
      ...changes,
    })
  const questionsIn = (text: string) => {
    const questions = words(text).split('app-review-question')
    return (id: string) => questions.find(part => part.includes(`id="${id}"`))!
  }
  const GUIDANCE = 'Check each one against the page’s own words before you use it.'
  const USED = { sectors: ['manufacturing'], countries: ['Wales'], amountMin: '2000', amountMax: '25000' }
  const OTHERS = {
    eligibility: 'Based in Wales',
    blank: ['purposes', 'businessStages', 'legalStructures', 'closesOn'],
    supportSpeed: '',
  }

  it('is shown beside its question in our own words, tagged, with the sentence it came from as text only', async () => {
    const { agent } = await signedInWith(withSuggestions())

    const { text } = await agent.get(review).expect(200)
    const question = questionsIn(text)

    expect(question('sectors')).toContain('Read by AI')
    expect(question('sectors')).toContain('Manufacturing')
    expect(question('sectors')).toContain('“For <b>makers</b> and manufacturers.”')
    expect(question('countries')).toContain('Read by AI')
    expect(question('countries')).toContain('Countries: Wales')
    expect(question('countries')).toContain('“For businesses based in Wales.”')
    expect(question('amountMin')).toContain('Read by AI')
    expect(question('amountMin')).toContain('£2,000 to £25,000')
    expect(question('amountMin')).toContain('“Grants of £2,000 to £25,000.”')
    expect(question('name')).not.toContain('Read by AI')
    expect(text).not.toContain('<b>makers')
    expect(text).toContain('For &lt;b&gt;makers&lt;/b&gt; and manufacturers.')
  })

  it('has a line of guidance above the first of them', async () => {
    const { agent } = await signedInWith(withSuggestions())

    const text = words((await agent.get(review).expect(200)).text)

    expect(text).toContain('an AI model suggested it. None of it is filled in or ticked.')
    expect(text.indexOf(GUIDANCE)).toBeGreaterThan(0)
    expect(text.indexOf(GUIDANCE)).toBeLessThan(text.indexOf('govuk-tag--purple'))
  })

  it('is never filled in or ticked', async () => {
    const { agent } = await signedInWith(withSuggestions())

    const form = formIn((await agent.get(review).expect(200)).text, review)

    expect(form).toMatchObject({ amountMin: '', amountMax: '' })
    expect(form).not.toHaveProperty('sectors')
    expect(form).not.toHaveProperty('countries')
    expect(form).not.toHaveProperty('blank')
  })

  it('does not let the draft be approved until a person has answered each of its questions', async () => {
    const { agent, send, fundingData, held } = await signedInWith(withSuggestions())
    await send({ ...OTHERS, next: 'check' })
    const { _csrf } = formIn((await agent.get(review)).text, review)
    const press = () =>
      agent
        .post(approve)
        .type('form')
        .send({ _csrf, version: String(held().version) })

    const refused = await press()

    expect(refused.status).toBe(400)
    const waiting = words(refused.text)
    expect(waiting).toContain('Still to be answered (4)')
    expect(waiting).toContain('Sectors: give a value, or tick “Open to every sector”')
    expect(waiting).toContain('Areas: give a value, or tick “The whole of the UK”')
    expect(waiting).toContain('Smallest amount: give a value, or tick “No smallest amount”')
    expect(waiting).toContain('Largest amount: give a value, or tick “No largest amount”')
    expect(waiting).not.toContain('Approve and publish')
    expect((await fundingData.listSchemeOrigins({ kind: 'validator' })).schemes).toEqual([])
    expect(held().state).toBe('waiting-for-review')

    await send({ ...OTHERS, ...USED, next: 'check' })
    const approved = await press()

    expect(approved.status).toBe(303)
    const { scheme } = (await fundingData.getScheme(schemeId))!
    expect(scheme).toMatchObject({
      sectors: ['manufacturing'],
      areas: { countries: ['Wales'] },
      amount: { min: 2000, max: 25000 },
    })
  })

  it('can be set aside by confirming each blank', async () => {
    const { agent, send, fundingData, held } = await signedInWith(withSuggestions())
    const blank = [...OTHERS.blank, 'sectors', 'areas', 'amountMin', 'amountMax']
    await send({ ...OTHERS, blank, next: 'check' })
    const { _csrf } = formIn((await agent.get(review)).text, review)

    await agent
      .post(approve)
      .type('form')
      .send({ _csrf, version: String(held().version) })
      .expect(303)

    const { scheme } = (await fundingData.getScheme(schemeId))!
    expect(scheme.sectors ?? null).toBeNull()
    expect(scheme.areas ?? null).toBeNull()
    expect(scheme.amount ?? null).toBeNull()
  })

  it('says where a page says there is no limit, with its sentence, and still asks the question', async () => {
    const noLimit = withSuggestions({
      items: { ...aDraft().items, amount: item('page-does-not-say') },
      aiReadings: [
        reading({
          amount: { said: 'not-said', words: null },
          areas: { said: 'no-limit', words: 'Open to businesses anywhere in the UK.' },
          sectors: { said: 'no-limit', words: 'Businesses in <i>any</i> sector can apply.' },
        }),
      ],
    })
    const { agent, send, held } = await signedInWith(noLimit)

    const { text } = await agent.get(review).expect(200)
    const question = questionsIn(text)

    expect(question('sectors')).toContain('Read by AI')
    expect(question('sectors')).toContain('The page says it is open to all sectors')
    expect(question('sectors')).toContain('“Businesses in <i>any</i> sector can apply.”')
    expect(question('countries')).toContain('The page says it covers the whole of the UK')
    expect(question('countries')).toContain('“Open to businesses anywhere in the UK.”')
    expect(question('amountMin')).not.toContain('Read by AI')
    expect(text).not.toContain('<i>any')
    expect(words(text)).toContain(GUIDANCE)
    expect(formIn(text, review)).not.toHaveProperty('blank')

    await send({ ...OTHERS, blank: [...OTHERS.blank, 'amountMin', 'amountMax'], next: 'check' })
    const { _csrf } = formIn((await agent.get(review)).text, review)
    const refused = await agent
      .post(approve)
      .type('form')
      .send({ _csrf, version: String(held().version) })

    expect(refused.status).toBe(400)
    expect(words(refused.text)).toContain('Still to be answered (2)')
    expect(words(refused.text)).toContain('Sectors: give a value, or tick “Open to every sector”')
    expect(words(refused.text)).toContain('Areas: give a value, or tick “The whole of the UK”')
  })

  it('says at the top when a page lists several schemes', async () => {
    const several = withSuggestions({
      items: aDraft().items,
      aiReadings: [
        reading({
          pageKind: 'several-schemes',
          pageKindWords: 'We run <b>five</b> grant schemes.',
          amount: null,
          areas: null,
          sectors: null,
        }),
      ],
    })
    const { agent } = await signedInWith(several)

    const text = words((await agent.get(review).expect(200)).text)

    const warning = 'An AI model found that a page of this draft lists several schemes'
    expect(text).toContain(`${warning}, so it suggested nothing from that page. Check each scheme’s own page instead.`)
    expect(text).toContain('“We run <b>five</b> grant schemes.”')
    expect(text.indexOf(warning)).toBeLessThan(text.indexOf('<form method="post" action="/drafts/'))
    expect(text).not.toContain(GUIDANCE)
  })

  it('is tagged as made up, with a warning at the top, when the validator is using its made-up reader', async () => {
    const { agent } = await signedInWith(withSuggestions({ aiReadings: [reading({ model: 'made-up' })] }))

    const text = words((await agent.get(review).expect(200)).text)

    const warning = 'No AI model read these pages. The validator is using its made-up reader'
    expect(text).toContain(warning)
    expect(text.indexOf(warning)).toBeLessThan(text.indexOf(GUIDANCE))
    expect(text.split('govuk-tag--purple')).toHaveLength(4)
    expect(text.split('Read by AI (made up) </strong>')).toHaveLength(4)
    expect(text).not.toContain('Read by AI </strong>')
  })

  it('has no warning that the reader is made up when an AI model read the pages', async () => {
    const { agent } = await signedInWith(withSuggestions())

    const text = words((await agent.get(review).expect(200)).text)

    expect(text).not.toContain('made-up reader')
    expect(text).not.toContain('(made up)')
    expect(text.split('Read by AI </strong>')).toHaveLength(4)
  })

  it.each([undefined, []])('leaves the page as it was when the validator has no AI reading: %j', async aiReadings => {
    const { agent } = await signedInWith(aDraft({ aiReadings }))

    const { text } = await agent.get(review).expect(200)

    expect(text).not.toMatch(/Read by AI|AI model|made-up reader|govuk-tag--purple|several schemes/)
  })

  it('is shown to someone who can only view, on the draft’s page, and they cannot answer', async () => {
    const { agent, validator } = await signedInWith(withSuggestions(), 'view')

    const text = words((await agent.get(`/drafts/${draftId}`).expect(200)).text)

    expect(text).toContain('Read by AI')
    expect(text).toContain('Manufacturing')
    expect(text).toContain('“For <b>makers</b> and manufacturers.”')
    expect(text).not.toContain(`href="${review}"`)
    await agent.get(review).expect(403)
    const { _csrf } = formIn((await agent.get('/')).text, '/sign-out')
    await agent
      .post(review)
      .type('form')
      .send({ _csrf, version: '3', ...USED })
      .expect(403)
    expect(validator.drafts.get(draftId)!.items.sectors.answered).toBe(false)
  })
})

describe('a draft from a page that was rejected before', () => {
  it.each([`/drafts/${draftId}`, review, `${review}/check`])('says so, with who, when and why, on %s', async path => {
    const rejected = '1a2b3c4d-0000-4000-8000-000000000007'
    const { agent } = await signedInWith(
      aDraft({
        rejectedBefore: [
          {
            draftId: rejected,
            address: page,
            rejectedBy: 'team-2',
            rejectedAt: '2026-12-20T10:00:00Z',
            reason: 'For <i>lenders</i>',
          },
        ],
      }),
    )

    const text = (await agent.get(path).expect(200)).text.replace(/\s+/g, ' ')

    expect(text).toContain('Rejected before')
    expect(text).toContain(`href="/drafts/${rejected}"`)
    expect(text).toContain(`from ${page} was rejected by team-2 on 20 December 2026`)
    expect(text).toContain('For &lt;i&gt;lenders&lt;/i&gt;')
  })
})

describe('adding a page to a draft', () => {
  const pages = `/drafts/${draftId}/pages`

  it('asks the validator for it, for that draft', async () => {
    const { agent, validator } = await signedInWith(aDraft())
    const { text } = await agent.get(`${pages}/new`).expect(200)
    expect(text).toContain('Add another page to the draft')

    const res = await agent
      .post(pages)
      .type('form')
      .send({ ...formIn(text, pages), address: 'https://www.example.org/who-can-apply' })

    expect(res.status).toBe(303)
    expect(res.headers.location).toBe(`/checks/${validator.checks[0].id}`)
    expect(validator.checks[0]).toMatchObject({ draftId, requestedBy: 'test-change' })
  })

  it('says why a page cannot be added, on the same page', async () => {
    const { agent, validator } = await signedInWith(aDraft())
    const sent = formIn((await agent.get(`${pages}/new`)).text, pages)
    jest
      .spyOn(validator, 'askForCheck')
      .mockRejectedValueOnce(new ValidatorError('not-allowed', '409', 'The draft has as many pages as it can have'))

    const refused = await agent
      .post(pages)
      .type('form')
      .send({ ...sent, address: page })
    const wrong = await agent
      .post(pages)
      .type('form')
      .send({ ...sent, address: 'http://www.example.org' })

    expect(refused.status).toBe(400)
    expect(refused.text).toContain('The draft has as many pages as it can have')
    expect(refused.text).toContain('Add another page to the draft')
    expect(wrong.status).toBe(400)
    expect(wrong.text).toContain('Add another page to the draft')
  })
})
