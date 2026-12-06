import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { MainTabsTranslate } from './locales.js'
import type { TabView } from './tab-strip.js'
import { TabSwitcherOverlay } from './tab-switcher-overlay.js'
import { createTabSwitcher } from './tab-switcher.js'

const t = ((key: string, params?: Record<string, string>) =>
  key === 'switcherPosition' && params !== undefined ? `${params.title}, ${params.index} of ${params.count}` : key) as unknown as MainTabsTranslate

const view = (id: string, title: string): TabView => ({ id, kind: 'thread', sessionId: id, title, active: false, pinned: false, preview: false, available: true, status: null })
const TABS = [view('a', 'Alpha'), view('b', 'Beta'), view('c', 'Gamma')]

// jsdom has no layout, so it ships no scrollIntoView; the overlay keeps the highlighted row in view with it.
beforeAll(() => {
  Element.prototype.scrollIntoView = () => undefined
})
afterEach(cleanup)

describe('TabSwitcherOverlay', () => {
  it('lists tabs in recent order, follows the held chord, and switches on the modifier release', () => {
    const selected: string[] = []
    const switcher = createTabSwitcher(tabId => selected.push(tabId))
    render(<TabSwitcherOverlay switcher={switcher} tabs={TABS} t={t} mac={false} />)
    expect(screen.queryByRole('listbox')).toBeNull()

    fireEvent.keyDown(window, { key: 'Control', ctrlKey: true })
    act(() => void switcher.press({ order: ['c', 'a', 'b'], direction: 1, hold: ['control'] }))
    const options = screen.getAllByRole('option')
    expect(options.map(option => option.textContent)).toEqual(['Gamma', 'Alpha', 'Beta'])
    expect(screen.getByRole('option', { selected: true }).textContent).toBe('Alpha')
    expect(screen.getByRole('status').textContent).toBe('Alpha, 2 of 3')
    expect(screen.getByText('Ctrl')).toBeTruthy()

    const arrow = new KeyboardEvent('keydown', { key: 'ArrowDown', ctrlKey: true, cancelable: true, bubbles: true })
    act(() => void window.dispatchEvent(arrow))
    expect(arrow.defaultPrevented).toBe(true)
    expect(screen.getByRole('option', { selected: true }).textContent).toBe('Beta')

    act(() => void fireEvent.keyUp(window, { key: 'Control', ctrlKey: false }))
    expect(selected).toEqual(['b'])
    expect(screen.queryByRole('listbox')).toBeNull()
  })

  it('switches to a clicked row and leaves keys alone while closed', () => {
    const selected: string[] = []
    const switcher = createTabSwitcher(tabId => selected.push(tabId))
    render(<TabSwitcherOverlay switcher={switcher} tabs={TABS} t={t} mac />)
    const enter = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true })
    window.dispatchEvent(enter)
    expect(enter.defaultPrevented).toBe(false)

    act(() => void switcher.press({ order: ['a', 'b', 'c'], direction: 1, hold: [] }))
    expect(screen.getByText('Enter')).toBeTruthy()
    fireEvent.click(screen.getByRole('option', { name: 'Gamma' }))
    expect(selected).toEqual(['c'])
  })
})
