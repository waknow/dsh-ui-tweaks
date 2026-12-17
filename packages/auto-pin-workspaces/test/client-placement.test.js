import assert from 'node:assert/strict'

// Minimal DOM just rich enough to exercise the client's Workspace-row placement.
class FakeElement {
  constructor(tag, attrs = {}) {
    this.tagName = tag.toUpperCase()
    this.attributes = new Map()
    this.children = []
    this.parentElement = null
    this.dataset = {}
    this.className = ''
    this.textContent = ''
    this.title = ''
    this.disabled = false
    this._innerHTML = ''
    this._listeners = new Map()
    this.style = {
      setProperty() {},
      removeProperty() {},
    }
    for (const [name, value] of Object.entries(attrs)) this.setAttribute(name, value)
  }

  get innerHTML() { return this._innerHTML }
  set innerHTML(value) { this._innerHTML = String(value); this.children.length = 0 }

  setAttribute(name, value) { this.attributes.set(name, String(value)) }
  getAttribute(name) { return this.attributes.has(name) ? this.attributes.get(name) : null }
  removeAttribute(name) { this.attributes.delete(name) }
  hasAttribute(name) { return this.attributes.has(name) }

  appendChild(child) {
    if (child.parentElement) child.parentElement._detach(child)
    child.parentElement = this
    this.children.push(child)
    return child
  }

  insertBefore(child, reference) {
    if (!reference) return this.appendChild(child)
    if (child.parentElement) child.parentElement._detach(child)
    const index = this.children.indexOf(reference)
    child.parentElement = this
    this.children.splice(index === -1 ? this.children.length : index, 0, child)
    return child
  }

  removeChild(child) { this._detach(child); return child }
  _detach(child) {
    const index = this.children.indexOf(child)
    if (index !== -1) this.children.splice(index, 1)
    child.parentElement = null
  }

  remove() { this.parentElement?._detach(this) }
  get firstElementChild() { return this.children[0] ?? null }
  get lastElementChild() { return this.children[this.children.length - 1] ?? null }
  get previousElementSibling() {
    const parent = this.parentElement
    if (!parent) return null
    const index = parent.children.indexOf(this)
    return index > 0 ? parent.children[index - 1] : null
  }

  addEventListener(type, listener) {
    if (!this._listeners.has(type)) this._listeners.set(type, [])
    this._listeners.get(type).push(listener)
  }

  dispatch(type, event = {}) {
    for (const listener of this._listeners.get(type) ?? []) listener(event)
  }

  matches(selector) { return matchesSelector(this, selector) }
  querySelector(selector) { return findIn(this, selector, true)[0] ?? null }
  querySelectorAll(selector) { return findIn(this, selector, false) }
}

function matchesSelector(element, selector) {
  const value = selector.trim()
  const startsWith = /^\[([a-zA-Z-]+)\^="([^"]*)"\]$/.exec(value)
  if (startsWith) {
    const actual = element.getAttribute(startsWith[1])
    return actual !== null && actual.startsWith(startsWith[2])
  }
  const attribute = /^\[([a-zA-Z-]+)(?:="([^"]*)")?\]$/.exec(value)
  if (attribute) {
    if (!element.hasAttribute(attribute[1])) return false
    return attribute[2] === undefined || element.getAttribute(attribute[1]) === attribute[2]
  }
  const tagged = /^([a-zA-Z]+)\[([a-zA-Z-]+)(?:="([^"]*)")?\]$/.exec(value)
  if (tagged) {
    if (element.tagName !== tagged[1].toUpperCase() || !element.hasAttribute(tagged[2])) return false
    return tagged[3] === undefined || element.getAttribute(tagged[2]) === tagged[3]
  }
  if (/^[a-zA-Z]+$/.test(value)) return element.tagName === value.toUpperCase()
  throw new Error('unsupported selector: ' + selector)
}

function findIn(root, selector, firstOnly) {
  const found = []
  const visit = node => {
    for (const child of node.children) {
      if (matchesSelector(child, selector)) {
        found.push(child)
        if (firstOnly) return true
      }
      if (visit(child) && firstOnly) return true
    }
    return false
  }
  visit(root)
  return found
}

const head = new FakeElement('head')
const body = new FakeElement('body')
globalThis.document = {
  head,
  body,
  createElement(tag) { return new FakeElement(tag) },
  querySelector(selector) { return findIn({ children: [head, body] }, selector, true)[0] ?? null },
  querySelectorAll(selector) { return findIn({ children: [head, body] }, selector, false) },
}
globalThis.MutationObserver = class { observe() {} disconnect() {} }
globalThis.requestAnimationFrame = callback => setTimeout(() => callback(), 0)
globalThis.cancelAnimationFrame = handle => clearTimeout(handle)

// One Workspace row shaped like the host's: leading slots, title container, and
// the trailing action strip that holds the "..." menu and the New Session button.
const row = new FakeElement('div', { 'data-row-key': 'workspace:W1' })
const folder = new FakeElement('span')
const chevron = new FakeElement('span')
const projectText = new FakeElement('span')
const title = new FakeElement('span')
title.textContent = 'dsh-gitlab'
projectText.appendChild(title)
const actions = new FakeElement('span')
const menuWrapper = new FakeElement('span')
const menuButton = new FakeElement('button', { 'aria-haspopup': 'menu' })
menuWrapper.appendChild(menuButton)
actions.appendChild(menuWrapper)
const createButton = new FakeElement('button', { 'aria-label': 'new session' })
actions.appendChild(createButton)
row.appendChild(folder)
row.appendChild(chevron)
row.appendChild(projectText)
row.appendChild(actions)
body.appendChild(row)

let definition
globalThis.window = {
  __ModuleLoader__: {
    load(value) { definition = value },
  },
}
await import('../lib/client.js')
assert.equal(definition.id, 'dsh-auto-pin-workspaces')

const plugin = definition.factory(() => undefined)
let state = { pinned: [{ workspaceId: 'W1', kind: 'manual' }], workspaceIds: ['W1'] }
const requests = []
const notifications = []
globalThis.fetch = async (url, init = {}) => {
  requests.push({ url, init })
  if (url.endsWith('/state')) return { ok: true, json: async () => state }
  if (url.endsWith('/unpin')) {
    const body = JSON.parse(init.body)
    state = { pinned: state.pinned.filter(entry => entry.workspaceId !== body.workspaceId), workspaceIds: state.workspaceIds }
    return { ok: true, json: async () => state }
  }
  return { ok: false, json: async () => ({}) }
}

const disposers = []
const ctx = {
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
    register() { return () => {} },
    notify(message) { notifications.push(message) },
  },
}

plugin.apply(ctx)
await new Promise(resolve => setTimeout(resolve, 60))

const pins = document.querySelectorAll('button[data-dsh-workspace-pin]')
assert.equal(pins.length, 1)
const pin = pins[0]
assert.equal(pin.getAttribute('data-dsh-workspace-pin'), 'W1')
// The pin is the action strip's trailing control, never a title-container child.
assert.equal(pin.parentElement, actions)
assert.equal(actions.lastElementChild, pin)
assert.equal(actions.getAttribute('data-dsh-auto-pin-actions'), '1')
assert.equal(projectText.children.length, 1)
assert.equal(projectText.children[0], title)
assert.equal(projectText.getAttribute('data-dsh-auto-pin-host'), null)
assert.equal(pin.dataset.pinned, '1')
assert.equal(pin.title, 'unpin')

pin.dispatch('click', { preventDefault() {}, stopPropagation() {} })
await new Promise(resolve => setTimeout(resolve, 60))
assert.equal(requests.at(-1).url, '/dsh-auto-pin-workspaces/unpin')
assert.deepEqual(state.pinned, [])
assert.equal(notifications.at(-1), 'unpinned')
assert.equal(pin.dataset.pinned, '0')
assert.equal(pin.title, 'pin')

for (const dispose of disposers) dispose()
assert.equal(document.querySelectorAll('button[data-dsh-workspace-pin]').length, 0)
assert.equal(actions.getAttribute('data-dsh-auto-pin-actions'), null)
assert.equal(head.children.length, 0)
console.log('dsh-auto-pin-workspaces: client row placement tests passed')
