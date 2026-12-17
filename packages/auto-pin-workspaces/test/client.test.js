import assert from 'node:assert/strict'

let definition
globalThis.window = {
  __ModuleLoader__: {
    load(def) { definition = def },
  },
}

await import('../lib/client.js')
assert.equal(definition.id, 'dsh-auto-pin-workspaces')

const React = {
  createElement(type, props, ...children) { return { type, props, children } },
}
const plugin = definition.factory(name => {
  assert.equal(name, 'react')
  return React
})

let state = { pinned: [], workspaceIds: ['W1', 'W2'] }
let requests = []
let notifications = []
globalThis.fetch = async (url, init = {}) => {
  requests.push({ url, init })
  if (url.endsWith('/state')) {
    return { ok: true, json: async () => state }
  }
  if (url.endsWith('/pin')) {
    const body = JSON.parse(init.body)
    state = { pinned: [{ workspaceId: body.workspaceId, kind: 'manual' }], workspaceIds: state.workspaceIds }
    return { ok: true, json: async () => state }
  }
  if (url.endsWith('/unpin')) {
    const body = JSON.parse(init.body)
    state = { pinned: state.pinned.filter(entry => entry.workspaceId !== body.workspaceId), workspaceIds: state.workspaceIds }
    return { ok: true, json: async () => state }
  }
  return { ok: false, json: async () => ({}) }
}

let menuRegistration
const disposers = []
const mockCtx = {
  effect(fn) {
    const disposer = fn()
    if (typeof disposer === 'function') disposers.push(disposer)
    return () => {}
  },
  locale: {
    register() { return () => {} },
    bind() { return key => key },
  },
  contextMenus: {
    register(config) { menuRegistration = config; return () => {} },
    notify(message) { notifications.push(message) },
  },
  slots: {
    inject(_name, callback) {
      const result = callback()
      if (result && typeof result[Symbol.iterator] === 'function') {
        for (const item of result) {
          if (typeof item === 'function') disposers.push(item)
        }
      }
    },
    register() { return () => {} },
  },
}

plugin.apply(mockCtx)
assert.deepEqual(plugin.inject, ['contextMenus', 'locale'])
assert.ok(menuRegistration)
assert.equal(menuRegistration.target, 'workspace')

let actions = await menuRegistration.resolve({ workspaceId: 'W1' })
assert.equal(actions.length, 1)
assert.equal(actions[0].id, 'pin')
assert.equal(actions[0].label, 'pin')
assert.equal(actions[0].icon.key, 'workspace.pin')
assert.equal(actions[0].failureLabel, 'pinFailed')
await actions[0].run()
assert.equal(requests.at(-1).url, '/dsh-auto-pin-workspaces/pin')
assert.equal(JSON.parse(requests.at(-1).init.body).workspaceId, 'W1')
assert.equal(state.pinned[0].kind, 'manual')
assert.equal(notifications.at(-1), 'pinned')

actions = await menuRegistration.resolve({ workspaceId: 'W1' })
assert.equal(actions[0].id, 'unpin')
assert.equal(actions[0].label, 'unpin')
assert.equal(actions[0].icon.key, 'workspace.unpin')
assert.equal(actions[0].failureLabel, 'unpinFailed')
await actions[0].run()
assert.equal(requests.at(-1).url, '/dsh-auto-pin-workspaces/unpin')
assert.deepEqual(state.pinned, [])
assert.equal(notifications.at(-1), 'unpinned')

actions = await menuRegistration.resolve({ workspaceId: 'W1' })
assert.equal(actions[0].id, 'pin')

// Unknown workspace is not offered a pin entry.
state = { pinned: [], workspaceIds: ['W1'] }
actions = await menuRegistration.resolve({ workspaceId: 'missing' })
assert.deepEqual(actions, [])

for (const dispose of disposers) dispose()
console.log('dsh-auto-pin-workspaces: client menu tests passed')
