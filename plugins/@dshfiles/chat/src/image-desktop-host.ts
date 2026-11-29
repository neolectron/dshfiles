import { createHash } from 'node:crypto'
import { basename, extname, isAbsolute } from 'node:path'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-api-session-controller'
import type {} from '@deepseek-ai/dsh-fs'
import { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-session-query'
import type {} from '@deepseek-ai/dsh-user-approval'
import type {} from '@dshfiles/session-source-port'
import { PluginApiError } from '@dshfiles/dshx/api'
import { IMAGE_DESKTOP_TOOL, imageDesktopApi, type ImageDesktopTarget } from './image-desktop-api.ts'

const refusal = 'The original is not a verified image in this Host’s workspace. Preview the image here or open the original on its owning desktop.'
const changed = 'The original or its default app changed. Reopen Image actions and confirm the current file.'

/** Native program discovery and launch stay in SessionController; Chat proves the file and its owner. */
const resolveOriginal = async (ctx: Context, input: ImageDesktopTarget, signal: AbortSignal) => {
  const id = SessionId(input.sessionId)
  const sources = ctx.get('sessionSources')
  const hasRemoteOwner = () => sources?.ownerOf(id) !== undefined
  if (hasRemoteOwner()) return { status: 'remote' } as const
  // A mirrored Session has a browser binding, not a Session in this Host’s own registry or persistence.
  const query = ctx.get('sessionQuery')
  if (query === undefined) return { status: 'no-original' } as const
  const cut = await query.observeSession(id, { signal, projectionMode: 'none' }).catch((error: unknown) => {
    signal.throwIfAborted()
    if (error instanceof Error && 'code' in error && error.code === 'SESSION_QUERY_SESSION_NOT_FOUND') return undefined
    throw error
  })
  if (cut === undefined) return { status: 'no-original' } as const
  try {
    return await inspectCut(ctx, input, cut, hasRemoteOwner, signal)
  } finally {
    cut[Symbol.dispose]()
  }
}

async function inspectCut(
  ctx: Context,
  input: ImageDesktopTarget,
  owned: Awaited<ReturnType<Context['sessionQuery']['observeSession']>>,
  hasRemoteOwner: () => boolean,
  signal: AbortSignal,
) {
  if (hasRemoteOwner()) return { status: 'remote' } as const
  const header = owned.header
  if (header.cwd === undefined || header.id !== input.sessionId) return { status: 'no-original' } as const
  const controller = ctx.get('sessionController')
  const fs = ctx.get('fs')
  if (controller === undefined || fs === undefined) return { status: 'no-desktop' } as const
  const desktop = controller.workspaceDesktop()
  if (!desktop.available) return { status: 'no-desktop' } as const

  const seq = input.locator.resultSeq
  // An inherited result belongs to the parent’s workspace, not the fork’s.
  const events = owned.events
  const result = events[seq]
  if (
    seq < owned.inheritedEventCount ||
    result?.type !== 'tool/result' ||
    result.data.message.isError === true ||
    !result.data.message.content.some(block => block.type === 'image')
  )
    return { status: 'no-original' } as const
  const { meta, turn, step, message } = result.data
  if (
    typeof meta !== 'object' ||
    meta === null ||
    !('path' in meta) ||
    typeof meta.path !== 'string' ||
    !('originalVersion' in meta) ||
    typeof meta.originalVersion !== 'string'
  )
    return { status: 'no-original' } as const
  // Verify the result’s paired tool call, rather than trusting a path in an arbitrary tool's presentation metadata.
  let isImageRead = false
  for (let index = seq - 1; index >= owned.inheritedEventCount; index -= 1) {
    const event = events[index]
    if (event?.type === 'turn/start' || event?.type === 'step/start') break
    if (event?.type !== 'tool/call' || event.data.callId !== message.toolCallId) continue
    isImageRead = event.data.name === 'read_image' && event.data.turn === turn && event.data.step === step
    break
  }
  if (!isImageRead) return { status: 'no-original' } as const
  const path = meta.path
  if (!isAbsolute(path) || /[\u0000-\u001f\u007f]/u.test(path)) return { status: 'no-original' } as const

  const options = { signal }
  // Only identical, verified Host mappings are eligible. Never translate a remote path by spelling.
  const root = await fs.resolve(header.cwd, options)
  const target = await fs.resolve(path, options)
  const absolutePath = fs.processPath(target)
  if (!fs.contains(root, target) || !isAbsolute(absolutePath) || !imageExtension(absolutePath)) return { status: 'no-original' } as const
  const mapped = fs.processPathFromHostPath(absolutePath)
  if (mapped === undefined || (await fs.resolve(mapped, options)).targetKey !== target.targetKey) return { status: 'no-original' } as const
  const info = await fs.stat(target, signal)
  if (
    info?.type !== 'file' ||
    info.version !== meta.originalVersion ||
    (await fs.lstat(path, undefined, signal))?.type !== 'file' ||
    !(await hasImageSignature(fs, target, absolutePath, signal))
  ) {
    return { status: 'no-original' } as const
  }
  let application: Awaited<ReturnType<Context['sessionController']['workspacePathApplications']>>[number] | undefined
  try {
    application = (await controller.workspacePathApplications({ path: absolutePath }, signal)).find(app => app.default)
  } catch (error) {
    // An unavailable association lookup does not disable reveal. A cancellation still wins.
    signal.throwIfAborted()
    if (!(error instanceof Error)) throw error
  }
  const after = await fs.stat(target, signal)
  signal.throwIfAborted()
  if (hasRemoteOwner()) return { status: 'remote' } as const
  if (after?.type !== 'file' || after.version !== info.version) return { status: 'no-original' } as const
  const stamp = createHash('sha256')
    .update(JSON.stringify([header.id, header.createdAt, seq, root.targetKey, target.targetKey, absolutePath, info.version, application?.id]))
    .digest('hex')
  return { status: 'available', absolutePath, application, stamp, controller } as const
}

const imageExtension = (path: string) => ['.png', '.jpg', '.jpeg', '.gif', '.webp'].includes(extname(path).toLowerCase())

/** Avoid handing an executable or unknown file type to the OS based only on an image-like filename. */
async function hasImageSignature(
  fs: Context['fs'],
  target: Awaited<ReturnType<Context['fs']['resolve']>>,
  path: string,
  signal: AbortSignal,
): Promise<boolean> {
  const bytes = Buffer.from(await fs.readByteRange(target, { offset: 0, length: 12 }, signal))
  switch (extname(path).toLowerCase()) {
    case '.png':
      return bytes.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
    case '.jpg':
    case '.jpeg':
      return bytes.subarray(0, 3).toString('hex') === 'ffd8ff'
    case '.gif':
      return ['GIF87a', 'GIF89a'].includes(bytes.subarray(0, 6).toString('latin1'))
    case '.webp':
      return bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP'
    default:
      return false
  }
}

export const imageDesktopHost = imageDesktopApi.host({
  inspect: async ({ ctx, input, signal, caller, peer }) => {
    if ((caller.kind === 'client' && peer?.principal.kind !== 'owner') || (caller.kind === 'agent' && caller.sessionId !== input.sessionId)) {
      return { status: 'no-original' }
    }
    const original = await resolveOriginal(ctx, input, signal)
    return original.status === 'available' ? { status: original.status, stamp: original.stamp, application: original.application?.name ?? null } : original
  },
  act: async ({ ctx, input, signal, caller, peer }) => {
    if (
      caller.kind === 'plugin' ||
      (caller.kind === 'client' && peer?.principal.kind !== 'owner') ||
      (caller.kind === 'agent' && caller.sessionId !== input.sessionId)
    )
      throw new PluginApiError(refusal, { code: 'image-original-unavailable' })
    const inspect = async () => {
      const original = await resolveOriginal(ctx, input, signal)
      if (original.status !== 'available') throw new PluginApiError(refusal, { code: 'image-original-unavailable' })
      if (original.stamp !== input.stamp) throw new PluginApiError(changed, { code: 'image-original-changed' })
      return original
    }
    let original = await inspect()
    if (caller.kind === 'agent') {
      const agent = ctx.get('agents')?.get(SessionId(input.sessionId))
      const approval = ctx.get('approval')
      if (
        agent === undefined ||
        approval === undefined ||
        (await approval.request({
          agent,
          toolName: IMAGE_DESKTOP_TOOL,
          signal,
          reason:
            input.action === 'reveal'
              ? `Reveal ${basename(original.absolutePath)} in its containing folder?`
              : `Open ${basename(original.absolutePath)} in ${original.application?.name ?? 'the default image app'}?`,
        })) !== 'allowed-once'
      )
        throw new PluginApiError('Desktop action was not approved. Use Image actions in Chat to try it yourself.', { code: 'desktop-action-not-approved' })
      original = await inspect()
    }
    signal.throwIfAborted()
    await original.controller.openWorkspacePath(
      input.action === 'reveal'
        ? { path: original.absolutePath, action: 'reveal' }
        : { path: original.absolutePath, ...(original.application === undefined ? {} : { application: original.application.id }) },
      signal,
    )
    return { action: input.action }
  },
})
