import fs from 'node:fs'
import path from 'node:path'
import request from 'supertest'
import logger from '../../logger'
import FakeFundingData from '../data/fundingData/fakeFundingData'
import FundingDataError from '../data/fundingData/fundingDataError'
import { MOST_UPLOAD_BYTES } from '../middleware/uploads'
import FakeNotify from '../signIn/fakeNotify'
import makeWorkbook from '../workbook/testutils/makeWorkbook'
import { askForCode, csrfTokenIn, enterCode, resetConfig, signedInAs, testStaff } from './testutils/appSetup'

const EXAMPLE = fs.readFileSync(path.join(__dirname, '..', 'workbook', 'testdata', 'example-workbook.xlsx'))
const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

const GOOD_ROW: Array<[string, string]> = [
  ['scheme_id', 'example_good_loan'],
  ['scheme_name', 'Example Good Loan'],
  ['help_type', 'LOAN'],
  ['provider_name', 'Example Lender'],
  ['summary_what', 'A loan.'],
  ['summary_criteria', 'Any business'],
  ['source_url', 'https://www.example.com/good'],
  ['status', 'open'],
  ['verified_date', '2026-09-09'],
  ['support_goals', 'GROWTH'],
  ['area_level', 'national'],
  ['area_codes', 'K02000001'],
]

const workbookWithNoProblems = () =>
  makeWorkbook({
    Loans: [GOOD_ROW.map(([column]) => column), GOOD_ROW.map(([, value]) => value)],
    Grants: [['scheme_id']],
    Equities: [['scheme_id']],
  })

beforeEach(() => {
  ;(['info', 'warn', 'error'] as const).forEach(level => jest.spyOn(logger, level).mockImplementation())
})

afterEach(() => {
  jest.restoreAllMocks()
  resetConfig()
})

async function signedInWithFundingData(level: 'change' | 'view' = 'change') {
  const fundingData = new FakeFundingData()
  const { agent } = await signedInAs(level, {}, { fundingData })
  return { agent, fundingData }
}

async function upload(
  agent: Awaited<ReturnType<typeof signedInAs>>['agent'],
  file: Buffer | undefined,
  fileName = 'One platform schema.xlsx',
) {
  const page = await agent.get('/workbook').expect(200)
  const req = agent.post('/workbook').field('_csrf', csrfTokenIn(page.text))
  return file ? req.attach('file', file, { filename: fileName, contentType: XLSX }) : req
}

type Agent = Awaited<ReturnType<typeof signedInAs>>['agent']

/** Uploads a workbook, follows the check to its page, and returns that page */
async function checked(agent: Agent, file: Buffer, fileName?: string) {
  const res = await upload(agent, file, fileName)
  expect(res.status).toBe(303)
  expect(res.headers.location).toBe('/workbook/check')
  return agent.get('/workbook/check').expect(200)
}

const SAVE_BUTTON = /data-prevent-double-click="true"[^>]*>\s*Save the changes\s*<\/button>/

const uploadIdIn = (html: string) => /name="upload" value="([^"]+)"/.exec(html)![1]!

/** Sends the form on the check page, as a click on the button would */
function save(agent: Agent, page: string, choices: Record<string, string> = {}) {
  return agent
    .post('/workbook/save')
    .type('form')
    .send({ _csrf: csrfTokenIn(page), upload: uploadIdIn(page), ...choices })
}

const summary = (label: string, value: number) =>
  new RegExp(`${label}\\s*</dt>\\s*<dd class="govuk-summary-list__value">\\s*${value}\\s*<`)

describe('checking a workbook', () => {
  it('shows a form to upload a workbook', async () => {
    const { agent } = await signedInWithFundingData()

    const res = await agent.get('/workbook').expect(200)

    expect(res.text).toContain('<h1 class="govuk-heading-l">Check a workbook</h1>')
    expect(res.text).toContain('enctype="multipart/form-data"')
    expect(res.text).toContain('type="file"')
  })

  it('is linked from the start page for someone with the change level only', async () => {
    const change = await signedInWithFundingData('change')
    const view = await signedInWithFundingData('view')

    expect((await change.agent.get('/')).text).toContain('href="/workbook"')
    expect((await view.agent.get('/')).text).not.toContain('href="/workbook"')
  })

  it('needs the change level', async () => {
    const { agent } = await signedInWithFundingData('view')
    const page = await agent.get('/').expect(200)

    await agent.get('/workbook').expect(403)
    await agent.get('/workbook/check').expect(403)
    await agent.get('/workbook/saved').expect(403)
    await agent.get('/workbook/problems.txt').expect(403)
    await agent
      .post('/workbook/save')
      .type('form')
      .send({ _csrf: csrfTokenIn(page.text) })
      .expect(403)
  })

  it('shows what loading it would change, and each problem against its sheet and row', async () => {
    const { agent } = await signedInWithFundingData()

    const res = await checked(agent, EXAMPLE)

    expect(res.text).toContain('<h1 class="govuk-heading-l">Check the changes</h1>')
    expect(res.text).toContain('One platform schema.xlsx')
    expect(res.text).toContain('Nothing has been saved yet.')
    expect(res.text).toMatch(summary('Rows read', 6))
    expect(res.text).toMatch(summary('Schemes to add', 3))
    expect(res.text).toMatch(summary('Schemes to change', 0))
    expect(res.text).toMatch(summary('Rows with a problem', 3))
    expect(res.text).toMatch(summary('Schemes no longer in the workbook', 3))
    expect(res.text).toMatch(/Grants<\/td>\s*<td[^>]*>3<\/td>\s*<td[^>]*>example_broken_grant<\/td>/)
    expect(res.text).toContain('closing_date must be a date or ROLLING, not &quot;Opens late 2026&quot;')
    expect(res.text).toContain('colour_code')
    expect(res.text).toMatch(SAVE_BUTTON)
    // Who checked each scheme is in the workbook, but is not shown
    expect(res.text).not.toContain('Tester')
  })

  it('offers to close each open scheme that is no longer in the workbook, and leaves it as it is unless asked', async () => {
    const { agent } = await signedInWithFundingData()

    const res = await checked(agent, EXAMPLE)

    expect(res.text).toContain('Example Growth Loan (example-growth-loan)')
    expect(res.text).toMatch(/name="close-0" type="radio" value="leave" checked/)
    expect(res.text).toContain('value="closed-cyclical"')
    expect(res.text).toContain('value="closed-permanent"')
    // Closed already, so there is nothing to choose
    expect(res.text).not.toContain('name="close-2"')
    expect(res.text).toContain('<strong>Example Seed Fund</strong>')
  })

  it('shows a changed scheme with its old and new values side by side', async () => {
    const { agent, fundingData } = await signedInWithFundingData()
    const { scheme } = (await fundingData.getScheme('example-growth-loan'))!
    const row = GOOD_ROW.map(([column, value]) => [column, column === 'scheme_id' ? scheme.id : value])

    const res = await checked(
      agent,
      makeWorkbook({
        Loans: [row.map(([column]) => column!), row.map(([, value]) => value!)],
        Grants: [['scheme_id']],
        Equities: [['scheme_id']],
      }),
    )

    expect(res.text).toMatch(summary('Schemes to change', 1))
    expect(res.text).toContain('example-growth-loan, Loans row 2')
    expect(res.text).toMatch(
      /<th scope="row" class="govuk-table__header">Name<\/th>\s*<td class="govuk-table__cell">\s*Example Growth Loan\s*<\/td>\s*<td class="govuk-table__cell">\s*Example Good Loan\s*<\/td>/,
    )
  })

  it('offers the list of problems as a file to download', async () => {
    const { agent } = await signedInWithFundingData()
    await checked(agent, EXAMPLE)

    const res = await agent.get('/workbook/problems.txt').expect(200)

    expect(res.headers['content-type']).toBe('text/plain; charset=utf-8')
    expect(res.headers['content-disposition']).toBe('attachment; filename=workbook-problems.txt')
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.text).toMatch(/^One platform schema\.xlsx: 6 rows, 3 can be loaded, 3 cannot\.\n/)
    expect(res.text).toContain('example_broken_grant (Grants sheet, row 3)')
  })

  it('goes back to the form if no workbook has been checked', async () => {
    const { agent } = await signedInWithFundingData()

    await agent.get('/workbook/check').expect(302).expect('Location', '/workbook')
    await agent.get('/workbook/saved').expect(302).expect('Location', '/workbook')
    await agent.get('/workbook/problems.txt').expect(302).expect('Location', '/workbook')
  })

  it('has no list of problems when there are none', async () => {
    const { agent } = await signedInWithFundingData()

    const res = await checked(agent, workbookWithNoProblems())

    expect(res.text).toMatch(summary('Rows with a problem', 0))
    expect(res.text).not.toContain('Download the list of problems')
  })

  it('saves nothing until the person confirms', async () => {
    const { agent, fundingData } = await signedInWithFundingData()
    const before = await fundingData.listSchemes()
    const sent = jest.spyOn(fundingData, 'sendChangeSet')

    await checked(agent, EXAMPLE)

    expect(sent).toHaveBeenCalledTimes(1)
    expect(sent.mock.calls[0]![0].mode).toBe('check-only')
    expect(await fundingData.listSchemes()).toEqual(before)
  })

  it('moves a row that the funding data API refuses to the rows with a problem, and checks the rest again', async () => {
    const { agent, fundingData } = await signedInWithFundingData()
    jest
      .spyOn(fundingData, 'sendChangeSet')
      .mockRejectedValueOnce(
        new FundingDataError('problems', 'The funding data API returned 400: POST /v1/scheme-changes', [
          { index: 0, schemeId: 'example_good_loan', field: 'url', code: 'invalid', message: 'Must be a web address' },
        ]),
      )

    const res = await checked(agent, EXAMPLE)

    expect(res.text).toMatch(summary('Schemes to add', 2))
    expect(res.text).toMatch(summary('Rows with a problem', 4))
    expect(res.text).toContain('The funding data API refused it: url: Must be a web address')
  })

  it('cannot be saved when no row can be loaded', async () => {
    const { agent, fundingData } = await signedInWithFundingData()
    const sent = jest.spyOn(fundingData, 'sendChangeSet')
    const broken = GOOD_ROW.map(([column, value]) => [column, column === 'source_url' ? 'http://x' : value])

    const page = await checked(
      agent,
      makeWorkbook({
        Loans: [broken.map(([column]) => column!), broken.map(([, value]) => value!)],
        Grants: [['scheme_id']],
        Equities: [['scheme_id']],
      }),
    )

    expect(page.text).toContain('No row in the workbook can be loaded, so nothing can be saved')
    expect(page.text).not.toMatch(SAVE_BUTTON)
    // Nor any choice to close a scheme, from a workbook that may be broken
    expect(page.text).not.toContain('name="close-0"')

    const res = await save(agent, page.text, { 'close-0': 'closed-permanent' }).expect(400)
    expect(res.text).toContain('There is a problem')
    expect(sent).not.toHaveBeenCalled()
  })

  it('says to try again later if the funding data API cannot be reached', async () => {
    const { agent, fundingData } = await signedInWithFundingData()
    fundingData.failNextWith(new FundingDataError('unavailable', 'The funding data API did not answer'))

    const res = await upload(agent, EXAMPLE)
    expect(res.status).toBe(503)

    expect(res.text).toContain('Try again later')
  })

  it.each([
    ['no file', undefined, 'x.xlsx', 'Select a workbook'],
    ['an empty file', Buffer.alloc(0), 'x.xlsx', 'Select a workbook'],
    ['a file of another kind', Buffer.from('scheme_id\n'), 'schemes.csv', 'The file must be an Excel workbook (.xlsx)'],
    [
      'a file that is not a workbook',
      Buffer.from('scheme_id\n'),
      'x.xlsx',
      'The file is not an Excel workbook (.xlsx)',
    ],
    [
      'a workbook without the sheets',
      makeWorkbook({ Sheet1: [['a']] }),
      'x.xlsx',
      'The workbook has no Loans or Grants or Equities sheet',
    ],
  ])('refuses %s with a clear message', async (_, file, fileName, message) => {
    const { agent } = await signedInWithFundingData()

    const res = await upload(agent, file, fileName)
    expect(res.status).toBe(400)

    expect(res.text).toContain('There is a problem')
    expect(res.text).toContain(message)
    expect(res.text).toContain('<title>Error: Check a workbook')
  })

  it('refuses a file that is too large, without reading it', async () => {
    const { agent } = await signedInWithFundingData()

    const res = await upload(agent, Buffer.alloc(MOST_UPLOAD_BYTES + 1))
    expect(res.status).toBe(400)

    expect(res.text).toContain('The file must be smaller than 10MB')
  })

  it('refuses a workbook with more schemes than can be saved at once', async () => {
    const { agent, fundingData } = await signedInWithFundingData()
    const sent = jest.spyOn(fundingData, 'sendChangeSet')
    const rows = Array.from({ length: 1001 }, (_, index) =>
      GOOD_ROW.map(([column, value]) => (column === 'scheme_id' ? `example_loan_${index}` : value)),
    )

    const res = await upload(
      agent,
      makeWorkbook({
        Loans: [GOOD_ROW.map(([column]) => column), ...rows],
        Grants: [['scheme_id']],
        Equities: [['scheme_id']],
      }),
    )

    expect(res.status).toBe(400)
    expect(res.text).toContain(
      'The workbook has 1,001 schemes that can be loaded. No more than 1,000 can be loaded at once',
    )
    expect(sent).not.toHaveBeenCalled()
  })
})

describe('saving a workbook', () => {
  it('saves the changes when the person confirms, closing the schemes they chose', async () => {
    const { agent, fundingData } = await signedInWithFundingData()
    const page = await checked(agent, EXAMPLE)

    await save(agent, page.text, { 'close-0': 'closed-permanent', 'close-1': 'leave' })
      .expect(303)
      .expect('Location', '/workbook/saved')

    const res = await agent.get('/workbook/saved').expect(200)
    expect(res.text).toContain('Changes saved')
    expect(res.text).toMatch(summary('Schemes added', 3))
    expect(res.text).toMatch(summary('Schemes closed', 1))
    expect(res.text).toContain('Find funding shows the changes within 5 minutes')
    expect(res.text).toContain('Download the list of problems')

    const { schemes } = await fundingData.listSchemes()
    const status = (id: string) => schemes.find(scheme => scheme.id === id)?.status
    expect(schemes).toHaveLength(6)
    expect(status('example-growth-loan')).toBe('closed-permanent')
    expect(schemes.find(scheme => scheme.id === 'example-growth-loan')!.statusCheckedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    expect(status('example-innovation-grant')).toBe('open')
  })

  it('does not send the changes twice when the button is clicked twice', async () => {
    const { agent, fundingData } = await signedInWithFundingData()
    const page = await checked(agent, EXAMPLE)
    const sent = jest.spyOn(fundingData, 'sendChangeSet')

    await save(agent, page.text).expect(303).expect('Location', '/workbook/saved')
    await save(agent, page.text).expect(303).expect('Location', '/workbook/saved')

    expect(sent).toHaveBeenCalledTimes(1)
    await agent.get('/workbook/check').expect(302).expect('Location', '/workbook/saved')
  })

  it('does not send the changes twice when the button is clicked again while they are being saved', async () => {
    const { agent, fundingData } = await signedInWithFundingData()
    const page = await checked(agent, EXAMPLE)
    const sendChangeSet = fundingData.sendChangeSet.bind(fundingData)
    let finish: () => void = () => {}
    let started: () => void = () => {}
    const inFlight = new Promise<void>(resolve => {
      started = resolve
    })
    const sent = jest.spyOn(fundingData, 'sendChangeSet').mockImplementationOnce(async changeSet => {
      started()
      await new Promise<void>(resolve => {
        finish = resolve
      })
      return sendChangeSet(changeSet)
    })

    const first = save(agent, page.text).then(res => res)
    await inFlight
    await save(agent, page.text).expect(303).expect('Location', '/workbook/saved')
    expect((await agent.get('/workbook/saved').expect(200)).text).toContain('The changes are being saved')

    finish()
    expect((await first).status).toBe(303)
    expect(sent).toHaveBeenCalledTimes(1)
    expect((await agent.get('/workbook/saved').expect(200)).text).toContain('Changes saved')
  })

  it('refuses to close so many schemes that the set would be too large, keeping the choices made', async () => {
    const { agent, fundingData } = await signedInWithFundingData()
    const rows = Array.from({ length: 1000 }, (_, index) =>
      GOOD_ROW.map(([column, value]) => (column === 'scheme_id' ? `example_loan_${index}` : value)),
    )
    const page = await checked(
      agent,
      makeWorkbook({
        Loans: [GOOD_ROW.map(([column]) => column), ...rows],
        Grants: [['scheme_id']],
        Equities: [['scheme_id']],
      }),
    )
    const sent = jest.spyOn(fundingData, 'sendChangeSet')

    const res = await save(agent, page.text, { 'close-1': 'closed-permanent' }).expect(400)

    expect(res.text).toContain('No more than 1,000 schemes can be saved at once. Close fewer schemes')
    expect(res.text).toMatch(/name="close-1" type="radio" value="closed-permanent" checked/)
    expect(sent).not.toHaveBeenCalled()
  })

  it('does not save a workbook from a page of an earlier check', async () => {
    const { agent, fundingData } = await signedInWithFundingData()
    const earlier = await checked(agent, EXAMPLE)
    await checked(agent, workbookWithNoProblems())
    const sent = jest.spyOn(fundingData, 'sendChangeSet')

    await save(agent, earlier.text).expect(303).expect('Location', '/workbook/check')

    expect(sent).not.toHaveBeenCalled()
  })

  it('checks again, and saves nothing, if the published schemes changed after the check', async () => {
    const { agent, fundingData } = await signedInWithFundingData()
    const page = await checked(agent, EXAMPLE)
    const { scheme, version } = (await fundingData.getScheme('example-growth-loan'))!
    await fundingData.changeScheme(scheme.id, { ...scheme, name: 'Renamed by someone else' }, version)

    await save(agent, page.text, { 'close-0': 'closed-permanent' }).expect(303).expect('Location', '/workbook/check')

    const res = await agent.get('/workbook/check').expect(200)
    expect(res.text).toContain('The published schemes changed after you checked the workbook, so nothing was saved.')
    expect(res.text).toContain('Renamed by someone else')
    expect((await fundingData.getScheme('example-growth-loan'))!.scheme.status).toBe('open')
    // The new check has its own form, which saves
    await save(agent, res.text).expect(303).expect('Location', '/workbook/saved')
  })

  it('shows why the funding data API refused to save the changes', async () => {
    const { agent, fundingData } = await signedInWithFundingData()
    const page = await checked(agent, EXAMPLE)
    fundingData.failNextWith(
      new FundingDataError('problems', 'The funding data API returned 400: POST /v1/scheme-changes', [
        { index: 3, schemeId: 'example-growth-loan', field: 'statusCheckedOn', code: 'invalid', message: 'Is wrong' },
      ]),
    )

    await save(agent, page.text, { 'close-0': 'closed-permanent' }).expect(303).expect('Location', '/workbook/check')

    const res = await agent.get('/workbook/check').expect(200)
    expect(res.text).toContain('<title>Error: Check the changes')
    expect(res.text).toContain('The changes were not saved')
    expect(res.text).toContain('example-growth-loan: statusCheckedOn: Is wrong')
    // The choices the person made are kept
    expect(res.text).toMatch(/name="close-0" type="radio" value="closed-permanent" checked/)
    expect((await fundingData.listSchemes()).count).toBe(3)
  })

  it('says when a workbook would change nothing', async () => {
    const fundingData = new FakeFundingData([])
    const { agent } = await signedInAs('change', {}, { fundingData })
    await save(agent, (await checked(agent, workbookWithNoProblems())).text).expect(303)

    const res = await checked(agent, workbookWithNoProblems())

    expect(res.text).toMatch(summary('Schemes that stay the same', 1))
    expect(res.text).toContain('Loading this workbook would change nothing.')
    expect(res.text).not.toMatch(SAVE_BUTTON)
  })

  it('says to upload the workbook again when its check has ended', async () => {
    const { agent } = await signedInWithFundingData()
    const page = await agent.get('/').expect(200)

    const res = await agent
      .post('/workbook/save')
      .type('form')
      .send({ _csrf: csrfTokenIn(page.text), upload: 'anything' })
      .expect(400)

    expect(res.text).toContain('The check of the workbook has ended, and nothing was saved. Upload the workbook again')
  })

  it('needs the form token', async () => {
    const { agent, fundingData } = await signedInWithFundingData()
    const page = await checked(agent, EXAMPLE)
    const sent = jest.spyOn(fundingData, 'sendChangeSet')

    await agent
      .post('/workbook/save')
      .type('form')
      .send({ upload: uploadIdIn(page.text) })
      .expect(403)

    expect(sent).not.toHaveBeenCalled()
  })
})

describe('after a workbook is checked', () => {
  it('can try again from a page that refused the file', async () => {
    const { agent } = await signedInWithFundingData()
    const refused = await upload(agent, undefined)
    expect(refused.status).toBe(400)

    const res = await agent
      .post('/workbook')
      .field('_csrf', csrfTokenIn(refused.text))
      .attach('file', EXAMPLE, { filename: 'x.xlsx', contentType: XLSX })

    expect(res.status).toBe(303)
  })

  it('can sign out from the check page', async () => {
    const { agent } = await signedInWithFundingData()
    const page = await checked(agent, EXAMPLE)

    await agent
      .post('/sign-out')
      .type('form')
      .send({ _csrf: csrfTokenIn(page.text) })
      .expect(302)
      .expect('Location', '/sign-in?signedOut=true')
  })

  it('shows a file name as it was written', async () => {
    const { agent } = await signedInWithFundingData()

    const res = await checked(agent, EXAMPLE, 'Funding — £ 2026.xlsx')

    expect(res.text).toContain('Funding — £ 2026.xlsx')
  })

  it('has no list of problems to download from a later workbook without any', async () => {
    const { agent } = await signedInWithFundingData()
    await checked(agent, EXAMPLE)
    await checked(agent, workbookWithNoProblems())

    await agent.get('/workbook/problems.txt').expect(302).expect('Location', '/workbook')
  })

  it('is not seen in another browser', async () => {
    const notify = new FakeNotify()
    const { app, agent } = await signedInAs('change', {}, { fundingData: new FakeFundingData(), notify })
    await checked(agent, EXAMPLE)

    const other = request.agent(app)
    await enterCode(other, (await askForCode(other, notify, testStaff.change.email))!)

    await other.get('/workbook/check').expect(302).expect('Location', '/workbook')
    await other.get('/workbook/problems.txt').expect(302).expect('Location', '/workbook')
  })
})

describe('sending a file', () => {
  it('needs the form token', async () => {
    const { agent } = await signedInWithFundingData()

    await agent.post('/workbook').attach('file', EXAMPLE, 'x.xlsx').expect(403)
  })

  it('needs the change level, and the file is not read for anyone else', async () => {
    const { agent } = await signedInWithFundingData('view')
    const page = await agent.get('/').expect(200)

    await agent.post('/workbook').field('_csrf', csrfTokenIn(page.text)).attach('file', EXAMPLE, 'x.xlsx').expect(403)
  })

  it('needs someone signed in', async () => {
    const { agent } = await signedInWithFundingData()
    await agent
      .post('/sign-out')
      .type('form')
      .send({ _csrf: csrfTokenIn((await agent.get('/').expect(200)).text) })

    await agent.post('/workbook').attach('file', EXAMPLE, 'x.xlsx').expect(302).expect('Location', '/sign-in')
  })

  it('is refused by every other page, so that their form token is still checked', async () => {
    const { agent } = await signedInWithFundingData()

    await agent.post('/sign-out').field('anything', 'x').expect(415)
    await agent.post('/sign-in').field('email', 'someone@example.com').expect(415)
    await agent.post('/WORKBOOK').attach('file', EXAMPLE, 'x.xlsx').expect(415)
    // Still signed in
    await agent.get('/').expect(200)
  })
})
