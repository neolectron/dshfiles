import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AttachmentId } from '@deepseek-ai/dsh-attachment'
import LocalFileSystem from '@deepseek-ai/dsh-fs-local'
import { createTestHost } from '@dshfiles/dshx/testing'
import { expect, it, vi } from 'vitest'
import { applyReadImageTool } from './native/read-image.ts'

it('records the opaque version only for a stable read; a race still preserves the preview', async () => {
  const cwd = await mkdtemp(join(tmpdir(), 'dsh-read-image-version-'))
  const host = await createTestHost()
  try {
    const file = join(cwd, 'image.png')
    const image = Buffer.from('89504e470d0a1a0a', 'hex')
    await writeFile(file, image)
    await host.ctx.plugin(LocalFileSystem, { cwd })
    const fs = host.ctx.fs
    const target = await fs.resolve(file)
    const expectedVersion = (await fs.stat(target))?.version
    expect(expectedVersion).toBeDefined()
    host.ctx.provide('workingDirectory', { ensure: async () => cwd } as never)
    host.ctx.provide('llm', { resolveModelInfo: async () => ({ inputModalities: ['image'] }) } as never)
    host.ctx.provide('attachments', {
      imageLimits: { mediaTypes: ['image/png'], maxImageBytes: 1024, maxMessageImageBytes: 1024 },
      saveImage: async () => ({ attachmentId: AttachmentId('test-image'), mediaType: 'image/png', bytes: image.length, width: 1, height: 1 }),
    } as never)
    await host.mount({ inject: ['fs', 'tools', 'workingDirectory'], setup: applyReadImageTool })
    // The native execution pipeline supplies a Session route; no provider request is made.
    const run = () =>
      host.runTool({
        name: 'read_image',
        arguments: { file_path: file },
        agent: {
          id: 'image-version-fixture',
          session: { requestHeader: () => ({ config: { provider: 'test', model: 'fixture' } }) },
        } as never,
      })
    const stable = await run()
    expect(stable, JSON.stringify(stable)).toMatchObject({ isError: false, meta: { path: fs.processPath(target), originalVersion: expectedVersion } })

    const readBytes = fs.readBytes.bind(fs)
    vi.spyOn(fs, 'readBytes').mockImplementationOnce(async (...args) => {
      const data = await readBytes(...args)
      await writeFile(file, Buffer.concat([image, Buffer.from([1])]))
      return data
    })
    const raced = await run()
    expect(raced).toMatchObject({ isError: false, meta: { path: fs.processPath(target) }, content: [{ type: 'text' }, { type: 'image' }] })
    expect(raced.meta).not.toHaveProperty('originalVersion')
  } finally {
    await host.dispose()
    await rm(cwd, { recursive: true, force: true })
  }
})
