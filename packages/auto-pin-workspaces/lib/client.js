/**
 * Browser half of dsh-auto-pin-workspaces.
 *
 * Adds a manual pin/unpin entry to the Workspace "..." menu and augments each
 * Workspace row with a pin button in its trailing action strip — the rightmost
 * control, mirroring the Session row's pin action. DSH has no public Workspace
 * row action slot, so the button is appended to the row's existing trailing
 * actions container; the menu entry uses the public contextMenus registry.
 */
window.__ModuleLoader__.load({
  id: 'dsh-auto-pin-workspaces',
  factory(require) {
    const NS = 'dshAutoPinWorkspaces'
    const BASE = '/dsh-auto-pin-workspaces'
    const BUTTON_ATTR = 'data-dsh-workspace-pin'
    const ACTIONS_ATTR = 'data-dsh-auto-pin-actions'
    const STYLE_ID = 'dsh-auto-pin-workspaces-style'

    const DICT = {
      en: {
        pin: 'Pin workspace',
        unpin: 'Unpin workspace',
        pinned: 'Workspace pinned',
        unpinned: 'Workspace unpinned',
        pinFailed: 'Could not pin the workspace. Try again.',
        unpinFailed: 'Could not unpin the workspace. Try again.',
      },
      zh: {
        pin: '置顶工作区',
        unpin: '取消置顶工作区',
        pinned: '已置顶工作区',
        unpinned: '已取消置顶工作区',
        pinFailed: '置顶工作区失败，请重试。',
        unpinFailed: '取消置顶工作区失败，请重试。',
      },
    }

    // Same artwork as DSH's IconPinOutlineRegular / IconPinFillRegular.
    const PIN_BODY = 'M9.96976 1.70572L13.1554 3.93629L10.9019 8.12317L11.5158 11.605L10.7192 12.7427L2.52767 7.00693L3.3243 5.86922L6.80612 5.25528L9.96976 1.70572Z'
    const PIN_NEEDLE = 'M6.05285 9.47511C6.27284 9.16094 6.70586 9.08458 7.02003 9.30457C7.3342 9.52455 7.41055 9.95757 7.19057 10.2717L3.98587 14.4708L3.21223 13.9291L6.05285 9.47511Z'

    const NEEDLE_TAG = '<path d="' + PIN_NEEDLE + '" fill="currentColor" stroke="none"/>'
    const PIN_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke-width="1" aria-hidden="true"><path vector-effect="non-scaling-stroke" d="' + PIN_BODY + '" stroke="currentColor" stroke-linejoin="round"/>' + NEEDLE_TAG + '</svg>'
    const UNPIN_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="14" height="14" fill="none" stroke-width="1" aria-hidden="true"><path vector-effect="non-scaling-stroke" d="' + PIN_BODY + '" fill="currentColor" stroke="currentColor" stroke-linejoin="round"/>' + NEEDLE_TAG + '</svg>'

    return {
      inject: ['contextMenus', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, DICT))
        let t = ctx.locale.bind(NS)
        let state = null
        let allowed = false
        let alive = true
        let raf = null
        let lastError = null
        let requestSeq = 0
        let appliedSeq = 0
        let mutationVersion = 0
        const pending = new Set()

        function currentT(key) {
          try {
            const value = t(key)
            if (typeof value === 'string' && value.length > 0) return value
          } catch {}
          return (DICT.en && DICT.en[key]) || key
        }

        function isPinned(id) {
          return !!state && state.pinned.some(entry => entry.workspaceId === id)
        }

        function knownWorkspace(id) {
          return !!state && state.workspaceIds.includes(id)
        }

        async function acceptSnapshot(response, gate) {
          if (!response.ok) throw new Error('request failed')
          const data = await response.json()
          const forced = !gate || gate.force === true
          if (!forced) {
            if (gate.version !== mutationVersion || gate.seq < appliedSeq) return state
          }
          if (gate && gate.seq !== undefined) appliedSeq = Math.max(appliedSeq, gate.seq)
          state = {
            pinned: Array.isArray(data.pinned) ? data.pinned : [],
            workspaceIds: Array.isArray(data.workspaceIds) ? data.workspaceIds : [],
          }
          allowed = true
          lastError = null
          syncButtons()
          scheduleEnhance()
          return state
        }

        async function loadState() {
          const version = mutationVersion
          const seq = ++requestSeq
          try {
            const response = await fetch(BASE + '/state', {
              credentials: 'same-origin',
              headers: { accept: 'application/json' },
              cache: 'no-store',
            })
            if (!response.ok) {
              if (version === mutationVersion && seq >= appliedSeq) {
                appliedSeq = seq
                allowed = false
                state = null
                syncButtons()
              }
              return null
            }
            return await acceptSnapshot(response, { seq, version, force: false })
          } catch (error) {
            lastError = error
            if (version === mutationVersion && seq >= appliedSeq) {
              allowed = false
              syncButtons()
            }
            return null
          }
        }

        async function mutate(id, pin) {
          pending.add(id)
          mutationVersion += 1
          const seq = ++requestSeq
          syncButtons()
          try {
            const response = await fetch(BASE + (pin ? '/pin' : '/unpin'), {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'content-type': 'application/json', accept: 'application/json' },
              body: JSON.stringify({ workspaceId: id }),
            })
            return await acceptSnapshot(response, { seq, force: true })
          } finally {
            pending.delete(id)
            syncButtons()
          }
        }

        async function togglePin(id, pin) {
          await mutate(id, pin)
          try { ctx.contextMenus.notify(currentT(pin ? 'pinned' : 'unpinned'), true) } catch {}
        }

        function updateButton(button, id) {
          const pinned = isPinned(id)
          const title = pinned ? currentT('unpin') : currentT('pin')
          if (button.title !== title) button.title = title
          if (button.getAttribute('aria-label') !== title) button.setAttribute('aria-label', title)
          const icon = pinned ? '1' : '0'
          if (button.dataset.pinned !== icon) {
            button.dataset.pinned = icon
            button.innerHTML = pinned ? UNPIN_SVG : PIN_SVG
          }
          button.disabled = !allowed || pending.has(id)
        }

        function syncButtons() {
          if (typeof document === 'undefined') return
          for (const button of document.querySelectorAll('button[' + BUTTON_ATTR + ']')) {
            const id = button.getAttribute(BUTTON_ATTR)
            if (!knownWorkspace(id)) {
              button.remove()
              continue
            }
            updateButton(button, id)
          }
        }

        function makeButton(id) {
          const button = document.createElement('button')
          button.type = 'button'
          button.className = 'dsh-auto-pin-workspaces-button'
          button.setAttribute(BUTTON_ATTR, id)
          button.draggable = false
          button.addEventListener('pointerdown', event => event.stopPropagation())
          button.addEventListener('click', event => {
            event.preventDefault()
            event.stopPropagation()
            if (pending.has(id)) return
            const pin = !isPinned(id)
            button.disabled = true
            void togglePin(id, pin).catch(error => {
              lastError = error
              try { ctx.contextMenus.notify(currentT(pin ? 'pinFailed' : 'unpinFailed')) } catch {}
            }).finally(() => {
              updateButton(button, id)
            })
          })
          updateButton(button, id)
          return button
        }

        function enhanceRows() {
          raf = null
          if (!alive || typeof document === 'undefined' || !allowed || state === null) return
          const rows = document.querySelectorAll('[data-row-key^="workspace:"]')
          for (const row of rows) {
            const key = row.getAttribute('data-row-key') || ''
            const id = key.slice('workspace:'.length)
            if (!knownWorkspace(id)) continue
            const menuButton = row.querySelector('button[aria-haspopup="menu"]')
            if (!menuButton || !menuButton.parentElement) continue
            let actions = menuButton.parentElement
            while (actions.parentElement && actions.parentElement !== row) actions = actions.parentElement
            if (actions.parentElement !== row) continue
            let button = null
            for (const child of actions.children) {
              if (child.getAttribute(BUTTON_ATTR) === id) {
                button = child
                break
              }
            }
            if (!button) {
              button = makeButton(id)
              actions.appendChild(button)
            } else {
              updateButton(button, id)
            }
            actions.setAttribute(ACTIONS_ATTR, '1')
            // Row re-renders may rebuild the host's own trailing controls; keep
            // the pin last so it stays the row's rightmost action.
            if (actions.lastElementChild !== button) actions.appendChild(button)
          }
        }

        function scheduleEnhance() {
          if (raf !== null || !alive) return
          if (typeof requestAnimationFrame === 'function') raf = requestAnimationFrame(enhanceRows)
          else raf = setTimeout(enhanceRows, 16)
        }

        let observer = null
        let poll = null
        ctx.effect(() => {
          if (typeof document === 'undefined') return
          const style = document.createElement('style')
          style.id = STYLE_ID
          style.textContent =
            '.dsh-auto-pin-workspaces-button{flex:none;display:inline-flex;align-items:center;justify-content:center;width:24px;height:24px;margin:-4px;border:none;border-radius:var(--dsw-radius-xs);padding:0;background:transparent;cursor:pointer;color:var(--dsw-alias-label-tertiary);}'
            + '.dsh-auto-pin-workspaces-button > svg{width:14px;height:14px;}'
            + '@media (hover:hover){html[data-input-modality="keyboard"] [data-row-key^="workspace:"]:focus-within [data-dsh-auto-pin-actions="1"]{display:inline-flex;}}'
            + '.dsh-auto-pin-workspaces-button:hover{color:var(--dsw-alias-label-primary);}'
            + '.dsh-auto-pin-workspaces-button:focus-visible{outline-offset:-2px;}'
            + '.dsh-auto-pin-workspaces-button:disabled{opacity:.5;cursor:default;}'
          document.head.appendChild(style)
          observer = new MutationObserver(scheduleEnhance)
          observer.observe(document.body, { childList: true, subtree: true })
          poll = setInterval(() => { if (alive) void loadState() }, 2000)
          void loadState().then(scheduleEnhance)
          scheduleEnhance()
          return () => {
            alive = false
            if (raf !== null) {
              if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf)
              else clearTimeout(raf)
              raf = null
            }
            if (poll !== null) clearInterval(poll)
            if (observer) observer.disconnect()
            style.remove()
            for (const button of document.querySelectorAll('button[' + BUTTON_ATTR + ']')) button.remove()
            // Legacy cleanup for a hot reload from the title-container placement.
            for (const host of document.querySelectorAll('[data-dsh-auto-pin-host]')) {
              host.style.removeProperty('flex-direction')
              host.style.removeProperty('align-items')
              host.style.removeProperty('gap')
              host.removeAttribute('data-dsh-auto-pin-host')
            }
            for (const host of document.querySelectorAll('[' + ACTIONS_ATTR + ']')) host.removeAttribute(ACTIONS_ATTR)
          }
        })

        ctx.effect(() => ctx.contextMenus.register({
          id: 'dsh-auto-pin-workspaces.toggle',
          target: 'workspace',
          order: 50,
          resolve: async target => {
            const id = target && target.workspaceId
            if (typeof id !== 'string') return []
            const snapshot = await loadState()
            if (!snapshot || !snapshot.workspaceIds.includes(id)) return []
            const pinned = snapshot.pinned.some(entry => entry.workspaceId === id)
            return [{
              id: pinned ? 'unpin' : 'pin',
              label: currentT(pinned ? 'unpin' : 'pin'),
              icon: { key: pinned ? 'workspace.unpin' : 'workspace.pin' },
              failureLabel: currentT(pinned ? 'unpinFailed' : 'pinFailed'),
              run: () => togglePin(id, !pinned),
            }]
          },
        }))
      },
    }
  },
})
