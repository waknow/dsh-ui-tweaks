import assert from 'node:assert/strict'
import { WorkspacePinManager, emptyState, pinStateSchema } from '../lib/manager.js'

class FakeRegistry {
  constructor(workspaces, archived = []) {
    this.workspaces = workspaces
    this.archivedSessionIds = archived
  }
  list() {
    return this.workspaces.map(workspace => ({ ...workspace, sessionIds: [...workspace.sessionIds] }))
  }
  async insertBefore(id, beforeId) {
    const ids = this.workspaces.map(workspace => workspace.id).filter(item => item !== id)
    const index = beforeId === undefined ? ids.length : ids.indexOf(beforeId)
    assert.notEqual(index, -1, 'anchor must exist')
    ids.splice(index, 0, id)
    const byId = new Map(this.workspaces.map(workspace => [workspace.id, workspace]))
    this.workspaces = ids.map(item => byId.get(item))
    return ids
  }
}

function fakeStorage(initial = emptyState()) {
  let value = pinStateSchema.parse(initial)
  return {
    get value() { return value },
    global: {
      get: () => value,
      set: async next => { value = pinStateSchema.parse(next) },
    },
  }
}

function summary(sessionId, updatedAt, extra = {}) {
  return { sessionId, updatedAt, running: false, blank: false, ...extra }
}

function makeManager(options = {}) {
  const now = { value: options.now ?? 1_000_000_000 }
  const minutes = options.windowHours ?? 24
  const workspaces = options.workspaces ?? [
    { id: 'A', sessionIds: ['a'] },
    { id: 'B', sessionIds: ['b'] },
    { id: 'C', sessionIds: ['c'] },
  ]
  const registry = options.registry ?? new FakeRegistry(workspaces, options.archived ?? [])
  const storage = options.storage ?? fakeStorage()
  const sessions = new Map()
  const seed = options.sessions ?? [
    summary('a', now.value - 1000),
    summary('b', now.value - 3 * 24 * 60 * 60 * 1000),
    summary('c', now.value - 3 * 24 * 60 * 60 * 1000),
  ]
  for (const item of seed) sessions.set(item.sessionId, item)
  const manager = new WorkspacePinManager({
    registry,
    storage,
    windowHours: minutes,
    now: () => now.value,
    logger: { error() {} },
  })
  manager.load()
  manager.setSessionList([...sessions.values()])
  return { manager, registry, storage, now, sessions }
}

function orderOf(registry) {
  return registry.list().map(workspace => workspace.id)
}

// 1. Automatic pin starts with active workspaces in existing list order.
{
  const { manager, registry, now } = makeManager()
  await manager.reconcile('test')
  assert.deepEqual(manager.snapshot().pinned, [{ workspaceId: 'A', kind: 'auto' }])
  assert.deepEqual(orderOf(registry), ['A', 'B', 'C'])
  assert.deepEqual(manager.snapshot().workspaceIds, ['A', 'B', 'C'])
}

// 2. Ongoing activity does not reorder; a newly active workspace appends to the tail.
{
  const { manager, registry, now, sessions } = makeManager()
  await manager.reconcile('test')
  manager.sessionActivity('a', now.value + 10)
  manager.upsertSummary(summary('a', now.value + 10))
  await manager.reconcile('test')
  assert.deepEqual(manager.snapshot().pinned.map(x => x.workspaceId), ['A'])

  manager.sessionActivity('c', now.value + 20)
  manager.upsertSummary(summary('c', now.value + 20))
  await manager.reconcile('test')
  assert.deepEqual(manager.snapshot().pinned.map(x => x.workspaceId), ['A', 'C'])
  assert.deepEqual(orderOf(registry), ['A', 'C', 'B'])
}

// 3. Expiry removes only the automatic pin and restores the normal position.
{
  const { manager, registry, now, sessions } = makeManager()
  await manager.reconcile('test')
  now.value += 24 * 60 * 60 * 1000
  await manager.reconcile('expire')
  assert.deepEqual(manager.snapshot().pinned, [])
  assert.deepEqual(orderOf(registry), ['A', 'B', 'C'])

  manager.upsertSummary(summary('a', now.value - 5, { running: true }))
  await manager.reconcile('running')
  assert.deepEqual(manager.snapshot().pinned.map(x => x.workspaceId), ['A'])
  // A running workspace never gets an expiry timer.
  assert.equal(manager.timer, null)

  now.value += 2 * 24 * 60 * 60 * 1000
  manager.upsertSummary(summary('a', now.value - 2 * 24 * 60 * 60 * 1000, { running: false }))
  await manager.reconcile('expired-after-run')
  assert.deepEqual(manager.snapshot().pinned, [])
}

// 4. Manual pins are permanent and append to the queue.
{
  const { manager, registry, now } = makeManager()
  await manager.reconcile('test')
  let snap = await manager.pinWorkspace('B')
  assert.deepEqual(snap.pinned, [
    { workspaceId: 'A', kind: 'auto' },
    { workspaceId: 'B', kind: 'manual' },
  ])
  assert.deepEqual(orderOf(registry), ['A', 'B', 'C'])

  now.value += 10 * 24 * 60 * 60 * 1000
  await manager.reconcile('expire-auto')
  assert.deepEqual(manager.snapshot().pinned, [{ workspaceId: 'B', kind: 'manual' }])
  assert.deepEqual(orderOf(registry), ['B', 'A', 'C'])

  snap = await manager.unpinWorkspace('B')
  assert.deepEqual(snap.pinned, [])
  assert.deepEqual(orderOf(registry), ['A', 'B', 'C'])
}

// 5. Manual unpin of an active workspace suppresses automatic re-pin until a new activity event.
{
  const { manager, registry, sessions, now } = makeManager()
  await manager.reconcile('test')
  await manager.unpinWorkspace('A')
  assert.deepEqual(manager.snapshot().pinned, [])
  await manager.reconcile('still-suppressed')
  assert.deepEqual(manager.snapshot().pinned, [])

  manager.sessionActivity('a', now.value + 100)
  manager.upsertSummary(summary('a', now.value + 100))
  await manager.reconcile('new-activity')
  assert.deepEqual(manager.snapshot().pinned, [{ workspaceId: 'A', kind: 'auto' }])
  assert.deepEqual(orderOf(registry), ['A', 'B', 'C'])
}

// 6. A new active workspace appends to the pinned tail, not to the front.
{
  const { manager, registry, sessions, now } = makeManager({
    workspaces: [
      { id: 'A', sessionIds: ['a'] },
      { id: 'B', sessionIds: ['b'] },
    ],
    sessions: [summary('a', 1_000_000_000 - 1000), summary('b', 1_000_000_000 - 2000)],
  })
  await manager.reconcile('test')
  assert.deepEqual(manager.snapshot().pinned.map(x => x.workspaceId), ['A', 'B'])
  registry.workspaces.unshift({ id: 'D', sessionIds: ['d'] })
  manager.upsertSummary(summary('d', now.value - 10))
  await manager.reconcile('new-workspace')
  assert.deepEqual(manager.snapshot().pinned.map(x => x.workspaceId), ['A', 'B', 'D'])
  assert.deepEqual(orderOf(registry), ['A', 'B', 'D'])
}

// 7. Reorder inside pinned/normal partitions is kept; crossing the boundary is not a pin toggle.
{
  const { manager, registry } = makeManager()
  await manager.reconcile('test')
  await manager.pinWorkspace('B')
  // Pinned A, B; normal C. Reorder pinned rows.
  registry.workspaces = [registry.workspaces[1], registry.workspaces[0], registry.workspaces[2]]
  await manager.reconcile('reorder-pinned')
  assert.deepEqual(manager.snapshot().pinned.map(x => x.workspaceId), ['B', 'A'])
  assert.deepEqual(orderOf(registry), ['B', 'A', 'C'])

  // Drag normal C above the pinned block: plugin reasserts its membership.
  registry.workspaces = [registry.workspaces[2], registry.workspaces[0], registry.workspaces[1]]
  await manager.reconcile('drag-cross')
  assert.deepEqual(orderOf(registry), ['B', 'A', 'C'])
}

// 8. Autosave/restart keeps manual and automatic pins and their order.
{
  const storage = fakeStorage()
  const first = makeManager({ storage })
  await first.manager.reconcile('test')
  await first.manager.pinWorkspace('C')
  const saved = storage.value

  const restarted = makeManager({ storage: fakeStorage(saved), workspaces: first.registry.list() })
  await restarted.manager.reconcile('restart')
  assert.deepEqual(restarted.manager.snapshot().pinned, [
    { workspaceId: 'A', kind: 'auto' },
    { workspaceId: 'C', kind: 'manual' },
  ])
  assert.deepEqual(orderOf(restarted.registry), ['A', 'C', 'B'])
}

// 9. Archived, blank, side and subagent sessions do not make a workspace active.
{
  const { manager, registry } = makeManager({
    workspaces: [{ id: 'A', sessionIds: ['a', 'b', 'c', 'd'] }],
    archived: ['a'],
    sessions: [
      summary('a', 1_000_000_000 - 10),
      summary('b', 1_000_000_000 - 10, { blank: true }),
      summary('c', 1_000_000_000 - 10, { origin: 'side' }),
      summary('d', 1_000_000_000 - 10, { origin: 'subagent' }),
    ],
  })
  await manager.reconcile('hidden')
  assert.deepEqual(manager.snapshot().pinned, [])
}

// 10. An explicit pin on an auto-pinned workspace makes it permanent without moving it.
{
  const { manager, registry, now } = makeManager()
  await manager.reconcile('test')
  assert.deepEqual(manager.snapshot().pinned, [{ workspaceId: 'A', kind: 'auto' }])
  const snap = await manager.pinWorkspace('A')
  assert.deepEqual(snap.pinned, [{ workspaceId: 'A', kind: 'manual' }])
  assert.deepEqual(orderOf(registry), ['A', 'B', 'C'])
  now.value += 10 * 24 * 60 * 60 * 1000
  await manager.reconcile('expire-auto')
  assert.deepEqual(manager.snapshot().pinned, [{ workspaceId: 'A', kind: 'manual' }])
  assert.deepEqual(orderOf(registry), ['A', 'B', 'C'])
}

console.log('dsh-auto-pin-workspaces: manager policy tests passed')
