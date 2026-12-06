import { describe, expect, it, vi } from 'vitest'
import { SidebarResourcePanelModel, type SidebarResourcePanel } from './resource-panels.js'

const panel = (sessionId: string, tabId: string): SidebarResourcePanel => ({
  id: SidebarResourcePanelModel.id(sessionId, tabId),
  sessionId,
  tabId,
  kind: 'terminal',
  title: 'Terminal',
  address: 'sidebar://terminal/1',
  navigationRevision: 1,
})

describe('addressable resource presentation bridge', () => {
  it('keeps session identity distinct and replaces projections without an intermediate close', () => {
    const registry = SidebarResourcePanelModel.create()
    const a = panel('a', 'tab1')
    const b = panel('b', 'tab1')
    const first = registry.publish('a', [a], vi.fn())
    registry.publish('b', [b], vi.fn())
    const changed = vi.fn()
    registry.subscribe(changed)
    registry.publish('a', [{ ...a, title: 'Shell' }], vi.fn())
    first()
    expect(registry.list()).toEqual([{ ...a, title: 'Shell' }, b])
    expect(changed).toHaveBeenCalledTimes(1)
    expect(a.id).not.toBe(b.id)
  })

  it('keeps exact page admission with the native owner and ignores stale opener disposal', () => {
    const registry = SidebarResourcePanelModel.create()
    const report = vi.fn()
    expect(registry.openPage?.('terminal', report)).toBe(false)
    const first = vi.fn(() => false)
    const releaseFirst = registry.registerPageOpener?.(first)
    const second = vi.fn((_kind: string, beforePublish: (id: string) => void) => {
      beforePublish('native-owner-id')
      return true
    })
    const releaseSecond = registry.registerPageOpener?.(second)
    releaseFirst?.()
    expect(registry.openPage?.('terminal', report)).toBe(true)
    expect(report).toHaveBeenCalledWith('native-owner-id')
    expect(first).not.toHaveBeenCalled()
    expect(registry.list()).toEqual([])
    releaseSecond?.()
    expect(registry.openPage?.('terminal', report)).toBe(false)
  })

  it('moves presentation targets without closing resource lifetimes and ignores stale detach', () => {
    const registry = SidebarResourcePanelModel.create()
    const item = panel('a', 'tab1')
    const close = vi.fn()
    registry.publish('a', [item], close)
    const first = registry.attach(item.id, document.createElement('div'))
    const target = document.createElement('div')
    const second = registry.attach(item.id, target)
    first()
    expect(registry.targets.getSnapshot()).toEqual([{ id: item.id, element: target, visible: true }])
    second()
    expect(registry.targets.getSnapshot()).toEqual([])
    expect(registry.list()).toEqual([item])
    expect(close).not.toHaveBeenCalled()
  })

  it('routes explicit close to its owning session and preserves membership on cleanup failure', () => {
    const registry = SidebarResourcePanelModel.create()
    const a = panel('a', 'tab1')
    const b = panel('b', 'tab1')
    const closeA = vi.fn()
    const closeB = vi.fn(() => {
      throw new Error('cleanup rejected')
    })
    registry.publish('a', [a], closeA)
    registry.publish('b', [b], closeB)
    expect(() => registry.close(b.id)).toThrow('cleanup rejected')
    expect(registry.list()).toEqual([a, b])
    expect(closeA).not.toHaveBeenCalled()
    expect(closeB).toHaveBeenCalledWith('tab1')
  })
})

describe('resource panel ids', () => {
  it('reads the thread back from a resource panel id and refuses any other panel id', () => {
    expect(SidebarResourcePanelModel.sessionIdOf(SidebarResourcePanelModel.id('session a/b', 'tab2'))).toBe('session a/b')
    expect(SidebarResourcePanelModel.sessionIdOf('dshfiles-editor.main')).toBeUndefined()
    expect(SidebarResourcePanelModel.sessionIdOf('dshfiles-resource/only-one-part')).toBeUndefined()
  })
})

describe('which Sessions project (Workbench thread panels setting)', () => {
  const rows = [{ id: 'changes' }, { id: 'file' }]

  it('projects only the on-screen Session by default (follow the thread on screen)', () => {
    const registry = SidebarResourcePanelModel.create()
    expect(registry.projection?.getSnapshot()).toBe('on-screen')
    const onScreen = SidebarResourcePanelModel.projectedRows(rows, { onScreen: true, projection: 'on-screen', shown: new Set() })
    expect(onScreen.rows).toEqual(rows)
    const left = SidebarResourcePanelModel.projectedRows(rows, { onScreen: false, projection: 'on-screen', shown: onScreen.shown })
    expect(left.rows).toEqual([])
    // Forgotten: choosing `all` later brings back no page the on-screen thread already replaced.
    expect(SidebarResourcePanelModel.projectedRows(rows, { onScreen: false, projection: 'all', shown: left.shown }).rows).toEqual([])
  })

  it('keeps projecting what an off-screen Session showed under all (stay on their own thread), never a background row', () => {
    const shown = SidebarResourcePanelModel.projectedRows([{ id: 'changes' }], { onScreen: true, projection: 'all', shown: new Set() }).shown
    const left = SidebarResourcePanelModel.projectedRows([...rows, { id: 'opened-in-background' }], { onScreen: false, projection: 'all', shown })
    expect(left.rows).toEqual([{ id: 'changes' }])
    // A closed row leaves the kept set for good.
    const closed = SidebarResourcePanelModel.projectedRows([], { onScreen: false, projection: 'all', shown: left.shown })
    expect(closed.shown.size).toBe(0)
    expect(SidebarResourcePanelModel.projectedRows(rows, { onScreen: false, projection: 'all', shown: closed.shown }).rows).toEqual([])
  })

  it('notifies a projection change once and lets only the newest choice restore the default', () => {
    const projection = SidebarResourcePanelModel.createProjection()
    const changed = vi.fn()
    projection.subscribe(changed)
    const stale = projection.set('all')
    const current = projection.set('all')
    expect(changed).toHaveBeenCalledTimes(1)
    stale()
    expect(projection.getSnapshot()).toBe('all')
    current()
    expect(projection.getSnapshot()).toBe('on-screen')
    expect(changed).toHaveBeenCalledTimes(2)
  })

  it('adds the projection choice to a bridge an older bundle created', async () => {
    const { sidebarResourcePanels } = await import('./resource-panels.js')
    const previous = globalThis.dshfilesSidebarResourcePanelsV1
    const { projection: _dropped, ...older } = SidebarResourcePanelModel.create()
    globalThis.dshfilesSidebarResourcePanelsV1 = older
    try {
      expect(sidebarResourcePanels().projection?.getSnapshot()).toBe('on-screen')
      expect(sidebarResourcePanels()).toBe(older)
    } finally {
      globalThis.dshfilesSidebarResourcePanelsV1 = previous
    }
  })
})
