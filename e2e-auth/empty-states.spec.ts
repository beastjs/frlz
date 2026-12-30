import { expect, test, type Locator } from '@playwright/test'

test.beforeEach(async ({ context, baseURL }) => {
  // No provider requests, even if a future component forgets to mock a query.
  await context.route('**/*', (route) => new URL(route.request().url()).origin === baseURL ? route.continue() : route.abort())
  await context.routeWebSocket('wss://freshpic-browser-test.invalid/**', () => {})
})

async function swipe(panel: Locator, distance: number, dy = 0) {
  await panel.evaluate((element, { distance, dy }) => {
    const rect = element.getBoundingClientRect()
    const touch = (x: number, y: number) => new Touch({ identifier: 7, target: element, clientX: x, clientY: y })
    const start = touch(rect.left + rect.width / 2, rect.top + 80)
    const end = touch(start.clientX + distance, start.clientY + dy)
    element.dispatchEvent(new TouchEvent('touchstart', { touches: [start], bubbles: true, cancelable: true }))
    element.dispatchEvent(new TouchEvent('touchmove', { touches: [end], bubbles: true, cancelable: true }))
    element.dispatchEvent(new TouchEvent('touchend', { changedTouches: [end], bubbles: true, cancelable: true }))
  }, { distance, dy })
}

test('new signed-in Home welcomes the user and offers next steps', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto('/')
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: 'Your feed starts here.' })).toBeVisible()
  await expect(main.getByRole('link', { name: 'Find people' })).toBeVisible()
  await expect(main.getByRole('link', { name: 'Explore posts', exact: true })).toBeVisible()
})

test('empty Chats teaches features instead of asking for an imaginary conversation', async ({ page }) => {
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/messages')
    const main = page.getByRole('main')
    await expect(main.getByRole('heading', { name: 'Good conversations start here.' })).toBeVisible()
    await expect(main.getByRole('heading', { name: 'Share more than words' })).toBeVisible()
    await expect(main.getByText('Choose a conversation')).toHaveCount(0)
    await expect(main.getByRole('link', { name: 'Find people' }).first()).toBeVisible()
  }
})

test('Notifications offers discovery and controls', async ({ page }) => {
  await page.goto('/notifications')
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: 'Never miss what matters.' })).toBeVisible()
  await expect(main.getByRole('link', { name: 'Discover creators' })).toBeVisible()
  await expect(main.getByRole('link', { name: 'Notification settings' }).last()).toBeVisible()
})

test('History opens from phone avatar menu and swipes between bookmarks and likes without wrapping', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await page.getByRole('button', { name: 'Account menu: Browser Fixture' }).click()
  await page.getByRole('menu').getByText('History', { exact: true }).click()
  await expect(page).toHaveURL('/bookmarks')
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: 'Keep the good stuff.' })).toBeVisible()
  const history = main.getByRole('tabpanel')
  await swipe(history, -90)
  await expect(page).toHaveURL('/bookmarks?tab=likes')
  await expect(main.getByRole('heading', { name: 'More of what you love.' })).toBeVisible()
  await swipe(history, -90)
  await expect(page).toHaveURL('/bookmarks?tab=likes')
  await swipe(history, 90, 140)
  await expect(page).toHaveURL('/bookmarks?tab=likes')
  await swipe(history, 90)
  await expect(page).toHaveURL('/bookmarks')
  await expect(main.getByRole('heading', { name: 'Keep the good stuff.' })).toBeVisible()
  await main.getByRole('tab', { name: 'Likes' }).click()
  await expect(page).toHaveURL('/bookmarks?tab=likes')
  await page.reload()
  await expect(main.getByRole('heading', { name: 'More of what you love.' })).toBeVisible()
})
