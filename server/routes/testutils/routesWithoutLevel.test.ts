import { Router } from 'express'
import { needs } from '../../signIn/levels'
import routesWithoutLevel from './routesWithoutLevel'

const show = () => undefined

describe('the check that every page says which level it needs', () => {
  it('passes routes that start with a level', () => {
    const router = Router()
    router.get('/', needs('view'), show)
    router.route('/schemes').get(needs('view'), show).post(needs('change'), show)
    router.route('/upload').all(needs('change')).get(show).post(show)

    expect(routesWithoutLevel(router)).toEqual([])
  })

  it('finds a method of a route that has none', () => {
    const router = Router()
    router.route('/schemes').get(needs('view'), show).post(show)

    expect(routesWithoutLevel(router)).toEqual(['POST /schemes'])
  })

  it('finds a route inside another router', () => {
    const inner = Router()
    inner.get('/history', show)
    const router = Router()
    router.use(inner)

    expect(routesWithoutLevel(router)).toEqual(['GET /history'])
  })

  it('finds a level that comes too late', () => {
    const router = Router()
    router.get('/', show, needs('view'))

    expect(routesWithoutLevel(router)).toEqual(['GET /'])
  })

  it('finds middleware that would run before any check', () => {
    const router = Router()
    router.use(function audit(_req, _res, next) {
      next()
    })

    expect(routesWithoutLevel(router)).toEqual(['middleware audit'])
  })
})
