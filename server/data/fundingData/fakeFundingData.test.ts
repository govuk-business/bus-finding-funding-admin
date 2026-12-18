import FakeFundingData from './fakeFundingData'
import FundingDataError from './fundingDataError'
import type { ChangeSet, Scheme } from './types'

const workbook = { kind: 'workbook' as const, reference: 'one-platform-workbook' }

describe('the made-up funding data API', () => {
  it('lists the example schemes, filtered as the API does', async () => {
    const fake = new FakeFundingData()

    expect((await fake.listSchemes()).count).toBe(3)
    expect((await fake.listSchemes({ type: ['grant'] })).schemes.map(s => s.id)).toEqual(['example-innovation-grant'])
    // A scheme with no sectors is open to every sector
    expect((await fake.listSchemes({ sector: ['technology'] })).count).toBe(3)
  })

  it('changes a scheme only at the version it was read at', async () => {
    const fake = new FakeFundingData()
    const { scheme, version } = (await fake.getScheme('example-growth-loan'))!

    const changed = await fake.changeScheme(scheme.id, { ...scheme, name: 'Renamed' }, version)
    expect(changed.name).toBe('Renamed')
    expect((await fake.getScheme(scheme.id))!.version).toBe(2)
    await expect(fake.changeScheme(scheme.id, scheme, version)).rejects.toMatchObject({ kind: 'changed' })
    expect((await fake.getSchemeHistory(scheme.id))!.versions.map(v => v.change)).toEqual(['changed', 'loaded'])
  })

  it('does not add a scheme that exists', async () => {
    const fake = new FakeFundingData()
    const { scheme } = (await fake.getScheme('example-growth-loan'))!

    await expect(fake.addScheme({ ...scheme, origin: { kind: 'entered-by-hand' } })).rejects.toMatchObject({
      kind: 'exists',
    })
  })

  it('checks a set of changes, then saves it', async () => {
    const fake = new FakeFundingData()
    const { scheme, version } = (await fake.getScheme('example-growth-loan'))!
    const added: Scheme = { ...scheme, id: 'example-new-loan', name: 'Example New Loan' }
    const set = (mode: ChangeSet['mode'], loanVersion?: number): ChangeSet => ({
      mode,
      origin: workbook,
      changes: [{ scheme: { ...scheme, status: 'closed-permanent' }, version: loanVersion }, { scheme: added }],
    })

    const checked = await fake.sendChangeSet(set('check-only'))
    expect(checked).toMatchObject({ saved: false, counts: { added: 1, closed: 1, changed: 0, unchanged: 0 } })
    expect(checked.results[0]).toEqual({ id: scheme.id, outcome: 'closed', version, changedProperties: ['status'] })
    expect(checked.results[1]).toEqual({ id: 'example-new-loan', outcome: 'added' })
    expect(checked.changeSetId).toBeUndefined()
    expect(checked.notInSet.map(s => s.id)).toEqual(['example-innovation-grant', 'example-seed-fund'])
    expect(await fake.getScheme('example-new-loan')).toBeUndefined()

    await expect(fake.sendChangeSet(set('save', version + 5))).rejects.toMatchObject({
      kind: 'changed',
      problems: [{ schemeId: scheme.id, index: 0, code: 'out-of-date' }],
    })
    const saved = await fake.sendChangeSet(set('save', version))
    expect(saved).toMatchObject({ saved: true, changeSetId: expect.any(String) })
    expect(saved.results.map(r => r.newVersion)).toEqual([version + 1, 1])
    expect((await fake.getScheme('example-new-loan'))!.version).toBe(1)
  })

  it('refuses to save a set that is out of date, as the API does', async () => {
    const fake = new FakeFundingData()
    const { scheme } = (await fake.getScheme('example-growth-loan'))!
    const saving = (changes: ChangeSet['changes']) => fake.sendChangeSet({ mode: 'save', origin: workbook, changes })

    await expect(saving([{ scheme }])).rejects.toMatchObject({
      kind: 'changed',
      problems: [{ code: 'already-exists' }],
    })
    await expect(saving([{ scheme: { ...scheme, id: 'example-none' }, version: 1 }])).rejects.toMatchObject({
      kind: 'problems',
      problems: [{ code: 'not-found' }],
    })
  })

  it('gives a set that changes nothing no ID', async () => {
    const fake = new FakeFundingData()
    const { scheme, version } = (await fake.getScheme('example-growth-loan'))!

    const saved = await fake.sendChangeSet({ mode: 'save', origin: workbook, changes: [{ scheme, version }] })
    expect(saved).toMatchObject({ saved: true, counts: { unchanged: 1 } })
    expect(saved.changeSetId).toBeUndefined()
  })

  it('calls a change to a scheme that is already closed "changed"', async () => {
    const fake = new FakeFundingData()
    const { scheme, version } = (await fake.getScheme('example-seed-fund'))!

    const checked = await fake.sendChangeSet({
      mode: 'check-only',
      origin: workbook,
      changes: [{ scheme: { ...scheme, name: 'Renamed' }, version }],
    })
    expect(checked.results[0]!.outcome).toBe('changed')
  })

  it('does not let a set change a scheme from somewhere else', async () => {
    const fake = new FakeFundingData()
    const { scheme } = (await fake.getScheme('example-growth-loan'))!

    await expect(
      fake.sendChangeSet({
        mode: 'check-only',
        origin: { kind: 'workbook', reference: 'other' },
        changes: [{ scheme }],
      }),
    ).rejects.toMatchObject({ kind: 'problems', problems: [{ schemeId: scheme.id, code: 'other-origin' }] })
  })

  it('can be made to fail, to test what a page shows', async () => {
    const fake = new FakeFundingData()
    fake.failNextWith(new FundingDataError('unavailable', 'The funding data API could not be reached'))

    await expect(fake.getLists()).rejects.toMatchObject({ kind: 'unavailable' })
    await expect(fake.getLists()).resolves.toBeDefined()
  })

  it('gives copies, so a page cannot change what it holds', async () => {
    const fake = new FakeFundingData()
    const first = (await fake.getScheme('example-growth-loan'))!
    first.scheme.name = 'Changed by mistake'

    expect((await fake.getScheme('example-growth-loan'))!.scheme.name).toBe('Example Growth Loan')
  })
})
