import request from 'supertest'
import logger from '../../logger'
import FakeValidator from '../data/validator/fakeValidator'
import ValidatorError from '../data/validator/validatorError'
import type { AiReading, Check, Draft } from '../data/validator/types'
import type { Services } from '../services'
import routes from '.'
import { appWithAllRoutes, csrfTokenIn, resetConfig, signedInAs } from './testutils/appSetup'
import routesWithoutLevel from './testutils/routesWithoutLevel'

beforeEach(() => {
  ;(['info', 'warn', 'error'] as const).forEach(level => jest.spyOn(logger, level).mockImplementation())
})

afterEach(() => {
  jest.restoreAllMocks()
  resetConfig()
})

// In one pass, so that a character is never decoded twice
const ENTITIES: Record<string, string> = { '&#39;': "'", '&amp;': '&', '&quot;': '"' }
const decoded = (html: string) => html.replace(/&(#39|amp|quot);/g, entity => ENTITIES[entity] ?? entity)

const draftId = '1a2b3c4d-0000-4000-8000-000000000001'
const fetchedAt = '2026-12-22T10:01:00Z'
const page = 'https://www.example.org/growth-grant'
// An address that would run a script if it were a link. Built in two parts, as the linter refuses it written out
const SCRIPT_ADDRESS = ['javascript', 'alert(1)'].join(':')

function evidence(text: string, address = page) {
  return { address, text, readBy: 'code', fetchedAt }
}

function aDraft(): Draft {
  return {
    id: draftId,
    version: 3,
    state: 'waiting-for-review',
    pages: [{ checkId: '1a2b3c4d-0000-4000-8000-000000000002', address: page, fetchedAt }],
    builtAt: '2026-12-22T10:02:00Z',
    likelyMatches: { published: [], waitingForReview: [] },
    items: {
      name: {
        mark: 'clear',
        values: [{ value: 'Growth Grant', asRead: 'Growth Grant', evidence: [evidence('Growth Grant')] }],
        problems: [],
        correction: null,
        answered: false,
      },
      amount: {
        mark: 'unclear',
        values: [
          {
            value: { min: 1000, max: 5000 },
            asRead: '£1,000 to £5,000',
            evidence: [evidence('Grants of £1,000 to £5,000')],
          },
          {
            value: { min: null, max: 10000 },
            asRead: 'up to £10,000',
            evidence: [evidence('<script>alert(1)</script> up to £10,000', SCRIPT_ADDRESS)],
          },
        ],
        problems: [],
        correction: null,
        answered: false,
      },
      url: {
        mark: 'unclear',
        values: [{ value: null, asRead: 'www.example.org', evidence: [evidence('Website: www.example.org')] }],
        problems: ['A web address must start with https://'],
        correction: null,
        answered: false,
      },
      sectors: { mark: 'for-person-to-decide', values: [], problems: [], correction: null, answered: false },
      closesOn: { mark: 'page-does-not-say', values: [], problems: [], correction: null, answered: false },
    },
    parts: [
      {
        heading: 'Who can apply',
        mayAnswer: ['sectors', 'legalStructures'],
        evidence: evidence('Small businesses in the North East'),
      },
    ],
    suggestedId: 'example-growth-grant',
    missing: ['provider', 'summary'],
  }
}

function aCheck(changes: Partial<Check> = {}): Check {
  return {
    id: '1a2b3c4d-0000-4000-8000-000000000002',
    address: page,
    state: 'ready-for-review',
    requestedBy: 'test-change',
    requestedAt: '2026-12-22T10:00:00Z',
    finishedAt: '2026-12-22T10:02:00Z',
    draftId,
    ...changes,
  }
}

async function signedInWith(validator: FakeValidator | undefined, level: 'view' | 'change' = 'change') {
  const { agent } = await signedInAs(level, {}, { validator })
  return agent
}

describe('without a funding validator', () => {
  it('offers no checks: there is no link, and their pages are not found', async () => {
    const agent = await signedInWith(undefined)

    expect((await agent.get('/').expect(200)).text).not.toContain('/checks')
    await agent.get('/checks').expect(404)
    await agent.get('/checks/new').expect(404)
    await agent.get(`/drafts/${draftId}`).expect(404)
  })
})

describe('checks', () => {
  it('are linked from the start page', async () => {
    const agent = await signedInWith(new FakeValidator(), 'view')

    expect((await agent.get('/').expect(200)).text).toContain('href="/checks"')
  })

  it('need the person to be signed in', async () => {
    const app = appWithAllRoutes({}, { validator: new FakeValidator() })
    await request(app).get('/checks').expect(302).expect('Location', '/sign-in?returnUrl=%2Fchecks')
  })

  it('each say which level they need', () => {
    expect(routesWithoutLevel(routes({ validator: new FakeValidator() } as unknown as Services))).toEqual([])
  })

  /** The words of each row of the list, with its links as "[words](address)" */
  const rowsIn = (html: string) =>
    [...html.matchAll(/<tr class="govuk-table__row">\s*<th scope="row".*?<\/tr>/gs)].map(([row]) =>
      decoded(row.replace(/<a [^>]*href="([^"]*)"[^>]*>(.*?)<\/a>/gs, '[$2]($1)').replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .replace(/ (:|\])/g, '$1')
        .trim(),
    )
  const checkId = (number: number) => `1a2b3c4d-0000-4000-8000-00000000010${number}`
  const added = (number: number, changes: Partial<Check> = {}) =>
    aCheck({
      id: checkId(number),
      address: `https://www.example.org/page-${number}`,
      requestedAt: `2026-12-22T1${number}:00:00Z`,
      ...changes,
    })

  it('are listed with one row for each scheme, and one for a page with no draft', async () => {
    const validator = new FakeValidator()
    validator.drafts.set(draftId, aDraft())
    validator.checks.push(
      added(3, { requestedBy: 'test-view' }),
      added(2, { state: 'could-not-be-checked', reason: 'not-found', draftId: undefined }),
      added(1),
    )
    const agent = await signedInWith(validator, 'change')

    const { text } = await agent.get('/checks').expect(200)

    expect(rowsIn(text)).toEqual([
      `[Growth Grant](/drafts/${draftId}) www.example.org/page-1 www.example.org/page-3 Ready for review 22 December 2026 at 1:00pm by test-view [Delete draft and its 2 pages: Growth Grant, last page added 22 December 2026 at 1:00pm](/drafts/${draftId}/delete)`,
      `[www.example.org/page-2](/checks/${checkId(2)}) No scheme yet None Could not be checked 22 December 2026 at 12:00pm by test-change [Delete check: www.example.org/page-2, last page added 22 December 2026 at 12:00pm](/checks/${checkId(2)}/delete)`,
    ])
  })

  it('cannot be deleted from the list by someone who can only view', async () => {
    const validator = new FakeValidator()
    validator.drafts.set(draftId, aDraft())
    validator.checks.push(aCheck())
    const agent = await signedInWith(validator, 'view')

    const { text } = await agent.get('/checks').expect(200)

    expect(text).not.toContain('Delete')
    expect(text).not.toContain('Ask for a page to be checked')
  })

  it('show at most three pages of a scheme by address, and count the rest', async () => {
    const validator = new FakeValidator()
    validator.drafts.set(draftId, aDraft())
    validator.checks.push(...[5, 4, 3, 2, 1].map(number => added(number)))
    const agent = await signedInWith(validator)

    const [row] = rowsIn((await agent.get('/checks').expect(200)).text)

    expect(row).toContain('www.example.org/page-1 www.example.org/page-2 www.example.org/page-3 and 2 more Ready')
    expect(row).toContain('Delete draft and its 5 pages')
  })

  it('show how each page that is not in the draft is getting on, without changing the state of the draft', async () => {
    const validator = new FakeValidator()
    validator.drafts.set(draftId, aDraft())
    validator.checks.push(
      added(4, { state: 'waiting' }),
      added(3, { state: 'could-not-be-checked', reason: 'timed-out' }),
      added(2, { state: 'being-checked' }),
      added(1),
    )
    const agent = await signedInWith(validator)

    const [row, ...others] = rowsIn((await agent.get('/checks').expect(200)).text)

    expect(others).toEqual([])
    expect(row).toContain(
      `www.example.org/page-1 [www.example.org/page-2](/checks/${checkId(2)}): being checked [www.example.org/page-3](/checks/${checkId(3)}): could not be checked [www.example.org/page-4](/checks/${checkId(4)}): waiting Ready for review`,
    )
    // Only the page that was read is in the draft
    expect(row).toContain('[Delete draft: Growth Grant, last')
  })

  it('show a page that was asked for again only as it is now', async () => {
    const validator = new FakeValidator()
    validator.drafts.set(draftId, aDraft())
    const address = 'https://www.example.org/tried-twice'
    validator.checks.push(
      added(3, { address }),
      added(2, { address, state: 'could-not-be-checked', reason: 'timed-out' }),
      added(1),
    )
    const agent = await signedInWith(validator)

    const [row] = rowsIn((await agent.get('/checks').expect(200)).text)

    expect(row).toContain('www.example.org/page-1 www.example.org/tried-twice Ready for review')
  })

  it.each([
    ['waiting-for-review', 'Ready for review', 'green'],
    ['being-published', 'Approved, and being published', 'yellow'],
    ['approved', 'Approved', 'turquoise'],
    ['rejected', 'Rejected', 'orange'],
    ['a-state-added-later', 'a-state-added-later', 'grey'],
  ])('say what was decided about their draft: %s', async (state, shown, colour) => {
    const validator = new FakeValidator()
    validator.drafts.set(draftId, { ...aDraft(), state: state as Draft['state'] })
    validator.checks.push(aCheck())
    const agent = await signedInWith(validator, 'view')

    const pages = await Promise.all(['/checks', `/checks/${aCheck().id}`].map(path => agent.get(path).expect(200)))

    pages.forEach(({ text }) => {
      const [, tagColour, tag] = text.match(/<strong class="govuk-tag govuk-tag--([a-z]+)">([^<]*)</) ?? []
      expect([tag?.trim(), tagColour]).toEqual([shown, colour])
    })
  })

  it('show both what was decided about a draft and that a page for it could not be checked', async () => {
    const validator = new FakeValidator()
    validator.drafts.set(draftId, { ...aDraft(), state: 'approved' })
    validator.checks.push(added(2, { state: 'could-not-be-checked', reason: 'not-found' }), added(1))
    const agent = await signedInWith(validator)

    const [row] = rowsIn((await agent.get('/checks').expect(200)).text)

    expect(row).toContain(': could not be checked Approved')
    expect(row).not.toContain('Delete')
    expect((await agent.get(`/checks/${checkId(2)}`).expect(200)).text).not.toContain('Approved')
  })

  it.each(['waiting', 'being-checked'] as const)(
    'offer no way to delete a page with no draft while it is %s',
    async state => {
      const validator = new FakeValidator()
      validator.checks.push(aCheck({ state, draftId: undefined }))
      const agent = await signedInWith(validator)

      const [row] = rowsIn((await agent.get('/checks').expect(200)).text)

      expect(row).toContain('No scheme yet')
      expect(row).not.toContain('Delete')
    },
  )

  it('say when a draft has no name', async () => {
    const validator = new FakeValidator()
    validator.checks.push(aCheck())
    const agent = await signedInWith(validator, 'view')

    expect(rowsIn((await agent.get('/checks').expect(200)).text)[0]).toContain(`[No name found](/drafts/${draftId})`)
  })

  it('show the name of the scheme that was found, as text', async () => {
    const validator = new FakeValidator()
    const draft = aDraft()
    draft.items.name!.correction = '<b>Expansion</b> Fund'
    validator.drafts.set(draftId, draft)
    validator.checks.push(aCheck())
    const agent = await signedInWith(validator, 'view')

    const { text } = await agent.get('/checks').expect(200)

    expect(text).toContain('&lt;b&gt;Expansion&lt;/b&gt; Fund')
  })

  describe('searched and in pages', () => {
    /** Enough checks for three pages, from "page-60" to "page-1", and one more whose draft is "Growth Grant" */
    function validatorWithMany() {
      const validator = new FakeValidator()
      validator.drafts.set(draftId, aDraft())
      for (let number = 60; number > 0; number -= 1) {
        const id = `2a2b3c4d-0000-4000-8000-${String(number).padStart(12, '0')}`
        const address = `https://many.example.org/page-${number}/`
        validator.checks.push(aCheck({ id, address, state: 'waiting', draftId: undefined }))
      }
      validator.checks.push(aCheck({ address: 'https://one.example.org/' }))
      return validator
    }
    const addressesIn = (text: string) => rowsIn(text).map(row => row.match(/(many|one)\.example\.org\/[\w-]*/)?.[0])

    it('have every check on one of the pages', async () => {
      const agent = await signedInWith(validatorWithMany(), 'view')

      const pages = await Promise.all(['', '?page=2', '?page=3'].map(query => agent.get(`/checks${query}`).expect(200)))

      const listed = pages.map(({ text }) => addressesIn(text))
      expect(listed.map(found => found.length)).toEqual([25, 25, 11])
      expect(new Set(listed.flat()).size).toBe(61)
      expect(pages[0]!.text).toContain('61 in the list, with the one that last had a page added first.')
      expect(pages[0]!.text).toContain('href="/checks?page=2"')
      expect(pages[1]!.text).toContain('Checks of funding pages (page 2 of 3)')
      expect(pages[1]!.text).toContain('Page 2 of 3.')
      expect(pages[1]!.text).toContain('href="/checks"')
    })

    it('are found by part of the address, and the search is kept on every page', async () => {
      const agent = await signedInWith(validatorWithMany(), 'view')

      const { text } = await agent.get('/checks').query({ q: ' MANY.example ' }).expect(200)

      expect(text).toContain('60 matches for &lsquo;MANY.example&rsquo;.')
      expect(text).toContain('value="MANY.example"')
      expect(text).toContain('href="/checks?q=MANY.example&amp;page=2"')
      const second = await agent.get('/checks?q=MANY.example&page=2').expect(200)
      expect(addressesIn(second.text)).toHaveLength(25)
      expect(second.text).toContain('value="MANY.example"')
    })

    it('are found by part of the name of the scheme', async () => {
      const agent = await signedInWith(validatorWithMany(), 'view')

      const { text } = await agent.get('/checks?q=growth').expect(200)

      expect(text).toContain('1 match for &lsquo;growth&rsquo;.')
      expect(addressesIn(text)).toEqual(['one.example.org/'])
      expect(text).toContain('Growth Grant')
      expect(text).not.toContain('govuk-pagination')
      // As it would be sent with the character no text can have
      expect((await agent.get('/checks?q=growth%00').expect(200)).text).toContain('1 match for &lsquo;growth&rsquo;.')
    })

    it('are found by any page of a scheme, and counted once', async () => {
      const validator = validatorWithMany()
      validator.checks.unshift(aCheck({ id: checkId(1), address: 'https://two.example.org/' }))
      const agent = await signedInWith(validator, 'view')

      const [found, all] = await Promise.all(
        ['?q=two.example', ''].map(query => agent.get(`/checks${query}`).expect(200)),
      )

      expect(found!.text).toContain('1 match for &lsquo;two.example&rsquo;.')
      expect(rowsIn(found!.text)[0]).toContain('one.example.org/ two.example.org/')
      expect(all!.text).toContain('61 in the list')
      expect(rowsIn(all!.text)[0]).toContain('two.example.org/')
    })

    it('say when none match, with the search as text and a way back to every check', async () => {
      const agent = await signedInWith(validatorWithMany(), 'view')

      const { text } = await agent.get('/checks').query({ q: '<b>nothing</b>' }).expect(200)

      expect(text).toContain('No matches for &lsquo;&lt;b&gt;nothing&lt;/b&gt;&rsquo;.')
      expect(text).toContain('Show the whole list')
      expect(text).not.toContain('<table')
      expect(text).not.toContain('No pages have been checked yet.')
    })

    it.each([
      ['?page=9', '/checks?page=3'],
      ['?q=many&page=9', '/checks?q=many&page=3'],
      ['?q=growth&page=2', '/checks?q=growth'],
      ['?q=nothing&page=2', '/checks?q=nothing'],
    ])('go to the last page there is for one after it: %s', async (query, last) => {
      const agent = await signedInWith(validatorWithMany(), 'view')

      await agent.get(`/checks${query}`).expect(303).expect('Location', last)
      await agent.get(last).expect(200)
    })

    it.each(['?page=0', '?page=-1', '?page=two', '?page=1&page=2', '?q=a&q=b', '?q=%00'])(
      'show the first page of every check for what makes no sense: %s',
      async query => {
        const agent = await signedInWith(validatorWithMany(), 'view')

        const { text } = await agent.get(`/checks${query}`).expect(200)

        expect(text).toContain('61 in the list, with the one that last had a page added first.')
        expect(addressesIn(text)).toHaveLength(25)
        expect(addressesIn(text)[0]).toBe('many.example.org/page-60')
      },
    )

    it('keep what is searched for as it was typed, in the box and in the links', async () => {
      const validator = new FakeValidator()
      const typed = '"a" & <b>'
      const many = Array.from({ length: 26 }, (_, number) =>
        aCheck({ id: `check-${number}`, draftId: undefined, address: `https://example.org/${typed}` }),
      )
      validator.checks.push(...many)
      const agent = await signedInWith(validator, 'view')

      const { text } = await agent.get('/checks').query({ q: typed }).expect(200)

      expect(text).toContain('value="&quot;a&quot; &amp; &lt;b&gt;"')
      expect(text).toContain('href="/checks?q=%22a%22+%26+%3Cb%3E&amp;page=2"')
      const second = await agent.get('/checks?q=%22a%22+%26+%3Cb%3E&page=2').expect(200)
      expect(second.text).toContain('26 matches for')
    })

    it('take a search no longer than the validator can be sent', async () => {
      const validator = new FakeValidator()
      const listed = jest.spyOn(validator, 'listChecksByDraft')
      const agent = await signedInWith(validator, 'view')

      await agent
        .get('/checks')
        .query({ q: 'é'.repeat(900) })
        .expect(200)

      expect(listed).toHaveBeenCalledWith('é'.repeat(500), 1)
    })
  })

  it('say when there are none', async () => {
    const agent = await signedInWith(new FakeValidator(), 'view')

    expect((await agent.get('/checks').expect(200)).text).toContain('No pages have been checked yet.')
  })

  it('say to try again later when the validator cannot be reached', async () => {
    const validator = new FakeValidator()
    validator.failWith = new ValidatorError('unavailable', 'The funding validator could not be reached: GET /v1/checks')
    const agent = await signedInWith(validator)

    expect((await agent.get('/checks').expect(503)).text).toContain('Try again later.')
    expect((await agent.get('/').expect(200)).text).toContain('Funding admin')
  })
})

describe('asking for a check', () => {
  it('needs the change level', async () => {
    const validator = new FakeValidator()
    const agent = await signedInWith(validator, 'view')

    await agent.get('/checks/new').expect(403)
    // With a good form token, from the sign-out button on another page, so that only the level can refuse it
    const token = csrfTokenIn((await agent.get('/checks').expect(200)).text)
    await agent.post('/checks').type('form').send({ _csrf: token, address: page }).expect(403)
    expect(validator.checks).toEqual([])
  })

  it('sends the address with the person’s reference, then shows the check', async () => {
    const validator = new FakeValidator()
    const agent = await signedInWith(validator)
    const form = await agent.get('/checks/new').expect(200)

    const sent = await agent
      .post('/checks')
      .type('form')
      .send({ _csrf: csrfTokenIn(form.text), address: `  ${page} ` })
      .expect(303)

    expect(validator.checks).toMatchObject([{ address: page, requestedBy: 'test-change' }])
    expect(sent.headers.location).toBe(`/checks/${validator.checks[0]!.id}`)
    const shown = await agent.get(sent.headers.location!).expect(200)
    expect(shown.text).toContain('Waiting')
    expect(shown.text).toContain('Refresh it to see how the check is getting on')
  })

  it.each([
    ['', 'Enter the address of the page'],
    ['www.example.org/grant', 'Enter an address that starts with https://'],
    [`https://www.example.org/${'a'.repeat(2048)}`, 'Enter an address of 2048 characters or fewer'],
  ])('refuses %j without asking the validator', async (address, message) => {
    const validator = new FakeValidator()
    const agent = await signedInWith(validator)
    const form = await agent.get('/checks/new').expect(200)

    const page400 = await agent
      .post('/checks')
      .type('form')
      .send({ _csrf: csrfTokenIn(form.text), address })
      .expect(400)

    expect(page400.text).toContain(message)
    expect(page400.text).toContain('Error: Ask for a page to be checked')
    expect(validator.checks).toEqual([])
  })

  it('says why the validator would not take it', async () => {
    const validator = new FakeValidator()
    validator.failWith = new ValidatorError(
      'not-allowed',
      'The funding validator returned 400: POST /v1/checks',
      'The address is not on the public internet',
    )
    const agent = await signedInWith(validator)
    const form = await agent.get('/checks/new').expect(200)

    const answer = await agent
      .post('/checks')
      .type('form')
      .send({ _csrf: csrfTokenIn(form.text), address: page })
      .expect(400)

    expect(answer.text).toContain('The address is not on the public internet')
    expect(answer.text).toContain(`value="${page}"`)
  })

  it('says to wait an hour when the validator does not say how long', async () => {
    const validator = new FakeValidator()
    validator.failWith = new ValidatorError('too-many', 'The funding validator returned 429: POST /v1/checks')
    const agent = await signedInWith(validator)
    const form = await agent.get('/checks/new').expect(200)

    const answer = await agent
      .post('/checks')
      .type('form')
      .send({ _csrf: csrfTokenIn(form.text), address: page })
      .expect(429)

    expect(answer.text).toContain('Try again in 60 minutes')
  })

  it('gives a reason of its own when the validator gives none', async () => {
    const validator = new FakeValidator()
    validator.failWith = new ValidatorError('not-allowed', 'The funding validator returned 400: POST /v1/checks')
    const agent = await signedInWith(validator)
    const form = await agent.get('/checks/new').expect(200)

    const answer = await agent
      .post('/checks')
      .type('form')
      .send({ _csrf: csrfTokenIn(form.text), address: page })
      .expect(400)

    expect(answer.text).toContain('The validator will not check this address')
  })

  it('says how long to wait after too many checks in an hour', async () => {
    const validator = new FakeValidator()
    validator.failWith = new ValidatorError(
      'too-many',
      'The funding validator returned 429: POST /v1/checks',
      undefined,
      61,
    )
    const agent = await signedInWith(validator)
    const form = await agent.get('/checks/new').expect(200)

    const answer = await agent
      .post('/checks')
      .type('form')
      .send({ _csrf: csrfTokenIn(form.text), address: page })
      .expect(429)

    expect(answer.text).toContain('Try again in 2 minutes')
  })

  it('is refused without the form’s token', async () => {
    const validator = new FakeValidator()
    const agent = await signedInWith(validator)

    await agent.post('/checks').type('form').send({ address: page }).expect(403)
    expect(validator.checks).toEqual([])
  })
})

describe('one check', () => {
  it('links to its draft once the page is read', async () => {
    const validator = new FakeValidator()
    validator.checks.push(aCheck())
    const agent = await signedInWith(validator, 'view')

    const { text } = await agent.get(`/checks/${aCheck().id}`).expect(200)

    expect(text).toContain(`href="/drafts/${draftId}"`)
    expect(text).not.toContain('Refresh it')
  })

  it('says why it could not be checked, with no draft', async () => {
    const validator = new FakeValidator()
    validator.checks.push(aCheck({ state: 'could-not-be-checked', reason: 'forbidden-by-site', draftId: undefined }))
    const agent = await signedInWith(validator, 'view')

    const text = decoded((await agent.get(`/checks/${aCheck().id}`).expect(200)).text)

    expect(text).toContain('The site’s rules for automated reading say not to read this page')
    expect(text).not.toContain('/drafts/')
  })

  it.each([
    ['waiting', 'Once it has been read, this page is added to the draft'],
    ['being-checked', 'Once it has been read, this page is added to the draft'],
    ['could-not-be-checked', 'This page was not added to the draft'],
  ] as const)('links back to the draft its page was asked for, when it is %s', async (state, words) => {
    const validator = new FakeValidator()
    validator.checks.push(aCheck({ state }))
    const agent = await signedInWith(validator, 'view')

    const { text } = await agent.get(`/checks/${aCheck().id}`).expect(200)

    expect(text).toContain(words)
    expect(text).toContain(`href="/drafts/${draftId}"`)
    expect(text).not.toContain('See the draft built from this page')
    expect(text.includes('Refresh it')).toBe(state !== 'could-not-be-checked')
  })

  it('claims nothing about a page in a state it does not know, but still links to the draft', async () => {
    const validator = new FakeValidator()
    validator.checks.push(aCheck({ state: 'a-state-added-later' as Check['state'] }))
    const agent = await signedInWith(validator, 'view')

    const { text } = await agent.get(`/checks/${aCheck().id}`).expect(200)

    expect(text).toContain(`href="/drafts/${draftId}"`)
    expect(text).not.toContain('was not added')
    expect(text).not.toContain('Once it has been read')
  })

  it('does not speak of a draft while a page for a new one is being read', async () => {
    const validator = new FakeValidator()
    validator.checks.push(aCheck({ state: 'being-checked', draftId: undefined }))
    const agent = await signedInWith(validator, 'view')

    const { text } = await agent.get(`/checks/${aCheck().id}`).expect(200)

    expect(text).toContain('Refresh it')
    expect(text).not.toContain('/drafts/')
  })

  it.each(['1a2b3c4d-0000-4000-8000-000000000009', 'not-an-id'])('is not found for %s', async id => {
    const agent = await signedInWith(new FakeValidator(), 'view')

    await agent.get(`/checks/${id}`).expect(404)
  })
})

describe('adding a page to a draft', () => {
  const add = `/drafts/${draftId}/pages/new`
  const shown = async (level: 'view' | 'change', state: Draft['state'] = 'waiting-for-review', pages = 1) => {
    const validator = new FakeValidator()
    validator.drafts.set(draftId, { ...aDraft(), state, pages: Array(pages).fill(aDraft().pages[0]) })
    const agent = await signedInWith(validator, level)
    const { text } = await agent.get(`/drafts/${draftId}`).expect(200)
    return { agent, validator, text }
  }

  it('is offered on the draft’s own page, and leads back to it', async () => {
    const { agent, validator, text } = await shown('change')
    expect(text).toContain(`href="${add}"`)
    expect(text).toContain('Add another page')
    expect(text).toContain('href="/checks/new"')
    expect((await agent.get('/checks/new')).text).not.toContain('Only add a page about the same scheme')

    const form = (await agent.get(add).expect(200)).text
    expect(form).toContain('Only add a page about the same scheme')
    expect(form).toContain('href="/checks/new"')
    expect(form.match(new RegExp(`href="/drafts/${draftId}"`, 'g'))).toHaveLength(2)
    const other = 'https://www.example.org/who-can-apply'
    const sent = await agent
      .post(`/drafts/${draftId}/pages`)
      .type('form')
      .send({ _csrf: csrfTokenIn(form), address: other })
      .expect(303)

    expect(validator.checks).toMatchObject([{ address: other, draftId }])
    expect((await agent.get(sent.headers.location!)).text).toContain(`href="/drafts/${draftId}"`)
  })

  it('is not offered to someone who can only view', async () => {
    const { text } = await shown('view')

    expect(text).not.toContain(add)
    expect(text).not.toContain('Add another page')
    expect(text).not.toContain('href="/checks/new"')
    expect(text).toContain(`href="${page}"`)
  })

  it.each(['being-published', 'approved', 'rejected'] as const)('is not offered once a draft is %s', async state => {
    const { text } = await shown('change', state)

    expect(text).not.toContain(add)
    expect(text).not.toContain('href="/checks/new"')
  })

  it.each([`/drafts/${draftId}`, `/drafts/${draftId}/review`])(
    'is offered until the draft has 10 pages, and then says why it is not: %s',
    async address => {
      const nine = await shown('change', 'waiting-for-review', 9)
      const ten = await shown('change', 'waiting-for-review', 10)
      const full = 'No more pages can be added: a draft can have at most 10.'

      const more = (await nine.agent.get(address).expect(200)).text
      const none = (await ten.agent.get(address).expect(200)).text

      expect(more).toContain(add)
      expect(more).not.toContain(full)
      expect(none).not.toContain(add)
      expect(none).toContain(full)
    },
  )
})

describe('a draft', () => {
  async function draftPage() {
    const validator = new FakeValidator()
    validator.drafts.set(draftId, aDraft())
    const agent = await signedInWith(validator, 'view')
    return (await agent.get(`/drafts/${draftId}`).expect(200)).text
  }

  it('shows the data items grouped by mark, unclear first, with their labels and values', async () => {
    const text = decoded(await draftPage())

    expect(text).toContain('Draft: Growth Grant')
    const headings = ['Unclear (2)', 'For a person to decide (1)', 'The pages do not say (1)', 'Clear (1)']
    const places = headings.map(heading => text.indexOf(heading))
    expect(places.every(place => place >= 0)).toBe(true)
    expect(places).toEqual([...places].sort((a, b) => a - b))
    expect(text).toContain('£1,000 to £5,000')
    expect(text).toContain('Up to £10,000')
    expect(text).toContain('Grants of £1,000 to £5,000')
  })

  it('says where a value does not fit, with the site’s words and why', async () => {
    const text = decoded(await draftPage())

    expect(text).toContain('Does not fit')
    expect(text).toContain('The site’s words: www.example.org')
    expect(text).toContain('A web address must start with https://')
  })

  it('shows what is still needed, the pages and the parts to read', async () => {
    const text = decoded(await draftPage())

    expect(text).toContain('Provider, Summary')
    expect(text).toContain('example-growth-grant')
    expect(text).toContain(`href="${page}"`)
    expect(text).toContain('May help to decide: Sectors, Types of organisation')
    expect(text).toContain('Small businesses in the North East')
  })

  it('shows text from an outside page only as text, and links only to secure web addresses', async () => {
    const text = await draftPage()

    expect(text).not.toContain('<script>alert(1)</script>')
    expect(text).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(text).not.toContain('href="javascript:')
  })

  describe('that the AI reader was asked to read', () => {
    const reading = (changes: Partial<AiReading> = {}): AiReading => ({
      address: page,
      fetchedAt,
      outcome: 'read',
      readAt: '2026-12-22T10:01:30Z',
      model: 'example-model',
      pageKind: 'one-scheme',
      pageKindWords: null,
      amount: { said: 'given', words: null },
      areas: { said: 'not-said', words: null },
      sectors: { said: 'given', words: null },
      ...changes,
    })
    const suggested = (value: unknown, text: string) => ({
      value,
      asRead: null,
      evidence: [{ ...evidence(text), readBy: 'ai' }],
    })
    /** As the validator builds it: what code read is kept, and nothing the AI reader suggested is marked clear */
    function withSuggestions(changes: Partial<Draft> = {}): Draft {
      const { items } = aDraft()
      return {
        ...aDraft(),
        items: {
          ...items,
          amount: { ...items.amount, values: [...items.amount.values, suggested({ max: 7500 }, 'Up to £7,500 each.')] },
          sectors: { ...items.sectors, values: [suggested(['manufacturing'], 'For <b>makers</b> and manufacturers.')] },
        },
        aiReadings: [reading()],
        ...changes,
      }
    }
    async function pageFor(draft: Draft, level: 'view' | 'change' = 'view') {
      const validator = new FakeValidator()
      validator.drafts.set(draftId, draft)
      const agent = await signedInWith(validator, level)
      return (await agent.get(`/drafts/${draftId}`).expect(200)).text
    }
    const words = (html: string) => decoded(html).replace(/\s+/g, ' ')
    const tags = (html: string) => html.split('govuk-tag--purple').length - 1

    it('says that an AI model read the pages and when, and tags only what it suggested', async () => {
      const html = await pageFor(withSuggestions())
      const text = words(html)

      expect(text).toContain('How the pages were read')
      expect(text).toContain('The validator’s code read the pages, and so did an AI model. The AI model only suggests.')
      expect(text).toContain('Nothing that is tagged is filled in when the draft is reviewed.')
      expect(text).toContain(': read on 22 December 2026 at 10:01am, as a page about one scheme')
      expect(tags(html)).toBe(2)
      expect(text).toContain('Up to £7,500')
      expect(text).toContain('“Up to £7,500 each.”')
      expect(text).toContain('Manufacturing')
      expect(text).toContain('£1,000 to £5,000')
      expect(html).not.toContain('<b>makers')
      expect(html).toContain('“For &lt;b&gt;makers&lt;/b&gt; and manufacturers.”')
    })

    it('says when the AI reading of a page did not happen', async () => {
      const failed = reading({
        outcome: 'failed',
        model: null,
        pageKind: null,
        amount: null,
        areas: null,
        sectors: null,
      })

      const html = await pageFor({ ...aDraft(), aiReadings: [failed] })
      const text = words(html)

      expect(text).toContain(': the reading did not happen when it was tried on 22 December 2026 at 10:01am')
      expect(text).toContain('so nothing was suggested from this page. Something went wrong.')
      expect(text).toContain('Its AI reader was asked to read them as well, but the reading did not happen')
      expect(text).not.toContain('so did an AI model')
      expect(text).not.toContain('What it suggested is tagged')
      expect(text).not.toContain('as a page')
      expect(tags(html)).toBe(0)
    })

    it('says which page was read and which was not, when only some were', async () => {
      const other = 'https://www.example.org/who-can-apply'
      const another = 'https://www.example.org/how-to-apply'
      const busy = reading({ address: other, outcome: 'busy', model: null, pageKind: null })
      const tooLong = reading({ address: another, outcome: 'page-too-long', model: null, pageKind: null })

      const text = words(await pageFor(withSuggestions({ aiReadings: [reading(), busy, tooLong] })))
      const saidOf = (address: string) => text.split(`${address}</a>: `)[1].split('</li>')[0]

      expect(text).toContain('The validator’s code read the pages, and so did an AI model.')
      expect(text).toContain(`${page}</a>: read on 22 December 2026 at 10:01am, as a page about one scheme`)
      expect(text).toContain(`${other}</a>: the reading did not happen when it was tried on`)
      expect(saidOf(other)).toContain('from this page. The AI service was busy. Check the page again later.')
      expect(saidOf(another)).toContain('from this page. The page is too long to send to the AI model.')
      expect(saidOf(page)).not.toContain('did not happen')
    })

    it.each([
      ['took-too-long', 'The AI model took too long to answer. Check the page again to retry.'],
      ['busy', 'The AI service was busy. Check the page again later.'],
      ['declined', 'The AI model would not read this page. Checking it again is unlikely to help.'],
      ['cut-short', 'The AI model’s answer was too long to finish. Checking the page again may not help.'],
      ['page-too-long', 'The page is too long to send to the AI model.'],
      [
        'monthly-limit-reached',
        'This month’s spending limit for AI has been reached. Check the page again next month.',
      ],
      ['failed', 'Something went wrong. If it happens again, tell the team that runs the validator.'],
    ])('says why the page was not read when the reason is %s', async (outcome, why) => {
      const text = words(
        await pageFor({ ...aDraft(), aiReadings: [reading({ outcome, model: null, pageKind: null })] }),
      )

      expect(text).toContain(`so nothing was suggested from this page. ${why}`)
    })

    it('says only that the reading did not happen when it does not know the reason', async () => {
      const notRead = reading({ outcome: 'a-new-reason', model: null, pageKind: null })

      const text = words(await pageFor({ ...aDraft(), aiReadings: [notRead] }))

      expect(text).toContain('so nothing was suggested from this page. </li>')
      expect(text).not.toContain('a-new-reason')
    })

    it('says how to check a page again only to a person who can, and only where a page was not read', async () => {
      const again = 'To check a page again, <a class="govuk-link" href="/checks/new">ask for a new check of it</a>.'
      const notRead = { ...aDraft(), aiReadings: [reading({ outcome: 'busy', model: null, pageKind: null })] }

      expect(words(await pageFor(notRead, 'change'))).toContain(again)
      expect(words(await pageFor(notRead, 'view'))).not.toContain(again)
      expect(words(await pageFor({ ...notRead, state: 'approved' }, 'change'))).not.toContain(again)
      expect(words(await pageFor({ ...aDraft(), aiReadings: [reading()] }, 'change'))).not.toContain(again)
    })

    it('still says that a page was read when it does not know the kind of page', async () => {
      const text = words(await pageFor({ ...aDraft(), aiReadings: [reading({ pageKind: 'a-new-kind' })] }))

      expect(text).toContain(': read on 22 December 2026 at 10:01am, as a page of a kind this website does not know')
      expect(text).not.toContain('a-new-kind')
      expect(text).not.toContain('lists several schemes')
    })

    it('links only to a secure web address, for a page the AI reader read', async () => {
      const several = reading({ address: SCRIPT_ADDRESS, pageKind: 'several-schemes', pageKindWords: 'Our schemes' })

      const html = await pageFor({ ...aDraft(), aiReadings: [several] })

      expect(html).toContain('lists several schemes')
      expect(html.split(SCRIPT_ADDRESS).length).toBeGreaterThan(3)
      expect(html).not.toContain('href="javascript:')
    })

    it('says at the top when a page lists several schemes, with the page’s words as text only', async () => {
      const several = reading({
        pageKind: 'several-schemes',
        pageKindWords: 'We run <b>five</b> grant schemes.',
        amount: null,
        areas: null,
        sectors: null,
      })

      const html = await pageFor({ ...aDraft(), aiReadings: [several] })
      const text = words(html)

      const warning = 'An AI model found that a page of this draft lists several schemes'
      expect(text).toContain(
        `${warning}, so it suggested nothing from that page. Check each scheme’s own page instead.`,
      )
      expect(text.indexOf(warning)).toBeLessThan(text.indexOf('Pages it was read from'))
      expect(html).toContain('“We run &lt;b&gt;five&lt;/b&gt; grant schemes.”')
      expect(html).not.toContain('<b>five')
      expect(text).toContain('as a page that lists several schemes')
    })

    it('does not warn of several schemes for a page about one, or one that is not about funding', async () => {
      const html = await pageFor({ ...aDraft(), aiReadings: [reading(), reading({ pageKind: 'not-funding' })] })

      expect(html).not.toContain('lists several schemes')
      expect(html).toContain('as a page that is not about funding')
    })

    it('says where a page gives no limit, and does not say that nothing was found for it', async () => {
      const { items } = aDraft()
      const noLimit = reading({
        areas: { said: 'no-limit', words: 'Open to businesses anywhere in the UK.' },
        sectors: { said: 'no-limit', words: 'Businesses in any sector can apply.' },
      })

      const html = await pageFor({
        ...aDraft(),
        items: { ...items, areas: { ...items.closesOn } },
        aiReadings: [noLimit],
      })
      const text = words(html)

      expect(text).toContain('The pages do not say (2)')
      expect(text).toContain('The validator’s code found nothing for these. Anything shown here is tagged')
      expect(text).not.toContain('Nothing was found for these.')
      expect(text).toContain('The page says it covers the whole of the UK')
      expect(text).toContain('“Open to businesses anywhere in the UK.”')
      expect(text).toContain('The page says it is open to all sectors')
      expect(text).toContain('“Businesses in any sector can apply.”')
      expect(tags(html)).toBe(2)
    })

    it.each([
      ['has no sentence', { said: 'no-limit', words: null }],
      ['has a sentence with no words', { said: 'no-limit', words: '   ' }],
      ['says only that the page does not say', { said: 'not-said', words: 'Open to businesses anywhere in the UK.' }],
    ])('does not say that a page gives no limit when the reading %s', async (_, areas) => {
      const { items } = aDraft()

      const html = await pageFor({
        ...aDraft(),
        items: { ...items, areas: { ...items.closesOn } },
        aiReadings: [reading({ areas })],
      })

      expect(html).not.toContain('The page says it covers the whole of the UK')
      expect(html).toContain('Nothing was found for these.')
      expect(tags(html)).toBe(0)
    })

    it('does not say that a page gives no limit beside a value that code read clearly', async () => {
      const { items } = aDraft()
      const wales = {
        value: { countries: ['Wales'] },
        asRead: 'Wales',
        evidence: [evidence('For businesses in Wales')],
      }
      const noLimit = reading({ areas: { said: 'no-limit', words: 'Open to businesses anywhere in the UK.' } })

      const html = await pageFor({
        ...aDraft(),
        items: { ...items, areas: { ...items.name, values: [wales] } },
        aiReadings: [noLimit],
      })

      expect(html).toContain('Countries: Wales')
      expect(html).not.toContain('The page says it covers the whole of the UK')
      expect(tags(html)).toBe(0)
    })

    it('warns at the top, and tags what was suggested as made up, when the validator is using its made-up reader', async () => {
      const html = await pageFor(withSuggestions({ aiReadings: [reading({ model: 'made-up' })] }))
      const text = words(html)

      const warning = 'No AI model read these pages. The validator is using its made-up reader'
      expect(text).toContain(warning)
      expect(text.indexOf(warning)).toBeLessThan(text.indexOf('Pages it was read from'))
      expect(tags(html)).toBe(2)
      expect(text.split('Read by AI (made up) </strong>')).toHaveLength(3)
      expect(text).not.toContain('Read by AI </strong>')
      expect(text).toContain('What it suggested is tagged “Read by AI (made up)” below')
    })

    it('has no warning that the reader is made up when an AI model read the pages', async () => {
      const text = words(await pageFor(withSuggestions()))

      expect(text).not.toContain('made-up reader')
      expect(text).not.toContain('(made up)')
    })

    it.each([undefined, []])('is as it was when the validator has no AI reading: %j', async aiReadings => {
      const html = await pageFor({ ...aDraft(), aiReadings })

      expect(html).not.toMatch(/Read by AI|AI model|made-up reader|govuk-tag--purple|several schemes|pages were read/)
      expect(html).toContain('Nothing was found for these.')
    })
  })

  it.each(['1a2b3c4d-0000-4000-8000-000000000009', 'not-an-id'])('is not found for %s', async id => {
    const agent = await signedInWith(new FakeValidator(), 'view')

    await agent.get(`/drafts/${id}`).expect(404)
  })

  describe('schemes that may be the same', () => {
    async function pageWith(likelyMatches: Draft['likelyMatches']) {
      const validator = new FakeValidator()
      validator.drafts.set(draftId, { ...aDraft(), likelyMatches })
      const agent = await signedInWith(validator, 'view')
      return decoded((await agent.get(`/drafts/${draftId}`).expect(200)).text)
    }

    it('shows published schemes and other drafts, with why, linked to each', async () => {
      const text = await pageWith({
        published: [
          {
            id: 'example-growth-grant',
            name: 'Growth Grant <b>2027</b>',
            provider: 'Example Council',
            reason: 'same-address',
          },
        ],
        waitingForReview: [
          {
            draftId: '1a2b3c4d-0000-4000-8000-000000000003',
            name: null,
            provider: null,
            reason: 'similar-name',
          },
        ],
      })

      expect(text).toContain('href="/schemes/example-growth-grant"')
      expect(text).toContain('Growth Grant &lt;b&gt;2027&lt;/b&gt;')
      expect(text).toContain('Same page')
      expect(text).toContain('href="/drafts/1a2b3c4d-0000-4000-8000-000000000003"')
      expect(text).toContain('No name found')
      expect(text).toContain('Similar name')
      expect(text).not.toContain('None found on the published list')
    })

    it('says when none were found', async () => {
      const text = await pageWith({ published: [], waitingForReview: [] })

      expect(text).toContain('None found on the published list or among the drafts not published yet.')
      expect(text).not.toContain('could not be read')
    })

    it('are not looked for once the draft has been decided', async () => {
      const validator = new FakeValidator()
      validator.drafts.set(draftId, { ...aDraft(), state: 'approved', likelyMatches: null })
      const agent = await signedInWith(validator, 'view')

      const text = decoded((await agent.get(`/drafts/${draftId}`).expect(200)).text)

      expect(text).toContain('Approved')
      expect(text).not.toContain('Schemes that may be the same')
    })

    it('says when the published list could not be read', async () => {
      const text = await pageWith({ published: null, waitingForReview: [] })

      expect(text).toContain('The published list could not be read, so it was not looked at.')
      expect(text).toContain('None found among the drafts not published yet.')
    })

    it('shows other drafts, escaped, when the published list could not be read', async () => {
      const text = await pageWith({
        published: null,
        waitingForReview: [
          {
            draftId: '1a2b3c4d-0000-4000-8000-000000000004',
            name: 'Shop <i>Front</i> Grant',
            provider: 'Example <b>Council</b>',
            reason: 'something-new' as never,
          },
        ],
      })

      expect(text).toContain('The published list could not be read, so it was not looked at.')
      expect(text).toContain('Shop &lt;i&gt;Front&lt;/i&gt; Grant')
      expect(text).toContain('Example &lt;b&gt;Council&lt;/b&gt;')
      expect(text).toContain('href="/drafts/1a2b3c4d-0000-4000-8000-000000000004"')
      expect(text).toContain('something-new')
      expect(text).not.toContain('>Published<')
      expect(text).not.toContain('None found among')
    })

    it('shows only the published table when no other draft is alike', async () => {
      const text = await pageWith({
        published: [
          { id: 'growth', name: 'Growth Grant', provider: 'Example Council', reason: 'same-provider-and-similar-name' },
        ],
        waitingForReview: [],
      })

      expect(text).toContain('Same provider and a similar name')
      expect(text).toContain('Example Council')
      expect(text).not.toContain('Drafts not published yet<')
    })

    it('is still shown by a validator from before matches were added', async () => {
      const text = await pageWith(undefined)

      expect(text).toContain('Draft: Growth Grant')
      expect(text).not.toContain('Schemes that may be the same')
    })
  })

  it('still shows a data item with a mark the page does not know, and leaves out what is empty', async () => {
    const draft = aDraft()
    draft.items.fees = {
      mark: 'something-new' as never,
      values: [{ value: 'None', asRead: 'None', evidence: [evidence('')] }],
      problems: [],
      correction: null,
      answered: false,
    }
    draft.parts = [{ heading: 'About the fund', mayAnswer: [], evidence: evidence('A fund for growth') }]
    const validator = new FakeValidator()
    validator.drafts.set(draftId, draft)
    const agent = await signedInWith(validator, 'view')

    const text = decoded((await agent.get(`/drafts/${draftId}`).expect(200)).text)

    expect(text).toContain('Other (1)')
    expect(text).toContain('Fees')
    expect(text).not.toContain('“”')
    expect(text).not.toContain('May help to decide')
  })
})

describe('deleting', () => {
  const failedId = '1a2b3c4d-0000-4000-8000-000000000003'
  const aFailedCheck = (changes: Partial<Check> = {}) =>
    aCheck({ id: failedId, address: 'https://gone.example.org/', state: 'could-not-be-checked', ...changes })

  function validatorHolding(state: Draft['state'] = 'waiting-for-review') {
    const validator = new FakeValidator()
    validator.drafts.set(draftId, { ...aDraft(), state })
    validator.checks.push(aCheck(), aFailedCheck({ draftId: undefined }))
    return validator
  }

  it('is offered to the change level, in the list and on the page of what can be deleted', async () => {
    const agent = await signedInWith(validatorHolding())

    const list = (await agent.get('/checks').expect(200)).text
    expect(list).toContain(`href="/drafts/${draftId}/delete"`)
    expect(list).toContain(`href="/checks/${failedId}/delete"`)
    expect((await agent.get(`/checks/${failedId}`).expect(200)).text).toContain(`href="/checks/${failedId}/delete"`)
    expect((await agent.get(`/drafts/${draftId}`).expect(200)).text).toContain(`href="/drafts/${draftId}/delete"`)
  })

  it('is not for someone who can only view', async () => {
    const validator = validatorHolding()
    const agent = await signedInWith(validator, 'view')

    const list = (await agent.get('/checks').expect(200)).text
    expect(list).not.toContain('/delete"')
    expect((await agent.get(`/checks/${failedId}`).expect(200)).text).not.toContain('/delete"')
    expect((await agent.get(`/drafts/${draftId}`).expect(200)).text).not.toContain('/delete"')
    await agent.get(`/drafts/${draftId}/delete`).expect(403)
    await agent.get(`/checks/${failedId}/delete`).expect(403)
    const token = csrfTokenIn(list)
    await agent.post(`/drafts/${draftId}/delete`).type('form').send({ _csrf: token }).expect(403)
    await agent.post(`/checks/${failedId}/delete`).type('form').send({ _csrf: token }).expect(403)
    expect(validator.checks).toHaveLength(2)
    validator.drafts.set(draftId, { ...aDraft(), state: 'rejected' })
    expect((await agent.get(`/drafts/${draftId}`).expect(200)).text).not.toContain('/delete"')
  })

  it('asks first, then deletes a draft with its pages, and says so once', async () => {
    const validator = validatorHolding()
    const agent = await signedInWith(validator)

    const asked = await agent.get(`/drafts/${draftId}/delete`).expect(200)
    expect(asked.text).toContain('Delete the draft: Growth Grant')
    expect(asked.text).toContain(page)
    expect(asked.text).not.toContain('The reason it was rejected')
    expect(validator.drafts.size).toBe(1)

    await agent
      .post(`/drafts/${draftId}/delete`)
      .type('form')
      .send({ _csrf: csrfTokenIn(asked.text) })
      .expect(303)
      .expect('Location', '/checks')

    expect(validator.drafts.size).toBe(0)
    expect(validator.checks.map(check => check.id)).toEqual([failedId])
    expect(logger.info).toHaveBeenCalledWith({ 'user.id': 'test-change' }, `Deleted a draft: ${draftId}`)
    expect((await agent.get('/checks').expect(200)).text).toContain('The draft is deleted')
    expect((await agent.get('/checks').expect(200)).text).not.toContain('The draft is deleted')
  })

  it('deletes a check whose page could not be read, and leaves the drafts', async () => {
    const validator = validatorHolding()
    const agent = await signedInWith(validator)

    const asked = await agent.get(`/checks/${failedId}/delete`).expect(200)
    expect(asked.text).toContain('https://gone.example.org/')
    await agent
      .post(`/checks/${failedId}/delete`)
      .type('form')
      .send({ _csrf: csrfTokenIn(asked.text) })
      .expect(303)

    expect(validator.checks.map(check => check.id)).toEqual([aCheck().id])
    expect(validator.drafts.size).toBe(1)
    expect((await agent.get('/checks').expect(200)).text).toContain('The check is deleted')
  })

  it('says that the reason goes too when the draft was rejected', async () => {
    const agent = await signedInWith(validatorHolding('rejected'))

    expect((await agent.get(`/drafts/${draftId}`).expect(200)).text).toContain(`href="/drafts/${draftId}/delete"`)
    const asked = await agent.get(`/drafts/${draftId}/delete`).expect(200)
    expect(asked.text).toContain('The reason it was rejected is deleted too')
  })

  it.each(['being-published', 'approved'] as const)('is not offered or done for a draft that is %s', async state => {
    const validator = validatorHolding(state)
    const agent = await signedInWith(validator)

    const list = (await agent.get('/checks').expect(200)).text
    expect(list).not.toContain(`href="/drafts/${draftId}/delete"`)
    expect((await agent.get(`/drafts/${draftId}`).expect(200)).text).not.toContain('/delete"')
    await agent.get(`/drafts/${draftId}/delete`).expect(303).expect('Location', `/drafts/${draftId}`)
    await agent
      .post(`/drafts/${draftId}/delete`)
      .type('form')
      .send({ _csrf: csrfTokenIn(list) })
      .expect(303)
      .expect('Location', `/drafts/${draftId}`)
    expect(validator.drafts.size).toBe(1)
  })

  it('is not done for a check that has not ended or whose page was read', async () => {
    const validator = validatorHolding()
    validator.checks.push(aCheck({ id: '1a2b3c4d-0000-4000-8000-000000000004', state: 'waiting', draftId: undefined }))
    const agent = await signedInWith(validator)

    const token = csrfTokenIn((await agent.get('/checks').expect(200)).text)
    const refusedFor = async ({ id }: Check) => {
      await agent.get(`/checks/${id}/delete`).expect(303).expect('Location', `/checks/${id}`)
      const sent = agent.post(`/checks/${id}/delete`).type('form').send({ _csrf: token })
      await sent.expect(303).expect('Location', `/checks/${id}`)
    }

    await refusedFor(validator.checks[0]!)
    await refusedFor(validator.checks[2]!)

    expect(validator.checks).toHaveLength(3)
  })

  it.each([
    ['check', `/checks/${failedId}/delete`],
    ['draft', `/drafts/${draftId}/delete`],
  ])('goes back to the list when someone else has just deleted the %s, and does not claim it', async (what, path) => {
    const validator = validatorHolding()
    const agent = await signedInWith(validator)
    const asked = await agent.get(path).expect(200)
    validator.drafts.clear()
    validator.checks.splice(0)

    await agent
      .post(path)
      .type('form')
      .send({ _csrf: csrfTokenIn(asked.text) })
      .expect(303)
      .expect('Location', '/checks')

    expect((await agent.get('/checks').expect(200)).text).toContain(`The ${what} is deleted`)
    expect(logger.info).not.toHaveBeenCalledWith(expect.anything(), expect.stringContaining('Deleted a'))
  })

  it('says why the validator would not, and deletes nothing', async () => {
    const validator = validatorHolding()
    validator.checks.push(aFailedCheck({ id: '1a2b3c4d-0000-4000-8000-000000000005', state: 'waiting', draftId }))
    const agent = await signedInWith(validator)
    const asked = await agent.get(`/drafts/${draftId}/delete`).expect(200)

    const refused = await agent
      .post(`/drafts/${draftId}/delete`)
      .type('form')
      .send({ _csrf: csrfTokenIn(asked.text) })
      .expect(409)

    expect(refused.text).toContain('It has not been deleted: A page is still being checked for the draft')
    expect(validator.drafts.size).toBe(1)
    expect((await agent.get('/checks').expect(200)).text).not.toContain('is deleted')
  })

  it('gives "Page not found" for what is not there', async () => {
    const agent = await signedInWith(new FakeValidator())

    await agent.get(`/checks/${failedId}/delete`).expect(404)
    await agent.get(`/drafts/${draftId}/delete`).expect(404)
    await agent.get('/drafts/not-an-id/delete').expect(404)
  })
})
