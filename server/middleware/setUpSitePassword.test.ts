import request from 'supertest'
import logger from '../../logger'
import { appWithAllRoutes, resetConfig } from '../routes/testutils/appSetup'

const sitePassword = 'correct-horse'

beforeEach(() => {
  jest.spyOn(logger, 'warn').mockImplementation()
})

afterEach(() => {
  jest.restoreAllMocks()
  resetConfig()
})

const enter = (password: string, returnUrl = '/', settings = {}) =>
  request(appWithAllRoutes({ sitePassword, ...settings }))
    .post('/password')
    .type('form')
    .send({ password, returnUrl })

describe('the password page', () => {
  it.each(['/', '/unknown', '/schemes?name=a'])('is shown instead of %s', async path => {
    await request(appWithAllRoutes({ sitePassword }))
      .get(path)
      .expect(302)
      .expect('Location', `/password?returnUrl=${encodeURIComponent(path)}`)
  })

  it('refuses a form sent without the password', async () => {
    await request(appWithAllRoutes({ sitePassword }))
      .post('/')
      .expect(302)
      .expect('Location', /^\/password/)
  })

  it.each(['/health', '/info', '/ping', '/robots.txt'])('is not needed for %s', async path => {
    await request(appWithAllRoutes({ sitePassword })).get(path).expect(200)
  })

  it('lets a person in with the right password', async () => {
    const app = appWithAllRoutes({ sitePassword })
    const res = await request(app)
      .post('/password')
      .type('form')
      .send({ password: sitePassword, returnUrl: '/' })
      .expect(302)
      .expect('Location', '/')
    const [cookie = ''] = res.get('Set-Cookie') ?? []

    expect(cookie).toContain('HttpOnly')
    expect(cookie).toContain('SameSite=Lax')
    expect(cookie).not.toContain(sitePassword)
    await request(app).get('/').set('Cookie', cookie.split(';')[0]!).expect(200)
  })

  it('sends a person on to the page they asked for', async () => {
    await enter(sitePassword, '/schemes?name=a').expect(302).expect('Location', '/schemes?name=a')
  })

  it('refuses a cookie made with another password', async () => {
    const res = await enter('another', '/', { sitePassword: 'another' }).expect(302)
    const [cookie = ''] = res.get('Set-Cookie') ?? []
    expect(cookie).toContain('site-password=')

    await request(appWithAllRoutes({ sitePassword })).get('/').set('Cookie', cookie.split(';')[0]!).expect(302)
  })

  it.each(['wrong', ''])('refuses the password "%s"', async password => {
    const res = await enter(password, '/schemes').expect(401)

    expect(res.text).toContain('The password is not correct')
    expect(res.text).toContain('value="/schemes"')
    expect(res.get('Set-Cookie')).toBeUndefined()
  })

  it('sends its cookie over HTTPS only when the website is deployed', async () => {
    const res = await enter(sitePassword, '/', { httpsOnly: true }).set('X-Forwarded-Proto', 'https').expect(302)

    expect(res.get('Set-Cookie')?.[0]).toContain('Secure')
  })

  it.each(['https://example.com', '//example.com', '/\\example.com', '/\t/example.com', 'example.com'])(
    'does not send a person to %s afterwards',
    async returnUrl => {
      await enter(sitePassword, returnUrl).expect(302).expect('Location', '/')

      const page = await request(appWithAllRoutes({ sitePassword })).get('/password').query({ returnUrl }).expect(200)
      expect(page.text).toContain('name="returnUrl" value="/"')
    },
  )
})
