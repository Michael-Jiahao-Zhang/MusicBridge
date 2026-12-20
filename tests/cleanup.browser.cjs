const { chromium } = require("playwright-core"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const ext = path.resolve(__dirname, "../extension");
const html = `<!doctype html><meta charset=utf-8><body><main></main><script>
const read=()=>JSON.parse(localStorage.getItem("playlist")||'["1","2","3"]')
const track=(id,library=false)=>({id:library?"i."+id:id,type:library?"library-songs":"songs",attributes:{name:id==="4"?"Fourth":"Song",artistName:"Artist",albumName:"Release "+id,durationInMillis:212000,isrc:id==="4"?"USAAA2600124":"USAAA2600123",playParams:{id:library?"i."+id:id,catalogId:id}},relationships:{artists:{data:[{id:"9"}]}}})
window.MusicKit={getInstance:()=>({isAuthorized:true,api:{music:async(path,q,opts)=>{
 if (opts.method==="POST"){
 const body=JSON.parse(opts.body)
 if(path==="/v1/me/library/playlists"){
 localStorage.setItem("copy",JSON.stringify(body.relationships.tracks.data.map(t=>t.id)))
 return {status:201,data:{data:[{id:"p.copy",type:"library-playlists"}]}}
 }
 if(path!=="/v1/me/library/playlists/p.test/tracks")throw Error("Unexpected request")
 localStorage.setItem("playlist",JSON.stringify([...read(),...body.data.map(t=>t.id)]))
 return {status:204,data:{}}
 }
 if(opts.method)throw Error("Unexpected request")
 const ok=data=>({status:200,data:{data}})
 if(path==="/v1/me/library/playlists/p.copy/tracks")return ok(JSON.parse(localStorage.getItem("copy")).map(id=>track(id,true)))
 if(path==="/v1/me/storefront")return ok([{id:"us"}])
 if(path==="/v1/me/library/playlists")return ok([{id:"p.test",type:"library-playlists",attributes:{canEdit:true,name:"Fixture"}}])
 if(path==="/v1/me/library/playlists/p.test/tracks")return ok(read().map(id=>track(id,true)))
 if(path.endsWith("/songs"))return ok((q.ids||q["filter[equivalents]"]).split(",").map(id=>track(id)))
 if(path==="/v1/catalog/us/artists/9/view/top-songs")return ok([track("2")])
 throw Error(path)
}}})}
function render(){
 const main=document.querySelector("main")
 main.innerHTML=""
 read().forEach((id,i)=>{
 const row=document.createElement("div")
 row.setAttribute("role","row")
 row.innerHTML='<a href="/us/song/title/'+id+'">Song</a><button aria-haspopup="true" aria-label="more">…</button>'
 row.querySelector("button").onclick=()=>{
 for(const name of ["Delete from Library","Remove from Playlist"]){
 const cmd=document.createElement("button")
 cmd.textContent=name
 cmd.onclick=()=>{
 if(name!=="Remove from Playlist")throw Error("Wrong command!")
 const list=read()
 list.splice(i,1)
 localStorage.setItem("playlist",JSON.stringify(list))
 render()
 }
 main.append(cmd)
 }
 }
 main.append(row)
 })
}
render()
</script>`;
(async () => {
  const ctx = await chromium.launchPersistentContext("", {
    executablePath: process.env.CHROME_BIN,
    headless: true,
    offline: true,
    args: ["--load-extension=" + ext, "--disable-extensions-except=" + ext],
    viewport: { width: 1240, height: 890 },
  });
  try {
    ctx.setDefaultTimeout(10000);
    const errors = [];
    ctx.on("weberror", (e) => errors.push(e.error().message));
    await ctx.route(/^https?:/, (r) =>
      r.request().url().startsWith("https://music.apple.com/")
        ? r.fulfill({ contentType: "text/html", body: html })
        : r.abort(),
    );
    const sw =
      ctx.serviceWorkers()[0] || (await ctx.waitForEvent("serviceworker"));
    const us = await ctx.newPage();
    await us.goto("https://music.apple.com/us/new");
    const page = await ctx.newPage();
    await page.goto(
      "chrome-extension://" + new URL(sw.url()).host + "/index.html",
    );
    await Promise.all([page.waitForEvent("load"), page.click("#localMode")]);
    await page.waitForSelector('body[data-mode="local"] main:not([inert])');
    try {
      await page.waitForSelector(
        "main:not([inert]) #left option[value='p.test']",
        { state: "attached" },
      );
      const switchTo = async (lang) => {
        await page.selectOption("#language", lang);
        await page.waitForSelector(
          'html[lang^="' + lang + '"] main:not([inert])',
        );
      };
      await switchTo("en");
      assert.equal(await page.innerText("#organize"), "Find duplicates");
      await page.click("#guide");
      assert.match(await page.innerText("#help"), /Allow in Incognito/);
      await page.click("#help .close");
      await switchTo("zh");
      await page.reload();
      await page.waitForSelector(
        "main:not([inert]) #left option[value='p.test']",
        { state: "attached" },
      );
      assert.equal(await page.innerText("#organize"), "整理重复");
      await page.click("#organize");
      await page.waitForSelector("#groups fieldset");
      const selected = () => page.locator("#groups input:checked").inputValue();
      assert.equal(await selected(), "1");
      assert.match(await page.innerText("#groups"), /相同录音 · ISRC 一致/);
      await page.selectOption("#strategy", "first");
      assert.equal(await selected(), "0");
      await page.selectOption("#strategy", "manual");
      assert.equal(await selected(), "-1");
      assert(await page.isDisabled("#prepareClean"));
      await page.check('#groups input[value="1"]');
      await switchTo("en");
      assert.equal(await selected(), "1");
      assert.equal(await page.inputValue("#strategy"), "manual");
      assert.match(
        await page.innerText("#cleanIntro"),
        /Same track · 0\. Same recording · 1\. Review · 0/,
      );
      assert.match(await page.innerText("#groups"), /Artist’s top songs #1/);
      assert.equal(await page.inputValue("#left"), "p.test");
      await page.click("#prepareClean");
      assert.match(
        await page.innerText("#cleanConfirm"),
        /Remove tracks from this playlist/,
      );
      assert.equal(await page.locator("#cleanItems .cut").count(), 2);
      await page.click('#cleanConfirm button[value="cancel"]');
      assert.equal(
        await us.evaluate(() => localStorage.getItem("playlist")),
        null,
      );
      await switchTo("zh");
      assert.equal(await selected(), "1");
      await page.click("#prepareClean");
      // Preload the intercepted fixture. Chrome-initiated navigations may skip routing.
      const editor = await ctx.newPage();
      await editor.goto("https://music.apple.com/us/library/playlist/p.test");
      const attachEditor = () =>
        page.evaluate(() => {
          chrome.tabs.create = async ({ windowId, url }) => {
            if (url !== "https://music.apple.com/us/library/playlist/p.test")
              throw Error("Wrong playlist");
            const [tab] = await chrome.tabs.query({ windowId, url });
            return tab;
          };
        });
      await attachEditor();
      await page.click('#cleanConfirm button[value="ok"]');
      await page.waitForFunction(
        () =>
          /已回读确认|请重新检查歌单/.test(
            document.querySelector("#msg").innerText,
          ),
        null,
        { timeout: 30000 },
      );
      assert.match(await page.innerText("#msg"), /已回读确认.*移出 2 条/);
      assert.equal(
        await us.evaluate(() => localStorage.getItem("playlist")),
        '["2"]',
      );
      await page.waitForSelector(
        "main:not([inert]) #left option[value='p.test']",
        { state: "attached" },
      );
      await page.click("#organize");
      await page.waitForSelector("#cleanIntro:visible");
      assert.match(await page.innerText("#cleanIntro"), /未发现重复/);
      await page.reload();
      await page.waitForSelector(
        "main:not([inert]) #left option[value='p.test']",
        { state: "attached" },
      );
      await page.click("#history");
      await page.waitForSelector(".versionRow");
      assert.match(await page.innerText("#historyRows"), /已核实/);
      const restore = async (text, kind = "整理重复") => {
        await page
          .locator(".versionRow")
          .filter({ hasText: kind })
          .getByRole("button", { name: text, exact: true })
          .click();
        await page.click('#restore button[value="ok"]');
        await page.waitForFunction(
          () =>
            !document.querySelector("main").inert &&
            document
              .querySelector("#msg")
              .innerText.includes("已回读核实恢复结果"),
        );
      };
      await restore("恢复为副本");
      assert.equal(
        await us.evaluate(() => localStorage.getItem("copy")),
        '["1","2","3"]',
      );
      assert.equal(
        await us.evaluate(() => localStorage.getItem("playlist")),
        '["2"]',
      );
      await restore("回滚此操作");
      assert.equal(
        await us.evaluate(() => localStorage.getItem("playlist")),
        '["2","1","3"]',
      );
      assert.match(await page.innerText("#historyRows"), /已回滚/);
      const snapshot = {
        format: "musicbridge/1",
        sf: "cn",
        name: "Fixture",
        tracks: [
          {
            cid: "4",
            name: "Fourth",
            artist: "Artist",
            type: "songs",
            ms: 212000,
            isrc: "USAAA2600124",
          },
        ],
      };
      await page.setInputFiles("#file", {
        name: "fixture.json",
        mimeType: "application/json",
        buffer: Buffer.from(JSON.stringify(snapshot)),
      });
      await page.waitForSelector(
        "main:not([inert]) #left option[value='snapshot']",
        { state: "attached" },
      );
      await page.click("#preview");
      await page.click("#sync");
      await page.click('#confirm button[value="ok"]');
      await page.waitForFunction(() =>
        document.querySelector("#msg").innerText.includes("同步完成"),
      );
      assert.equal(
        await us.evaluate(() => localStorage.getItem("playlist")),
        '["2","1","3","4"]',
      );
      await editor.reload();
      await attachEditor();
      await page.click("#refresh");
      await page.click("#history");
      await restore("回滚此操作", "同步添加");
      assert.equal(
        await us.evaluate(() => localStorage.getItem("playlist")),
        '["2","1","3"]',
      );
      assert.deepEqual(errors, []);
      console.log(
        "PASS: popular, first, manual, cancel, removal, rescan, persistent history, ordered copy and undo",
      );
    } catch (e) {
      console.log(errors, (await page.innerText("body")).slice(-800));
      throw e;
    }
  } finally {
    await ctx.close();
  }
})();
