import { timingSafeEqual } from 'node:crypto'
import type { Request } from 'express'

export function readCookie(req: Request, name: string): string {
  const cookie = (req.headers.cookie ?? '')
    .split(';')
    .map(part => part.trim())
    .find(part => part.startsWith(`${name}=`))
  return cookie?.slice(name.length + 1) ?? ''
}

/** Compares two values in a time that does not give away how much of them is the same */
export function safeEqual(a: string, b: string): boolean {
  const bufferA = Buffer.from(a)
  const bufferB = Buffer.from(b)
  return bufferA.length === bufferB.length && timingSafeEqual(bufferA, bufferB)
}
