import { exampleLists, exampleSchemes } from '../data/fundingData/exampleData'
import type { ProposedChange, ProposedItem } from '../data/validator/types'
import { reviewForm } from './review'

const [loan] = exampleSchemes()

const formWith = (name: string, item: Partial<ProposedItem>, value?: unknown, readBy = 'code') => {
  const evidence = [{ address: loan.url, text: 'Words', readBy, fetchedAt: '2026-12-30T10:00:00Z' }]
  const values = [{ value, asRead: null, evidence }]
  const items = { [name]: { published: null, mark: 'clear', values, problems: [], ...item } }
  return reviewForm({ items } as unknown as ProposedChange, loan, exampleLists(), '2026-12-30')
}

describe('what a review of a proposed change is given', () => {
  it.each([
    [{ min: null, max: 300000 }, '25001', '300000'],
    [{ min: 5000 }, '5000', '250000'],
    [{ min: null, max: null }, '25001', '250000'],
    [{ min: 0, max: 300000 }, '0', '300000'],
  ])('keeps the published end of the amount where the page gives none: %j', (amount, amountMin, amountMax) => {
    expect(formWith('amount', {}, amount)).toMatchObject({ amountMin, amountMax })
  })

  it('fills in a clear value', () => {
    expect(formWith('name', {}, 'New name').name).toBe('New name')
  })

  it.each<[string, Partial<ProposedItem>, string]>([
    ['is unclear', { mark: 'unclear' }, 'code'],
    ['does not fit the API', { problems: ['Too long'] }, 'code'],
    ['is one of two', { values: ['A', 'B'].map(value => ({ value, asRead: null, evidence: [] })) }, 'code'],
    ['was suggested by an AI reader', {}, 'ai'],
  ])('leaves a value as it is published if it %s', (_why, item, readBy) => {
    expect(formWith('name', item, 'New name', readBy).name).toBe(loan.name)
  })

  it('leaves out what the review does not ask', () => {
    const plain = formWith('name', { mark: 'unclear' })
    expect(formWith('type', {}, 'grant')).toEqual(plain)
    expect(formWith('checkedOn', {}, '2020-01-01')).toEqual(plain)
    expect(formWith('contribution', {}, 'Half')).toEqual(plain)
  })
})
