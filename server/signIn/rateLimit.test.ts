import RateLimit from './rateLimit'

describe('a rate limit', () => {
  it('allows only so many in the window, for each key', () => {
    let now = 0
    const limit = new RateLimit(2, 1000, 'secret', () => now)

    expect([limit.take('a'), limit.take('a'), limit.take('a'), limit.take('b')]).toEqual([true, true, false, true])
    now = 1001
    expect(limit.take('a')).toBe(true)
  })
})

describe('a rate limit that is full', () => {
  it('forgets keys with nothing recent, then the oldest, and stays within its size', () => {
    let now = 0
    const limit = new RateLimit(1, 1000, 'secret', () => now, 2)
    limit.take('a')
    now = 2000
    limit.take('b')
    limit.take('c')

    expect(limit.size).toBe(2)
    expect(limit.take('b')).toBe(false)
    limit.take('d')
    expect(limit.size).toBe(2)
  })
})
