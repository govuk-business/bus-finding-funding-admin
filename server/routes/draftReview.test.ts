import logger from '../../logger'
import FakeFundingData from '../data/fundingData/fakeFundingData'
import FakeValidator from '../data/validator/fakeValidator'
import type { Draft, DraftItem } from '../data/validator/types'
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

  it('shows the scheme once everything has an answer, and does not offer to approve it', async () => {
    const { agent, send } = await signedInWith(aDraft())
    await send({ ...EVERY_BLANK, next: 'check' })

    const text = words((await agent.get(`${review}/check`).expect(200)).text)

    expect(text).toContain('Everything that is needed has an answer')
    expect(text).not.toContain('Still to be answered')
    expect(text).toMatch(/No deadline <\/dd>/)
    expect(text).toMatch(/The whole of the UK <\/dd>/)
    expect(text).toContain('Based in Derbyshire')
    expect(text).not.toContain('<form method="post" action="/drafts')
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

describe('adding a page to a draft', () => {
  const pages = `/drafts/${draftId}/pages`

  it('asks the validator for it, for that draft', async () => {
    const { agent, validator } = await signedInWith(aDraft())
    const { text } = await agent.get(`${pages}/new`).expect(200)
    expect(text).toContain('Add a page to the draft')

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
    expect(refused.text).toContain('Add a page to the draft')
    expect(wrong.status).toBe(400)
    expect(wrong.text).toContain('Add a page to the draft')
  })
})
