import { describe, expect, it } from 'vitest'
import { workbenchSettings } from './settings.js'

describe('unified pane settings', () => {
  it('decodes legacy preferences without exposing selectable native surfaces', () => {
    expect(workbenchSettings.schema({ mainSurface: 'native', rightPanel: 'native', headerToggle: false })).toMatchObject({ bottomPanel: 'hidden' })
    const fields = workbenchSettings.schema.dict ?? {}
    expect(fields.mainSurface?.meta.hidden).toBe(true)
    expect(fields.rightPanel?.meta.hidden).toBe(true)
    expect(fields.headerToggle?.meta.hidden).toBe(true)
  })

  it('keeps bottom and developer panel controls visible', () => {
    const fields = workbenchSettings.schema.dict ?? {}
    expect(fields.bottomPanel?.meta.hidden).not.toBe(true)
    expect(fields.demoPanels?.meta.hidden).not.toBe(true)
  })

  it('keeps thread panels following the thread on screen unless the user chooses to keep them on their own thread', () => {
    expect(workbenchSettings.schema({})).toMatchObject({ threadPanels: 'follow' })
    expect(workbenchSettings.schema({ threadPanels: 'keep' })).toMatchObject({ threadPanels: 'keep' })
    // A saved value outside the two choices (read untyped, as a stored profile is) is refused.
    expect(() => workbenchSettings.schema(JSON.parse('{"threadPanels":"all"}'))).toThrow()
    expect(workbenchSettings.schema.dict?.threadPanels?.meta.hidden).not.toBe(true)
  })
})
