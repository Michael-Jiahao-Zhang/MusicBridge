const { chromium } = require("playwright-core");
const path = require("node:path"),
  assert = require("node:assert/strict");
const ext = path.resolve(__dirname, "../extension");
(async () => {
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: process.env.CHROME_BIN,
    headless: true,
    offline: true,
    args: ["--load-extension=" + ext, "--disable-extensions-except=" + ext],
  });
  try {
    const sw =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    page.setDefaultTimeout(9000);
    await page.goto(
      "chrome-extension://" + new URL(sw.url()).host + "/index.html",
    );
    await page.waitForSelector("#sessionMode");
    await page.selectOption("#language", "en");
    await page.waitForSelector('html[lang="en"] main:not([inert])');
    const mode = async (id, expect) => {
      if (expect !== "session")
        page.once("dialog", (dialog) => dialog.accept());
      await Promise.all([page.waitForEvent("load"), page.click("#" + id)]);
      await page.waitForSelector(
        'body[data-mode="' + expect + '"] main:not([inert])',
      );
    };
    assert.equal(await page.isVisible("#src"), false);
    await page.click("#offline");
    await page.waitForSelector("#rows .song");
    assert.match(await page.innerText("#counts"), /Unmatched 1/);
    assert.equal(await page.isVisible("#sync"), false);
    await page
      .locator("#rows .song")
      .filter({ hasText: "Echoes" })
      .locator("button")
      .click();
    assert.match(await page.innerText("#original"), /Willow Street/);
    assert.match(await page.innerText("#options"), /Copper Bay/);
    await page.click("#review button.close");
    assert.equal(
      await page.evaluate(
        async () =>
          (await chrome.tabs.query({ url: "https://music.apple.com/*" }))
            .length,
      ),
      0,
    );
    await mode("sessionMode", "session");
    await page.click("#daily");
    assert.ok(await page.isDisabled("#addDaily"));
    assert.match(await page.innerText("#dailyPair"), /requires local storage/);
    async function put(id) {
      await page.evaluate(async (id) => {
        const { historyDB } = await import("./history.mjs");
        await historyDB.put({ id, time: 1 });
      }, id);
    }
    const list = () =>
      page.evaluate(async () =>
        (await (await import("./history.mjs")).historyDB.list()).map(
          (t) => t.id,
        ),
      );
    await put("session");
    await page.reload();
    await page.waitForSelector("main:not([inert]) #daily");
    assert.deepEqual(await list(), ["session"]);
    await page.click("#privacy");
    await mode("localMode", "local");
    assert.deepEqual(await list(), []);
    await put("persistent");
    await page.evaluate(() => chrome.storage.local.set({ pairs: [] }));
    await page.click("#privacy");
    await page.evaluate(() =>
      chrome.storage.session.set({ "pending/foo": [{}] }),
    );
    page.once("dialog", (d) => d.accept());
    await page.click("#erase");
    await page.waitForSelector("#privacyError");
    assert.match(await page.innerText("#privacyError"), /pending writes/);
    await page.evaluate(() => chrome.storage.session.remove("pending/foo"));
    await mode("erase", "");
    assert.deepEqual(
      await page.evaluate(() => chrome.storage.local.get(null)),
      { language: "en" },
    );
    assert.deepEqual(
      await page.evaluate(() => chrome.storage.session.get(null)),
      {},
    );
    await mode("localMode", "local");
    assert.deepEqual(await list(), []);
    assert.deepEqual(errors, []);
    console.log(
      "PASS: consent, offline preview, storage isolation, pending guard and erase",
    );
  } finally {
    await ctx.close();
  }
})();
