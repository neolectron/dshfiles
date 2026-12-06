/** Presentation-only bridge. The native session store and TabDomain own every record and resource lifetime. */
export interface SidebarResourcePanel {
  readonly id: string
  readonly sessionId: string
  readonly tabId: string
  readonly kind: string
  readonly title: string
  readonly address: string
  /** Native TabDomain navigation revision; repeated opens reveal the existing Dockview occurrence. */
  readonly navigationRevision: number
}

export interface SidebarResourceTarget {
  readonly id: string
  readonly element: HTMLElement
  readonly visible: boolean
}

/**
 * Which Sessions the native owner projects. `on-screen`: only the Session on screen, so a placed page follows the
 * thread on screen. `all`: every loaded Session keeps projecting the records it showed while it was on screen, so a
 * placed page stays on its own thread. The Workbench's `threadPanels` setting chooses; the default is `on-screen`.
 */
export type SidebarResourceProjection = 'on-screen' | 'all'

/** What one Session projects, and the rows it remembers as shown for the next reconcile. */
export interface SidebarProjectedRows<Row> {
  readonly rows: readonly Row[]
  readonly shown: ReadonlySet<string>
}

/** The current projection choice; the token tells a stale disposer from the newest one. */
interface ProjectionChoiceState {
  readonly value: SidebarResourceProjection
  readonly token: symbol
}

export interface SidebarResourceProjectionChoice {
  readonly getSnapshot: () => SidebarResourceProjection
  readonly subscribe: (listener: () => void) => () => void
  /** The presenting owner's choice; the disposer restores `on-screen` unless a newer choice replaced this one. */
  readonly set: (projection: SidebarResourceProjection) => () => void
}

export interface SidebarResourcePanels {
  readonly list: () => readonly SidebarResourcePanel[]
  readonly subscribe: (listener: () => void) => () => void
  /** Attach a presentation target, never a resource or session. Moving a panel only detaches this target. */
  readonly attach: (id: string, element: HTMLElement) => () => void
  /** Forward the embedder's actual panel visibility; retained hidden bodies must not steal focus or resize terminals. */
  readonly setVisible: (id: string, element: HTMLElement, visible: boolean) => void
  /** Explicit content close, including the original provider's synchronous cleanup admission. May throw. */
  readonly close: (id: string) => void
  /** Explicit picker intent. The native owner reports the exact ID before publishing its record; never reveals another pane. */
  readonly openPage?: (kind: string, beforePublish: (id: string) => void) => boolean
  /** Owner-only lifetime of the adopted Session page opener; absent on an older already-loaded bridge. */
  readonly registerPageOpener?: (open: (kind: string, beforePublish: (id: string) => void) => boolean) => () => void
  readonly targets: {
    readonly getSnapshot: () => readonly SidebarResourceTarget[]
    readonly subscribe: (listener: () => void) => () => void
  }
  /** Which Sessions project; absent on an older already-loaded bridge, which reads as `on-screen`. */
  readonly projection?: SidebarResourceProjectionChoice
  /** Owner-only projection of committed records; the disposer cannot remove a newer session projection. */
  readonly publish: (sessionId: string, panels: readonly SidebarResourcePanel[], close: (tabId: string) => void) => () => void
}

const RESOURCE_ID_PREFIX = 'dshfiles-resource/'

export class SidebarResourcePanelModel {
  static id(sessionId: string, tabId: string): string {
    return `${RESOURCE_ID_PREFIX}${encodeURIComponent(sessionId)}/${encodeURIComponent(tabId)}`
  }

  /** The thread a resource panel id belongs to; undefined for any other panel id. A saved layout keeps only the id. */
  static sessionIdOf(id: string): string | undefined {
    if (!id.startsWith(RESOURCE_ID_PREFIX)) return undefined
    const [session, tab, ...rest] = id.slice(RESOURCE_ID_PREFIX.length).split('/')
    if (session === undefined || session === '' || tab === undefined || tab === '' || rest.length > 0) return undefined
    try {
      return decodeURIComponent(session)
    } catch {
      return undefined
    }
  }

  /**
   * Whether a record is the single page of its kind (`openTab(kind)` without `multiple`), as opposed to an addressed
   * resource or one of several pages. Only such a page means the same thing in every thread, so only it may follow
   * the on-screen thread.
   */
  static isPage(panel: Pick<SidebarResourcePanel, 'kind' | 'address'>): boolean {
    return panel.address === `sidebar://${panel.kind}`
  }

  /**
   * The rows one Session projects. On screen it projects every row and remembers them as shown. Off screen it projects
   * nothing under `on-screen` (and forgets what it showed, so a later switch to `all` brings back no replaced page),
   * and under `all` only the rows it showed while on screen, so a row opened in the background never pops up.
   */
  static projectedRows<Row extends { readonly id: string }>(
    rows: readonly Row[],
    input: { readonly onScreen: boolean; readonly projection: SidebarResourceProjection; readonly shown: ReadonlySet<string> },
  ): SidebarProjectedRows<Row> {
    if (input.onScreen) return { rows, shown: new Set(rows.map(row => row.id)) }
    if (input.projection !== 'all') return { rows: [], shown: new Set() }
    const kept = rows.filter(row => input.shown.has(row.id))
    return { rows: kept, shown: new Set(kept.map(row => row.id)) }
  }

  static createProjection(): SidebarResourceProjectionChoice {
    const listeners = new Set<() => void>()
    let current: ProjectionChoiceState = { value: 'on-screen', token: Symbol('default') }
    const change = (next: ProjectionChoiceState): void => {
      const changed = next.value !== current.value
      current = next
      if (changed) for (const listener of listeners) listener()
    }
    return {
      getSnapshot: () => current.value,
      subscribe: listener => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
      set: value => {
        const token = Symbol(value)
        change({ value, token })
        return () => {
          if (current.token === token) change({ value: 'on-screen', token: Symbol('default') })
        }
      },
    }
  }

  static create(): SidebarResourcePanels {
    const sessions = new Map<string, { readonly panels: readonly SidebarResourcePanel[]; readonly close: (tabId: string) => void }>()
    const listeners = new Set<() => void>()
    const targetListeners = new Set<() => void>()
    const attached = new Map<string, { readonly target: SidebarResourceTarget; readonly token: symbol }>()
    let panels: readonly SidebarResourcePanel[] = []
    let targets: readonly SidebarResourceTarget[] = []
    let pageOpener: SidebarResourcePanels['openPage'] | undefined
    const publishTargets = (): void => {
      targets = [...attached.values()].map(value => value.target)
      for (const listener of targetListeners) listener()
    }
    const notify = (): void => {
      panels = [...sessions.values()].flatMap(session => session.panels)
      for (const listener of listeners) listener()
    }
    return {
      list: () => panels,
      subscribe: listener => {
        listeners.add(listener)
        return () => {
          listeners.delete(listener)
        }
      },
      attach: (id, element) => {
        const token = Symbol(id)
        attached.set(id, { target: { id, element, visible: true }, token })
        publishTargets()
        return () => {
          if (attached.get(id)?.token !== token) return
          attached.delete(id)
          publishTargets()
        }
      },
      setVisible: (id, element, visible) => {
        const current = attached.get(id)
        if (current === undefined || current.target.element !== element || current.target.visible === visible) return
        attached.set(id, { ...current, target: { ...current.target, visible } })
        publishTargets()
      },
      close: id => {
        const panel = panels.find(panel => panel.id === id)
        if (panel !== undefined) sessions.get(panel.sessionId)?.close(panel.tabId)
      },
      projection: SidebarResourcePanelModel.createProjection(),
      openPage: (kind, beforePublish) => pageOpener?.(kind, beforePublish) ?? false,
      registerPageOpener: open => {
        pageOpener = open
        return () => {
          if (pageOpener === open) pageOpener = undefined
        }
      },
      targets: {
        getSnapshot: () => targets,
        subscribe: listener => {
          targetListeners.add(listener)
          return () => {
            targetListeners.delete(listener)
          }
        },
      },
      publish: (sessionId, next, close) => {
        const projection = { panels: next, close }
        sessions.set(sessionId, projection)
        notify()
        return () => {
          if (sessions.get(sessionId) !== projection) return
          sessions.delete(sessionId)
          notify()
        }
      },
    }
  }
}

declare global {
  var dshfilesSidebarResourcePanelsV1: SidebarResourcePanels | undefined
}

/** Inlined dshx modules share this one versioned registry across browser bundles. */
export const sidebarResourcePanels = (): SidebarResourcePanels => {
  const bridge = (globalThis.dshfilesSidebarResourcePanelsV1 ??= SidebarResourcePanelModel.create())
  // A bridge an older bundle created before a hot reload has no projection choice yet: add the one both halves share.
  if (bridge.projection === undefined) Object.assign(bridge, { projection: SidebarResourcePanelModel.createProjection() })
  return bridge
}
