import request from 'supertest'
import type { Services } from '../services'
import routes from '.'
import { appWithAllRoutes, resetConfig, signedInAs } from './testutils/appSetup'
import routesWithoutLevel from './testutils/routesWithoutLevel'

afterEach(resetConfig)

describe('GET /', () => {
  it('should render the start page', async () => {
    const { agent } = await signedInAs('view')
    const res = await agent.get('/').expect(200).expect('Content-Type', /html/)

    expect(res.text).toContain('<h1 class="govuk-heading-l">Funding admin</h1>')
    expect(res.text).toContain('Find and update the funding schemes that Find funding shows to businesses.')
    expect(res.text).toContain('action="/sign-out"')
  })

  it('should show which environment it is', async () => {
    const res = await request(appWithAllRoutes({ environmentName: 'Prototype' })).get('/sign-in')

    expect(res.text).toMatch(/data-qa="header-environment-tag">\s*Prototype/)
  })

  it('should not show an environment when none is set', async () => {
    const res = await request(appWithAllRoutes({ environmentName: '' }))
      .get('/sign-in')
      .expect(200)

    expect(res.text).not.toContain('header-environment-tag')
  })
})

describe('every page', () => {
  it('says which level it needs', () => {
    expect(routesWithoutLevel(routes({} as Services))).toEqual([])
  })
})
