/**
 * Host half of dsh-auto-pin-workspaces.
 *
 * Maintains an ordered set of pinned workspaces (manual + automatic by
 * activity window), persists it in a plugin-owned storage domain, and keeps
 * the shared Workspace registry order in the form pinned-first.
 */

import z from '@deepseek-ai/schemastery'
import { WorkspacePinManager, pinDomainSpec } from './manager.js'

export const inject = ['sessionController', 'workspaceRegistry', 'storageDomain']

export const Config = z.object({
  windowHours: z.number().min(0.0001).default(24),
})

const ROUTE_BASE = '/dsh-auto-pin-workspaces'
const PERIODIC_MS = 5 * 60 * 1000

function logError(ctx, ...args) {
  const logger = ctx.logger
  if (logger && typeof logger.error === 'function') logger.error(...args)
  else console.error(...args)
}

function json(res, status, value) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.setHeader('Cache-Control', 'no-store')
  res.end(JSON.stringify(value))
}

async function readJsonBody(req, limit = 8192) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new Error('request body too large')
    chunks.push(chunk)
  }
  if (size === 0) return {}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'))
}

function sameOrigin(req) {
  const origin = req.headers.origin
  if (origin === undefined) return true
  try {
    return new URL(origin).host === req.headers.host
  } catch {
    return false
  }
}

function registerRoutes(webCtx, manager) {
  const webServer = webCtx.webServer
  const ownerOnly = peer => peer && peer.principal && peer.principal.kind === 'owner'
  webCtx.effect(() => webServer.register({
    kind: 'exact',
    path: ROUTE_BASE + '/state',
    auth: 'required',
    handler: (req, res, peer) => {
      if (!ownerOnly(peer)) return json(res, 403, { error: 'forbidden' })
      if (req.method !== 'GET' && req.method !== 'HEAD') return json(res, 405, { error: 'method' })
      return json(res, 200, manager.snapshot())
    },
  }))
  for (const action of ['pin', 'unpin']) {
    webCtx.effect(() => webServer.register({
      kind: 'exact',
      path: ROUTE_BASE + '/' + action,
      auth: 'required',
      handler: async (req, res, peer) => {
        if (!ownerOnly(peer)) return json(res, 403, { error: 'forbidden' })
        if (req.method !== 'POST') return json(res, 405, { error: 'method' })
        if (!sameOrigin(req)) return json(res, 403, { error: 'origin' })
        try {
          const body = await readJsonBody(req)
          const workspaceId = body && body.workspaceId
          if (typeof workspaceId !== 'string' || workspaceId.length === 0) {
            return json(res, 400, { error: 'workspaceId' })
          }
          const snapshot = action === 'pin'
            ? await manager.pinWorkspace(workspaceId)
            : await manager.unpinWorkspace(workspaceId)
          return json(res, 200, snapshot)
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error)
          return json(res, message === 'workspace not found' ? 404 : 500, { error: message })
        }
      },
    }))
  }
}

export async function apply(ctx, config) {
  const windowHours = Number(config?.windowHours ?? 24)
  if (!Number.isFinite(windowHours) || windowHours <= 0) {
    logError(ctx, 'workspace-pin: invalid windowHours', config?.windowHours)
    return
  }
  let domain
  try {
    domain = await ctx.storageDomain.open(pinDomainSpec)
  } catch (error) {
    logError(ctx, 'workspace-pin: cannot open state storage', error)
    return
  }
  const manager = new WorkspacePinManager({
    registry: ctx.workspaceRegistry,
    storage: domain,
    windowHours,
    logger: ctx.logger || console,
  })
  manager.load()

  const abort = new AbortController()
  const cleanups = [
    () => {
      abort.abort()
      manager.stop()
      if (typeof domain.close === 'function') {
        try { void domain.close() } catch {}
      }
    },
  ]
  ctx.effect(() => () => { for (const fn of cleanups) fn() })

  const refreshSessions = async (reason) => {
    try {
      const result = await ctx.sessionController.list({}, abort.signal)
      manager.setSessionList(result?.items || [])
      await manager.reconcile(reason)
    } catch (error) {
      if (!abort.signal.aborted) logError(ctx, 'workspace-pin: session refresh failed', error)
    }
  }

  ctx.on('api-session/added', summary => manager.sessionAdded(summary))
  ctx.on('api-session/removed', sessionId => manager.sessionRemoved(sessionId))
  ctx.on('api-session/activity', (sessionId, updatedAt) => manager.sessionActivity(sessionId, updatedAt))
  ctx.on('api-session/status', (sessionId, running) => manager.sessionRunning(sessionId, running))
  ctx.on('domain/changed', change => {
    if (change && change.domain === 'workspace') manager.requestReconcile('workspace-changed')
  })

  // Initial baseline before registering the periodic fallback.
  await refreshSessions('startup')

  const periodic = setInterval(() => {
    void refreshSessions('periodic')
  }, PERIODIC_MS)
  if (typeof periodic.unref === 'function') periodic.unref()
  ctx.effect(() => () => clearInterval(periodic))

  ctx.inject(['webServer'], webCtx => {
    registerRoutes(webCtx, manager)
  })
}
