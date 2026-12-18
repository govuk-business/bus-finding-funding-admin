import request from 'supertest'
import { appWithAllRoutes, resetConfig } from '../routes/testutils/appSetup'

afterEach(resetConfig)

describe('web security', () => {
  it('keeps the website out of search engines', async () => {
    const app = appWithAllRoutes()

    await request(app).get('/').expect('X-Robots-Tag', 'noindex, nofollow')
    await request(app).get('/robots.txt').expect(200, 'User-agent: *\nDisallow: /\n')
  })

  it('lets a page load only its own scripts', async () => {
    const res = await request(appWithAllRoutes()).get('/sign-in')
    const policy = res.get('Content-Security-Policy')
    const nonce = policy?.match(/script-src 'self' 'nonce-([0-9a-f]{32})'/)?.[1]

    expect(nonce).toBeDefined()
    expect(res.text).toContain(`<script nonce="${nonce}">`)
    expect(policy).toContain("frame-ancestors 'none'")
  })

  it('does not let a page be kept by the browser', async () => {
    await request(appWithAllRoutes())
      .get('/')
      .expect('Cache-Control', /no-store/)
  })

  it('sends plain HTTP to HTTPS when it is deployed', async () => {
    await request(appWithAllRoutes({ httpsOnly: true }))
      .get('/schemes?name=a')
      .set('Host', 'example.gov.uk')
      .expect(301)
      .expect('Location', 'https://example.gov.uk/schemes?name=a')
  })

  it('does not send plain HTTP to an address that is not one', async () => {
    await request(appWithAllRoutes({ httpsOnly: true }))
      .get('/')
      .set('Host', 'example.com/a')
      .expect(400)
  })

  it('answers a request that arrived by HTTPS', async () => {
    await request(appWithAllRoutes({ httpsOnly: true }))
      .get('/sign-in')
      .set('X-Forwarded-Proto', 'https')
      .expect(200)
      .expect('Strict-Transport-Security', /max-age/)
  })

  it('answers a health check by plain HTTP, as Kubernetes sends it', async () => {
    const res = await request(appWithAllRoutes({ httpsOnly: true }))
      .get('/health')
      .expect(200)

    expect(res.get('X-Robots-Tag')).toBe('noindex, nofollow')
    expect(res.get('X-Content-Type-Options')).toBe('nosniff')
    expect(res.get('X-Powered-By')).toBeUndefined()
    expect(res.body).toMatchObject({ status: 'UP', build: { buildNumber: '123', gitRef: 'abc123' } })
  })
})
