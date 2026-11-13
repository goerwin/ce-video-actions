const assert = require("node:assert/strict");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { chromium } = require("playwright-core");

const source = path.join(__dirname, "..", "universal.js");
const media = `<script>
  for (const video of document.querySelectorAll('video')) {
    const canvas = document.createElement('canvas');
    canvas.width = 640; canvas.height = 360;
    const context = canvas.getContext('2d');
    context.fillStyle = video.id === 'second' ? 'green' : 'blue';
    const draw = () => context.fillRect(0, 0, 640, 360);
    draw(); setInterval(draw, 50);
    video.srcObject = canvas.captureStream(10);
    video.muted = true; video.play();
  }
</script>`;
const multiple = `<!doctype html><style>
  html { scroll-behavior: smooth; } body { margin: 0; } header { height: 500px; }
  .players { display: flex; gap: 10px; transform: translateZ(0); overflow: hidden; contain: paint; }
  .shell { width: 480px; height: 270px; position: relative; }
  video { width: 100%; height: 100%; object-fit: cover; }
  .custom { position: absolute; bottom: 10px; left: 10px; z-index: 2; }
  footer { height: 5000px; }
</style><header>Video page</header><main class="players">
  <div class="shell"><video id="first"></video></div>
  <div class="shell"><video id="second"></video><button class="custom">Custom control</button></div>
</main><footer>Comments</footer>${media}`;
const embedded = `<!doctype html><style>
  body { margin: 0; } .shell { width: 100vw; height: 100vh; } video { width: 100%; height: 100%; }
</style><div class="shell"><video id="embedded" controls></video></div>${media}`;
const frames = `<!doctype html><style>
  body { margin: 0; } header { height: 450px; } iframe { width: 640px; height: 360px; border: 0; }
  footer { height: 3000px; }
</style><header>Parent</header><iframe src="https://embed.test/video"></iframe><footer>Comments</footer>`;

let browser;
before(async () => {
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }),
    headless: true,
  });
});
after(async () => { await browser?.close(); });

async function openPage(t, route = "multiple", hostname = "video.test", scroll = true) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  t.after(() => context.close());
  await context.route("**/*", (request) => {
    const url = new URL(request.request().url());
    const body = url.hostname === "embed.test" ? embedded : url.pathname === "/frames" ? frames : multiple;
    return request.fulfill({ body, contentType: "text/html" });
  });
  await context.addInitScript({ path: source });
  const page = await context.newPage();
  await page.goto(`https://${hostname}/${route}`);
  if (scroll) await page.evaluate(() => window.scrollTo({ top: 400, behavior: "instant" }));
  return page;
}

const buttons = (page) => page.getByRole("button", { name: "Maximize video", exact: true });
const restoreButton = (page) => page.getByRole("button", { name: "Restore video", exact: true });
const position = (page) => page.evaluate(() => ({ left: scrollX, top: scrollY }));
const settle = (page) => page.evaluate(() => new Promise((resolve) =>
  requestAnimationFrame(() => requestAnimationFrame(resolve))));
const bounds = (locator) => locator.evaluate((element) => {
  const rect = element.getBoundingClientRect();
  return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
});
const viewport = { x: 0, y: 0, width: 1280, height: 720 };

test("selects the requested video, keeps playback and custom controls, and restores scroll/styles", async (t) => {
  const page = await openPage(t);
  await buttons(page).nth(1).waitFor({ state: "visible" });
  await page.waitForFunction(() => document.querySelector("#second").currentTime > 0);
  const before = await page.locator("#second").evaluate((video) => {
    window.originalVideo = video;
    window.originalStream = video.srcObject;
    return { time: video.currentTime, controls: video.controls };
  });
  const scroll = await position(page);
  const firstBounds = await bounds(page.locator("#first"));
  await buttons(page).nth(1).click();
  assert.deepEqual(await bounds(page.locator("#second")), viewport);
  assert.equal(await page.evaluate(() => document.fullscreenElement), null);
  assert.equal(await page.getByRole("button", { name: "Custom control" }).isVisible(), true);
  assert.equal(await page.evaluate(() => document.querySelector("#second") === window.originalVideo &&
    window.originalVideo.srcObject === window.originalStream), true);
  await page.waitForFunction((time) => document.querySelector("#second").currentTime > time, before.time);
  await page.keyboard.press("Escape");
  await settle(page);
  assert.deepEqual(await position(page), scroll);
  assert.deepEqual(await bounds(page.locator("#first")), firstBounds);
  assert.equal(await page.locator("#second").evaluate((video) => video.controls), before.controls);
  assert.equal(await page.locator("#second").evaluate((video) => video.style.length), 0);
  assert.equal(await page.locator(".shell").nth(1).getAttribute("popover"), null);
});

test("uses compact accessible icons and provides native playback controls when needed", async (t) => {
  const page = await openPage(t);
  const inspectButton = (button) => {
    const { width, height } = button.getBoundingClientRect();
    return {
      width, height, text: button.textContent,
      label: button.getAttribute("aria-label"), title: button.title,
      iconHidden: button.querySelector("svg").getAttribute("aria-hidden"),
      icon: button.querySelector("path").getAttribute("d"),
    };
  };
  const { icon: expandIcon, ...expand } = await buttons(page).first().evaluate(inspectButton);
  assert.deepEqual(expand, {
    width: 32, height: 32, text: "", label: "Maximize video", title: "Maximize video",
    iconHidden: "true",
  });
  await buttons(page).first().click();
  assert.equal(await page.locator("#first").evaluate((video) => video.controls), true);
  const { icon: restoreIcon, ...restore } = await restoreButton(page).evaluate(inspectButton);
  assert.deepEqual(restore, {
    width: 32, height: 32, text: "", label: "Restore video", title: "Restore video",
    iconHidden: "true",
  });
  assert.notEqual(expandIcon, restoreIcon);
  await restoreButton(page).press("Space");
  await settle(page);
  assert.equal(await page.locator("#first").evaluate((video) => video.controls), false);
  assert.deepEqual(await position(page), { left: 0, top: 400 });
});

test("preserves individual inline offsets, margins, and borders when restoring", async (t) => {
  const page = await openPage(t);
  await page.locator("#first").evaluate((video) => {
    video.style.cssText = "margin-left: 7px; top: 8px; border-top: 3px solid red !important";
  });
  await buttons(page).first().click();
  await restoreButton(page).click();
  const restored = await page.locator("#first").evaluate((video) => ({
    margin: video.style.marginLeft, top: video.style.top,
    border: video.style.borderTop, priority: video.style.getPropertyPriority("border-top"),
  }));
  assert.deepEqual(restored, { margin: "7px", top: "8px", border: "3px solid red", priority: "important" });
});

test("expands a cross-origin iframe to the entire tab and restores both documents", async (t) => {
  const page = await openPage(t, "frames");
  const frame = page.frames().find((candidate) => candidate.url().includes("embed.test"));
  await buttons(frame).click();
  await page.waitForFunction(() => document.querySelector("iframe").matches(":popover-open"));
  assert.deepEqual(await bounds(page.locator("iframe")), viewport);
  assert.deepEqual(await bounds(frame.locator("video")), viewport);
  await restoreButton(page).click();
  await frame.waitForFunction(() => !document.querySelector(".shell").matches(":popover-open"));
  await settle(page);
  assert.deepEqual(await position(page), { left: 0, top: 400 });
});

test("cannot expand an iframe through an unsolicited page message", async (t) => {
  const page = await openPage(t, "frames", "video.test", false);
  const frame = page.frames().find((candidate) => candidate.url().includes("embed.test"));
  // Playwright's evaluate grants user activation, so send this untrusted message without it.
  const child = await page.context().newCDPSession(frame);
  await child.send("Runtime.evaluate", {
    expression: 'parent.postMessage({ type: "ce-video-actions:viewport", action: "maximize" }, "*")',
    userGesture: false,
  });
  const parent = await page.context().newCDPSession(page);
  await parent.send("Runtime.evaluate", {
    expression: "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
    awaitPromise: true,
    userGesture: false,
  });
  assert.equal(await page.locator("iframe").evaluate((element) => element.matches(":popover-open")), false);
});

test("supports native fullscreen inside a maximized player", async (t) => {
  const page = await openPage(t);
  await buttons(page).first().click();
  await page.evaluate(() => {
    const button = document.createElement("button");
    button.textContent = "Native fullscreen";
    button.style.cssText = "position: fixed; left: 10px; top: 80px; z-index: 10";
    button.addEventListener("click", () => document.querySelector("#first").requestFullscreen());
    document.querySelector("#first").parentElement.append(button);
  });
  await page.getByRole("button", { name: "Native fullscreen", exact: true }).click();
  assert.equal(await page.evaluate(() => document.fullscreenElement?.id), "first");
  await page.evaluate(() => document.exitFullscreen());
  await page.waitForFunction(() => document.querySelector("#first").parentElement.matches(":popover-open"));
  await restoreButton(page).click();
  await settle(page);
  assert.deepEqual(await position(page), { left: 0, top: 400 });
});

test("discovers late shadow DOM players and cleans up removed players", async (t) => {
  const page = await openPage(t);
  await page.evaluate(() => {
    document.querySelector(".players").remove();
    const host = document.createElement("section");
    host.id = "shadow-player";
    document.body.prepend(host);
    window.scrollTo({ top: 0, behavior: "instant" });
  });
  await settle(page);
  await page.evaluate(() => {
    const root = document.querySelector("#shadow-player").attachShadow({ mode: "open" });
    root.innerHTML = '<style>video { width: 480px; height: 270px; }</style><div><video id="shadow-video" controls></video></div>';
  });
  await page.locator("#shadow-player").hover();
  await buttons(page).click();
  assert.deepEqual(await bounds(page.locator("#shadow-video")), viewport);
  await page.evaluate(() => document.querySelector("#shadow-player").remove());
  await restoreButton(page).waitFor({ state: "hidden" });
  assert.equal(await buttons(page).count(), 0);
});

test("Escape toggles a unique video from the comments and restores scroll without restarting playback", async (t) => {
  const page = await openPage(t);
  await page.locator(".shell").nth(1).evaluate(element => element.remove());
  await page.evaluate(() => window.scrollTo({ top: 1200, behavior: "instant" }));
  await page.waitForFunction(() => document.querySelector("#first").currentTime > 0);
  const time = await page.locator("#first").evaluate(video => video.currentTime);
  const scroll = await position(page);
  await page.keyboard.press("Escape");
  assert.deepEqual(await bounds(page.locator("#first")), viewport);
  assert.equal(await page.evaluate(() => document.fullscreenElement), null);
  await page.waitForFunction(before => document.querySelector("#first").currentTime > before, time);
  await page.keyboard.press("Escape");
  await settle(page);
  assert.deepEqual(await position(page), scroll);
  assert.equal(await page.locator(".shell").evaluate(element => element.matches(":popover-open")), false);
});

test("Escape ignores hidden and tiny players and can maximize the only relevant paused video", async (t) => {
  for (const hiddenStyle of ["display: none", "visibility: hidden", "opacity: 0", "width: 40px; height: 30px"]) {
    const page = await openPage(t);
    await page.locator(".shell").nth(1).evaluate((element, style) => { element.style.cssText = style; }, hiddenStyle);
    await page.locator("#first").evaluate(video => video.pause());
    await page.keyboard.press("Escape");
    assert.deepEqual(await bounds(page.locator("#first")), viewport);
    assert.equal(await page.locator("#first").evaluate(video => video.paused), true);
  }
});

test("a paused or offscreen second player remains ambiguous, and icon selection still works", async (t) => {
  const page = await openPage(t);
  await page.locator("#second").evaluate(video => video.pause());
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".shell[popover]").count(), 0);
  await page.locator(".shell").nth(1).evaluate(element => { element.style.transform = "translateY(1000px)"; });
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".shell[popover]").count(), 0);
  await buttons(page).first().click();
  assert.deepEqual(await bounds(page.locator("#first")), viewport);
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".shell[popover]").count(), 0);
});

test("an embedded frame with an unknown player count leaves automatic selection disabled", async (t) => {
  const page = await openPage(t);
  await page.locator(".shell").nth(1).evaluate(element => element.remove());
  await page.evaluate(() => {
    const frame = document.createElement("iframe");
    frame.src = "https://embed.test/video";
    document.body.append(frame);
  });
  const frameElement = page.locator("iframe");
  await frameElement.waitFor({ state: "attached" });
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".shell[popover]").count(), 0);
  const frame = frameElement.contentFrame();
  await frame.locator("video").waitFor();
  await frameElement.scrollIntoViewIfNeeded();
  await frame.locator("body").press("Escape");
  assert.equal(await frame.locator(".shell[popover]").count(), 0);
  await buttons(frame).click();
  await page.waitForFunction(() => document.querySelector("iframe").matches(":popover-open"));
  assert.deepEqual(await bounds(frameElement), viewport);
  await page.keyboard.press("Escape");
  await frame.locator(".shell[popover]").waitFor({ state: "detached" });
});

test("Escape preserves editing, dialogs and menus before entering viewport mode", async (t) => {
  const page = await openPage(t);
  await page.locator(".shell").nth(1).evaluate(element => element.remove());
  await page.evaluate(() => {
    const editor = document.createElement("input");
    editor.setAttribute("aria-label", "Comment");
    document.body.prepend(editor);
    const host = document.createElement("div");
    document.body.prepend(host);
    host.attachShadow({ mode: "open" }).innerHTML = '<div contenteditable="true" aria-label="Reply">Reply</div>';
  });
  for (const label of ["Comment", "Reply"]) {
    await page.getByLabel(label).press("Escape");
    assert.equal(await page.locator(".shell[popover]").count(), 0);
  }
  await page.evaluate(() => {
    const dialog = document.createElement("dialog");
    dialog.textContent = "Site dialog";
    document.body.append(dialog);
    dialog.showModal();
  });
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("dialog").evaluate(element => element.open), false);
  assert.equal(await page.locator(".shell[popover]").count(), 0);
  await page.evaluate(() => {
    const menu = document.createElement("div");
    menu.popover = "auto";
    menu.textContent = "Site menu";
    document.body.append(menu);
    menu.showPopover();
  });
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".shell[popover]").count(), 0);
  assert.equal(await page.locator('div[popover="auto"]').evaluate(element => element.matches(":popover-open")), false);
});

test("held, modified or synthetic Escape cannot repeatedly toggle or enter viewport mode", async (t) => {
  const page = await openPage(t);
  await page.locator(".shell").nth(1).evaluate(element => element.remove());
  await page.evaluate(() => document.body.dispatchEvent(new KeyboardEvent("keydown", {
    key: "Escape", bubbles: true, cancelable: true,
  })));
  await page.keyboard.press("Shift+Escape");
  assert.equal(await page.locator(".shell[popover]").count(), 0);
  await page.keyboard.down("Escape");
  await page.keyboard.down("Escape");
  await page.keyboard.up("Escape");
  assert.deepEqual(await bounds(page.locator("#first")), viewport);
  await page.keyboard.down("Escape");
  await page.keyboard.down("Escape");
  await page.keyboard.up("Escape");
  assert.equal(await page.locator(".shell[popover]").count(), 0);
});

test("leaves normal Escape handling and the dedicated YouTube implementation alone", async (t) => {
  const page = await openPage(t);
  await page.evaluate(() => window.addEventListener("keydown", (event) => {
    if (event.key === "Escape") window.escapePrevented = event.defaultPrevented;
  }));
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => window.escapePrevented), false);
  const youtube = await openPage(t, "watch", "www.youtube.com");
  assert.equal(await youtube.locator("[data-ce-video-actions]").count(), 0);
});
