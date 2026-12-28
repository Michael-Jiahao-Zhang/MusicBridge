import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { messages } from "../extension/messages.mjs";
import { resolveLanguage, translate } from "../extension/i18n.mjs";
const read = (name) =>
  readFile(new URL("../extension/" + name, import.meta.url), "utf8");

test("Locale follows Chrome until the user makes a choice", () => {
  for (const ui of ["zh", "zh-CN", "zh_HK", "zh-TW"])
    assert.equal(resolveLanguage(null, ui), "zh");
  for (const ui of ["en", "fr-CA", "ja"])
    assert.equal(resolveLanguage(null, ui), "en");
  assert.equal(resolveLanguage("en", "zh-CN"), "en");
  assert.equal(resolveLanguage("zh", "en-US"), "zh");
  assert.equal(resolveLanguage("invalid", "en-US"), "en");
});
test("Both translations cover every message and use the same placeholders", async () => {
  const keys = new Set();
  for (const [, key] of (await read("index.html")).matchAll(
    /data-(?:msg|aria-label|placeholder|title)="([^"]+)"/g,
  ))
    keys.add(key);
  for (const file of [
    "app",
    "apple",
    "cleanup",
    "engine",
    "smart",
    "history",
    "schedule-ui",
    "privacy-ui",
    "profiles",
    "profile-ui",
    "connection",
  ]) {
    for (const [, key] of (await read(file + ".mjs")).matchAll(
      /(?:tr\(|error: )"([a-zA-Z]+)"/g,
    ))
      keys.add(key);
  }
  for (const key of keys) assert.ok(Object.hasOwn(messages, key), key);
  for (const [key, [zh, en]] of Object.entries(messages)) {
    assert.ok(zh.trim() && en.trim(), key);
    assert.doesNotMatch(en, /\p{Script=Han}/u);
    const args = (s) => s.match(/\{\d+\}/g)?.sort();
    assert.deepEqual(args(zh), args(en), key);
  }
});
test("Names remain literal in localized confirmations", () => {
  const name = "春雨 {0} $& <Daylight>";
  assert.equal(
    translate("zh", "removed", "美区", name, 2),
    "已回读确认，从 美区《" + name + "》移出 2 条。资料库未删除歌曲。",
  );
  assert.match(
    translate("en", "removed", "US", name, 2),
    /春雨 \{0\} \$& <Daylight>/,
  );
});
test("Manifest labels exist for English and Simplified Chinese", async () => {
  const manifest = await read("manifest.json");
  for (const lang of ["en", "zh_CN"]) {
    const strings = JSON.parse(
      await read("_locales/" + lang + "/messages.json"),
    );
    for (const [, key] of manifest.matchAll(/__MSG_(\w+)__/g))
      assert.ok(strings[key].message);
  }
});

test("Translation keys are unique so frequency labels cannot mask saved-pair labels", async () => {
  const keys = Array.from(
    (await read("messages.mjs")).matchAll(/^  (\w+):/gm),
    (m) => m[1],
  );
  assert.equal(new Set(keys).size, keys.length);
  assert.equal(translate("en", "customInterval"), "Custom interval");
  assert.equal(translate("en", "custom"), "Saved");
});
