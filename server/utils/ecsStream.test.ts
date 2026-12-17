import bunyan from 'bunyan'
import EcsStream from './ecsStream'
import LoggableError, { errorSerializer } from './loggableError'
import { withRequestId } from './requestContext'

let lines: string[]
let logger: bunyan

beforeEach(() => {
  lines = []
  logger = bunyan.createLogger({
    name: 'bus-finding-funding-admin',
    serializers: { err: errorSerializer },
    streams: [{ type: 'raw', stream: new EcsStream(line => lines.push(line)) }],
  })
})

const logged = () => lines.map(line => JSON.parse(line))

describe('EcsStream', () => {
  it('writes a line in the Elastic Common Schema', () => {
    withRequestId('request-1', () => logger.info({ 'url.path': '/', 'http.response.status_code': 200 }, 'GET / 200'))

    expect(logged()).toEqual([
      {
        '@timestamp': expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/),
        log: { level: 'INFO' },
        service: { name: 'bus-finding-funding-admin' },
        message: 'GET / 200',
        http: { request: { id: 'request-1' }, response: { status_code: 200 } },
        url: { path: '/' },
        ecs: { version: '8.11' },
      },
    ])
  })

  it('leaves out the request when there is none', () => {
    logger.warn('Started')

    expect(logged()[0]).not.toHaveProperty('http')
  })

  it('does not log the message of an error, which can quote what a person typed', () => {
    logger.error({ err: new TypeError('Row 12 says\nZebra Finch Ltd') }, 'Error handling a request')

    const [line] = logged()
    expect(line.message).toBe('Error handling a request')
    expect(line.error.type).toBe('TypeError')
    expect(line.error.stack_trace).toContain('ecsStream.test.ts')
    expect(lines[0]).not.toMatch(/Zebra|Row 12/)
  })

  it('does not log a stack that the message cannot be found in', () => {
    const err = new Error('Row 12 says\n    at Zebra Finch Ltd')
    err.stack = `${err.stack}`
    err.message = 'changed'
    logger.error({ err }, 'Error handling a request')

    expect(logged()[0].error.stack_trace).toBe('')
  })

  it('logs the message of an error that was written to be logged', () => {
    logger.error({ err: new LoggableError('The funding data API returned 500') }, 'Error handling a request')

    expect(logged()[0].error.message).toBe('The funding data API returned 500')
  })

  it('copes with something that is not an error', () => {
    logger.error({ err: 'Zebra' }, 'Error handling a request')

    expect(logged()[0].error).toEqual({ type: 'unknown' })
  })
})
