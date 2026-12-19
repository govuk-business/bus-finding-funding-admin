import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'

/** A six-figure code, made by the operating system's secure random numbers */
export function makeCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0')
}

/** What is kept instead of the code: a fingerprint made with the session secret, so a copy of memory does not give it */
export function fingerprint(secret: string, code: string): string {
  return createHmac('sha256', secret).update(`sign-in-code:${code}`).digest('hex')
}

/** What a session holds instead of the person's address: a fingerprint made with the session secret */
export function addressFingerprint(secret: string, email: string): string {
  return createHmac('sha256', secret).update(`address:${email}`).digest('hex')
}

/** Compares two fingerprints in a time that does not give away how much of them is the same */
export function sameFingerprint(a: string, b: string): boolean {
  const bufferA = Buffer.from(a)
  const bufferB = Buffer.from(b)
  return bufferA.length === bufferB.length && timingSafeEqual(bufferA, bufferB)
}
