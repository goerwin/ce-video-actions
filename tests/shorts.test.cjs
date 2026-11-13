const assert = require("node:assert/strict");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { chromium } = require("playwright-core");

const fixture = `<!doctype html><style>
  body { margin: 0; min-height: 3000px; }
  video { position: fixed; width: 300px; height: 450px; top: 80px; left: 400px; }
  #previous { top: -1000px; } #next { top: 1000px; }
  #hidden { width: 100vw; height: 100vh; opacity: 0; }
  aside { position: fixed; top: 0; left: 0; width: 300px; }
</style>
<ytd-shorts>
  <video id="previous"></video><video id="active"></video>
  <video id="next"></video><video id="hidden"></video>
</ytd-shorts>
<aside>
  <input aria-label="Search"><textarea aria-label="Comment"></textarea>
  <div contenteditable="true" aria-label="Reply"><span>Reply</span></div>
  <button>Player control</button><a href="#comments">Comments</a>
  <div role="slider" tabindex="0">Volume</div><div id="shadow"></div>
</aside>
<script>
  window.controlClicks = 0;
  document.querySelector('button').onclick = () => window.controlClicks++;
  document.querySelector('#shadow').attachShadow({mode:'open'}).innerHTML = '<input aria-label="Shadow input">';
  for (const video of document.querySelectorAll('video')) {
    const canvas = document.createElement('canvas');
    canvas.width = 300; canvas.height = 450;
    const context = canvas.getContext('2d');
    const draw = () => { context.fillStyle = 'blue'; context.fillRect(0, 0, 300, 450); };
    draw(); setInterval(draw, 50);
    video.srcObject = canvas.captureStream(10);
    video.muted = true; video.play();
  }
</script>`;

let browser;
before(async () => {
  browser = await chromium.launch({
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : { channel: "chrome" }),
    headless: true,
  });
});
after(async () => { await browser?.close(); });

async function openPage(t, pathname = "/shorts/one") {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  t.after(() => context.close());
  await context.route("**/*", route => route.fulfill({ body: fixture, contentType: "text/html" }));
  const page = await context.newPage();
  await page.goto(`https://www.youtube.com${pathname}`);
  await page.waitForFunction(() => [...document.querySelectorAll("video")].every(v => v.currentTime > 0));
  await page.addScriptTag({ path: path.join(__dirname, "..", "youtube.js") });
  return page;
}

const paused = page => page.locator("video").evaluateAll(videos => videos.map(v => v.paused));

test("Space toggles only the visible Short without scrolling or leaking to YouTube handlers", async t => {
  const page = await openPage(t);
  await page.evaluate(() => {
    window.leakedKeys = [];
    for (const type of ["keydown", "keyup"]) {
      document.addEventListener(type, e => {
        if (e.code === "Space") {
          window.leakedKeys.push(type);
          const video = document.querySelector("#active");
          if (video.paused) video.play(); else video.pause();
        }
      });
    }
  });
  await page.keyboard.press("Space");
  assert.deepEqual(await paused(page), [false, true, false, false]);
  assert.equal(await page.evaluate(() => scrollY), 0);
  assert.deepEqual(await page.evaluate(() => window.leakedKeys), []);
  await page.keyboard.press("Space");
  await page.waitForFunction(() => !document.querySelector("#active").paused);
  assert.deepEqual(await paused(page), [false, false, false, false]);
});

test("holding Space toggles once and suppresses repeat scrolling", async t => {
  const page = await openPage(t);
  await page.keyboard.down("Space");
  await page.keyboard.down("Space");
  await page.keyboard.down("Space");
  await page.keyboard.up("Space");
  assert.deepEqual(await paused(page), [false, true, false, false]);
  assert.equal(await page.evaluate(() => scrollY), 0);
});

test("typing and focused controls retain Space behavior, including shadow DOM inputs", async t => {
  const page = await openPage(t);
  for (const label of ["Search", "Comment", "Reply", "Shadow input"]) {
    const field = page.getByLabel(label, { exact: true });
    await field.fill("hello");
    await field.press("End");
    await field.press("Space");
    const value = await field.evaluate(e => e.isContentEditable ? e.textContent : e.value);
    assert.match(value, /^hello[ \u00a0]$/);
  }
  await page.getByRole("button", { name: "Player control" }).press("Space");
  assert.equal(await page.evaluate(() => window.controlClicks), 1);
  for (const role of ["link", "slider"]) {
    await page.getByRole(role).press("Space");
  }
  assert.deepEqual(await paused(page), [false, false, false, false]);
});

test("modifier shortcuts, composition and unrelated keys are ignored", async t => {
  const page = await openPage(t);
  const prevented = await page.evaluate(() => [
    { altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true },
    { isComposing: true }, { key: "k", code: "KeyK" },
  ].map(options => {
    const event = new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true, ...options });
    document.body.dispatchEvent(event);
    return event.defaultPrevented;
  }));
  assert.deepEqual(prevented, [false, false, false, false, false, false]);
  assert.deepEqual(await paused(page), [false, false, false, false]);
});

test("follows Shorts feed and SPA route changes without affecting regular watch pages", async t => {
  const page = await openPage(t, "/watch?v=one");
  await page.keyboard.press("Space");
  assert.deepEqual(await paused(page), [false, false, false, false]);
  await page.evaluate(() => {
    history.pushState({}, "", "/shorts/two");
    document.querySelector("#active").style.top = "-1000px";
    document.querySelector("#next").style.top = "80px";
    scrollTo(0, 0);
  });
  await page.keyboard.press("Space");
  assert.deepEqual(await paused(page), [false, false, true, false]);
  await page.evaluate(() => history.pushState({}, "", "/watch?v=two"));
  await page.keyboard.press("Space");
  assert.deepEqual(await paused(page), [false, false, true, false]);
});

test("leaves Space alone without a visible Short and handles rejected playback", async t => {
  const page = await openPage(t);
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  const prevented = await page.evaluate(() => {
    document.querySelector("#active").style.display = "none";
    const event = new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true });
    document.body.dispatchEvent(event);
    return event.defaultPrevented;
  });
  assert.equal(prevented, false);
  await page.evaluate(() => {
    const video = document.querySelector("#active");
    video.style.display = "";
    video.pause();
    video.play = () => Promise.reject(new DOMException("Playback denied", "NotAllowedError"));
  });
  await page.keyboard.press("Space");
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(resolve)));
  assert.deepEqual(errors, []);
  assert.equal(await page.locator("#active").evaluate(v => v.paused), true);
});
