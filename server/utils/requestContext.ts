import { AsyncLocalStorage } from 'node:async_hooks'

const requestContext = new AsyncLocalStorage<{ requestId: string }>()

/** The identifier of the request being handled, if there is one. Send it to the funding data API with each call */
export function currentRequestId(): string | undefined {
  return requestContext.getStore()?.requestId
}

/** Runs something as part of the request with this identifier, so that every line it logs carries it */
export function withRequestId<T>(requestId: string, run: () => T): T {
  return requestContext.run({ requestId }, run)
}
