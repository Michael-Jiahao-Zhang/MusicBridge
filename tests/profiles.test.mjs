import { test } from "node:test";
import assert from "node:assert/strict";
import {
  validProfile,
  makePeer,
  permitted,
  ensurePage,
} from "../extension/profiles.mjs";
import { bind } from "../extension/delta.mjs";
import { profileKey, setRetention } from "../extension/privacy.mjs";
const tracks = "/v1/me/library/playlists/p.CN-2/tracks";
const song = { type: "songs", id: "123" };
const append = { path: tracks, query: {}, body: { data: [song] } };
test("Only valid roles and 32 character pairing keys enable the local link", () => {
  for (const role of ["main", "peer"])
    assert.ok(validProfile({ role, code: "a".repeat(32) }));
  for (const value of [
    null,
    {},
    { role: "main", code: "" },
    { role: "peer", code: "g".repeat(32) },
    { role: "invalid", code: "a".repeat(32) },
  ])
    assert.equal(validProfile(value), false);
});
test("Only paged playlist and catalog reads, create and append may cross the link", () => {
  for (const path of [
    tracks,
    "/v1/me/storefront",
    "/v1/me/library/playlists",
    "/v1/me/library/songs",
    "/v1/catalog/us/search",
    "/v1/catalog/cn/songs",
  ])
    assert.ok(permitted({ path, query: { "filter[isrc]": "AAA" } }));
  assert.ok(permitted(append));
  assert.ok(
    permitted({
      path: "/v1/me/library/playlists",
      query: {},
      body: {
        attributes: { name: "Set" },
        relationships: { tracks: { data: [song] } },
      },
    }),
  );
  for (const request of [
    null,
    { path: "https://example.com", query: {} },
    { path: "/v1/me/account", query: {} },
    { path: tracks, query: { a: {} } },
    { ...append, path: tracks.replace("p.CN-2", "..") },
    { ...append, path: "/v1/me/storefront" },
    { ...append, body: { data: [{ ...song, id: "bad" }] } },
    { ...append, body: { data: [song], method: "DELETE" } },
    { ...append, body: { data: [{ ...song, token: "x" }] } },
    { ...append, query: { params: 1 } },
    { ...append, body: { data: [] } },
  ])
    assert.equal(permitted(request), false);
});
test("Ignore Incognito, revalidate country on writes and invalidate handles on reconnect", async () => {
  let sf = "cn",
    writes = 0;
  const tabs = async () => [{ incognito: true }, { id: 2, incognito: false }];
  const transport = async (t, r) => {
    assert.equal(t.id, 2);
    t.doc = "doc";
    if (!r.path) return { authorized: true };
    if (r.path === "/v1/me/storefront") return { items: [{ id: sf }] };
    if (r.body) writes++;
    return { status: 204 };
  };
  const peer = makePeer(tabs, transport);
  const { ref } = await peer({ open: true });
  await peer({ ref, req: append });
  await assert.rejects(makePeer(tabs, transport)({ ref, req: append }));
  sf = "us";
  await assert.rejects(peer({ ref, req: append }));
  await assert.rejects(peer({ open: true }));
  assert.equal(writes, 1);
});
test("Restore regular tabs once and ignore unrelated Incognito tabs", async (t) => {
  const old = globalThis.chrome;
  t.after(() => (globalThis.chrome = old));
  globalThis.chrome = {
    windows: {
      getAll: async () => [
        { incognito: true, id: 11 },
        { incognito: false, id: 10 },
      ],
    },
  };
  for (const role of ["main", "peer"]) {
    const tabs = [{ incognito: true }];
    const run = () =>
      ensurePage(
        role,
        async () => tabs,
        async (opts) => tabs.push(opts),
      );
    await run();
    await run();
    assert.equal(tabs.length, 2);
    assert.deepEqual(tabs[1], {
      windowId: 10,
      active: false,
      url:
        "https://music.apple.com/" + (role === "peer" ? "cn" : "us") + "/new",
    });
  }
});
test("An existing daily pair keeps its slot but never matches another playlist by suffix", () => {
  const accounts = ["normal", "private"].map((key, i) => ({
    key,
    sf: i ? "cn" : "us",
    tab: i ? { remote: true } : {},
    lists: [{ id: "p." + i + "ABC12", name: "Pair", editable: true }],
  }));
  const job = {
    both: true,
    ends: accounts.map((a) => ({
      window: a.key,
      sf: a.sf,
      pid: a.lists[0].id,
      name: "Pair",
    })),
  };
  assert.deepEqual(bind(job, accounts), accounts);
  accounts[1].lists[0].id = "p.otherABC12";
  assert.equal(bind(job, accounts), null);
});
test("Session-only mode forgets the pairing key", async (t) => {
  const old = globalThis.chrome;
  t.after(() => (globalThis.chrome = old));
  const data = { [profileKey]: { role: "main", code: "a".repeat(32) } };
  const store = {
    get: async () => data,
    remove: async (keys) => keys.forEach((k) => delete data[k]),
    set: async () => {},
  };
  globalThis.chrome = {
    storage: { local: store, session: store },
    alarms: { clear: async () => {} },
  };
  await setRetention("session");
  assert.equal(data[profileKey], undefined);
});
