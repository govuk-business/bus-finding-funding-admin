import request from 'supertest'
import { appWithAllRoutes, resetConfig } from './testutils/appSetup'

afterEach(resetConfig)

describe('GET /', () => {
  it('should render the start page', async () => {
    const res = await request(appWithAllRoutes()).get('/').expect(200).expect('Content-Type', /html/)

    expect(res.text).toContain('<h1 class="govuk-heading-l">Funding admin</h1>')
    expect(res.text).toContain('This website is being built.')
  })

  it('should show which environment it is', async () => {
    const res = await request(appWithAllRoutes({ environmentName: 'Prototype' })).get('/')

    expect(res.text).toMatch(/data-qa="header-environment-tag">\s*Prototype/)
  })

  it('should not show an environment when none is set', async () => {
    const res = await request(appWithAllRoutes({ environmentName: '' }))
      .get('/')
      .expect(200)

    expect(res.text).not.toContain('header-environment-tag')
  })
})
