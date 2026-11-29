import { defineApi, method } from '@dshfiles/dshx/api'
import * as Schema from 'effect/Schema'

const locator = Schema.Union([
  Schema.Struct({
    kind: Schema.Literal('read-image'),
    resultSeq: Schema.Number.check(Schema.isInt(), Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER })),
  }),
  Schema.Struct({ kind: Schema.Literal('file-link'), path: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(4096)) }),
])

export type ImageDesktopLocator = typeof locator.Type
const target = Schema.Struct({ sessionId: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(256)), locator })
export type ImageDesktopTarget = typeof target.Type
const availability = Schema.Union([
  Schema.Struct({ status: Schema.Literal('available'), application: Schema.NullOr(Schema.String), stamp: Schema.String }),
  Schema.Struct({ status: Schema.Literals(['remote', 'no-desktop', 'no-original']) }),
])
const action = Schema.Literals(['open', 'reveal'])
export type ImageDesktopAction = typeof action.Type
export const IMAGE_DESKTOP_TOOL = 'chat_image_desktop_action'

export const imageDesktopApi = defineApi({
  id: 'chat-image-desktop',
  owner: '@dshfiles/chat',
  version: 1,
  methods: {
    inspect: method({
      input: target,
      output: availability,
      description:
        'Check desktop actions for a local workspace image link or a successful read_image result sequence in this Session. Returns the OS default image app and the current file stamp when available.',
      tool: { name: 'chat_image_desktop_inspect', readOnly: true },
    }),
    act: method({
      input: Schema.Struct({ ...target.fields, action, stamp: Schema.String.check(Schema.isMaxLength(64)) }),
      output: Schema.Struct({ action }),
      description:
        'Open the original gallery image in its default desktop app, or reveal it in the containing folder, on the owning Host desktop. Requires a fresh stamp from chat_image_desktop_inspect. Run only when the user explicitly asked to open or reveal the image; native one-time approval is required.',
      tool: {
        name: IMAGE_DESKTOP_TOOL,
        render: result => (result.action === 'open' ? 'Image handed off to the default app.' : 'Image handed off to the file manager.'),
      },
    }),
  },
})
