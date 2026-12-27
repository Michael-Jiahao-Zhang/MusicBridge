// Run with Chrome for Testing in a temporary profile. No account login.
// Use the real service worker, storage, alarms and dashboard with fake songs.
const { chromium } = require("playwright-core"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const ext = path.resolve(__dirname, "../extension");
(async () => {
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: process.env.CHROME_BIN,
    headless: true,
    args: ["--load-extension=" + ext, "--disable-extensions-except=" + ext],
    viewport: { width: 1240, height: 890 },
  });
  try {
    const sw =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    const host = new URL(sw.url()).host;
    const init = await ctx.newPage();
    await init.goto("chrome-extension://" + host + "/index.html");
    await init.waitForTimeout(500);
    const config = await ctx.newPage();
    await config.goto("chrome://extensions/?id=" + host);
    await config.waitForTimeout(600);
    const developer = config.locator("extensions-toolbar cr-toggle").first();
    if ((await developer.getAttribute("aria-pressed")) !== "true")
      await developer.click();
    await config.waitForTimeout(600);
    await config.locator("#allow-incognito cr-toggle").click({ timeout: 6000 });
    await config.waitForTimeout(3200);
    if (!init.isClosed()) await init.close();
    let page = await ctx.newPage();
    await page.goto("chrome-extension://" + host + "/index.html");
    assert.equal(
      await page.evaluate(() => chrome.extension.isAllowedIncognitoAccess()),
      true,
    );
    await ctx.route("https://music.apple.com/**", (r) =>
      r.fulfill({
        contentType: "text/html",
        body: "<title>Isolated fixture</title>",
      }),
    );
    const us = await ctx.newPage();
    await us.goto("https://music.apple.com/us/new");
    await page.evaluate(async () => {
      const w = await chrome.windows.create({
        url: "https://music.apple.com/cn/new",
        incognito: true,
      });
      return w.tabs.map((t) => t.id);
    });
    await page.waitForFunction(async () => {
      const tabs = await chrome.tabs.query({
        url: "https://music.apple.com/*",
      });
      return tabs.length === 2 && tabs.every((t) => t.status === "complete");
    });
    await page.evaluate(async () => {
      const tabs = await chrome.tabs.query({
        url: "https://music.apple.com/*",
      });
      if (tabs.length !== 2) throw Error("Expected two tabs");
      for (const t of tabs) {
        const [{ result }] = await chrome.scripting.executeScript({
          target: { tabId: t.id },
          world: "MAIN",
          func: (sf) => {
            const song = (id, lib) => ({
              type: lib ? "library-songs" : "songs",
              id: lib ? "i." + id : id,
              attributes: {
                name: [
                  "",
                  "Late Train",
                  "Paper Lanterns",
                  "Slow Tide",
                  "Echoes",
                  "Wildwood",
                ][id],
                artistName: [
                  "",
                  "Grey Harbour",
                  "Near North",
                  "The Alley Trio",
                  "Willow",
                  "Wind",
                ][id],
                albumName: [
                  "",
                  "Window Seat",
                  "Sunday Lights",
                  "Harbor Walk",
                  "East",
                  "West",
                ][id],
                isrc: "USABC210000" + id,
                playParams: lib ? { id: "i." + id, catalogId: id } : { id },
                durationInMillis: 180000,
              },
            });
            const lists = {
              "p.test": {
                name: "Night Drive",
                tracks: sf === "us" ? ["1", "2", "2", "4"] : ["2", "3"],
              },
              "p.more": {
                name: "Morning",
                tracks: sf === "us" ? ["1"] : ["2"],
              },
            };
            window.fixture = { lists, unavailable: true };
            const kit = {
              isAuthorized: true,
              api: {
                music: async (path, params, opts) => {
                  const out = (data, status = 200, meta) => ({
                    data: { data, meta },
                    status,
                  });
                  const playlist = (id) => ({
                    id,
                    type: "library-playlists",
                    attributes: { canEdit: true, name: lists[id].name },
                  });
                  if (path === "/v1/me/storefront") return out([{ id: sf }]);
                  if (path === "/v1/me/library/playlists") {
                    return out(Object.keys(lists).map(playlist));
                  }
                  if (path.endsWith("/tracks")) {
                    const list = lists[path.split("/").at(-2)];
                    if (opts.method === "POST") {
                      list.tracks.push(
                        ...JSON.parse(opts.body).data.map((t) => t.id),
                      );
                      return out(undefined, 204);
                    }
                    return out(list.tracks.map((id) => song(id, true)));
                  }
                  if (path.endsWith("/search") || params["filter[isrc]"])
                    return out([]);
                  if (path.endsWith("/songs"))
                    return out(
                      (params.ids || params["filter[equivalents]"])
                        .split(",")
                        .filter(
                          (id) =>
                            !(
                              id === "4" &&
                              path.includes("/cn/") &&
                              window.fixture.unavailable
                            ),
                        )
                        .map((id) => song(id, false)),
                    );
                  throw Error("unexpected endpoint");
                },
              },
            };
            Object.defineProperty(window, "MusicKit", {
              configurable: true,
              value: { getInstance: () => kit },
            });
            return window.MusicKit.getInstance() === kit;
          },
          args: [t.incognito ? "cn" : "us"],
        });
        if (!result) throw Error("fixture installation failed");
      }
    });
    const click = async (id) => {
      await page.locator("#" + id).click({ timeout: 4500 });
      await page.waitForFunction(
        () => !document.querySelector("main").inert,
        null,
        { timeout: 10000 },
      );
    };
    const change = async (lang) => {
      await page.selectOption("#language", lang);
      await page.waitForSelector(
        'html[lang^="' + lang + '"] main:not([inert])',
      );
    };
    await Promise.all([page.waitForEvent("load"), page.click("#localMode")]);
    await page.waitForSelector('body[data-mode="local"] main:not([inert])');
    await change("en");
    await click("refresh");
    console.log(
      "accounts",
      await page.locator("#src").innerText(),
      await page.locator("#msg").innerText(),
    );

    const open = page.url();
    const read = async () =>
      page.evaluate(
        async () =>
          (await chrome.storage.local.get("musicbridge.daily.v1"))[
            "musicbridge.daily.v1"
          ]?.[0],
      );
    const alarm = async () =>
      page.evaluate(async () => await chrome.alarms.get("musicbridge.daily"));
    const tracks = async (mode = "") =>
      page.evaluate(async (mode) => {
        const tabs = await chrome.tabs.query({
          url: "https://music.apple.com/*",
        });
        const data = {};
        for (const tab of tabs) {
          const [{ result }] = await chrome.scripting.executeScript({
            target: { tabId: tab.id },
            world: "MAIN",
            func: (incog, mode) => {
              const f = window.fixture;
              if (mode === "release") {
                f.unavailable = false;
                if (!incog) f.lists["p.test"].tracks.push("5");
                else
                  f.lists["p.test"].tracks = f.lists["p.test"].tracks.filter(
                    (t) => t !== "1",
                  );
              }
              return f.lists["p.test"].tracks;
            },
            args: [tab.incognito, mode],
          });
          data[tab.incognito ? "cn" : "us"] = result;
        }
        return data;
      }, mode);
    await click("both");
    await click("daily");
    assert.equal(await read(), undefined);
    assert.equal(await alarm(), undefined);
    const date = new Date(Date.now() + 70000);
    const time = [date.getHours(), date.getMinutes()]
      .map((t) => String(t).padStart(2, "0"))
      .join(":");
    await page.fill("#dailyTime", time);
    await click("addDaily");
    await page.click("#dailyConfirm [value=cancel]");
    assert.equal(await read(), undefined);
    await click("addDaily");
    await page.click("#dailyOK");
    await page
      .waitForSelector("main:not([inert]) #dailyJobs article", {
        timeout: 8000,
      })
      .catch(async (e) => {
        console.log(await page.innerText("#dailyStatus"));
        throw e;
      });
    await page.waitForFunction(
      async () => !!(await chrome.alarms.get("musicbridge.daily")),
    );
    const job = await read();
    console.log(
      "Scheduled",
      job.time,
      "timer delay",
      Math.ceil(((await alarm()).scheduledTime - Date.now()) / 1000),
    );
    assert.equal(job.time, time);
    assert.equal(job.both, true);
    assert.equal(job.state, undefined);
    const edit = async (value, expected) => {
      const row = page.locator("#dailyJobs article");
      await row.locator("select").selectOption(value);
      if (value === "custom")
        await row.locator("input[type=number]").fill(String(expected / 60));
      await row.locator("button").first().click();
      const preview = await page.innerText("#dailyTarget");
      assert.match(
        preview,
        new RegExp(String(value === "custom" ? expected / 60 : expected)),
      );
      await page.click("#dailyOK");
      for (
        let i = 0;
        i < 60 && (await read()).intervalSeconds !== expected;
        i++
      )
        await page.waitForTimeout(100);
      console.log(
        "edit",
        expected,
        (await read()).intervalSeconds,
        await page.innerText("#dailyStatus"),
      );
      await page.waitForSelector("main:not([inert]) #dailyJobs article");
      assert.equal((await read()).intervalSeconds, expected);
    };
    await edit("custom", 420);
    await edit("30", 30);
    const alarmAt = (await alarm()).scheduledTime;
    await page.close();
    assert.ok(alarmAt - Date.now() < 90000);
    await new Promise((done) =>
      setTimeout(done, Math.max(0, alarmAt - Date.now()) + 6500),
    );
    page = await ctx.newPage();
    await page.goto(open);
    page.setDefaultTimeout(12000);
    await page.waitForSelector(
      "main:not([inert]) #left option[value='p.test']",
      { state: "attached" },
    );
    await click("daily");
    console.log("Alarm result", await page.innerText("#dailyJobs"));
    const first = await read();
    console.log("Readback", await tracks());
    assert.equal(first.status, "dailyDone");
    assert.equal(first.stats.added, 2);
    assert.equal(first.state[0].pending.length, 1);
    assert.deepEqual((await tracks()).cn, ["2", "3", "1"]);
    assert.deepEqual((await tracks()).us, ["1", "2", "2", "4", "3"]);
    assert.match(await page.innerText("#dailyJobs"), /Retry queue/);
    await change("zh");
    await page.locator("#dailyJobs summary").click();
    assert.match(await page.innerText("#dailyJobs"), /Echoes/);
    await tracks("release");
    const secondAlarm = (await alarm()).scheduledTime;
    assert.ok(secondAlarm - Date.now() < 35000);
    await page.close();
    await new Promise((done) =>
      setTimeout(done, Math.max(0, secondAlarm - Date.now()) + 5500),
    );
    page = await ctx.newPage();
    await page.goto(open);
    await page.waitForSelector(
      "main:not([inert]) #left option[value='p.test']",
      { state: "attached" },
    );
    await click("daily");
    assert.deepEqual((await read()).stats, { fresh: 1, retried: 0, added: 1 });
    assert.deepEqual((await tracks()).cn, ["2", "3", "5"]);
    assert.equal((await read()).state[0].pending.length, 1);
    console.log(
      "PASS two closed-dashboard 30s checks, custom edit, delayed retry",
    );
    await edit("custom", 420);
    const now = async () => {
      const last = (await read()).success;
      await page.getByRole("button", { name: "立即运行" }).click();
      await page.click("#dailyOK");
      for (let n = 0; n < 100 && (await read()).success <= last; n++)
        await page.waitForTimeout(170);
      console.log(
        "after run",
        await page.innerText("#dailyStatus"),
        (await read()).status,
      );
      await page.waitForSelector("main:not([inert]) #dailyJobs article");
    };
    await now();
    const second = await read();
    console.log("Retry", second.stats, await tracks());
    assert.deepEqual(second.stats, { fresh: 0, retried: 1, added: 1 });
    assert.deepEqual((await tracks()).cn, ["2", "3", "5", "4"]);
    await now();
    assert.deepEqual((await read()).stats, { fresh: 0, retried: 0, added: 0 });
    await page.getByRole("button", { name: "暂停", exact: true }).click();
    await page.getByRole("button", { name: "恢复计划" }).waitFor();
    assert.equal((await read()).paused, true);
    await page.waitForFunction(
      async () => !(await chrome.alarms.get("musicbridge.daily")),
    );
    await page.getByRole("button", { name: "恢复计划" }).click();
    await page.click("#dailyOK");
    await page.waitForSelector('#dailyJobs article button:has-text("暂停")');
    await page.waitForFunction(
      async () => !!(await chrome.alarms.get("musicbridge.daily")),
    );
    await page.getByRole("button", { name: "移除计划" }).click();
    await page.click("#dailyOK");
    await page.waitForSelector("#dailyJobs article", { state: "detached" });
    await page.waitForSelector("main:not([inert])");
    await page.waitForFunction(
      async () => !(await chrome.alarms.get("musicbridge.daily")),
    );
    assert.equal(await read(), undefined);
    await click("history");
    assert.equal(await page.locator("#historyRows article").count(), 4);
    console.log(
      "PASS: real alarm with closed dashboard, retry, delta, deletion, idempotency, pause, resume, removal, backup",
    );
  } finally {
    await ctx.close();
  }
})();
