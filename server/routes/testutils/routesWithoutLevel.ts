import type { Router } from 'express'

interface Layer {
  name?: string
  method?: string
  handle?: { level?: string; stack?: Layer[] }
  route?: { path: string; stack: Layer[] }
}

/**
 * Every page that a router, or a router inside it, answers without first saying which level it needs. Each method of a
 * route is checked: its first handler, or a handler for every method before it, must be `needs(...)`. Middleware that
 * is not a route or a router is listed too, because it would run before any check.
 */
export default function routesWithoutLevel(router: Router): string[] {
  const missing: string[] = []
  const walk = (stack: Layer[]) => {
    stack.forEach(layer => {
      if (layer.route) {
        const { path, stack: handlers } = layer.route
        const methods = new Set(handlers.map(handler => handler.method ?? 'all'))
        methods.forEach(method => {
          const first = handlers.find(handler => handler.method === undefined || handler.method === method)
          if (!first?.handle?.level) {
            missing.push(`${method.toUpperCase()} ${path}`)
          }
        })
      } else if (Array.isArray(layer.handle?.stack)) {
        walk(layer.handle.stack)
      } else {
        missing.push(`middleware ${layer.name ?? '(no name)'}`)
      }
    })
  }
  walk((router as unknown as { stack: Layer[] }).stack)
  return missing
}
