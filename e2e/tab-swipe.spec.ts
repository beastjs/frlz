import { expect, test, type Page, type BrowserContext } from '@playwright/test'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
test.beforeEach(async ({ context, baseURL }) => {
  await context.route('**/*', route => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort())
})

// Send actual Chromium touch input, rather than programmatically invoking the
// app handlers. A vertical gesture is allowed to be claimed by the browser.
async function swipe(page: Page, start: [number, number], end: [number, number]) {
  const cdp = await page.context().newCDPSession(page)
  try {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: start[0], y: start[1] }] })
    for (let step = 1; step <= 8; step++) {
      const fraction = step / 8
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{
        x: start[0] + (end[0] - start[0]) * fraction,
        y: start[1] + (end[1] - start[1]) * fraction,
      }] })
      await page.waitForTimeout(16)
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  } finally {
    await cdp.detach()
  }
}

test('mobile Search swipes bidirectionally between all categories without opening the keyboard', async ({ page, context }) => {
  await context.routeWebSocket('wss://freshpic-browser-test.invalid/**', () => {})
  await page.goto('/search')
  const nav = page.getByRole('navigation', { name: 'Search result types' })
  await expect(nav.getByRole('link', { name: 'All' })).toHaveAttribute('aria-current', 'page')
  const input = page.getByRole('main').getByRole('searchbox')
  for (const name of ['People', 'Posts', 'Live', 'Tags']) {
    await swipe(page, [330, 400], [60, 400])
    await expect(nav.getByRole('link', { name })).toHaveAttribute('aria-current', 'page')
    await expect(input).not.toBeFocused()
  }
  await swipe(page, [330, 400], [60, 400])
  await expect(nav.getByRole('link', { name: 'Tags' })).toHaveAttribute('aria-current', 'page')
  await swipe(page, [60, 400], [330, 400])
  await expect(nav.getByRole('link', { name: 'Live' })).toHaveAttribute('aria-current', 'page')
  await swipe(page, [210, 550], [210, 260])
  await expect(nav.getByRole('link', { name: 'Live' })).toHaveAttribute('aria-current', 'page')
})

test('mobile Explore transitions between all tabs by horizontal swipe', async ({ page, context }) => {
  await context.routeWebSocket('wss://freshpic-browser-test.invalid/**', () => {})
  await page.goto('/explore')
  const nav = page.getByRole('navigation', { name: 'Explore sections' })
  await expect(nav.getByRole('link', { name: 'For you' })).toHaveAttribute('aria-current', 'page')
  for (const name of ['Live', 'Creators']) {
    await swipe(page, [330, 440], [60, 440])
    await expect(nav.getByRole('link', { name })).toHaveAttribute('aria-current', 'page')
  }
  await swipe(page, [60, 440], [330, 440])
  await expect(nav.getByRole('link', { name: 'Live' })).toHaveAttribute('aria-current', 'page')
})

test('mobile Reels and Live switch horizontally, not vertically', async ({ page, context }) => {
  await context.routeWebSocket('wss://freshpic-browser-test.invalid/**', () => {})
  await page.goto('/reels')
  const nav = page.getByRole('navigation', { name: 'Reels sections' })
  await expect(nav.getByRole('link', { name: 'Reels' })).toHaveAttribute('aria-current', 'page')
  await swipe(page, [200, 600], [200, 180])
  await expect(page).toHaveURL('/reels')
  await swipe(page, [330, 420], [60, 420])
  await expect(page).toHaveURL('/live')
  await expect(nav.getByRole('link', { name: 'Live' })).toHaveAttribute('aria-current', 'page')
  await swipe(page, [60, 420], [330, 420])
  await expect(page).toHaveURL('/reels')
})

// A provider-free Convex subscription fixture. Only the small set of public
// query results needed by the profile / reel entry points is represented.
const profile = {
  userId: 'author-1', username: 'swipe-fixture', displayName: 'Swipe fixture',
  avatarUrl: null, coverUrl: null, isPrivate: false, verified: false, isSelf: false,
}
const paginated = (page: unknown[] = []) => ({ page, isDone: true, continueCursor: '' })
const timestamp = (number: number) => {
  const bytes = Buffer.alloc(8)
  bytes.writeBigUInt64LE(BigInt(number))
  return bytes.toString('base64')
}
async function mockPublicQueries(context: BrowserContext, value: (path: string, args: Record<string, unknown>) => unknown) {
  await context.routeWebSocket('wss://freshpic-browser-test.invalid/**', route => {
    let version = { querySet: 0, identity: 0, ts: timestamp(0) }
    let count = 0
    route.onMessage(raw => {
      const request = JSON.parse(raw.toString())
      if (request.type === 'ModifyQuerySet') {
        const next = { ...version, querySet: request.newVersion, ts: timestamp(++count) }
        const modifications = request.modifications.map((mod: { type: string; queryId: number; udfPath: string; args: Record<string, unknown>[] }) => mod.type === 'Remove'
          ? { type: 'QueryRemoved', queryId: mod.queryId }
          : { type: 'QueryUpdated', queryId: mod.queryId, value: value(mod.udfPath, mod.args[0] ?? {}), logLines: [], journal: null })
        route.send(JSON.stringify({ type: 'Transition', startVersion: version, endVersion: next, modifications }))
        version = next
      } else if (request.type === 'Action') {
        // Playback tokens are not part of this test; refuse safely.
        route.send(JSON.stringify({ type: 'ActionResponse', requestId: request.requestId, success: false, result: 'Video playback intentionally unavailable in fixture', logLines: [] }))
      }
    })
  })
}

test('mobile Profile keeps tabs anchored when swiping between a populated Posts tab and empty Media/Streaming', async ({ page, context }) => {
  const posts = Array.from({ length: 8 }, (_, index) => ({
    postId: 'post-' + index, type: 'text', text: 'A public post with enough content to scroll in the profile. '.repeat(5),
    visibility: 'public', status: 'published', createdAt: 1700000000000 + index, editedAt: null,
    author: profile, media: [], counts: { reactions: 0, comments: 0, reposts: 0 }, bookmarked: false, viewerReposted: false,
  }))
  await mockPublicQueries(context, path => {
    if (path === 'users:getByUsername') return profile
    if (path === 'follows:relationship') return { state: 'none', canViewContent: true }
    if (path === 'follows:counts') return { followers: 0, following: 0 }
    if (path === 'posts:count') return posts.length
    if (path === 'posts:listByAuthor') return paginated(posts)
    if (path === 'posts:listMediaByAuthor' || path === 'live:listReplays') return paginated()
    return null
  })
  await page.goto('/u/swipe-fixture')
  const tabs = page.getByRole('tablist', { name: 'Profile content' })
  await expect(tabs.getByRole('tab', { name: 'Posts' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByRole('list', { name: 'Posts' })).toBeVisible()
  // Put the long feed well below the tab strip, then switch to a short tab.
  await page.evaluate(() => window.scrollTo(0, 650))
  await swipe(page, [330, 420], [60, 420])
  await expect(tabs.getByRole('tab', { name: 'Media' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByText('No media yet')).toBeVisible()
  await expect.poll(async () => Math.abs((await tabs.boundingBox())!.y)).toBeLessThan(3)
  await swipe(page, [330, 420], [60, 420])
  await expect(tabs.getByRole('tab', { name: 'Streaming' })).toHaveAttribute('aria-selected', 'true')
  await expect(page.getByText('No streams yet')).toBeVisible()
  await expect.poll(async () => Math.abs((await tabs.boundingBox())!.y)).toBeLessThan(3)
  await swipe(page, [60, 420], [330, 420])
  await expect(tabs.getByRole('tab', { name: 'Media' })).toHaveAttribute('aria-selected', 'true')
  await expect.poll(async () => Math.abs((await tabs.boundingBox())!.y)).toBeLessThan(3)
})

test('a populated Reels stage still swipes vertically before switching horizontally to Live', async ({ page, context }) => {
  const posts = ['first', 'second'].map((id, index) => ({
    postId: id, type: 'video', status: 'published', visibility: 'public',
    text: 'Video ' + id, createdAt: 1700000000000 + index, editedAt: null,
    author: { ...profile, username: id, displayName: id }, video: { aspectRatio: 0.75, durationSeconds: 5 }, media: [],
    counts: { reactions: 0, comments: 0, reposts: 0 }, bookmarked: false, viewerReposted: false,
  }))
  await mockPublicQueries(context, (path, args) => {
    if (path === 'reels:feed') return paginated(posts)
    if (path === 'reels:get') return posts.find(post => post.postId === args.postId) ?? null
    if (path === 'live:listLive') return paginated()
    if (path === 'categories:list') return []
    return null
  })
  await page.goto('/reels')
  await expect(page.getByRole('article', { name: 'Video by @first' })).toBeVisible()
  await swipe(page, [140, 620], [140, 170])
  await expect(page.getByRole('article', { name: 'Video by @second' })).toBeVisible()
  await expect(page.locator('article[aria-label="Video by @first"]')).toHaveAttribute('inert', '')
  await expect(page.locator('article[aria-label="Video by @second"]')).not.toHaveAttribute('inert')
  await expect(page.getByRole('article', { name: 'Video by @second' })).toBeInViewport({ ratio: 0.8 })
  await expect(page).toHaveURL('/reels')
  await swipe(page, [330, 430], [60, 430])
  await expect(page).toHaveURL('/live')
})

test.describe('desktop reel navigation', () => {
  test.use({ viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false, reducedMotion: 'reduce' })

  test('wheel momentum moves only one reel and previous/next chevrons snap to exact slides', async ({ page, context }) => {
    const posts = ['first', 'second', 'third', 'fourth', 'fifth'].map((id, index) => ({
      postId: id, type: 'video', status: 'published', visibility: 'public',
      text: 'Video ' + id, createdAt: 1700000000000 + index, editedAt: null,
      author: { ...profile, username: id, displayName: id }, video: { aspectRatio: 0.75, durationSeconds: 5 }, media: [],
      counts: { reactions: 0, comments: 0, reposts: 0 }, bookmarked: false, viewerReposted: false,
    }))
    await mockPublicQueries(context, (path, args) => {
      if (path === 'reels:feed') return paginated(posts)
      if (path === 'reels:get') return posts.find(post => post.postId === args.postId) ?? null
      return null
    })
    await page.goto('/reels')
    const previous = page.getByRole('button', { name: 'Previous reel' })
    const next = page.getByRole('button', { name: 'Next reel' })
    const active = (name: string) => page.locator(`article[aria-label="Video by @${name}"]`)
    const snap = async (name: string) => {
      const slide = active(name)
      await expect(slide).not.toHaveAttribute('inert', '')
      await expect.poll(() => slide.evaluate(el => {
        const scroller = el.parentElement!
        return Math.abs(scroller.scrollTop - (el as HTMLElement).offsetTop)
      })).toBeLessThanOrEqual(1)
    }
    await snap('first')
    await expect(previous).toBeDisabled()
    await expect(next).toBeEnabled()
    const box = await active('first').boundingBox()
    expect(box).not.toBeNull()
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
    // Large, closely spaced events simulate a trackpad flick and its inertia.
    for (const dy of [1400, 1300, 900, 600]) await page.mouse.wheel(0, dy)
    await snap('second')
    await page.waitForTimeout(300)
    await snap('second')
    for (const dy of [-1400, -1000, -200]) await page.mouse.wheel(0, dy)
    await snap('first')
    await page.waitForTimeout(300)
    await snap('first')
    await expect(previous).toBeDisabled()
    await next.click()
    await snap('second')
    await next.click()
    await snap('third')
    await previous.click()
    await snap('second')
    await next.click()
    await snap('third')
    await next.click()
    await snap('fourth')
    await next.click()
    await snap('fifth')
    await next.click()
    await expect(page.getByText("You're all caught up")).toBeInViewport()
    await expect(next).toBeDisabled()
    await previous.click()
    await snap('fifth')
  })
})
