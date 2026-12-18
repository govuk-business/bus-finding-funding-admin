import { AsyncLocalStorage } from 'node:async_hooks'

const requestContext = new AsyncLocalStorage<{ requestId: string; changedBy?: string }>()

/** The identifier of the request being handled, if there is one. Send it to the funding data API with each call */
export function currentRequestId(): string | undefined {
  return requestContext.getStore()?.requestId
}

/** Runs something as part of the request with this identifier, so that every line it logs carries it */
export function withRequestId<T>(requestId: string, run: () => T): T {
  return requestContext.run({ requestId }, run)
}

/**
 * Says who is signed in, for the rest of the request. Only the funding data API module reads it, to send with a change.
 * Pages never see the address. See server/signIn
 */
export function setChangedBy(email: string): void {
  const store = requestContext.getStore()
  if (!store) {
    // Only if the request log, which starts the context, no longer comes first in server/app.ts
    throw new Error('There is no request context to hold who is signed in')
  }
  store.changedBy = email
}

/** The address of the person signed in, if there is one */
export function currentChangedBy(): string | undefined {
  return requestContext.getStore()?.changedBy
}
