// macOS, Chrome for Testing. Only synthetic tracks, two temporary browser
// profiles, and a native host scoped to those two test directories.
const { chromium } = require("playwright-core");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { execFileSync } = require("node:child_process");
const crypto = require("node:crypto");
const assert = require("node:assert/strict");
const tmp = fs.realpathSync(
  fs.mkdtempSync(path.join(os.tmpdir(), "bridge-test-")),
);
const ext = path.join(tmp, "extension");
fs.cpSync(path.resolve(__dirname, "../extension"), ext, { recursive: true });
const manifest = require(path.join(ext, "manifest.json"));
manifest.permissions.push(...manifest.optional_permissions);
delete manifest.optional_permissions;
fs.writeFileSync(path.join(ext, "manifest.json"), JSON.stringify(manifest));
const id = crypto
  .createHash("sha256")
  .update(ext)
  .digest("hex")
  .slice(0, 32)
  .replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));
const host = path.join(tmp, "relay");
const python = execFileSync(
  "python3",
  ["-c", "import sys;print(sys.executable)"],
  { encoding: "utf8" },
).trim();
fs.writeFileSync(
  host,
  "#!" +
    python +
    " -I\n" +
    fs
      .readFileSync(path.resolve(__dirname, "../macos/relay.py"), "utf8")
      .replace("Path.home()", "Path(" + JSON.stringify(tmp) + ")"),
  { mode: 0o700 },
);
const contexts = [];
let code;
const jobsKey = "musicbridge.daily.v1";
async function launch(role, initial) {
  const dir = path.join(tmp, role),
    natives = path.join(dir, "NativeMessagingHosts");
  fs.mkdirSync(natives, { recursive: true });
  const name = "org.musicbridge.profiles";
  fs.writeFileSync(
    path.join(natives, name + ".json"),
    JSON.stringify({
      name,
      description: "Fixture",
      path: host,
      type: "stdio",
      allowed_origins: ["chrome-extension://" + id + "/"],
    }),
  );
  const ctx = await chromium.launchPersistentContext(dir, {
    executablePath: process.env.CHROME_BIN,
    headless: true,
    args: [
      "--load-extension=" + ext,
      "--disable-extensions-except=" + ext,
      "--host-resolver-rules=MAP music.apple.com ~NOTFOUND",
    ],
  });
  contexts.push(ctx);
  const sw =
    ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
  assert.equal(new URL(sw.url()).host, id);
  await ctx.route("https://music.apple.com/**", (route) =>
    route.fulfill({ contentType: "text/html", body: "<title>fixture</title>" }),
  );
  const page = await ctx.newPage();
  page.setDefaultTimeout(12000);
  await page.goto("chrome-extension://" + id + "/index.html");
  if (initial) {
    await page.click("#localMode");
    await page.waitForSelector("#profiles");
    await page.locator("#profiles summary").click();
    if (role === "main") {
      await page.click("#beMain");
      await page.waitForSelector("#linkActive");
      await page.click("#showCode");
      code = await page.inputValue("#linkCode");
      assert.equal(code.length, 32);
      await page.click("#showCode");
    } else {
      await page.fill("#pairCode", code);
      await page.click("#bePeer");
    }
  }
  await page.waitForSelector("#linkActive");
  await page.waitForFunction(
    async () =>
      (await chrome.tabs.query({ url: "https://music.apple.com/*" })).length >
      0,
    null,
    { timeout: 12000 },
  );
  const targets = await page.evaluate(async () =>
    (await chrome.tabs.query({ url: "https://music.apple.com/*" })).map(
      (t) => t.id,
    ),
  );
  assert.equal(targets.length, 1);
  const expected =
    "https://music.apple.com/" + (role === "main" ? "us" : "cn") + "/new";
  assert.equal(
    await page.evaluate(
      async (id) => (await chrome.tabs.get(id)).url,
      targets[0],
    ),
    expected,
  );
  await page.evaluate(
    (id) => chrome.tabs.update(id, { active: true }),
    targets[0],
  );
  const pages = ctx
    .pages()
    .filter((t) => t !== page && !t.url().includes("chrome-extension:"));
  // Restore the stub in the tab created before routing was installed. DNS is blocked.
  const tabs = ctx
    .pages()
    .filter((p) => p.url().startsWith("https://music.apple.com/"));
  const music = tabs[0] || pages.at(-1);
  await music.goto(expected);
  await music.evaluate((role) => {
    const sf = role === "main" ? "us" : "cn";
    window.tracks = JSON.parse(
      localStorage.getItem("tracks") || (sf === "cn" ? '["2"]' : '["1"]'),
    );
    const kit = {
      isAuthorized: true,
      api: {
        music: async (path, q, opts) => {
          const out = (data) => ({ data: { data }, status: 200 });
          const song = (id) => ({
            id,
            type: "songs",
            attributes: {
              name: "Song " + id,
              artistName: "Band",
              durationInMillis: 180000,
              playParams: { id },
              isrc: "USABC210000" + id,
            },
          });
          if (path === "/v1/me/storefront") return out([{ id: sf }]);
          if (path === "/v1/me/library/playlists")
            return out([
              { id: "p." + sf, attributes: { name: "Pair", canEdit: true } },
            ]);
          if (path.endsWith("/tracks")) {
            if (opts.method === "POST") {
              window.tracks.push(
                ...JSON.parse(opts.body).data.map((t) => t.id),
              );
              localStorage.setItem("tracks", JSON.stringify(window.tracks));
              return { status: 204, data: {} };
            }
            return out(window.tracks.map(song));
          }
          if (path.endsWith("/songs"))
            return out(
              (q.ids || q["filter[equivalents]"] || "")
                .split(",")
                .filter(Boolean)
                .map(song),
            );
          throw Error("unexpected");
        },
      },
    };
    window.MusicKit = { getInstance: () => kit };
  }, role);
  return { page, music };
}
async function closeAll() {
  await Promise.all(contexts.splice(0).map((ctx) => ctx.close()));
}
(async () => {
  try {
    for (const first of [true, false]) {
      const main = await launch("main", first);
      const peer = await launch("peer", first);
      const p = main.page;
      await p
        .waitForFunction(
          async () =>
            (
              await chrome.runtime.sendMessage({
                type: "profile",
                action: "status",
              })
            ).link === "online",
          null,
          { timeout: 16000 },
        )
        .catch(async (e) => {
          console.log(
            await p.innerText("#linkState"),
            await peer.page.innerText("#linkState"),
          );
          throw e;
        });
      await p.click("#refresh");
      await p.waitForFunction(
        () => document.querySelector("#dst").value === "private",
        null,
        { timeout: 8000 },
      );
      if (first) {
        await p.check("#both");
        await p.click("#daily");
        await p.click("#addDaily");
        await p.click("#dailyOK");
        await p.waitForSelector("#dailyJobs article");
      }
      const job = await p.evaluate(
        async (key) => (await chrome.storage.local.get(key))[key][0],
        jobsKey,
      );
      assert.equal(job.both, true);
      assert.equal(job.ends[1].pid, "p.cn");
      if (!first) {
        // The restored profile is already overdue. Do not request a manual run.
        await p.waitForFunction(
          async ([key, t]) => {
            const j = (await chrome.storage.local.get(key))[key][0];
            return (
              j.status === "dailyDone" &&
              j.success > t &&
              j.stats.added === 0 &&
              j.next > Date.now()
            );
          },
          [jobsKey, job.previous],
          { timeout: 100000, polling: 1000 },
        );
      } else {
        const result = await p.evaluate(
          (id) =>
            chrome.runtime.sendMessage({ type: "daily", action: "run", id }),
          job.id,
        );
        assert.equal(result, "dailyDone");
        await p.evaluate(async (key) => {
          const [j] = (await chrome.storage.local.get(key))[key];
          await chrome.storage.local.set({
            [key]: [{ ...j, next: Date.now() - 3600000, previous: j.success }],
          });
        }, jobsKey);
      }
      for (const endpoint of [main, peer])
        assert.deepEqual(
          await endpoint.music.evaluate(() => window.tracks.slice().sort()),
          ["1", "2"],
        );
      console.log(
        first
          ? "Two profiles merged and verified"
          : "Restart restored both tabs, link, schedule and no duplicate writes",
      );
      await closeAll();
    }
  } finally {
    await closeAll();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
