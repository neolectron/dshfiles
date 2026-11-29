import { useState } from 'react'
import { useApi } from '@dshfiles/dshx/client'
import { EllipsisIcon, ExternalLinkIcon, FolderOpenIcon } from '@dshfiles/plugin-ui/icons'
import { Button } from '@dshfiles/plugin-ui/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@dshfiles/plugin-ui/components/ui/dropdown-menu'
import { PluginQueryProvider, useMutation, useQuery } from '@dshfiles/plugin-ui/query'
import type { ChatViewSlotProps } from './native/contract/slots.ts'
import { imageDesktopApi, type ImageDesktopAction, type ImageDesktopTarget } from './image-desktop-api.ts'

type Translate = ChatViewSlotProps['t']

export const ImageDesktopActions = (props: { readonly target: ImageDesktopTarget | undefined; readonly t: Translate }) => (
  <PluginQueryProvider>
    <ImageDesktopMenu {...props} />
  </PluginQueryProvider>
)

function ImageDesktopMenu({ target, t }: { readonly target: ImageDesktopTarget | undefined; readonly t: Translate }) {
  const api = useApi(imageDesktopApi)
  const selection = target === undefined ? '' : `${target.sessionId}:${target.locator.resultSeq}`
  const [openFor, setOpenFor] = useState<string | null>(null)
  const open = openFor === selection
  const setOpen = (next: boolean) => {
    setOpenFor(next ? selection : null)
  }
  const file = useQuery({
    queryKey: ['chat', 'image-desktop', target],
    queryFn: ({ signal }) => (target === undefined ? undefined : api.inspect(target, { signal })),
    enabled: open && target !== undefined,
    retry: false,
    gcTime: 0,
  })
  const action = useMutation({
    mutationFn: (input: ImageDesktopTarget & { action: ImageDesktopAction; stamp: string }) => api.act(input),
  })
  const choose = (verb: ImageDesktopAction) => {
    if (!open || target === undefined || file.data?.status !== 'available' || file.isFetching || action.isPending) return
    action.mutate({ ...target, action: verb, stamp: file.data.stamp })
  }
  const unavailable =
    target === undefined
      ? t('image.desktopNoOriginal')
      : file.isFetching
        ? t('image.desktopChecking')
        : file.data?.status === 'remote'
          ? t('image.desktopRemote')
          : file.data?.status === 'no-desktop'
            ? t('image.desktopNoDesktop')
            : file.isError
              ? t('image.desktopFailure')
              : t('image.desktopNoOriginal')
  return (
    <div className="dshx:fixed dshx:top-5 dshx:right-24 dshx:z-[1]">
      <DropdownMenu open={open} onOpenChange={setOpen}>
        <DropdownMenuTrigger asChild>
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="dshx:size-11 dshx:rounded-full"
            aria-label={t('image.desktopActions')}
            aria-keyshortcuts="Shift+F10 ContextMenu"
            onContextMenu={event => {
              event.preventDefault()
              setOpen(true)
            }}
            onKeyDown={event => {
              if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) {
                event.preventDefault()
                setOpen(true)
              }
            }}
          >
            <EllipsisIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="dshx:z-[1160] dshx:max-w-[min(280px,calc(100vw-32px))]" aria-label={t('image.desktopActions')}>
          {file.data?.status === 'available' && !file.isFetching && !file.isError ? (
            <>
              <DropdownMenuItem className="dshx:min-h-11" disabled={action.isPending} onSelect={() => choose('open')}>
                <ExternalLinkIcon />
                {file.data.application === null ? t('image.desktopOpenDefault') : t('image.desktopOpenIn', { app: file.data.application })}
              </DropdownMenuItem>
              <DropdownMenuItem className="dshx:min-h-11" disabled={action.isPending} onSelect={() => choose('reveal')}>
                <FolderOpenIcon />
                {t('image.desktopReveal')}
              </DropdownMenuItem>
            </>
          ) : (
            <p role="status" className="dshx:px-2 dshx:py-2 dshx:text-sm">
              {unavailable}
            </p>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {action.isError && action.variables?.sessionId === target?.sessionId && action.variables?.locator.resultSeq === target?.locator.resultSeq && (
        <p
          role="alert"
          className="dshx:absolute dshx:top-full dshx:right-0 dshx:mt-2 dshx:w-52 dshx:rounded-md dshx:border dshx:bg-popover dshx:p-2 dshx:text-sm dshx:text-popover-foreground"
        >
          {t('image.desktopFailure')}
        </p>
      )}
    </div>
  )
}
