// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ReferenceInsert } from '../../contract/draft-editor.ts'
import { DraftEditorRuntime } from './runtime.js'
import { $selectDetectSpan } from './span-map.js'

vi.mock('./ReferenceChip.js', () => ({ ReferenceChip: () => null }))

const disposers: (() => void)[] = []
afterEach(() => {
  for (const dispose of disposers.splice(0)) dispose()
  document.body.replaceChildren()
  document.getSelection()?.removeAllRanges()
})

const file: ReferenceInsert = { source: 'reference', ref: '@a.ts', label: 'a.ts', appearance: 'file', clipboardText: '@a.ts' }

/** A mounted, unfocused composer holding `hello world` with its caret after `hello`. */
const composer = (): DraftEditorRuntime => {
  const runtime: DraftEditorRuntime = new DraftEditorRuntime({
    onUpdate: () => { runtime.refreshProjection() },
    openReference: () => false,
    quoteLabels: () => ({ remove: '' }),
    lexicon: () => new Map(),
    resolveLexicon: () => undefined,
  })
  const root = document.createElement('div')
  root.contentEditable = 'true'
  document.body.append(root)
  runtime.editor.setRootElement(root)
  disposers.push(runtime.register())
  runtime.setDraft('hello world')
  runtime.editor.update(() => { $selectDetectSpan({ start: 5, end: 5 }) }, { discrete: true })
  return runtime
}

/**
 * Run `insert` inside a DOM event whose selection sits in another panel. Lexical rebuilds an editor
 * selection from the DOM for drop events, finds it outside the composer, and drops the caret.
 */
const fromOtherPanel = (insert: () => void): void => {
  const panel = document.createElement('div')
  panel.textContent = 'file tree'
  document.body.append(panel)
  const range = document.createRange()
  range.setStart(panel.firstChild as Text, 2)
  range.collapse(true)
  document.getSelection()?.removeAllRanges()
  document.getSelection()?.addRange(range)
  panel.addEventListener('drop', insert, { once: true })
  panel.dispatchEvent(new Event('drop', { bubbles: true }))
}

describe('insertion while the composer is unfocused', () => {
  it('lands a file reference at the last caret, not at the document end', () => {
    const runtime = composer()
    fromOtherPanel(() => { runtime.insertFileReferences([file]) })
    expect(runtime.projection.detectText).toBe('hello \uFFFC  world')
  })

  it('continues after the previous insertion', () => {
    const runtime = composer()
    fromOtherPanel(() => { runtime.insertFileReferences([file]) })
    fromOtherPanel(() => { runtime.insertQuote('quoted', { remove: '' }) })
    expect(runtime.projection.detectText).toBe('hello \uFFFC \uFFFC  world')
    expect(runtime.caretSpan()).toEqual({ start: 10, end: 10 })
  })

  it('follows a replaced draft instead of reviving a stale caret', () => {
    const runtime = composer()
    runtime.setDraft('next draft')
    fromOtherPanel(() => { runtime.insertFileReferences([file]) })
    expect(runtime.projection.detectText).toBe('next draft \uFFFC ')
  })
})
