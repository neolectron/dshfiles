import { createRequire } from 'node:module'
import { mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { SessionId, SessionLogOffset, SessionSeq } from '@deepseek-ai/dsh-session'
import { createToolResultMessage, ToolCallId } from '@deepseek-ai/dsh-llm'
import { createTestHost } from '@dshfiles/dshx/testing'
import { expect, it, vi } from 'vitest'
import { imageDesktopHost } from '../src/image-desktop-host.ts'

const packageId = '@dshfiles/chat'
const apiId = 'chat-image-desktop'
const sessionId = SessionId('session-image-actions-test')
const resultSeq = SessionSeq(2)
const input = { sessionId, locator: { kind: 'read-image', resultSeq } }
const png = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01, 0x02])

it('routes registered tools and browser API through the same verified original and native approval', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'gallery-chat-test-'))
  const host = await createTestHost()
  try {
    const path = join(root, 'original.png')
    await writeFile(path, png)
    const require = createRequire(import.meta.url)
    const stock = createRequire(require.resolve('@deepseek-ai/dsh/package.json'))
    const { default: LocalFileSystem } = await import(pathToFileURL(stock.resolve('@deepseek-ai/dsh-fs-local')).href)
    await host.ctx.plugin(LocalFileSystem, { cwd: root })
    const header = { id: sessionId, cwd: root, createdAt: 1, version: 4, isSeeded: false }
    const agent = { id: sessionId, session: { header } }
    let badOwner = false
    let inherited = false
    let matchingCall = true
    let unknownOwner = false
    const versionAt = async (path: string) => (await host.ctx.fs.stat(await host.ctx.fs.resolve(path)))?.version
    const firstVersion = await versionAt(path)
    expect(firstVersion).toBeDefined()
    let originalVersion: string | undefined = firstVersion
    let recordedPath = path
    const callId = ToolCallId('read-original')
    const targetEvent = {
      type: 'tool/result',
      seq: resultSeq,
      time: 3,
      surfaceOp: 'append',
      data: {
        turn: 1,
        step: 1,
        meta: { path },
        message: createToolResultMessage({ callId, isError: false, content: [{ type: 'text', text: 'Image read' }] }),
      },
    }
    // Scene-specific stand-ins for the query registry, OS entry point, and human answerer; calls run through actual dshx dispatch.
    const events = () => [
      { type: 'step/start', seq: SessionSeq(0), time: 1, data: { turn: 1, step: 1 } },
      {
        type: 'tool/call',
        seq: SessionSeq(1),
        time: 2,
        data: { turn: 1, step: 1, name: matchingCall ? 'read_image' : 'other', callId, arguments: '{"file_path":"old-relative-name.png"}' },
      },
      {
        ...targetEvent,
        data: { ...targetEvent.data, meta: { path: recordedPath, originalVersion }, message: { ...targetEvent.data.message, content: [{ type: 'image' }] } },
      },
    ]
    const observeSession = vi.fn(async () => {
      if (unknownOwner) throw Object.assign(new Error('No local Session'), { code: 'SESSION_QUERY_SESSION_NOT_FOUND' })
      return { header, events: events(), inheritedEventCount: SessionLogOffset(inherited ? 3 : 0), [Symbol.dispose]: () => {} }
    })
    host.ctx.provide('sessionQuery', { observeSession } as never)
    host.ctx.provide('sessionSources', { ownerOf: () => (badOwner ? {} : undefined) } as never)
    host.ctx.provide('agents', { get: () => agent } as never)
    const approval = vi.fn(async () => 'allowed-once')
    host.ctx.provide('approval', { request: approval } as never)
    const launch = vi.fn(async () => ({ opened: true }))
    host.ctx.provide('sessionController', {
      workspaceDesktop: () => ({ available: true, fileManager: 'directory' }),
      workspacePathApplications: async () => [{ id: 'fixture-viewer', name: 'Fixture viewer', default: true }],
      openWorkspacePath: launch,
    } as never)
    await host.mount({ apis: [imageDesktopHost], setup() {} }, { packageId })

    const inspect = () => host.runTool({ name: 'chat_image_desktop_inspect', arguments: input, agent: agent as never })
    const inspected = await inspect()
    expect(inspected, JSON.stringify(inspected)).toMatchObject({ isError: false, value: { status: 'available', application: 'Fixture viewer' } })
    const stamp = (inspected.value as { stamp: string }).stamp
    const run = (action: 'open' | 'reveal', extras = {}) =>
      host.runTool({
        name: 'chat_image_desktop_action',
        agent: agent as never,
        arguments: { ...input, action, stamp, ...extras },
      })
    expect(launch).not.toHaveBeenCalled()
    expect(await run('open')).toMatchObject({ isError: false, value: { action: 'open' } })
    expect(approval).toHaveBeenCalledOnce()
    expect(launch).toHaveBeenLastCalledWith({ path, application: 'fixture-viewer' }, expect.any(AbortSignal))
    const reveal = await host.connection.requestApi({ packageId, apiId, method: 'act', version: 1, input: { ...input, action: 'reveal', stamp } })
    expect(await reveal.json()).toMatchObject({ type: 'server-response' })
    expect(launch).toHaveBeenLastCalledWith({ path, action: 'reveal' }, expect.any(AbortSignal))
    expect(approval).toHaveBeenCalledOnce()

    const launchCount = launch.mock.calls.length
    expect(await run('open', { stamp: 'forged' })).toMatchObject({ isError: true })
    expect(await run('open', { application: 'unregistered.desktop' })).toMatchObject({ isError: true })
    badOwner = true
    observeSession.mockClear()
    expect(await inspect()).toMatchObject({ isError: false, value: { status: 'remote' } })
    expect(observeSession).not.toHaveBeenCalled()
    expect(await run('open')).toMatchObject({ isError: true })
    badOwner = false
    unknownOwner = true
    expect(await inspect()).toMatchObject({ isError: false, value: { status: 'no-original' } })
    expect(await run('open')).toMatchObject({ isError: true })
    unknownOwner = false
    inherited = true
    expect(await inspect()).toMatchObject({ isError: false, value: { status: 'no-original' } })
    inherited = false
    matchingCall = false
    expect(await inspect()).toMatchObject({ isError: false, value: { status: 'no-original' } })
    matchingCall = true
    originalVersion = undefined
    expect(await inspect()).toMatchObject({ isError: false, value: { status: 'no-original' } })
    originalVersion = firstVersion
    const link = join(root, 'link.png')
    await symlink(path, link)
    recordedPath = link
    expect(await inspect()).toMatchObject({ isError: false, value: { status: 'no-original' } })
    recordedPath = path
    approval.mockResolvedValueOnce('rejected')
    expect(await run('reveal')).toMatchObject({ isError: true, error: { message: expect.stringContaining('not approved') } })
    approval.mockImplementationOnce(async () => {
      badOwner = true
      return 'allowed-once'
    })
    expect(await run('reveal')).toMatchObject({ isError: true })
    badOwner = false
    approval.mockImplementationOnce(async () => {
      await writeFile(path, Uint8Array.from([...png, 3]))
      return 'allowed-once'
    })
    expect(await run('reveal')).toMatchObject({ isError: true })
    // The same historical snapshot is already stale at the next menu open, too.
    expect(await inspect()).toMatchObject({ isError: false, value: { status: 'no-original' } })
    expect(launch).toHaveBeenCalledTimes(launchCount)
  } finally {
    await host.dispose()
    await rm(root, { recursive: true, force: true })
  }
})
