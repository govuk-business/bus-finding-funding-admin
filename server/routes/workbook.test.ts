import fs from 'node:fs'
import path from 'node:path'
import logger from '../../logger'
import FakeFundingData from '../data/fundingData/fakeFundingData'
import FundingDataError from '../data/fundingData/fundingDataError'
import { MOST_UPLOAD_BYTES } from '../middleware/uploads'
import makeWorkbook from '../workbook/testutils/makeWorkbook'
import { csrfTokenIn, resetConfig, signedInAs } from './testutils/appSetup'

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

    await agent.get('/workbook').expect(403)
    await agent.get('/workbook/problems.txt').expect(403)
  })

  it('shows how many rows can be loaded, and each problem against its sheet and row', async () => {
    const { agent } = await signedInWithFundingData()

    const res = await upload(agent, EXAMPLE)
    expect(res.status).toBe(200)

    expect(res.text).toContain('<h1 class="govuk-heading-l">Workbook checked</h1>')
    expect(res.text).toContain('One platform schema.xlsx')
    expect(res.text).toMatch(/Rows read\s*<\/dt>\s*<dd class="govuk-summary-list__value">\s*6/)
    expect(res.text).toMatch(/Can be loaded\s*<\/dt>\s*<dd class="govuk-summary-list__value">\s*3/)
    expect(res.text).toMatch(/Cannot be loaded\s*<\/dt>\s*<dd class="govuk-summary-list__value">\s*3/)
    expect(res.text).toContain('Nothing has been saved.')
    expect(res.text).toMatch(/Grants<\/td>\s*<td[^>]*>3<\/td>\s*<td[^>]*>example_broken_grant<\/td>/)
    expect(res.text).toContain('closing_date must be a date or ROLLING, not &quot;Opens late 2026&quot;')
    expect(res.text).toContain('colour_code')
    // Who checked each scheme is in the workbook, but is not shown
    expect(res.text).not.toContain('Tester')
  })

  it('offers the list of problems as a file to download', async () => {
    const { agent } = await signedInWithFundingData()
    expect((await upload(agent, EXAMPLE)).status).toBe(200)

    const res = await agent.get('/workbook/problems.txt').expect(200)

    expect(res.headers['content-type']).toBe('text/plain; charset=utf-8')
    expect(res.headers['content-disposition']).toBe('attachment; filename=workbook-problems.txt')
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.text).toMatch(/^One platform schema\.xlsx: 6 rows, 3 can be loaded, 3 cannot\.\n/)
    expect(res.text).toContain('example_broken_grant (Grants sheet, row 3)')
  })

  it('goes back to the form if no workbook has been checked', async () => {
    const { agent } = await signedInWithFundingData()

    await agent.get('/workbook/problems.txt').expect(302).expect('Location', '/workbook')
  })

  it('shows every row as ready to load when there are no problems', async () => {
    const { agent } = await signedInWithFundingData()

    const res = await upload(agent, workbookWithNoProblems())
    expect(res.status).toBe(200)

    expect(res.text).toContain('Every row can be loaded.')
    expect(res.text).not.toContain('Download the list of problems')
  })

  it('saves nothing to the funding data API', async () => {
    const { agent, fundingData } = await signedInWithFundingData()
    const before = await fundingData.listSchemes()
    const sent = jest.spyOn(fundingData, 'sendChangeSet')
    const added = jest.spyOn(fundingData, 'addScheme')
    const changed = jest.spyOn(fundingData, 'changeScheme')

    expect((await upload(agent, EXAMPLE)).status).toBe(200)

    expect(sent).not.toHaveBeenCalled()
    expect(added).not.toHaveBeenCalled()
    expect(changed).not.toHaveBeenCalled()
    expect(await fundingData.listSchemes()).toEqual(before)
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

  it('says to try again later if the funding data API cannot be reached', async () => {
    const { agent, fundingData } = await signedInWithFundingData()
    fundingData.failNextWith(new FundingDataError('unavailable', 'The funding data API did not answer'))

    const res = await upload(agent, EXAMPLE)
    expect(res.status).toBe(503)

    expect(res.text).toContain('Try again later')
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

    expect(res.status).toBe(200)
  })

  it('can sign out from the result page', async () => {
    const { agent } = await signedInWithFundingData()
    const result = await upload(agent, EXAMPLE)
    expect(result.status).toBe(200)

    await agent
      .post('/sign-out')
      .type('form')
      .send({ _csrf: csrfTokenIn(result.text) })
      .expect(302)
      .expect('Location', '/sign-in?signedOut=true')
  })

  it('shows a file name as it was written', async () => {
    const { agent } = await signedInWithFundingData()

    const res = await upload(agent, EXAMPLE, 'Funding — £ 2026.xlsx')

    expect(res.text).toContain('Funding — £ 2026.xlsx')
  })

  it('has no list of problems to download from a workbook without any', async () => {
    const { agent } = await signedInWithFundingData()
    expect((await upload(agent, EXAMPLE)).status).toBe(200)
    expect((await upload(agent, workbookWithNoProblems())).status).toBe(200)

    await agent.get('/workbook/problems.txt').expect(302).expect('Location', '/workbook')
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
