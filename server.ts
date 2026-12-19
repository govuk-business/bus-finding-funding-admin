import app, { redis } from './server/index'
import logger from './logger'

const server = app.listen(app.get('port'), () => {
  logger.info(`Server listening on port ${app.get('port')}`)
})

// Heroku and Kubernetes ask the website to stop before they replace it. Finish the requests in progress first, then
// close the connection to Redis, so that what they saved is written.
process.on('SIGTERM', () => {
  logger.info('Asked to stop')
  server.close(() => {
    const closed = redis?.isOpen ? redis.close() : Promise.resolve()
    closed.catch(() => redis?.destroy()).finally(() => process.exit(0))
  })
})
