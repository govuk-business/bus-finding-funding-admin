import express from 'express'
import request from 'supertest'
import { needs } from './levels'
import type { Level } from './staffList'

function appFor(level: Level | undefined) {
  const app = express()
  app.use((_req, res, next) => {
    res.locals.user = level ? { ref: 'test', level } : undefined
    next()
  })
  app.post('/upload', needs('change'), (_req, res) => {
    res.send('uploaded')
  })
  app.get('/schemes', needs('view'), (_req, res) => {
    res.send('schemes')
  })
  app.use((err: { status: number }, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.sendStatus(err.status)
  })
  return app
}

describe('levels', () => {
  it('do not let the view level make a change, even without the pages', async () => {
    await request(appFor('view')).post('/upload').expect(403)
    await request(appFor('view')).get('/schemes').expect(200, 'schemes')
  })

  it('let the change level do everything', async () => {
    await request(appFor('change')).post('/upload').expect(200, 'uploaded')
    await request(appFor('change')).get('/schemes').expect(200)
  })

  it('let nobody in who has not signed in', async () => {
    await request(appFor(undefined)).get('/schemes').expect(401)
  })

  it('say which level they are', () => {
    expect(needs('change').level).toBe('change')
  })
})
