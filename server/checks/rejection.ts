/** The longest reason for rejecting a draft or a proposed change. The validator takes no more */
export const LONGEST_REASON = 500

/** The reason a person gave for rejecting something, with what is wrong with it if anything is */
export function reasonFrom(body: unknown): { reason: string; problem?: string } {
  const sent = (body as { reason?: unknown }).reason
  // A browser sends a new line as two characters, which would count twice
  const reason = typeof sent === 'string' ? sent.replace(/\r\n?/g, '\n').trim() : ''
  if (!reason) return { reason, problem: 'Enter why you are rejecting it' }
  if (reason.length > LONGEST_REASON) {
    return { reason, problem: `Enter a reason of ${LONGEST_REASON} characters or fewer` }
  }
  return { reason }
}
