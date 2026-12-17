/**
 * An error whose message was written to be logged, and holds nothing a person typed or uploaded.
 * For example "The funding data API returned 500".
 */
export default class LoggableError extends Error {}

/**
 * What is logged about an error. A message can quote whatever was being worked on when it happened, such as a cell of
 * an uploaded workbook, so it is left out unless the error is a `LoggableError`. The kind of error and where in the
 * code it happened are always logged.
 */
export function errorSerializer(error: unknown): Record<string, string> {
  if (!(error instanceof Error)) return { type: 'unknown' }

  const type = /^\w{1,60}$/.test(error.name) ? error.name : 'Error'
  const stack = typeof error.stack === 'string' ? error.stack : ''
  // A stack starts with the message, which can run over several lines, so everything up to its end is left out. If the
  // message is not there, what is there cannot be told apart from it, so none of the stack is logged
  const start = stack.indexOf(error.message)
  const places = (start < 0 ? '' : stack.slice(start + error.message.length))
    .split('\n')
    .filter(line => /^\s+at /.test(line))
    .join('\n')

  return {
    type,
    ...(error instanceof LoggableError ? { message: error.message } : {}),
    stack_trace: places,
  }
}
