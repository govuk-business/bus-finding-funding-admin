import PendingUploads, { KEPT_FOR } from './pendingUploads'

describe('the checked workbooks held for confirmation', () => {
  it('holds one for each session, replacing the last', () => {
    const uploads = new PendingUploads<string>()

    uploads.put('a', 'first')
    uploads.put('b', 'other')
    uploads.put('a', 'second')

    expect(uploads.get('a')).toBe('second')
    expect(uploads.get('b')).toBe('other')
    expect(uploads.get('c')).toBeUndefined()
    expect(uploads.size).toBe(2)
  })

  it('forgets one after 30 minutes', () => {
    let now = 0
    const uploads = new PendingUploads<string>(50, KEPT_FOR, () => now)
    uploads.put('a', 'first')

    now = KEPT_FOR - 1
    expect(uploads.get('a')).toBe('first')
    now = KEPT_FOR
    expect(uploads.get('a')).toBeUndefined()
    expect(uploads.size).toBe(0)
  })

  it('forgets the oldest when it is full', () => {
    const uploads = new PendingUploads<string>(2)

    uploads.put('a', 'first')
    uploads.put('b', 'second')
    uploads.put('a', 'checked again')
    uploads.put('c', 'third')

    expect(uploads.get('b')).toBeUndefined()
    expect(uploads.get('a')).toBe('checked again')
    expect(uploads.get('c')).toBe('third')
  })

  it('forgets any that have ended when another is put', () => {
    let now = 0
    const uploads = new PendingUploads<string>(50, 1000, () => now)
    uploads.put('a', 'first')
    now = 1000

    uploads.put('b', 'second')

    expect(uploads.size).toBe(1)
  })

  it('forgets those that have ended when pruned, so that nothing is held long after it ends', () => {
    let now = 0
    const uploads = new PendingUploads<string>(50, 1000, () => now)
    uploads.put('a', 'first')
    now = 1000

    uploads.prune()

    expect(uploads.size).toBe(0)
  })
})
