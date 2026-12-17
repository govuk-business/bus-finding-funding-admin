import app from './server/index'
import logger from './logger'

const server = app.listen(app.get('port'), () => {
  logger.info(`Server listening on port ${app.get('port')}`)
})

// Heroku and Kubernetes ask the website to stop before they replace it. Finish the requests in progress first.
process.on('SIGTERM', () => {
  logger.info('Asked to stop')
  server.close(() => process.exit(0))
})
