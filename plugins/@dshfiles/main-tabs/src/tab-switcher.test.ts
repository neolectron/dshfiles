import { createActor } from '@dshfiles/plugin-ui/machine'
import type { HostTarget } from '@dshfiles/workbench/tabs'
import { describe, expect, it } from 'vitest'
import { createTabSwitcher, holdModifiersOf, holdReleased, recentTabOrder, type SwitcherKey, type TabSwitcher } from './tab-switcher.js'
import { DEFAULT_TAB_PREFERENCES, tabsMachine } from './tabs-machine.js'

const key = (name: string, held: { readonly ctrl?: boolean; readonly alt?: boolean; readonly meta?: boolean } = {}): SwitcherKey => ({
  key: name,
  ctrlKey: held.ctrl ?? false,
  altKey: held.alt ?? false,
  metaKey: held.meta ?? false,
})

const connected = (): { readonly switcher: TabSwitcher; readonly selected: string[] } => {
  const selected: string[] = []
  const switcher = createTabSwitcher(tabId => selected.push(tabId))
  switcher.connect()
  return { switcher, selected }
}

const ORDER = ['c', 'b', 'a', 'd'] as const
const highlighted = (switcher: TabSwitcher): string | undefined => {
  const state = switcher.getSnapshot()
  return state.status === 'open' ? state.order[state.index] : undefined
}

describe('recentTabOrder', () => {
  it('lists the active tab first, then the most recently shown, ties in strip order', () => {
    const tabs = [
      { id: 'a', usedAt: 3 },
      { id: 'b', usedAt: 7 },
      { id: 'c', usedAt: 2 },
      { id: 'd', usedAt: 7 },
      { id: 'e', usedAt: 1 },
    ]
    expect(recentTabOrder(tabs, 'c')).toEqual(['c', 'b', 'd', 'a', 'e'])
    expect(recentTabOrder(tabs, null)).toEqual(['b', 'd', 'a', 'c', 'e'])
  })
})

describe('hold modifiers', () => {
  it('holds every modifier of the bound chord except Shift, which only picks the direction', () => {
    expect(holdModifiersOf({ modifiers: ['control', 'shift'] })).toEqual(['control'])
    expect(holdModifiersOf({ modifiers: ['meta', 'alt'] })).toEqual(['meta', 'alt'])
    expect(holdModifiersOf({ modifiers: [] })).toEqual([])
    expect(holdModifiersOf(null)).toEqual([])
  })

  it('ends a hold when any held modifier is up, and never ends a chord without one', () => {
    expect(holdReleased(['meta', 'alt'], { control: false, alt: true, meta: true })).toBe(false)
    expect(holdReleased(['meta', 'alt'], { control: false, alt: false, meta: true })).toBe(true)
    expect(holdReleased([], { control: false, alt: false, meta: false })).toBe(false)
  })
})

describe('createTabSwitcher', () => {
  it('opens on the previous tab, walks forward and back with wrap-around, and switches when Ctrl is released', () => {
    const { switcher, selected } = connected()
    switcher.keydown(key('Control', { ctrl: true }))
    expect(switcher.press({ order: ORDER, direction: 1, hold: ['control'] })).toBe(true)
    expect(highlighted(switcher)).toBe('b')
    switcher.press({ order: ORDER, direction: 1, hold: ['control'] })
    switcher.press({ order: ORDER, direction: 1, hold: ['control'] })
    expect(highlighted(switcher)).toBe('d')
    switcher.press({ order: ORDER, direction: 1, hold: ['control'] })
    expect(highlighted(switcher)).toBe('c')
    switcher.press({ order: ORDER, direction: -1, hold: ['control'] })
    expect(highlighted(switcher)).toBe('d')
    expect(selected).toEqual([])

    switcher.keyup(key('Control'))
    expect(switcher.getSnapshot().status).toBe('closed')
    expect(selected).toEqual(['d'])
  })

  it('opens backwards on the least recent tab', () => {
    const { switcher } = connected()
    switcher.keydown(key('Control', { ctrl: true }))
    switcher.press({ order: ORDER, direction: -1, hold: ['control'] })
    expect(highlighted(switcher)).toBe('d')
  })

  it('switches to the previous tab at once on a quick tap whose release arrived first', () => {
    const { switcher, selected } = connected()
    switcher.keydown(key('Control', { ctrl: true }))
    switcher.keyup(key('Control'))
    switcher.press({ order: ORDER, direction: 1, hold: ['control'] })
    expect(switcher.getSnapshot().status).toBe('closed')
    expect(selected).toEqual(['b'])
  })

  it('keeps the list open while one of two held modifiers stays down', () => {
    const { switcher, selected } = connected()
    switcher.keydown(key('Alt', { meta: true, alt: true }))
    switcher.press({ order: ORDER, direction: 1, hold: ['meta', 'alt'] })
    switcher.keyup(key(']', { meta: true, alt: true }))
    expect(switcher.getSnapshot().status).toBe('open')
    switcher.keyup(key('Alt', { meta: true }))
    expect(selected).toEqual(['b'])
  })

  it('cancels with Escape or a lost window focus without switching, and consumes its own keys', () => {
    const { switcher, selected } = connected()
    switcher.keydown(key('Control', { ctrl: true }))
    switcher.press({ order: ORDER, direction: 1, hold: ['control'] })
    expect(switcher.keydown(key('Escape', { ctrl: true }))).toBe(true)
    expect(switcher.getSnapshot().status).toBe('closed')
    switcher.keyup(key('Control'))

    switcher.keydown(key('Control', { ctrl: true }))
    switcher.press({ order: ORDER, direction: 1, hold: ['control'] })
    switcher.cancel()
    switcher.keyup(key('Control'))
    expect(selected).toEqual([])
    expect(switcher.keydown(key('Escape'))).toBe(false)
  })

  it('walks with the arrow keys and picks with Enter or a click', () => {
    const { switcher, selected } = connected()
    switcher.keydown(key('Control', { ctrl: true }))
    switcher.press({ order: ORDER, direction: 1, hold: ['control'] })
    expect(switcher.keydown(key('ArrowDown', { ctrl: true }))).toBe(true)
    expect(switcher.keydown(key('ArrowUp', { ctrl: true }))).toBe(true)
    expect(switcher.keydown(key('ArrowUp', { ctrl: true }))).toBe(true)
    expect(switcher.keydown(key('Enter', { ctrl: true }))).toBe(true)
    expect(selected).toEqual(['c'])

    switcher.press({ order: ORDER, direction: 1, hold: ['control'] })
    switcher.pick('a')
    expect(selected).toEqual(['c', 'a'])
  })

  it('stays open for a chord without a modifier to hold until Enter picks the highlight', () => {
    const { switcher, selected } = connected()
    switcher.press({ order: ORDER, direction: 1, hold: [] })
    switcher.keyup(key('F6'))
    expect(switcher.getSnapshot().status).toBe('open')
    switcher.press({ order: ORDER, direction: 1, hold: [] })
    switcher.keydown(key('Enter'))
    expect(selected).toEqual(['a'])
  })

  it('switches when the next key shows the hold already ended, as after a lost keyup', () => {
    const { switcher, selected } = connected()
    switcher.keydown(key('Control', { ctrl: true }))
    switcher.press({ order: ORDER, direction: 1, hold: ['control'] })
    expect(switcher.keydown(key('x'))).toBe(false)
    expect(selected).toEqual(['b'])
  })

  it('does nothing with fewer than two tabs, and declines when no overlay is connected', () => {
    const { switcher, selected } = connected()
    expect(switcher.press({ order: ['only'], direction: 1, hold: ['control'] })).toBe(true)
    expect(switcher.getSnapshot().status).toBe('closed')
    expect(selected).toEqual([])

    const unconnected = createTabSwitcher(() => undefined)
    expect(unconnected.press({ order: ORDER, direction: 1, hold: ['control'] })).toBe(false)
    expect(unconnected.getSnapshot().status).toBe('closed')
  })

  it('closes the list when its overlay disconnects', () => {
    const selected: string[] = []
    const switcher = createTabSwitcher(tabId => selected.push(tabId))
    const disconnect = switcher.connect()
    switcher.keydown(key('Control', { ctrl: true }))
    switcher.press({ order: ORDER, direction: 1, hold: ['control'] })
    disconnect()
    expect(switcher.getSnapshot().status).toBe('closed')
    expect(switcher.press({ order: ORDER, direction: 1, hold: ['control'] })).toBe(false)
    expect(selected).toEqual([])
  })
})

describe('recent order over the tabs machine', () => {
  const thread = (sessionId: string): HostTarget => ({ kind: 'thread', sessionId })

  it('follows what was shown last, survives closing a tab and puts a reopened tab back on top', () => {
    const actor = createActor(tabsMachine, { input: { ports: { navigate: () => true, save: () => undefined }, persisted: null } }).start()
    actor.send({ type: 'preferences.changed', preferences: { ...DEFAULT_TAB_PREFERENCES, openMode: 'new' } })
    const host = (target: HostTarget): void => actor.send({ type: 'host.navigated', target, projectId: null })
    const order = (): readonly string[] => {
      const context = actor.getSnapshot().context
      const set = context.sets[context.scopeKey]
      return recentTabOrder(set?.tabs ?? [], set?.activeTabId ?? null)
    }
    host(thread('a'))
    host(thread('b'))
    host(thread('c'))
    host(thread('a'))
    expect(order()).toEqual(['thread:a', 'thread:c', 'thread:b'])

    // A committed switch is the strip's own tab.select, so the switched-to tab leads the next time.
    const selecting = createTabSwitcher(tabId => actor.send({ type: 'tab.select', tabId }))
    selecting.connect()
    selecting.keydown(key('Control', { ctrl: true }))
    selecting.press({ order: order(), direction: 1, hold: ['control'] })
    selecting.keyup(key('Control'))
    expect(order()).toEqual(['thread:c', 'thread:a', 'thread:b'])
    expect(selecting.getSnapshot().status).toBe('closed')

    actor.send({ type: 'tab.close', tabId: 'thread:a' })
    expect(order()).not.toContain('thread:a')
    expect(order()).toEqual(['thread:c', 'thread:b'])

    actor.send({ type: 'tab.reopenClosed' })
    expect(order()).toEqual(['thread:a', 'thread:c', 'thread:b'])
  })
})
