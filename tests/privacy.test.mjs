import { test } from "node:test";
import assert from "node:assert/strict";
import {
  retention,
  choiceKey,
  scheduleKey,
  setRetention,
  clearReceipts,
  erase,
  dataStore,
} from "../extension/privacy.mjs";
import { dispatch } from "../extension/scheduler.mjs";
import { sampleCatalog } from "../extension/demo.mjs";
import { match } from "../extension/engine.mjs";

function setup(t) {
  const store = () => {
    const data = {};
    return {
      data,
      get: async (k) =>
        k === null ? structuredClone(data) : { [k]: structuredClone(data[k]) },
      set: async (v) => Object.assign(data, structuredClone(v)),
      remove: async (keys) => keys.forEach((k) => delete data[k]),
    };
  };
  const storage = { local: store(), session: store() };
  const alarms = new Set(["musicbridge.daily", "musicbridge.wake"]);
  for (const [name, value] of Object.entries({
    chrome: { storage, alarms: { clear: (k) => alarms.delete(k) } },
    navigator: { locks: { request: (name, opt, fn) => fn({ name }) } },
  })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() =>
      previous
        ? Object.defineProperty(globalThis, name, previous)
        : delete globalThis[name],
    );
  }
  return { ...storage, alarms };
}
test("Upgrading requires consent. Old timers stop and enabling persistence never resumes a job", async (t) => {
  const { local, alarms } = setup(t);
  await local.set({ [scheduleKey]: [{ id: "j", next: 0 }] });
  assert.equal(await retention(), "");
  await assert.rejects(dataStore());
  assert.equal(await dispatch({ action: "tick" }), "localRequired");
  assert.equal(alarms.size, 0);
  assert.ok(local.data[scheduleKey][0].paused);
  await setRetention("local");
  assert.ok(local.data[scheduleKey][0].paused);
  assert.equal(await dataStore(), local);
});
test("Session-only data is isolated and never promoted when switching", async (t) => {
  const { local, session } = setup(t);
  await setRetention("session");
  assert.equal(await dataStore(), session);
  await session.set({ pairs: ["x"], "version/1": {}, "pending/x": [] });
  await clearReceipts();
  assert.ok(session.data["version/1"]);
  assert.equal(session.data[choiceKey], true);
  assert.equal(session.data["pending/x"], undefined);
  assert.equal(await dispatch({ action: "add" }), "localRequired");
  await setRetention("local");
  assert.equal(local.data.pairs, undefined);
  assert.equal(await dataStore(), local);
});
test("Wipe preserves language and fails closed if a write is ambiguous", async (t) => {
  const { local, session } = setup(t);
  await local.set({
    language: "en",
    [scheduleKey]: [{ blocked: true }],
    pairs: [1],
  });
  await session.set({ "version/1": {}, "pending/a": [] });
  let count = 0;
  const clear = async () => count++;
  assert.equal(await erase(clear), false);
  await clearReceipts();
  assert.equal(await erase(clear), false);
  assert.equal(count, 0);
  await local.set({ [scheduleKey]: [] });
  assert.equal(await erase(clear), true);
  assert.deepEqual(local.data, { language: "en" });
  assert.deepEqual(session.data, {});
  assert.equal(count, 1);
});
test("Offline fixture uses matching logic and never selects the other artist", async () => {
  const { tracks, dest, api } = sampleCatalog();
  const rows = await match(tracks, dest, api, "cn", undefined, "us");
  assert.deepEqual(
    rows.map((r) => r.state),
    ["add", "exists", "missing", "add"],
  );
  assert.equal(rows[2].reason, "noArtist");
  assert.equal(rows[2].track.artist, "Willow Street");
  assert.equal(rows[2].pick, undefined);
});
