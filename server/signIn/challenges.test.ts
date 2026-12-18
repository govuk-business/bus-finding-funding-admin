import Challenges, { type Challenge } from './challenges'

const challenge = (expiresAt: number): Challenge => ({
  email: 'p@example.com',
  code: 'fingerprint',
  expiresAt,
  wrongTries: 0,
  returnUrl: '/',
})

describe('the codes asked for', () => {
  it('keeps one for each session', () => {
    const challenges = new Challenges()
    challenges.set('a', challenge(1))
    challenges.set('a', challenge(2))

    expect(challenges.get('a')?.expiresAt).toBe(2)
    challenges.delete('a')
    expect(challenges.get('a')).toBeUndefined()
  })

  it('forgets those that have ended, then the oldest, when it is full', () => {
    const challenges = new Challenges(2, () => 10)
    challenges.set('ended', challenge(5))
    challenges.set('old', challenge(20))
    challenges.set('new', challenge(20))

    expect(challenges.size).toBe(2)
    expect(challenges.get('ended')).toBeUndefined()

    challenges.set('newest', challenge(20))
    expect(challenges.get('old')).toBeUndefined()
    expect(challenges.get('newest')).toBeDefined()
  })
})
