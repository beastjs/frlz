import { expect, test, type Page } from "@playwright/test";

test.beforeEach(async ({ context, baseURL }) => {
  // These scenarios exercise the signed-out UI. Keep all provider traffic local to the test.
  await context.route("**/*", (route) => new URL(route.request().url()).origin === baseURL
    ? route.continue()
    : route.abort());
  await context.routeWebSocket("wss://freshpic-browser-test.invalid/**", () => {});
});

for (const target of [
  "/messages?peer=friend#thread",
  "/notifications",
  "/premium",
  "/creator/go-live",
  "/settings/account",
  "/admin?tab=reports",
]) {
  test(`signed-out visitors are sent to sign-in from ${target}`, async ({ page }) => {
    await page.goto(target);
    await expect(page).toHaveURL(`/login?next=${encodeURIComponent(target)}`);
    await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
  });
}

test("mobile sign-in fills the screen and keeps email and reset actions accessible", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/login");
  const main = page.getByRole("main");
  const email = main.getByLabel("Email", { exact: true });
  await expect(main.getByRole("button", { name: "Continue with Google" })).toBeInViewport();
  await expect(main.getByRole("button", { name: "Forgot password?" })).toBeInViewport();
  await expect(page.getByRole("banner")).toHaveCount(0);
  await expect(page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "Create" })).toHaveCount(0);
  for (const [width, height] of [[390, 844], [844, 390], [320, 568]]) {
    await page.setViewportSize({ width, height });
    await expect(main).toHaveCSS("height", `${height}px`);
    await expect(main).toHaveCSS("width", `${width}px`);
  }

  await main.getByRole("button", { name: "Sign in with email" }).click();
  await expect(email).toBeFocused();
  await email.fill("reader@example.test");
  await main.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(main.getByLabel("Password", { exact: true })).toBeFocused();
  await expect(main.getByRole("alert")).toHaveText("Enter your password.");

  await main.getByRole("button", { name: "Forgot password?" }).click();
  await expect(email).toHaveValue("reader@example.test");
  await expect(main.getByLabel("Password", { exact: true })).toHaveCount(0);
  await email.fill("invalid");
  await main.getByRole("button", { name: "Send reset link" }).click();
  await expect(email).toHaveAccessibleDescription("Enter a valid email address.");
  await main.getByRole("button", { name: "Back to sign-in options" }).click();
  await expect(main.getByRole("alert")).toHaveCount(0);
  await expect(main.getByRole("button", { name: "Continue with Google" })).toBeVisible();
});

test("account creation keeps the destination of a signed-out deep link", async ({ page }) => {
  const next = encodeURIComponent("/settings/subscriptions?checkout=returned#billing");
  const main = page.getByRole("main");
  await page.goto(`/login?next=${next}`);
  await main.getByRole("link", { name: "Create an account" }).click();
  await expect(page).toHaveURL(`/register?next=${next}`);
  await expect(page.getByRole("heading", { name: "Create account", exact: true })).toBeVisible();
  await main.getByRole("link", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL(`/login?next=${next}`);
});

test("registration gives invalid fields focus and an accessible error", async ({ page }) => {
  await page.goto("/register");
  const form = page.getByRole("main");
  const submit = form.getByRole("button", { name: "Create account", exact: true });
  const email = form.getByLabel("Email", { exact: true });
  const password = form.getByLabel("Password", { exact: true });
  const error = form.getByRole("alert");

  await submit.click();
  await expect(email).toBeFocused();
  await expect(email).toHaveAttribute("aria-invalid", "true");
  await expect(error).toHaveText("Enter your email.");

  await email.fill("reader@example.test");
  await password.fill("short");
  await submit.click();
  await expect(password).toBeFocused();
  await expect(password).toHaveAttribute("aria-invalid", "true");
  await expect(password).toHaveAccessibleDescription(/Use at least 8 characters/);
  await expect(page).toHaveURL("/register");
});

test("search restores the query and selected tab through browser history", async ({ page }) => {
  await page.goto("/search");
  const field = page.getByRole("searchbox", { name: "Search" });
  await field.fill("ridge walk");
  await expect(page).toHaveURL("/search?q=ridge%20walk");

  const types = page.getByRole("navigation", { name: "Search result types" });
  await types.getByRole("link", { name: "People" }).click();
  await expect(page).toHaveURL("/search?q=ridge%20walk&tab=people");
  await expect(types.getByRole("link", { name: "People" })).toHaveAttribute("aria-current", "page");

  await page.goBack();
  await expect(page).toHaveURL("/search?q=ridge%20walk");
  await expect(types.getByRole("link", { name: "All", exact: true })).toHaveAttribute("aria-current", "page");
  await page.goBack();
  await expect(page).toHaveURL("/search");
  await expect(field).toHaveValue("");
  await page.goForward();
  await expect(field).toHaveValue("ridge walk");
});

test("the mobile profile top bar links directly to Settings", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/u/reader");
  const bar = page.getByRole("banner");
  const settings = bar.getByRole("link", { name: "Settings" });
  await expect(settings).toHaveAttribute("href", "/settings");
  await settings.click();
  await expect(page).toHaveURL("/login?next=%2Fsettings");

  await page.goto("/explore");
  await expect(settings).toHaveCount(0);
  await expect(bar.getByRole("link", { name: "Sign in" })).toBeVisible();
});

test("mobile navigation opens public Reels, its switch opens Live, and Back returns to Explore", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/explore");
  const primary = page.getByRole("navigation", { name: "Primary" });
  const reels = primary.getByRole("link", { name: "Reels" });
  const sections = page.getByRole("navigation", { name: "Reels sections" });
  await expect(primary.getByRole("link", { name: "Explore" })).toHaveAttribute("aria-current", "page");
  await expect(primary.getByRole("link", { name: "Live" })).toHaveCount(0);

  await reels.click();
  await expect(page).toHaveURL("/reels");
  await expect(page.getByRole("heading", { name: "Reels", exact: true })).toBeAttached();
  await expect(sections.getByRole("link", { name: "Reels" })).toHaveAttribute("aria-current", "page");
  await expect(reels).toHaveAttribute("aria-current", "page");

  await sections.getByRole("link", { name: "Live" }).click();
  await expect(page).toHaveURL("/live");
  await expect(page.getByRole("heading", { name: "Live", exact: true })).toBeVisible();
  await expect(sections.getByRole("link", { name: "Live" })).toHaveAttribute("aria-current", "page");
  await expect(sections.getByRole("link", { name: "Reels" })).not.toHaveAttribute("aria-current");
  await expect(reels).toHaveAttribute("aria-current", "page");

  await page.goBack();
  await expect(page).toHaveURL("/reels");
  await page.goBack();
  await expect(page).toHaveURL("/explore");
  await expect(primary.getByRole("link", { name: "Explore" })).toHaveAttribute("aria-current", "page");
  await expect(reels).not.toHaveAttribute("aria-current");
});

test("the menu's Reels link leaves Live for Reels, though it is highlighted there", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/live");
  const reels = page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Reels" });
  await expect(reels).toHaveAttribute("aria-current", "page");
  await reels.click();
  await expect(page).toHaveURL("/reels");
  await expect(page.getByRole("navigation", { name: "Reels sections" }).getByRole("link", { name: "Reels" })).toHaveAttribute("aria-current", "page");
});

test("the post composer prompts signed-out visitors to sign in", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/explore");
  const create = page.getByRole("navigation", { name: "Primary" }).getByRole("button", { name: "Create", exact: true });
  const composer = page.getByRole("dialog", { name: "New post" });
  await create.click();
  await expect(composer).toBeVisible();
  await expect(composer.getByRole("textbox")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(composer).toBeHidden();

  await create.click();
  await composer.getByRole("link", { name: "Sign in", exact: true }).click();
  await expect(page).toHaveURL("/login?next=%2Fexplore");
  await expect(composer).toBeHidden();
});

test("an unknown deep link shows the app's not-found page", async ({ page }) => {
  await page.goto("/does-not-exist/freshpic-browser-test");
  await expect(page.getByRole("heading", { name: "Not found", exact: true })).toBeVisible();
  await expect(page).toHaveTitle("Page not found · Super Crush");
  await page.getByRole("link", { name: "Go home" }).click();
  await expect(page).toHaveURL("/login");
});

/**
 * The site moves to another release while the tab is open: pages the tab hasn't loaded are
 * gone, and stay gone after `reloads` reloads. Returns how many times /explore was requested
 * from the server, which only a reload does.
 */
async function replaceRelease(page: Page, { newer = true, reloads = 0 } = {}) {
  let documents = 0;
  await page.route("**/static/js/async/**", (route) => documents > reloads ? route.continue() : route.fulfill({ status: 404 }));
  await page.route((url) => url.pathname === "/explore", (route) => {
    documents++;
    return route.continue();
  });
  await page.route((url) => url.pathname === "/", async (route) => {
    const response = await route.fetch();
    const html = await response.text();
    await route.fulfill({ response, body: newer ? html.replaceAll("/static/js/index.", "/static/js/newer.") : html });
  });
  return () => documents;
}

const exploreLink = (page: Page) => page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Explore" });

test("a tab left open across a release reloads by itself onto the page being opened", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
  const documents = await replaceRelease(page);
  await exploreLink(page).hover();
  await page.waitForTimeout(500);
  expect(documents()).toBe(0);
  await exploreLink(page).click();
  await expect(page.getByRole("navigation", { name: "Explore sections" })).toBeVisible();
  await expect(page).toHaveURL("/explore");
  expect(documents()).toBe(1);
});

test("a page still missing after that reload asks instead of looping", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
  const documents = await replaceRelease(page, { reloads: 1 });
  await exploreLink(page).click();
  await expect(page.getByText("Super Crush was updated")).toBeVisible();
  await page.waitForTimeout(500);
  expect(documents()).toBe(1);
  await page.getByRole("button", { name: "Reload", exact: true }).click();
  await expect(page.getByRole("navigation", { name: "Explore sections" })).toBeVisible();
});

test("a page that fails to load on the current release never reloads the tab", async ({ page }) => {
  await page.goto("/login");
  await expect(page.getByRole("heading", { name: "Sign in", exact: true })).toBeVisible();
  const documents = await replaceRelease(page, { newer: false });
  await exploreLink(page).click();
  await expect(page.getByRole("main").getByRole("button", { name: "Try again" })).toBeVisible();
  expect(documents()).toBe(0);
});

// Reels can span the discovery column, but it must not re-center the entire shell.
test("desktop Reels keeps the navigation anchored to the common frame", async ({ page }) => {
  const main = page.getByRole("main");
  const primary = page.getByRole("navigation", { name: "Primary" });
  for (const width of [768, 1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto("/explore");
    await expect(primary.getByRole("link", { name: "Explore" })).toHaveAttribute("aria-current", "page");
    const nav = await primary.boundingBox();
    const standard = await main.boundingBox();
    expect(nav).not.toBeNull();
    expect(standard).not.toBeNull();
    expect(standard!.width).toBeLessThanOrEqual(600);
    if (width >= 1440) expect(standard!.width).toBe(600);
    await primary.getByRole("link", { name: "Reels" }).click();
    await expect(page).toHaveURL("/reels");
    await expect(page.getByRole("heading", { name: "Reels", exact: true })).toBeAttached();
    await expect.poll(async () => (await primary.boundingBox())!.x).toBe(nav!.x);
    await expect.poll(async () => (await main.boundingBox())!.x).toBe(standard!.x);
    if (width >= 1024) expect((await main.boundingBox())!.width).toBe(standard!.width+344);
    await page.goBack();
    await expect(page).toHaveURL("/explore");
    await expect.poll(async () => (await primary.boundingBox())!.x).toBe(nav!.x);
    await expect.poll(async () => (await main.boundingBox())!.width).toBe(standard!.width);
  }
});

test("desktop search focuses the input and offers discovery on every empty-query tab", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/explore");
  const main = page.getByRole("main");
  await page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Search" }).click();
  await expect(page).toHaveURL("/search");
  const input = main.getByRole("searchbox", { name: "Search" });
  await expect(input).toBeFocused();
  await expect(main.getByRole("heading", { name: "Discover something new" })).toBeVisible();
  await expect(main.getByRole("link", { name: "Explore", exact: true })).toBeVisible();
  for (const [tab, title] of [["People", "Find your people"], ["Posts", "Posts worth exploring"], ["Live", "Find something live"], ["Tags", "Explore what’s trending"], ["All", "Discover something new"]]) {
    await main.getByRole("navigation", { name: "Search result types" }).getByRole("link", { name: tab, exact: true }).click();
    await expect(input).toBeFocused();
    await expect(main.getByRole("heading", { name: title, exact: true })).toBeVisible();
  }
  await input.fill("truck");
  await expect(page).toHaveURL(/q=truck/);
  await expect(main.getByRole("heading", { name: "Discover something new" })).toHaveCount(0);
});

test("mobile search suggestions do not automatically open the keyboard", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/search");
  const main = page.getByRole("main");
  const input = main.getByRole("searchbox", { name: "Search" });
  await expect(main.getByRole("heading", { name: "Discover something new" })).toBeVisible();
  await expect(input).not.toBeFocused();
  await main.getByRole("navigation", { name: "Search result types" }).getByRole("link", { name: "People" }).click();
  await expect(main.getByRole("heading", { name: "Find your people" })).toBeVisible();
  await expect(input).not.toBeFocused();
});

test("desktop Reels and Live tabs retain their exact positions across page widths", async ({ page }) => {
  const sections = page.getByRole("navigation", { name: "Reels sections" });
  const reels = sections.getByRole("link", { name: "Reels" });
  const live = sections.getByRole("link", { name: "Live" });
  const position = async () => {
    const a = await reels.boundingBox();
    const b = await live.boundingBox();
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    return [a!.x, a!.y, b!.x, b!.y];
  };
  for (const width of [768, 1024, 1280, 1440, 1920]) {
    await page.setViewportSize({ width, height: 860 });
    await page.goto("/reels");
    await expect(reels).toHaveAttribute("aria-current", "page");
    const before = await position();
    await live.click();
    await expect(page).toHaveURL("/live");
    await expect(live).toHaveAttribute("aria-current", "page");
    const after = await position();
    for (let i = 0; i < before.length; i++) expect(Math.abs(after[i]! - before[i]!), `width ${width}, coordinate ${i}`).toBeLessThanOrEqual(1);
    await reels.click();
    await expect(page).toHaveURL("/reels");
    const returned = await position();
    for (let i = 0; i < before.length; i++) expect(Math.abs(returned[i]! - before[i]!)).toBeLessThanOrEqual(1);
  }
});

test("desktop dark navigation uses foreground at rest and brighter white on hover", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 860 });
  await page.emulateMedia({ colorScheme: "dark" });
  await page.goto("/search");
  await expect(page.locator("html")).toHaveClass(/dark/);
  const item = page.getByRole("navigation", { name: "Primary" }).getByRole("link", { name: "Explore" });
  const label = item.getByText("Explore", {exact: true});
  const icon = item.locator("svg").first();
  await page.mouse.move(0, 0);
  const colorFor = (color: string) => page.evaluate((value) => {
    const probe = document.createElement("span");
    probe.style.color = value;
    document.body.append(probe);
    const result = getComputedStyle(probe).color;
    probe.remove();
    return result;
  }, color);
  const foreground = await colorFor("var(--foreground)");
  const white = await colorFor("#fff");
  const restingIcon = await colorFor("color-mix(in oklab, var(--foreground) 80%, transparent)");
  await expect.poll(() => label.evaluate((el) => getComputedStyle(el).color)).toBe(foreground);
  await expect.poll(() => icon.evaluate((el) => getComputedStyle(el).color)).toBe(restingIcon);
  await item.hover();
  await expect.poll(() => label.evaluate((el) => getComputedStyle(el).color)).toBe(white);
  await expect.poll(() => icon.evaluate((el) => getComputedStyle(el).color)).toBe(foreground);
  await page.emulateMedia({colorScheme: "light"});
  await expect(page.locator("html")).not.toHaveClass(/dark/);
  await page.mouse.move(0,0);
  const lightForeground = await colorFor("var(--foreground)");
  const lightResting = await colorFor("color-mix(in oklab, var(--foreground) 80%, transparent)");
  await expect.poll(() => label.evaluate((el) => getComputedStyle(el).color)).toBe(lightResting);
  await expect.poll(() => icon.evaluate((el) => getComputedStyle(el).color)).toBe(lightResting);
  await item.hover();
  await expect.poll(() => label.evaluate((el) => getComputedStyle(el).color)).toBe(lightForeground);
  await expect.poll(() => icon.evaluate((el) => getComputedStyle(el).color)).toBe(lightForeground);
});
