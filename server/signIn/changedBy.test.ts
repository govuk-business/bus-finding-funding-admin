import express from 'express'
import request from 'supertest'
import logger from '../../logger'
import setUpRequestLog from '../middleware/setUpRequestLog'
import setUpWebRequestParsing from '../middleware/setUpRequestParsing'
import { askForCode, csrfTokenIn, enterCode, testStaff } from '../routes/testutils/appSetup'
import { currentChangedBy, setChangedBy } from '../utils/requestContext'
import nunjucksSetup from '../utils/nunjucksSetup'
import FakeNotify from './fakeNotify'
import SessionStore from './sessionStore'
import setUpSignIn from './setUpSignIn'
import { StaffList } from './staffList'

beforeEach(() => {
  ;(['info', 'warn'] as const).forEach(level => jest.spyOn(logger, level).mockImplementation())
})

afterEach(() => {
  jest.restoreAllMocks()
})

/** The website's own order of middleware, with a page that says who the funding data API module would send */
function appThatSaysWhoIsSignedIn() {
  const notify = new FakeNotify()
  const app = express()
  app.use(setUpRequestLog())
  nunjucksSetup(app)
  app.use(setUpWebRequestParsing())
  app.use(
    setUpSignIn({
      staffList: new StaffList(JSON.stringify(Object.values(testStaff))),
      notify,
      sessionStore: new SessionStore(),
    }),
  )
  const who = (_req: express.Request, res: express.Response) => {
    // Waits first, as a page does when it calls the API, to show the person is still known afterwards
    setImmediate(() => res.send(currentChangedBy() ?? 'nobody'))
  }
  app.get('/who', who)
  app.post('/who', who)
  // A page that takes a file: see server/middleware/uploads.ts
  app.post('/workbook', who)
  return { agent: request.agent(app), notify }
}

describe('who is signed in', () => {
  it('is known to the funding data API module on every page, including a form that was sent and a file', async () => {
    const { agent, notify } = appThatSaysWhoIsSignedIn()
    const code = await askForCode(agent, notify, testStaff.change.email)
    await enterCode(agent, code!)

    await agent.get('/who').expect(200, testStaff.change.email)
    const page = await agent.get('/sign-in')
    await agent
      .post('/who')
      .type('form')
      .send({ _csrf: csrfTokenIn(page.text), name: 'a' })
      .expect(200, testStaff.change.email)
    await agent
      .post('/workbook')
      .field('_csrf', csrfTokenIn(page.text))
      .attach('file', Buffer.alloc(200_000), 'workbook.xlsx')
      .expect(200, testStaff.change.email)
  })

  it('cannot be set outside a request, so a mistake in the order of middleware is found at once', () => {
    expect(() => setChangedBy(testStaff.view.email)).toThrow('There is no request context')
  })
})
