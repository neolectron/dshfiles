import { Kbd } from '@dshfiles/plugin-ui/components/ui/kbd'
import { PinIcon } from '@dshfiles/plugin-ui/icons'
import { cn } from '@dshfiles/plugin-ui/lib/utils'
import { TabDestinationGlyph, TabIdleGlyph, TabStatusGlyph } from '@dshfiles/workbench/tab-status'
import { useEffect, useSyncExternalStore, type ReactElement } from 'react'
import { createPortal } from 'react-dom'
import type { MainTabsTranslate } from './locales.js'
import { CompassGlyph } from './start-page.js'
import type { TabView } from './tab-strip.js'
import type { HoldModifier, TabSwitcher } from './tab-switcher.js'

interface TabSwitcherOverlayProps {
  readonly switcher: TabSwitcher
  readonly tabs: readonly TabView[]
  readonly t: MainTabsTranslate
  readonly mac: boolean
}

const MODIFIER_KEYS: Readonly<Record<HoldModifier, { readonly mac: string; readonly other: string }>> = {
  control: { mac: '⌃', other: 'Ctrl' },
  alt: { mac: '⌥', other: 'Alt' },
  meta: { mac: '⌘', other: 'Meta' },
}

const TabGlyph = ({ tab }: { readonly tab: TabView }): ReactElement | null => {
  if (tab.kind === 'start') return <CompassGlyph size={16} className="dshx:flex-none dshx:text-muted-foreground" />
  if (tab.kind === 'panel') return tab.destination === undefined ? null : <TabDestinationGlyph destination={tab.destination} panelId={tab.panelId} active={false} />
  return (
    <span className="dshx:flex dshx:size-4 dshx:flex-none dshx:items-center dshx:justify-center">
      {tab.status === null ? <TabIdleGlyph /> : <TabStatusGlyph status={tab.status} decorative />}
    </span>
  )
}

/**
 * The open switcher: open tabs, most recently shown first, with the highlighted one marked. It never takes focus, so
 * the held chord keeps reaching the shortcut registry; its own keys (arrows, Enter, Escape) are read in the capture
 * phase while it is open and stopped there so the focused field never sees them.
 */
export const TabSwitcherOverlay = ({ switcher, tabs, t, mac }: TabSwitcherOverlayProps): ReactElement | null => {
  const state = useSyncExternalStore(switcher.subscribe, switcher.getSnapshot)

  // Modifier state is tracked even while closed: a quick tap whose release reached the page first must switch at once.
  useEffect(() => {
    const disconnect = switcher.connect()
    const onKeyDown = (event: KeyboardEvent): void => {
      if (!switcher.keydown(event)) return
      event.preventDefault()
      event.stopPropagation()
    }
    const onKeyUp = (event: KeyboardEvent): void => switcher.keyup(event)
    const onBlur = (): void => switcher.cancel()
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('keyup', onKeyUp, true)
    window.addEventListener('blur', onBlur)
    return () => {
      window.removeEventListener('keydown', onKeyDown, true)
      window.removeEventListener('keyup', onKeyUp, true)
      window.removeEventListener('blur', onBlur)
      disconnect()
    }
  }, [switcher])

  if (state.status !== 'open') return null
  const byId = new Map(tabs.map(tab => [tab.id, tab]))
  const listed = state.order.flatMap(id => byId.get(id) ?? [])
  const highlightedId = state.order[state.index]
  const highlighted = highlightedId === undefined ? undefined : byId.get(highlightedId)
  const position = highlighted === undefined ? -1 : listed.indexOf(highlighted)
  const holdKeys = state.hold.map(modifier => MODIFIER_KEYS[modifier][mac ? 'mac' : 'other'])

  return createPortal(
    <div
      className="dshx-root dshx:@container dshx:fixed dshx:inset-0 dshx:z-[1100] dshx:flex dshx:items-start dshx:justify-center dshx:px-3 dshx:pt-[12vh]"
      data-dshfiles-tab-switcher=""
      onPointerDown={event => {
        if (event.target === event.currentTarget) switcher.cancel()
      }}
    >
      <section
        aria-label={t('switcherLabel')}
        className="dshx:flex dshx:max-h-[70vh] dshx:w-[28rem] dshx:max-w-full dshx:flex-col dshx:overflow-hidden dshx:rounded-lg dshx:border dshx:border-border dshx:bg-popover dshx:text-popover-foreground dshx:shadow-lg dshx:motion-safe:animate-in dshx:motion-safe:fade-in-0 dshx:motion-safe:[animation-delay:90ms] dshx:motion-safe:[animation-fill-mode:backwards]"
      >
        <div role="listbox" aria-label={t('switcherLabel')} className="dshx:flex dshx:min-h-0 dshx:flex-col dshx:overflow-y-auto dshx:p-1">
          {listed.map(tab => {
            const selected = tab.id === highlightedId
            return (
              <div
                key={tab.id}
                role="option"
                aria-selected={selected}
                data-tab-id={tab.id}
                ref={node => {
                  if (selected) node?.scrollIntoView({ block: 'nearest' })
                }}
                className={cn(
                  'dshx:flex dshx:min-h-11 dshx:cursor-pointer dshx:items-center dshx:gap-2 dshx:rounded-md dshx:px-2.5 dshx:text-sm',
                  selected ? 'dshx:bg-accent dshx:text-accent-foreground' : 'dshx:hover:bg-accent/50',
                  tab.available ? null : 'dshx:opacity-60',
                )}
                onClick={() => switcher.pick(tab.id)}
              >
                <TabGlyph tab={tab} />
                <span className={cn('dshx:min-w-0 dshx:flex-auto dshx:truncate', tab.preview && 'dshx:italic')}>{tab.title}</span>
                {tab.pinned ? <PinIcon aria-label={t('pinned')} size={12} className="dshx:flex-none dshx:text-muted-foreground" /> : null}
              </div>
            )
          })}
        </div>
        <footer className="dshx:flex dshx:flex-wrap dshx:items-center dshx:gap-x-3 dshx:gap-y-1 dshx:border-t dshx:border-border dshx:px-3 dshx:py-2 dshx:text-xs dshx:text-muted-foreground">
          {holdKeys.length > 0 ? (
            <span className="dshx:inline-flex dshx:items-center dshx:gap-1">
              {t('switcherRelease')}
              {holdKeys.map(key => (
                <Kbd key={key}>{key}</Kbd>
              ))}
              {t('switcherOpen')}
            </span>
          ) : (
            <span className="dshx:inline-flex dshx:items-center dshx:gap-1">
              <Kbd>Enter</Kbd>
              {t('switcherOpen')}
            </span>
          )}
          <span className="dshx:inline-flex dshx:items-center dshx:gap-1">
            <Kbd>Esc</Kbd>
            {t('switcherCancel')}
          </span>
        </footer>
        <span role="status" className="dshx:sr-only">
          {highlighted === undefined ? '' : t('switcherPosition', { title: highlighted.title, index: String(position + 1), count: String(listed.length) })}
        </span>
      </section>
    </div>,
    document.body,
  )
}
