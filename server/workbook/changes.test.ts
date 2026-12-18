import FakeFundingData from '../data/fundingData/fakeFundingData'
import FundingDataError from '../data/fundingData/fundingDataError'
import { exampleLists } from '../data/fundingData/exampleData'
import type { Scheme, SchemeInSet } from '../data/fundingData/types'
import { changesToSave, checkWorkbook, shown, today, WORKBOOK_ORIGIN } from './changes'
import type { Conversion } from './convert'

const lists = exampleLists()

const scheme = (id: string, values: Partial<SchemeInSet> = {}): SchemeInSet => ({
  id,
  type: 'loan',
  name: `Scheme ${id}`,
  provider: 'Example Lender',
  summary: 'A loan.',
  url: 'https://www.example.com/loan',
  status: 'open',
  checkedOn: '2026-09-09',
  eligibility: ['Any business'],
  ...values,
})

const conversion = (schemes: SchemeInSet[], rejected: Conversion['rejected'] = []): Conversion => ({
  rowCount: schemes.length + rejected.length,
  ready: schemes.map((each, index) => ({ sheet: 'Loans', row: index + 2, scheme: each })),
  rejected,
  ignoredColumns: [],
})

async function held(fundingData: FakeFundingData, id: string): Promise<Scheme> {
  return (await fundingData.getScheme(id))!.scheme
}

describe('checking what a workbook would change', () => {
  it('sorts the schemes into those to add, change and leave the same, with the workbook as their origin', async () => {
    const fundingData = new FakeFundingData()
    const sent = jest.spyOn(fundingData, 'sendChangeSet')
    const loan = await held(fundingData, 'example-growth-loan')
    const grant = await held(fundingData, 'example-innovation-grant')

    const check = await checkWorkbook(
      fundingData,
      conversion([scheme('new-loan'), { ...loan, name: 'Renamed loan' }, grant]),
      lists,
    )

    expect(sent).toHaveBeenCalledWith(expect.objectContaining({ mode: 'check-only', origin: WORKBOOK_ORIGIN }))
    expect(check.added.map(row => row.id)).toEqual(['new-loan'])
    expect(check.changed).toEqual([
      expect.objectContaining({
        id: 'example-growth-loan',
        name: 'Renamed loan',
        closes: false,
        differences: [{ label: 'Name', before: ['Example Growth Loan'], after: ['Renamed loan'] }],
      }),
    ])
    expect(check.unchanged.map(row => row.id)).toEqual(['example-innovation-grant'])
    expect(check.versions.get('example-growth-loan')).toBe(1)
    expect(check.versions.has('new-loan')).toBe(false)
  })

  it('says when a change closes a scheme', async () => {
    const fundingData = new FakeFundingData()
    const loan = await held(fundingData, 'example-growth-loan')

    const check = await checkWorkbook(fundingData, conversion([{ ...loan, status: 'closed-permanent' }]), lists)

    expect(check.changed[0]).toMatchObject({
      closes: true,
      differences: [{ label: 'Status', before: ['Open'], after: ['Closed permanently'] }],
    })
  })

  it('lists the schemes from the workbook that are no longer in it, and those whose rows have a problem', async () => {
    const fundingData = new FakeFundingData()

    const check = await checkWorkbook(
      fundingData,
      conversion(
        [scheme('new-loan')],
        [{ id: 'example-innovation-grant', sheet: 'Grants', row: 2, problems: ['status is missing'] }],
      ),
      lists,
    )

    expect(check.heldWithProblems.map(each => each.id)).toEqual(['example-innovation-grant'])
    expect(check.notInWorkbook).toEqual([
      { id: 'example-growth-loan', name: 'Example Growth Loan', status: 'Open', version: 1, canClose: true },
      {
        id: 'example-seed-fund',
        name: 'Example Seed Fund',
        status: 'Closed until the next round',
        version: 1,
        canClose: false,
      },
    ])
    expect([...check.closable.keys()]).toEqual(['example-growth-loan'])
  })

  it('leaves out schemes that came from elsewhere', async () => {
    const fundingData = new FakeFundingData()
    await fundingData.addScheme({ ...scheme('by-hand'), origin: { kind: 'entered-by-hand' } })

    const check = await checkWorkbook(fundingData, conversion([scheme('new-loan')]), lists)

    expect(check.notInWorkbook.map(each => each.id)).not.toContain('by-hand')
  })

  it('moves the rows the API refuses to the rows with a problem, in workbook order, and checks the rest again', async () => {
    const fundingData = new FakeFundingData()
    const refusal = (index: number, id: string) =>
      new FundingDataError('problems', 'The funding data API returned 400: POST /v1/scheme-changes', [
        { index, schemeId: id, field: 'url', code: 'invalid', message: 'Must be a web address' },
      ])
    const sent = jest
      .spyOn(fundingData, 'sendChangeSet')
      .mockRejectedValueOnce(refusal(1, 'b'))
      .mockRejectedValueOnce(refusal(0, 'a'))

    const check = await checkWorkbook(
      fundingData,
      conversion([scheme('a'), scheme('b'), scheme('c')], [{ id: 'z', sheet: 'Equities', row: 2, problems: ['x'] }]),
      lists,
    )

    expect(sent).toHaveBeenCalledTimes(3)
    expect(sent.mock.calls[2]![0].changes.map(change => change.scheme.id)).toEqual(['c'])
    expect(check.added.map(row => row.id)).toEqual(['c'])
    expect(check.conversion.ready.map(row => row.scheme.id)).toEqual(['c'])
    expect(check.conversion.rejected).toEqual([
      { id: 'a', sheet: 'Loans', row: 2, problems: ['The funding data API refused it: url: Must be a web address'] },
      { id: 'b', sheet: 'Loans', row: 3, problems: ['The funding data API refused it: url: Must be a web address'] },
      { id: 'z', sheet: 'Equities', row: 2, problems: ['x'] },
    ])
  })

  it('does not call the API to check when every row it was sent is refused', async () => {
    const fundingData = new FakeFundingData()
    const sent = jest
      .spyOn(fundingData, 'sendChangeSet')
      .mockRejectedValueOnce(
        new FundingDataError('problems', 'The funding data API returned 400: POST /v1/scheme-changes', [
          { index: 0, code: 'invalid', message: 'Wrong' },
        ]),
      )

    const check = await checkWorkbook(fundingData, conversion([scheme('a')]), lists)

    expect(sent).toHaveBeenCalledTimes(1)
    expect(check.added).toEqual([])
    expect(check.conversion.rejected.map(row => row.problems)).toEqual([['The funding data API refused it: Wrong']])
    expect(check.notInWorkbook).toHaveLength(3)
  })

  it('does not give up when the last check refuses the last rows', async () => {
    const fundingData = new FakeFundingData()
    const refusal = (index: number) =>
      new FundingDataError('problems', 'The funding data API returned 400: POST /v1/scheme-changes', [
        { index, code: 'invalid', message: 'Wrong' },
      ])
    const sent = jest
      .spyOn(fundingData, 'sendChangeSet')
      .mockRejectedValueOnce(refusal(0))
      .mockRejectedValueOnce(refusal(0))
      .mockRejectedValueOnce(refusal(0))

    const check = await checkWorkbook(fundingData, conversion([scheme('a'), scheme('b'), scheme('c')]), lists)

    expect(sent).toHaveBeenCalledTimes(3)
    expect(check.conversion.ready).toEqual([])
    expect(check.conversion.rejected.map(row => row.id)).toEqual(['a', 'b', 'c'])
  })

  it('takes out a row whose successor the API refused, without asking the API again', async () => {
    const fundingData = new FakeFundingData()
    const sent = jest
      .spyOn(fundingData, 'sendChangeSet')
      .mockRejectedValueOnce(
        new FundingDataError('problems', 'The funding data API returned 400: POST /v1/scheme-changes', [
          { index: 2, code: 'invalid', message: 'Wrong' },
        ]),
      )

    const check = await checkWorkbook(
      fundingData,
      conversion([scheme('a', { replacedBy: 'b' }), scheme('b', { replacedBy: 'c' }), scheme('c'), scheme('d')]),
      lists,
    )

    expect(sent).toHaveBeenCalledTimes(2)
    expect(check.added.map(row => row.id)).toEqual(['d'])
    expect(check.conversion.rejected).toEqual([
      { id: 'a', sheet: 'Loans', row: 2, problems: ['successor_id b is not a scheme that can be loaded'] },
      { id: 'b', sheet: 'Loans', row: 3, problems: ['successor_id c is not a scheme that can be loaded'] },
      { id: 'c', sheet: 'Loans', row: 4, problems: ['The funding data API refused it: Wrong'] },
    ])
  })

  it('offers nothing to close, and does not read the published schemes, when no row can be loaded', async () => {
    const fundingData = new FakeFundingData()
    const listed = jest.spyOn(fundingData, 'listSchemes')

    const check = await checkWorkbook(fundingData, conversion([]), lists)

    expect(listed).not.toHaveBeenCalled()
    expect(check.notInWorkbook).toHaveLength(3)
    expect(check.notInWorkbook.some(each => each.canClose)).toBe(false)
    expect(check.closable.size).toBe(0)
  })

  it.each([
    ['problems that are not about a row', [{ code: 'invalid', message: 'Wrong' }]],
    ['problems about a row it was not sent', [{ index: 5, code: 'invalid', message: 'Wrong' }]],
  ])('gives up on %s', async (_, problems) => {
    const fundingData = new FakeFundingData()
    const error = new FundingDataError(
      'problems',
      'The funding data API returned 400: POST /v1/scheme-changes',
      problems,
    )
    jest.spyOn(fundingData, 'sendChangeSet').mockRejectedValueOnce(error)

    await expect(checkWorkbook(fundingData, conversion([scheme('a')]), lists)).rejects.toBe(error)
  })

  it('gives up if the API keeps refusing rows after three checks', async () => {
    const fundingData = new FakeFundingData()
    const refusal = () =>
      new FundingDataError('problems', 'The funding data API returned 400: POST /v1/scheme-changes', [
        { index: 0, code: 'invalid', message: 'Wrong' },
      ])
    jest.spyOn(fundingData, 'sendChangeSet').mockImplementation(() => Promise.reject(refusal()))

    await expect(
      checkWorkbook(fundingData, conversion([scheme('a'), scheme('b'), scheme('c'), scheme('d')]), lists),
    ).rejects.toMatchObject({ kind: 'problems' })
  })

  it('passes on any other failure', async () => {
    const fundingData = new FakeFundingData()
    fundingData.failNextWith(new FundingDataError('unavailable', 'The funding data API did not answer'))

    await expect(checkWorkbook(fundingData, conversion([scheme('a')]), lists)).rejects.toMatchObject({
      kind: 'unavailable',
    })
  })
})

describe('the set of changes that saves a workbook', () => {
  it('sends every row at the version it was checked against, and closes the schemes chosen', async () => {
    const fundingData = new FakeFundingData()
    const grant = await held(fundingData, 'example-innovation-grant')
    const check = await checkWorkbook(fundingData, conversion([scheme('new-loan'), grant]), lists)

    const changeSet = changesToSave(
      check,
      new Map([
        ['example-growth-loan', 'closed-cyclical'],
        ['example-seed-fund', 'closed-permanent'],
      ]),
      '2026-12-18',
    )

    expect(changeSet.mode).toBe('save')
    expect(changeSet.origin).toEqual(WORKBOOK_ORIGIN)
    expect(changeSet.changes).toEqual([
      { scheme: scheme('new-loan'), version: null },
      { scheme: grant, version: 1 },
      {
        scheme: {
          ...(await held(fundingData, 'example-growth-loan')),
          status: 'closed-cyclical',
          statusCheckedOn: '2026-12-18',
        },
        version: 1,
      },
    ])

    const saved = await fundingData.sendChangeSet(changeSet)
    expect(saved.counts).toEqual({ added: 1, changed: 0, closed: 1, unchanged: 1 })
  })
})

describe('showing a value', () => {
  it.each([
    ['name', 'A name', ['A name']],
    ['nextRound', undefined, ['None']],
    ['nextRound', null, ['None']],
    ['sectors', [], ['Any']],
    ['businessStages', null, ['Any']],
    ['areas', null, ['The whole of the UK']],
    ['closesOn', null, ['No deadline']],
    ['closesOn', '2027-03-31', ['31 March 2027']],
    ['checkedOn', 'not a date', ['not a date']],
    ['paidInArrears', true, ['Yes']],
    ['premisesRequired', false, ['No']],
    ['status', 'closed-cyclical', ['Closed until the next round']],
    ['sectors', ['manufacturing', 'not-a-sector'], ['Manufacturing, not-a-sector']],
    ['amount', { min: 1000, max: 25000 }, ['£1,000 to £25,000']],
    ['amount', { max: 25000 }, ['Up to £25,000']],
    ['amount', { min: 1000, max: null }, ['From £1,000']],
    ['amount', {}, ['No limit']],
    ['eligibility', ['Based in England', 'Trading'], ['Based in England', 'Trading']],
    ['checkedBy', 'A Person', ['Not shown']],
    ['checkedBy', null, ['None']],
    [
      'areas',
      { countries: ['England'], regions: ['North West'], localAuthorities: ['E07000032', 'X1'] },
      ['Countries: England', 'Regions: North West', 'Local authorities: Amber Valley, X1'],
    ],
  ])('shows %s %j as %j', (property, value, lines) => {
    expect(shown(property, value, lists)).toEqual(lines)
  })
})

describe('today', () => {
  it('is the date in the UK', () => {
    expect(today(new Date('2026-06-30T23:30:00Z'))).toBe('2026-07-01')
    expect(today(new Date('2026-12-31T23:30:00Z'))).toBe('2026-12-31')
  })
})
