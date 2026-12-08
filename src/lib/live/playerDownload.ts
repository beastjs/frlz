import type { VideoDownload } from '@@/convex/live/types'
import { toast } from '@/lib/toast'
import { playbackErrorMessage } from './viewer'

const POLL_MS = 5_000
const PREPARE_MS = 120_000

export function bindPlayerDownload(
  player: HTMLElement,
  request: () => Promise<VideoDownload>,
  signal: AbortSignal,
): void {
  let downloading = false

  async function download() {
    if (downloading) return
    downloading = true
    const deadline = Date.now() + PREPARE_MS
    let notice: string | undefined
    try {
      while (!signal.aborted) {
        const result = await request()
        if (signal.aborted) return
        if (result.status === 'ready') {
          const link = document.createElement('a')
          link.href = result.url
          link.referrerPolicy = 'no-referrer'
          link.click()
          return
        }
        if (Date.now() >= deadline) {
          toast.info('Your video is still preparing', 'Try Download video again in a moment.')
          return
        }
        notice ??= toast.info('Preparing your video', 'The download will start when the video is ready.')
        await new Promise<void>((resolve) => setTimeout(resolve, POLL_MS))
      }
    } catch (error) {
      if (!signal.aborted) toast.failure('Couldn’t download the video', playbackErrorMessage(error))
    } finally {
      if (notice !== undefined) toast.dismiss(notice)
      downloading = false
    }
  }

  // Media Chrome consumes menu clicks before they bubble out of the player.
  function activate(event: Event) {
    const path = event.composedPath()
    const item = path.find((part) => part instanceof HTMLElement && part.hasAttribute('data-download-video'))
    const menu = path.find((part): part is HTMLElement => part instanceof HTMLElement && part.localName === 'media-settings-menu')
    if (item === undefined || menu === undefined || menu.hidden) return
    if (event instanceof KeyboardEvent && ((event.key !== 'Enter' && event.key !== ' ') || event.altKey || event.ctrlKey || event.metaKey)) return
    menu.hidden = true
    const root = menu.getRootNode()
    if (root instanceof ShadowRoot) root.querySelector<HTMLElement>('media-settings-menu-button')?.focus()
    void download()
  }

  player.addEventListener('click', activate, { capture: true, signal })
  player.addEventListener('keyup', activate, { capture: true, signal })
}
