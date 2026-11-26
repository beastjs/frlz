import { afterEach, describe, expect, test, vi } from 'vitest'
import { copyText } from './clipboard'

class FakeClipboardItem {
  constructor(readonly items: Record<string, Promise<Blob>>) {}
}

afterEach(() => vi.unstubAllGlobals())

describe('copyText', () => {
  test('with ClipboardItem, writes synchronously (inside the click) before the text arrives', async () => {
    let resolveText: (text: string) => void = () => {}
    const text = new Promise<string>((resolve) => (resolveText = resolve))
    const write = vi.fn(async (items: FakeClipboardItem[]) => {
      const blob = await items[0]!.items['text/plain']!
      expect(await blob.text()).toBe('sk-live-key')
    })
    vi.stubGlobal('ClipboardItem', FakeClipboardItem)
    vi.stubGlobal('navigator', { clipboard: { write, writeText: vi.fn() } })
    const done = copyText(() => text)
    expect(write).toHaveBeenCalledTimes(1) // before any await
    resolveText('sk-live-key')
    await expect(done).resolves.toBe('copied')
  })

  test('without ClipboardItem, falls back to writeText', async () => {
    const writeText = vi.fn(async () => {})
    vi.stubGlobal('ClipboardItem', undefined)
    vi.stubGlobal('navigator', { clipboard: { writeText } })
    await expect(copyText(() => 'rtmps://x')).resolves.toBe('copied')
    expect(writeText).toHaveBeenCalledWith('rtmps://x')
  })

  test('a null text (already reported) copies nothing and is not an error', async () => {
    const write = vi.fn(async (items: FakeClipboardItem[]) => {
      await items[0]!.items['text/plain']
    })
    vi.stubGlobal('ClipboardItem', FakeClipboardItem)
    vi.stubGlobal('navigator', { clipboard: { write } })
    await expect(copyText(async () => null)).resolves.toBe('skipped')
  })

  test('no clipboard at all rejects with a TypeError', async () => {
    vi.stubGlobal('ClipboardItem', undefined)
    vi.stubGlobal('navigator', {})
    await expect(copyText(() => 'x')).rejects.toBeInstanceOf(TypeError)
  })
})
