import express from 'express'
import request from 'supertest'
import logger from '../logger'
import FundingDataError from './data/fundingData/fundingDataError'
import errorHandler from './errorHandler'
import { appWithAllRoutes, resetConfig, signedInAs } from './routes/testutils/appSetup'
import nunjucksSetup from './utils/nunjucksSetup'

beforeEach(() => {
  jest.spyOn(logger, 'error').mockImplementation()
  jest.spyOn(logger, 'warn').mockImplementation()
})

afterEach(() => {
  jest.restoreAllMocks()
  resetConfig()
})

function appThatFails(production: boolean) {
  const app = express()
  nunjucksSetup(app)
  app.get('/', () => {
    throw new Error('Row 12 says Zebra Finch Ltd')
  })
  app.get('/part-way', (_req, res) => {
    res.write('Some of the page')
    throw new Error('Row 12 says Zebra Finch Ltd')
  })
  app.use(errorHandler(production))
  return app
}

describe('a page that does not exist', () => {
  it('should say so', async () => {
    const { agent } = await signedInAs('view')
    const res = await agent.get('/unknown').expect(404).expect('Content-Type', /html/)

    expect(res.text).toContain('Page not found')
    expect(logger.error).not.toHaveBeenCalled()
  })

  it('should not show details in production', async () => {
    const { agent } = await signedInAs('view', { production: true })
    const res = await agent.get('/unknown').expect(404)

    expect(res.text).toContain('Page not found')
    expect(res.text).not.toContain('Error details')
  })
})

describe('an unexpected error', () => {
  it('should show details on a laptop', async () => {
    const res = await request(appThatFails(false)).get('/').expect(500)

    expect(res.text).toContain('Sorry, there is a problem with the service')
    expect(res.text).toContain('Row 12 says Zebra Finch Ltd')
  })

  it('should not show details in production', async () => {
    const res = await request(appThatFails(true)).get('/').expect(500)

    expect(res.text).toContain('Sorry, there is a problem with the service')
    expect(res.text).not.toContain('Zebra')
    expect(logger.error).toHaveBeenCalledTimes(1)
  })
})

describe('an error that Express would otherwise write to the logs itself', () => {
  let written: jest.SpyInstance

  beforeEach(() => {
    written = jest.spyOn(console, 'error').mockImplementation()
  })

  it('should close the connection when part of the page was sent', async () => {
    const app = appThatFails(true).set('env', 'production')

    await expect(request(app).get('/part-way')).rejects.toThrow()
    expect(logger.error).toHaveBeenCalledTimes(1)
    expect(written).not.toHaveBeenCalled()
  })

  it('should send plain words when the error page cannot be shown', async () => {
    const app = appThatFails(true).set('env', 'production')
    app.render = ((_name: string, _options: object, done: (err: Error) => void) => done(new Error('Zebra'))) as never

    const res = await request(app).get('/').expect(500)

    expect(res.text).toBe('Sorry, there is a problem with the service')
    expect(logger.error).toHaveBeenCalledTimes(2)
    expect(written).not.toHaveBeenCalled()
  })
})

describe('the funding data API', () => {
  it('shows a plain page asking to try again when it cannot be reached', async () => {
    const app = express()
    nunjucksSetup(app)
    app.get('/', () => {
      throw new FundingDataError('unavailable', 'The funding data API could not be reached: GET /v1/lists')
    })
    app.use(errorHandler(true))

    const res = await request(app).get('/').expect(503)
    expect(res.text).toContain('Try again later')
    expect(logger.error).toHaveBeenCalledWith(
      { err: expect.objectContaining({ kind: 'unavailable' }) },
      'Error handling a request',
    )
  })
})

describe('a request that cannot be read', () => {
  it('should refuse a form that is too large', async () => {
    await request(appWithAllRoutes())
      .post('/sign-in')
      .type('form')
      .send(`name=${'a'.repeat(200_000)}`)
      .expect(413)

    expect(logger.error).not.toHaveBeenCalled()
  })
})
