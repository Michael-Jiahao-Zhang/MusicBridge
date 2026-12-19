import { test } from "node:test";
import assert from "node:assert/strict";
import {
  begin,
  finish,
  undoPlan,
  replay,
  removeTail,
  catalogIDs,
} from "../extension/history.mjs";
import { signature } from "../extension/engine.mjs";
const song = (id) => ({
  id: "i." + id,
  cid: String(id),
  type: "library-songs",
  name: "Track " + id,
});
const wait = async () => {};
function fixture() {
  let raw = [song(1), song(2)];
  const calls = [];
  const api = {
    region: async () => "us",
    lists: async () => [{ id: "p.test", name: "Example", editable: true }],
    tracks: async () => raw.slice(),
    append: async (pid, ids) => {
      calls.push(ids);
      raw.push(...ids.map(song));
    },
    create: async (name, ids) => {
      calls.push(ids);
      raw = ids.map(song);
      return "p.test";
    },
  };
  const account = { api, key: "normal", sf: "us", tab: { url: "PRIVATE" } };
  const plan = {
    raw: raw.slice(),
    pid: "p.test",
    name: "Example",
    sf: "us",
    initial: signature(raw),
    api,
    account,
  };
  const db = {
    put: async (e) => {
      db.entry = structuredClone(e);
    },
  };
  return { api, db, plan, account, raw, calls };
}
test("Backup commits before the operation and never serializes the tab", async () => {
  const { db, plan } = fixture();
  await begin(plan, "syncVersion", [song(3)], db);
  assert.equal(db.entry.state, "pendingVersion");
  assert.ok(!JSON.stringify(db.entry).includes("PRIVATE"));
  await assert.rejects(
    begin(plan, "syncVersion", [song(3)], {
      put: async () => {
        throw Error();
      },
    }),
    /备份/,
  );
});
test("Verified undo removes only this write's suffix, in reverse order", async () => {
  const { db, plan, api, account, raw } = fixture();
  const backup = await begin(plan, "syncVersion", [song(3), song(4)], db);
  raw.push(song(3), song(4));
  await finish(backup, api, plan.pid, db);
  const undo = await undoPlan(db.entry, account);
  await removeTail(
    undo,
    db.entry,
    async (_, cid) => {
      assert.equal(raw.at(-1).cid, cid);
      raw.pop();
      return true;
    },
    wait,
  );
  assert.equal(signature(raw), plan.initial);
  await assert.rejects(undoPlan(db.entry, account));
});
test("Reject stale rollback, changed account, unverified and partial writes", async () => {
  const { db, plan, api, account, raw } = fixture();
  const backup = await begin(plan, "syncVersion", [song(3)], db);
  await assert.rejects(finish(backup, api, plan.pid, db));
  await assert.rejects(undoPlan(db.entry, account));
  raw.push(song(3));
  await finish(backup, api, plan.pid, db);
  await assert.rejects(undoPlan(db.entry, { ...account, key: "private" }));
  const undo = await undoPlan(db.entry, account);
  raw.push(song(10));
  await assert.rejects(
    removeTail(undo, db.entry, async () => assert.fail(), wait),
  );
  await assert.rejects(undoPlan(db.entry, account));
});
test("Restored copies retain duplicates across 50-track boundaries", async () => {
  const { plan, api, calls } = fixture();
  const data = Array.from({ length: 106 }, (_, i) => song(i % 7));
  const pid = await replay(
    {
      ...plan,
      name: "Example",
      pid: undefined,
      raw: [],
      api: { ...api, lists: async () => (calls.length ? api.lists() : []) },
    },
    data,
    wait,
  );
  assert.equal(pid, "p.test");
  assert.deepEqual(
    calls.map((c) => c.length),
    [50, 50, 6],
  );
  assert.deepEqual(catalogIDs(await api.tracks()), catalogIDs(data));
});
test("Missing IDs fail closed, unknown results never retry a write", async () => {
  const { plan, api } = fixture();
  assert.throws(() => catalogIDs([{ type: "songs" }]));
  let n = 0;
  api.append = async () => {
    n++;
  };
  await assert.rejects(replay(plan, [song(3)], wait));
  assert.equal(n, 1);
});
