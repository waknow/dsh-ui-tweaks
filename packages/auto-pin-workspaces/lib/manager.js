/**
 * Workspace pin policy and reconciliation for dsh-auto-pin-workspaces.
 * Pure host logic; the Cordis plugin supplies the live services.
 */

export const DOMAIN_NAME = 'dsh_auto_pin_workspaces'
export const DOMAIN_VERSION = 1

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isString(value) {
  return typeof value === 'string' && value.length > 0
}

function isFiniteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

export function normalizeKind(kind) {
  return kind === 'manual' ? 'manual' : 'auto'
}

export function cloneState(state) {
  return {
    pinned: (state.pinned || []).map(entry => ({
      workspaceId: entry.workspaceId,
      kind: entry.kind,
      pinnedAt: entry.pinnedAt,
    })),
    normalOrder: [...(state.normalOrder || [])],
    suppressed: { ...(state.suppressed || {}) },
  }
}

export function emptyState() {
  return { pinned: [], normalOrder: [], suppressed: {} }
}

/** Minimal schema accepted by ctx.storageDomain.open. */
export const pinStateSchema = {
  parse(value) {
    if (!isRecord(value)) throw new Error('workspace pin state must be an object')
    if (!Array.isArray(value.pinned)) throw new Error('workspace pin state pinned must be an array')
    if (!Array.isArray(value.normalOrder)) throw new Error('workspace pin state normalOrder must be an array')
    if (!isRecord(value.suppressed)) throw new Error('workspace pin state suppressed must be an object')
    const pinned = []
    const seen = new Set()
    for (const entry of value.pinned) {
      if (!isRecord(entry) || !isString(entry.workspaceId)) throw new Error('invalid pinned workspace entry')
      if (entry.kind !== 'manual' && entry.kind !== 'auto') throw new Error('invalid pinned workspace kind')
      if (!isFiniteNumber(entry.pinnedAt)) throw new Error('invalid pinned workspace time')
      if (seen.has(entry.workspaceId)) continue
      seen.add(entry.workspaceId)
      pinned.push({ workspaceId: entry.workspaceId, kind: entry.kind, pinnedAt: entry.pinnedAt })
    }
    const normalOrder = []
    const normalSeen = new Set()
    for (const id of value.normalOrder) {
      if (!isString(id)) throw new Error('invalid normal order entry')
      if (normalSeen.has(id)) continue
      normalSeen.add(id)
      normalOrder.push(id)
    }
    const suppressed = {}
    for (const [id, at] of Object.entries(value.suppressed)) {
      if (!isString(id) || !isFiniteNumber(at)) throw new Error('invalid suppression entry')
      suppressed[id] = at
    }
    return { pinned, normalOrder, suppressed }
  },
}

export const pinDomainSpec = {
  name: DOMAIN_NAME,
  version: DOMAIN_VERSION,
  tables: {},
  global: {
    schema: pinStateSchema,
    initial: emptyState(),
  },
}

function sameArray(a, b) {
  if (a.length !== b.length) return false
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return false
  }
  return true
}

export function renderOrder(state, allIds) {
  const all = new Set(allIds)
  const pinned = []
  const pinnedSet = new Set()
  for (const entry of state.pinned) {
    if (!all.has(entry.workspaceId) || pinnedSet.has(entry.workspaceId)) continue
    pinnedSet.add(entry.workspaceId)
    pinned.push(entry.workspaceId)
  }
  const normal = []
  const seen = new Set(pinnedSet)
  for (const id of state.normalOrder) {
    if (!all.has(id) || seen.has(id)) continue
    seen.add(id)
    normal.push(id)
  }
  for (const id of allIds) {
    if (seen.has(id)) continue
    seen.add(id)
    normal.push(id)
  }
  return [...pinned, ...normal]
}

function uniqueIds(ids, allowed) {
  const out = []
  const seen = new Set()
  for (const raw of ids) {
    const id = String(raw)
    if (!allowed.has(id) || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

function addMissingToFront(normalOrder, allIds) {
  const present = new Set(normalOrder)
  const missing = allIds.filter(id => !present.has(id))
  if (missing.length === 0) return normalOrder
  return [...missing, ...normalOrder]
}

/**
 * Adopt a user reorder when it stays within the pinned and normal partitions.
 * In a drag across the boundary, the plugin keeps its pin membership and
 * reasserts the computed order instead of guessing which side moved.
 */
function absorbExternalOrder(state, actualExisting, existingIds) {
  const existingSet = new Set(existingIds)
  const pinnedIds = state.pinned
    .map(entry => entry.workspaceId)
    .filter(id => existingSet.has(id))
  const pinnedSet = new Set(pinnedIds)
  const currentExpected = renderOrder(state, existingIds)
  if (sameArray(actualExisting, currentExpected)) return false
  const prefix = actualExisting.slice(0, pinnedIds.length)
  if (prefix.length !== pinnedIds.length || !prefix.every(id => pinnedSet.has(id))) {
    return false
  }
  const byId = new Map(state.pinned.map(entry => [entry.workspaceId, entry]))
  state.pinned = prefix.map(id => byId.get(id))
  const visible = actualExisting.filter(id => !pinnedSet.has(id))
  let index = 0
  state.normalOrder = state.normalOrder.map(id => {
    if (!existingSet.has(id)) return id
    if (pinnedSet.has(id)) return id
    const replacement = visible[index]
    index += 1
    return replacement === undefined ? id : replacement
  })
  return true
}

export function computeWorkspaceActivity(workspace, summaries, archived, windowMs, now) {
  let running = false
  let active = false
  let lastActiveAt
  for (const raw of workspace.sessionIds || []) {
    const id = String(raw)
    if (archived.has(id)) continue
    const summary = summaries.get(id)
    if (summary === undefined) continue
    if (summary.blank === true) continue
    if (summary.origin === 'subagent' || summary.origin === 'side') continue
    if (summary.running === true) {
      running = true
      active = true
    }
    if (isFiniteNumber(summary.updatedAt)) {
      if (lastActiveAt === undefined || summary.updatedAt > lastActiveAt) lastActiveAt = summary.updatedAt
      if (now - summary.updatedAt <= windowMs) active = true
    }
  }
  return { active, running, lastActiveAt }
}

export class WorkspacePinManager {
  constructor(options) {
    this.registry = options.registry
    this.storage = options.storage
    this.windowHours = options.windowHours
    this.now = options.now || (() => Date.now())
    this.logger = options.logger || console
    this.sessions = options.sessions || new Map()
    this.state = emptyState()
    this.loaded = false
    this.closed = false
    this.chain = Promise.resolve()
    this.timer = null
  }

  get windowMs() {
    return this.windowHours * 60 * 60 * 1000
  }

  load() {
    const stored = this.storage.global.get()
    this.state = cloneState(stored)
    this.loaded = true
    return this
  }

  stop() {
    this.closed = true
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
  }

  enqueue(fn) {
    const run = this.chain.then(fn)
    this.chain = run.catch(() => {})
    return run
  }

  requestReconcile(reason) {
    if (this.closed || !this.loaded) return
    void this.reconcile(reason).catch(error => this.logger?.error?.('workspace-pin reconcile failed', error))
  }

  reconcile(reason, action = null) {
    return this.enqueue(() => this._reconcile(reason, action))
  }

  pinWorkspace(workspaceId) {
    return this.reconcile('manual-pin', { type: 'pin', workspaceId: String(workspaceId) })
  }

  unpinWorkspace(workspaceId) {
    return this.reconcile('manual-unpin', { type: 'unpin', workspaceId: String(workspaceId) })
  }

  snapshot() {
    return {
      pinned: this.state.pinned.map(entry => ({ workspaceId: entry.workspaceId, kind: entry.kind })),
      workspaceIds: this.registry.list().map(workspace => String(workspace.id)),
    }
  }

  setSessionList(items) {
    this.sessions.clear()
    for (const summary of items || []) this.upsertSummary(summary)
  }

  upsertSummary(summary) {
    if (!summary || summary.sessionId === undefined) return
    const id = String(summary.sessionId)
    const previous = this.sessions.get(id) || {}
    this.sessions.set(id, {
      ...previous,
      ...summary,
      sessionId: id,
    })
  }

  sessionAdded(summary) {
    this.upsertSummary(summary)
    this.requestReconcile('session-added')
  }

  sessionActivity(sessionId, updatedAt) {
    const id = String(sessionId)
    const previous = this.sessions.get(id) || { sessionId: id, running: false }
    this.sessions.set(id, { ...previous, updatedAt })
    this.clearSuppressionForSession(id)
    this.requestReconcile('session-activity')
  }

  sessionRunning(sessionId, running) {
    const id = String(sessionId)
    const previous = this.sessions.get(id) || { sessionId: id }
    this.sessions.set(id, { ...previous, running: running === true })
    if (running === true) this.clearSuppressionForSession(id)
    this.requestReconcile('session-running')
  }

  sessionRemoved(sessionId) {
    this.sessions.delete(String(sessionId))
    this.requestReconcile('session-removed')
  }

  clearSuppressionForSession(sessionId) {
    for (const workspace of this.registry.list()) {
      const members = (workspace.sessionIds || []).map(String)
      if (!members.includes(sessionId)) continue
      const id = String(workspace.id)
      if (this.state.suppressed[id] !== undefined) delete this.state.suppressed[id]
    }
  }

  activityMap(now, workspaceList) {
    const archived = new Set((this.registry.archivedSessionIds || []).map(String))
    const map = new Map()
    for (const workspace of workspaceList) {
      map.set(String(workspace.id), computeWorkspaceActivity(workspace, this.sessions, archived, this.windowMs, now))
    }
    return map
  }

  async _reconcile(reason, action) {
    if (this.closed || !this.loaded) return this.snapshot()
    const now = this.now()
    const workspaceList = this.registry.list()
    const allIds = workspaceList.map(workspace => String(workspace.id))
    const allSet = new Set(allIds)
    const before = cloneState(this.state)
    const known = new Set([...before.normalOrder, ...before.pinned.map(entry => entry.workspaceId)])
    const newIds = allIds.filter(id => !known.has(id))
    const newIdSet = new Set(newIds)
    const state = cloneState(before)
    const pinnedSeen = new Set()
    state.pinned = state.pinned.filter(entry => {
      if (!allSet.has(entry.workspaceId) || pinnedSeen.has(entry.workspaceId)) return false
      pinnedSeen.add(entry.workspaceId)
      entry.kind = normalizeKind(entry.kind)
      return true
    })
    state.normalOrder = uniqueIds(state.normalOrder, allSet)
    for (const id of Object.keys(state.suppressed)) {
      if (!allSet.has(id)) delete state.suppressed[id]
    }
    for (const entry of state.pinned) {
      if (!state.normalOrder.includes(entry.workspaceId)) state.normalOrder.unshift(entry.workspaceId)
    }
    const existingIds = allIds.filter(id => !newIdSet.has(id))
    const actualExisting = allIds.filter(id => existingIds.includes(id))
    absorbExternalOrder(state, actualExisting, existingIds)
    state.normalOrder = addMissingToFront(state.normalOrder, allIds)
    const activity = this.activityMap(now, workspaceList)
    for (const entry of journalSuppressionEntries(state.suppressed)) {
      const info = activity.get(entry.id)
      if (info && info.lastActiveAt !== undefined && info.lastActiveAt > entry.at) {
        delete state.suppressed[entry.id]
      }
    }
    let actionError
    if (action && action.type === 'pin') {
      if (!allSet.has(action.workspaceId)) {
        actionError = new Error('workspace not found')
      } else {
        const existing = state.pinned.find(entry => entry.workspaceId === action.workspaceId)
        if (existing) {
          // A manual pin request on an auto-pinned workspace makes it permanent
          // without changing its position in the pinned queue.
          existing.kind = 'manual'
          existing.pinnedAt = now
        } else {
          state.pinned.push({ workspaceId: action.workspaceId, kind: 'manual', pinnedAt: now })
        }
        delete state.suppressed[action.workspaceId]
      }
    } else if (action && action.type === 'unpin') {
      if (!allSet.has(action.workspaceId)) {
        actionError = new Error('workspace not found')
      } else {
        const wasPinned = state.pinned.some(entry => entry.workspaceId === action.workspaceId)
        state.pinned = state.pinned.filter(entry => entry.workspaceId !== action.workspaceId)
        const info = activity.get(action.workspaceId)
        if (wasPinned && info && info.active) state.suppressed[action.workspaceId] = now
      }
    }
    if (actionError) throw actionError
    const pinnedIds = new Set(state.pinned.map(entry => entry.workspaceId))
    const nextPinned = []
    for (const entry of state.pinned) {
      const info = activity.get(entry.workspaceId)
      if (entry.kind === 'manual' || (info && info.active)) nextPinned.push(entry)
    }
    for (const id of state.normalOrder) {
      if (nextPinned.some(entry => entry.workspaceId === id)) continue
      if (state.suppressed[id] !== undefined) continue
      const info = activity.get(id)
      if (info && info.active) {
        nextPinned.push({ workspaceId: id, kind: 'auto', pinnedAt: now })
      }
    }
    state.pinned = nextPinned
    this.state = state
    const changed = JSON.stringify(state) !== JSON.stringify(before)
    if (changed) await this.storage.global.set(cloneState(state))
    const desired = renderOrder(state, allIds)
    await this.applyOrder(desired)
    this.scheduleTimer(now, workspaceList, activity)
    return this.snapshot()
  }

  async applyOrder(desired) {
    let current = this.registry.list().map(workspace => String(workspace.id))
    if (sameArray(current, desired)) return
    for (let index = 0; index < desired.length; index += 1) {
      if (current[index] === desired[index]) continue
      const id = desired[index]
      const without = current.filter(item => item !== id)
      const anchor = without[index]
      const returned = await this.registry.insertBefore(id, anchor)
      if (Array.isArray(returned)) {
        current = returned.map(String)
      } else {
        current = [...without.slice(0, index), id, ...without.slice(index)]
      }
    }
  }

  scheduleTimer(now, workspaceList, activity) {
    if (this.timer !== null) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (this.closed) return
    let earliest
    for (const entry of this.state.pinned) {
      if (entry.kind !== 'auto') continue
      const info = activity.get(entry.workspaceId)
      if (!info || !info.active || info.running) continue
      if (info.lastActiveAt === undefined) continue
      const deadline = info.lastActiveAt + this.windowMs
      if (earliest === undefined || deadline < earliest) earliest = deadline
    }
    if (earliest === undefined) return
    const delay = Math.max(0, Math.min(earliest - now, 2147483647))
    this.timer = setTimeout(() => {
      this.timer = null
      this.requestReconcile('expiry')
    }, delay)
    if (typeof this.timer.unref === 'function') this.timer.unref()
  }
}

function journalSuppressionEntries(suppressed) {
  return Object.entries(suppressed).map(([id, at]) => ({ id, at }))
}
