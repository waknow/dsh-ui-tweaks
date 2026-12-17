import assert from 'node:assert/strict'
import { Readable } from 'node:stream'
import { apply, Config } from '../lib/index.js'

assert.ok(Config)

class FakeRegistry {
  constructor() {
    this.workspaces = [
      { id: 'A', sessionIds: ['a'] },
      { id: 'B', sessionIds: ['b'] },
      { id: 'C', sessionIds: ['c'] },
    ]
    this.archivedSessionIds = []
  }
  list() {
    return this.workspaces.map(workspace => ({ ...workspace, sessionIds: [...workspace.sessionIds] }))
  }
  async insertBefore(id, beforeId) {
    const ids = this.workspaces.map(workspace => workspace.id).filter(item => item !== id)
    const index = beforeId === undefined ? ids.length : ids.indexOf(beforeId)
    ids.splice(index, 0, id)
    const byId = new Map(this.workspaces.map(workspace => [workspace.id, workspace]))
    this.workspaces = ids.map(item => byId.get(item))
    return ids
  }
}

const now = Date.now()
const sessions = [
  { sessionId: 'a', updatedAt: now - 1000, running: false, blank: false },
  { sessionId: 'b', updatedAt: now - 5 * 24 * 60 * 60 * 1000, running: false, blank: false },
  { sessionId: 'c', updatedAt: now - 5 * 24 * 60 * 60 * 1000, running: false, blank: false },
]
const registry = new FakeRegistry()
let state = { pinned: [], normalOrder: [], suppressed: {} }
const domain = {
  global: {
    get: () => state,
    set: async next => { state = JSON.parse(JSON.stringify(next)) },
  },
  close: async () => {},
}
const routes = new Map()
const effects = []
const listeners = new Map()
const ctx = {
  logger: { error() {}, warn() {}, info() {} },
  storageDomain: { open: async () => domain },
  sessionController: { list: async () => ({ items: sessions }) },
  workspaceRegistry: registry,
  webServer: {
    register(route) {
      routes.set(route.path, route)
      return () => routes.delete(route.path)
    },
  },
  effect(fn) {
    const disposer = fn()
    if (typeof disposer === 'function') effects.push(disposer)
    return () => {}
  },
  on(name, listener) {
    if (!listeners.has(name)) listeners.set(name, [])
    listeners.get(name).push(listener)
  },
  inject(_deps, callback) { callback(ctx) },
}

await apply(ctx, { windowHours: 24 })
assert.ok(routes.has('/dsh-auto-pin-workspaces/state'))
assert.ok(routes.has('/dsh-auto-pin-workspaces/pin'))
assert.ok(routes.has('/dsh-auto-pin-workspaces/unpin'))
assert.deepEqual(state.pinned, [{ workspaceId: 'A', kind: 'auto', pinnedAt: state.pinned[0].pinnedAt }])

function request(handler, options = {}) {
  const headers = { host: 'example.test', ...(options.headers || {}) }
  const chunks = options.body === undefined ? [] : [Buffer.from(JSON.stringify(options.body))]
  const req = Readable.from(chunks)
  req.method = options.method || 'GET'
  req.headers = headers
  const response = {
    statusCode: 0,
    headers: {},
    body: '',
    setHeader(name, value) { this.headers[name.toLowerCase()] = value },
    end(body) { this.body = body || '' },
  }
  return Promise.resolve(handler(req, response, options.peer)).then(() => ({
    status: response.statusCode,
    json: response.body ? JSON.parse(response.body) : undefined,
  }))
}

const owner = { principal: { kind: 'owner' } }
let result = await request(routes.get('/dsh-auto-pin-workspaces/state').handler, { peer: owner, method: 'GET' })
assert.equal(result.status, 200)
assert.deepEqual(result.json.pinned.map(entry => entry.workspaceId), ['A'])
assert.deepEqual(result.json.workspaceIds, ['A', 'B', 'C'])

result = await request(routes.get('/dsh-auto-pin-workspaces/pin').handler, {
  peer: owner, method: 'POST', body: { workspaceId: 'A' },
})
assert.equal(result.status, 200)
assert.equal(state.pinned[0].kind, 'manual')

result = await request(routes.get('/dsh-auto-pin-workspaces/pin').handler, {
  peer: owner, method: 'POST', headers: { origin: 'http://example.test' }, body: { workspaceId: 'B' },
})
assert.equal(result.status, 200)
assert.deepEqual(result.json.pinned.map(entry => entry.workspaceId), ['A', 'B'])
assert.equal(state.pinned[1].kind, 'manual')

result = await request(routes.get('/dsh-auto-pin-workspaces/unpin').handler, {
  peer: owner, method: 'POST', body: { workspaceId: 'B' },
})
assert.equal(result.status, 200)
assert.deepEqual(result.json.pinned.map(entry => entry.workspaceId), ['A'])

result = await request(routes.get('/dsh-auto-pin-workspaces/pin').handler, {
  peer: owner, method: 'POST', body: { workspaceId: 'missing' },
})
assert.equal(result.status, 404)

result = await request(routes.get('/dsh-auto-pin-workspaces/pin').handler, {
  peer: owner, method: 'POST', headers: { origin: 'http://evil.test' }, body: { workspaceId: 'C' },
})
assert.equal(result.status, 403)

result = await request(routes.get('/dsh-auto-pin-workspaces/state').handler, {
  peer: { principal: { kind: 'guest' } }, method: 'GET',
})
assert.equal(result.status, 403)

for (const dispose of effects.reverse()) dispose()
console.log('dsh-auto-pin-workspaces: host plugin and route tests passed')
