import { exampleLists, exampleSchemes } from '../data/fundingData/exampleData'
import type { SchemeHistory } from '../data/fundingData/types'
import { historyShown } from './history'

const lists = exampleLists()
const scheme = exampleSchemes()[0]

type Version = SchemeHistory['versions'][number]

const version = (number: number, values: Partial<Version>): Version => ({
  version: number,
  change: 'changed',
  changedAt: '2026-12-18T13:04:00Z',
  scheme,
  ...values,
})

const historyOf = (...versions: Version[]): SchemeHistory => ({ id: scheme.id, count: versions.length, versions })

describe('showing the history of a scheme', () => {
  it('compares each version with the one before it in time, which comes next in the list', () => {
    const shown = historyShown(
      historyOf(
        version(3, { scheme: { ...scheme, name: 'Third' } }),
        version(2, { scheme: { ...scheme, name: 'Second' } }),
        version(1, { change: 'loaded' }),
      ),
      lists,
    )
    expect(shown.map(each => each.differences)).toEqual([
      [{ label: 'Name', before: ['Second'], after: ['Third'] }],
      [{ label: 'Name', before: [scheme.name], after: ['Second'] }],
      undefined,
    ])
    expect(shown[2].change).toBe('Loaded into the database')
  })

  it('does not count a value held another way, but shown the same, as a change', () => {
    const shown = historyShown(
      historyOf(
        version(2, { scheme: { ...scheme, sectors: [] } }),
        version(1, { scheme: { ...scheme, sectors: null } }),
      ),
      lists,
    )
    expect(shown[0].differences).toEqual([])
  })

  it('shows a change to how the scheme was found', () => {
    const shown = historyShown(
      historyOf(version(2, { sourceType: 'flagship-national' }), version(1, { sourceType: null })),
      lists,
    )
    expect(shown[0].differences?.map(difference => difference.label)).toEqual(['How it was found'])
  })

  it('never shows who checked the scheme', () => {
    const shown = historyShown(
      historyOf(version(2, { checkedBy: 'A Checker' }), version(1, { checkedBy: 'Another Checker' })),
      lists,
    )
    expect(JSON.stringify(shown)).not.toContain('Checker')
  })

  it('says who made the change, through which service, and whether it was part of a set', () => {
    const [recorded, notRecorded] = historyShown(
      historyOf(
        version(2, { service: 'funding-admin', person: 'a.person@example.com', changeSetId: 'a-set' }),
        version(1, { service: 'something-else' }),
      ),
      lists,
    )
    expect(recorded).toMatchObject({ service: 'Funding admin', person: 'a.person@example.com', inASet: true })
    expect(notRecorded).toMatchObject({ service: 'something-else', person: 'Not recorded', inASet: false })
    expect(recorded.when).toBe('18 December 2026 at 1:04pm')
  })
})
