import isSecureAddress from './addresses'

describe('a secure web address', () => {
  it.each(['https://www.example.org/growth-grant', 'HTTPS://www.example.org/', 'https://example.org/a?b=c#d'])(
    'is %s',
    address => {
      expect(isSecureAddress(address)).toBe(true)
    },
  )

  it.each([
    '',
    'https://',
    'http://www.example.org/',
    'www.example.org/grant',
    'https://www.example.org/a grant',
    ' https://www.example.org/',
    ['javascript', 'alert(1)'].join(':'),
  ])('is not %j', address => {
    expect(isSecureAddress(address)).toBe(false)
  })
})
