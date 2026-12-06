/**
 * The Ctrl+Tab switcher's order and flow, without DOM or React: which tabs it lists (most recently shown first), which
 * one is highlighted, and when it commits. Hold-to-switch comes from the modifiers of the chord that opened it: while
 * any of them stays down the list stays open, and releasing one activates the highlighted tab.
 */

/** Modifiers whose release ends a hold; Shift only picks the direction, as in a browser. */
export type HoldModifier = 'control' | 'alt' | 'meta'

export interface HeldModifiers {
  readonly control: boolean
  readonly alt: boolean
  readonly meta: boolean
}

export interface RecentTab {
  readonly id: string
  /** The tabs machine's activation clock: higher means shown more recently. */
  readonly usedAt: number
}

export type TabSwitcherState =
  | { readonly status: 'closed' }
  | {
      readonly status: 'open'
      /** Captured when the switcher opens and kept while it is open, so the list never reshuffles under the user. */
      readonly order: readonly string[]
      readonly index: number
      /** Empty when the chord has no modifier to hold: the list then stays until Enter, a click or Escape. */
      readonly hold: readonly HoldModifier[]
    }

export type SwitcherKey = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'altKey' | 'metaKey'>

const CLOSED: TabSwitcherState = { status: 'closed' }
const NONE_HELD: HeldModifiers = { control: false, alt: false, meta: false }

/** Open tabs, most recently shown first; the active tab always leads, ties keep strip order. */
export const recentTabOrder = (tabs: readonly RecentTab[], activeTabId: string | null): readonly string[] =>
  tabs
    .map((tab, position) => ({ tab, position }))
    .toSorted((left, right) => {
      if (left.tab.id === activeTabId) return -1
      if (right.tab.id === activeTabId) return 1
      return right.tab.usedAt - left.tab.usedAt || left.position - right.position
    })
    .map(({ tab }) => tab.id)

export const holdModifiersOf = (binding: { readonly modifiers: readonly string[] } | null | undefined): readonly HoldModifier[] =>
  (binding?.modifiers ?? []).filter((modifier): modifier is HoldModifier => modifier === 'control' || modifier === 'alt' || modifier === 'meta')

export const heldModifiersOf = (event: Pick<KeyboardEvent, 'ctrlKey' | 'altKey' | 'metaKey'>): HeldModifiers => ({
  control: event.ctrlKey,
  alt: event.altKey,
  meta: event.metaKey,
})

/** A hold ends as soon as one of its modifiers is up; a chord without modifiers never ends one. */
export const holdReleased = (hold: readonly HoldModifier[], held: HeldModifiers): boolean => hold.length > 0 && hold.some(modifier => !held[modifier])

const step = (state: Extract<TabSwitcherState, { status: 'open' }>, direction: 1 | -1): TabSwitcherState => ({
  ...state,
  index: (state.index + direction + state.order.length) % state.order.length,
})

export interface TabSwitcherPress {
  /** Current tabs in recent order (see `recentTabOrder`); read only when the switcher opens. */
  readonly order: readonly string[]
  readonly direction: 1 | -1
  readonly hold: readonly HoldModifier[]
}

export interface TabSwitcher {
  readonly getSnapshot: () => TabSwitcherState
  readonly subscribe: (listener: () => void) => () => void
  /**
   * The bound next/previous chord fired: open the list on the neighbour in recent order, or move the highlight. False
   * when no overlay is connected to show the list and read the keys, so the caller keeps its plain behaviour.
   */
  readonly press: (input: TabSwitcherPress) => boolean
  /** The overlay mounted and reads keys; the returned disposer disconnects it and closes the list. */
  readonly connect: () => () => void
  /** Every keydown while the switcher is mounted; true when the switcher consumed it (the caller stops it). */
  readonly keydown: (event: SwitcherKey) => boolean
  readonly keyup: (event: SwitcherKey) => void
  /** Activate one listed tab (a click on its row). */
  readonly pick: (tabId: string) => void
  /** Close without switching (Escape, a lost window focus, a click outside). */
  readonly cancel: () => void
}

/**
 * One switcher per page. `select` receives the committed tab id; the caller decides what selecting means (the strip's
 * own `tab.select`, so attention and sidebar focus follow as for a click).
 */
export const createTabSwitcher = (select: (tabId: string) => void): TabSwitcher => {
  let state: TabSwitcherState = CLOSED
  // The last modifier state any key event reported. A Desktop menu accelerator can reach the page after the user
  // already let go, and a quick tap must then switch at once instead of leaving a list nobody holds open.
  let held: HeldModifiers = NONE_HELD
  let connections = 0
  const listeners = new Set<() => void>()
  const set = (next: TabSwitcherState): void => {
    if (next === state) return
    state = next
    listeners.forEach(listener => listener())
  }
  const commit = (): void => {
    if (state.status !== 'open') return
    const tabId = state.order[state.index]
    set(CLOSED)
    if (tabId !== undefined) select(tabId)
  }
  return {
    getSnapshot: () => state,
    subscribe: listener => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    press: ({ order, direction, hold }) => {
      if (connections === 0) return false
      if (state.status === 'open') {
        set(step(state, direction))
        return true
      }
      if (order.length < 2) return true
      set({ status: 'open', order, index: direction === 1 ? 1 : order.length - 1, hold })
      if (holdReleased(hold, held)) commit()
      return true
    },
    connect: () => {
      connections += 1
      let connected = true
      return () => {
        if (!connected) return
        connected = false
        connections -= 1
        held = NONE_HELD
        set(CLOSED)
      }
    },
    keydown: event => {
      held = heldModifiersOf(event)
      if (state.status !== 'open') return false
      switch (event.key) {
        case 'Escape':
          set(CLOSED)
          return true
        case 'Enter':
          commit()
          return true
        case 'ArrowDown':
          set(step(state, 1))
          return true
        case 'ArrowUp':
          set(step(state, -1))
          return true
        default:
          // The release of the held modifier was lost (focus left mid-hold): the next key ends the hold first.
          if (holdReleased(state.hold, held)) commit()
          return false
      }
    },
    keyup: event => {
      held = heldModifiersOf(event)
      if (state.status === 'open' && holdReleased(state.hold, held)) commit()
    },
    pick: tabId => {
      if (state.status !== 'open') return
      set(CLOSED)
      select(tabId)
    },
    cancel: () => {
      held = NONE_HELD
      set(CLOSED)
    },
  }
}
