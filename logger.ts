import bunyan from 'bunyan'
import bunyanFormat from 'bunyan-format'
import config from './server/config'
import EcsStream from './server/utils/ecsStream'
import { errorSerializer } from './server/utils/loggableError'

const validLogLevels: Array<bunyan.LogLevelString> = ['trace', 'debug', 'info', 'warn', 'error', 'fatal']

/**
 * What the rest of the website can use to log. A message is always needed, because without one bunyan logs the
 * error's own message, which can quote what a person typed.
 */
type Log = {
  (message: string): void
  (fields: object, message: string): void
}
export type Logger = Record<bunyan.LogLevelString, Log>

function logLevel(): bunyan.LogLevelString {
  const level = config.log.level.toLowerCase().trim() as bunyan.LogLevelString
  if (!validLogLevels.includes(level)) {
    throw new Error(`Invalid LOG_LEVEL. Valid options: ${validLogLevels.join(', ')}`)
  }
  return level
}

function logStream(): bunyan.Stream {
  switch (config.log.format.toLowerCase().trim()) {
    case 'ecs':
      return { type: 'raw', stream: new EcsStream(), level: logLevel() }
    case 'text':
      return { stream: bunyanFormat({ outputMode: 'short' }), level: logLevel() }
    default:
      throw new Error('Invalid LOG_FORMAT. Valid options: ecs, text')
  }
}

/**
 * Log an error as `logger.error({ err }, 'What was being done')`, so that it goes through `errorSerializer`.
 * Never put anything a person typed or uploaded in a message. See "Logs" in README.md.
 */
const logger: Logger = bunyan.createLogger({
  name: 'bus-finding-funding-admin',
  serializers: { err: errorSerializer },
  streams: [logStream()],
})

export default logger
