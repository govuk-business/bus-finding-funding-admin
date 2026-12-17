import { nameFromLevel } from 'bunyan'
import { currentRequestId } from './requestContext'

type Json = Record<string, unknown>

/** Adds a value at a dotted name, so "url.path" becomes { url: { path } } */
function withValueAt(line: Json, [first = '', ...rest]: string[], value: unknown): Json {
  return { ...line, [first]: rest.length === 0 ? value : withValueAt((line[first] ?? {}) as Json, rest, value) }
}

/**
 * Turns bunyan's records into the Elastic Common Schema: one JSON object to a line, with the same field names as the
 * funding data API and Find funding. Give a field its name in the schema, for example `{ 'url.path': '/' }`.
 */
export default class EcsStream {
  constructor(private readonly print: (line: string) => void = line => process.stdout.write(`${line}\n`)) {}

  write(record: object): void {
    const { name, level, time, msg, err, hostname, pid, v, ...fields } = record as Json
    const line: Json = {
      '@timestamp': (time as Date).toISOString(),
      log: { level: nameFromLevel[level as number]?.toUpperCase() },
      service: { name },
      message: msg,
    }
    const all: Json = { 'http.request.id': currentRequestId(), error: err, ...fields, 'ecs.version': '8.11' }
    const complete = Object.entries(all)
      .filter(([, value]) => value !== undefined)
      .reduce((soFar, [field, value]) => withValueAt(soFar, field.split('.'), value), line)
    this.print(JSON.stringify(complete))
  }
}
