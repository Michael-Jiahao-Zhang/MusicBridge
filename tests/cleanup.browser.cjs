const { chromium } = require("playwright-core"),
  path = require("node:path"),
  assert = require("node:assert/strict");
const ext = path.resolve(__dirname, "../extension");
const html = `<!doctype html><meta charset=utf-8><body><main></main><script>
const read=()=>JSON.parse(localStorage.getItem("playlist")||'["1","2","3"]')
const track=(id,library=false)=>({id:library?"i."+id:id,type:library?"library-songs":"songs",attributes:{name:"Song",artistName:"Artist",albumName:"Release "+id,durationInMillis:212000,isrc:"USAAA2600123",playParams:{id:library?"i."+id:id,catalogId:id}},relationships:{artists:{data:[{id:"9"}]}}})
window.MusicKit={getInstance:()=>({isAuthorized:true,api:{music:async(path,q,opts)=>{
 if(opts.method)throw Error("Unexpected request")
 const ok=data=>({status:200,data:{data}})
 if(path==="/v1/me/storefront")return ok([{id:"us"}])
 if(path==="/v1/me/library/playlists")return ok([{id:"p.test",type:"library-playlists",attributes:{canEdit:true,name:"Fixture"}}])
 if(path==="/v1/me/library/playlists/p.test/tracks")return ok(read().map(id=>track(id,true)))
 if(path==="/v1/catalog/us/songs")return ok(q.ids.split(",").map(id=>track(id)))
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
        /Possible duplicate groups/,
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
      await page.evaluate(() => {
        chrome.tabs.create = async ({ windowId, url }) => {
          if (url !== "https://music.apple.com/us/library/playlist/p.test")
            throw Error("Wrong playlist");
          const [tab] = await chrome.tabs.query({ windowId, url });
          return tab;
        };
      });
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
      assert.deepEqual(errors, []);
      console.log(
        "PASS: popular, first, manual, cancel, removal, readback and rescan",
      );
    } catch (e) {
      console.log(errors, (await page.innerText("body")).slice(-800));
      throw e;
    }
  } finally {
    await ctx.close();
  }
})();
