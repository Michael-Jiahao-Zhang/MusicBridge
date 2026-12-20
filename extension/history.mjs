import { tr } from "./i18n.mjs";
import { sleep } from "./apple.mjs";
import { signature, guard } from "./engine.mjs";

// Resolve writes only on transaction commit. No credentials, tabs or API handles.
async function transaction(operation) {
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open("musicbridge-history", 1);
    req.onupgradeneeded = () =>
      req.result.createObjectStore("versions", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction("versions", "readwrite");
      const request = operation(tx.objectStore("versions"));
      tx.oncomplete = () => resolve(request.result);
      tx.onabort = () => reject(tx.error || Error(tr("backupFailed")));
    });
  } finally {
    db.close();
  }
}
export const clearVersions = () => transaction((store) => store.clear());
const disk = {
  put: (entry) => transaction((store) => store.put(entry)),
  get: (id) => transaction((store) => store.get(id)),
  remove: (id) => transaction((store) => store.delete(id)),
  list: async () =>
    (await transaction((store) => store.getAll())).sort(
      (a, b) => b.time - a.time,
    ),
};
import { retention } from "./privacy.mjs";
// Session backups use a separate key per version, never copied to disk on opt-in.
const temporary = {
  put: (entry) =>
    chrome.storage.session.set({ ["version/" + entry.id]: entry }),
  get: async (id) =>
    (await chrome.storage.session.get("version/" + id))["version/" + id],
  remove: (id) => chrome.storage.session.remove("version/" + id),
  list: async () =>
    Object.entries(await chrome.storage.session.get(null))
      .filter(([key]) => key.startsWith("version/"))
      .map(([, v]) => v)
      .sort((a, b) => b.time - a.time),
};
async function selectedStore() {
  const mode = await retention();
  if (!mode) throw Error(tr("privacyRequired"));
  return mode === "local" ? disk : temporary;
}
export const historyDB = Object.fromEntries(
  ["list", "get", "put", "remove"].map((method) => [
    method,
    async (...args) => (await selectedStore())[method](...args),
  ]),
);
const fields = [
  "id",
  "type",
  "cid",
  "isrc",
  "artist",
  "name",
  "album",
  "rating",
  "ms",
];
function compact(track) {
  return Object.fromEntries(fields.map((k) => [k, track[k]]));
}
export function catalogIDs(tracks) {
  if (
    !tracks.every(
      (t) => ["songs", "library-songs"].includes(t.type) && /^\d+$/.test(t.cid),
    )
  )
    throw Error(tr("notRestorable"));
  return tracks.map((t) => String(t.cid));
}
export async function begin(plan, kind, changes, db = historyDB) {
  const { pid, name, sf, account, raw } = plan;
  if (signature(raw) !== plan.initial) throw Error(tr("stale"));
  const entry = {
    id: crypto.randomUUID(),
    time: Date.now(),
    pid,
    name,
    sf,
    window: account.key,
    kind,
    state: "pendingVersion",
    before: raw.map(compact),
    changes: changes.map(compact),
  };
  try {
    await db.put(entry);
  } catch {
    throw Error(tr("backupFailed"));
  }
  return entry;
}
function exactAppend(raw, before, added) {
  return (
    raw.length === before.length + added.length &&
    signature(raw.slice(0, before.length)) === signature(before) &&
    raw
      .slice(before.length)
      .every((t, i) => t.cid && String(t.cid) === String(added[i].cid))
  );
}
export async function finish(entry, api, pid, db = historyDB) {
  if ((await api.region()) !== entry.sf) throw Error(tr("regionChanged"));
  const after = await api.tracks(pid);
  const verified =
    entry.kind === "cleanVersion" || entry.kind === "undoAdd"
      ? signature(after) === entry.expected
      : exactAppend(after, entry.before, entry.changes);
  if (!verified) throw Error(tr("unverifiedHistory"));
  await db.put({
    ...entry,
    pid,
    after: signature(after),
    state: "verifiedVersion",
  });
}
export async function undoPlan(entry, account) {
  if (
    entry.state !== "verifiedVersion" ||
    !entry.pid ||
    !["syncVersion", "cleanVersion"].includes(entry.kind) ||
    entry.window !== account.key ||
    entry.sf !== account.sf
  )
    throw Error(tr("historyConflict"));
  const api = account.api;
  const p = {
    account,
    api,
    pid: entry.pid,
    sf: entry.sf,
    name: entry.name,
    initial: entry.after,
  };
  await guard(p);
  const raw = await api.tracks(p.pid);
  if (signature(raw) !== entry.after) throw Error(tr("historyConflict"));
  const ids = catalogIDs(entry.changes);
  if (!ids.length) throw Error(tr("historyConflict"));
  const clean = entry.kind === "cleanVersion";
  if (
    !clean &&
    (!exactAppend(raw, entry.before, entry.changes) ||
      new Set(ids).size !== ids.length ||
      entry.before.some((t) => ids.includes(String(t.cid))))
  )
    throw Error(tr("historyConflict"));
  if (clean) {
    // Verify that the delta still accounts for every removed occurrence.
    const counts = new Map();
    for (const t of entry.before) {
      const k = signature([t]);
      counts.set(k, (counts.get(k) || 0) + 1);
    }
    for (const t of [...raw, ...entry.changes]) {
      const k = signature([t]);
      counts.set(k, (counts.get(k) || 0) - 1);
    }
    if ([...counts.values()].some((n) => n !== 0))
      throw Error(tr("historyConflict"));
  }
  return { ...p, raw, ids, clean };
}
export async function removeTail(plan, entry, click, wait = sleep) {
  let expected = plan.raw;
  for (const cid of plan.ids.slice().reverse()) {
    const { api, sf, pid } = plan;
    if (
      (await api.region()) !== sf ||
      signature(await api.tracks(pid)) !== signature(expected) ||
      String(expected.at(-1)?.cid) !== cid ||
      expected.filter((t) => String(t.cid) === cid).length !== 1
    )
      throw Error(tr("historyConflict"));
    if (!(await click(pid, cid, null, 1, 0))) throw Error(tr("noRow"));
    const before = expected;
    expected = expected.slice(0, -1);
    await verify(
      api,
      pid,
      (rows) => signature(rows) === signature(expected),
      (rows) => signature(rows) === signature(before),
      wait,
    );
  }
  if (signature(expected) !== signature(entry.before))
    throw Error(tr("historyConflict"));
}
async function verify(api, pid, done, unchanged, wait) {
  for (const ms of [650, 1200, 2400, 4000, 7000]) {
    await wait(ms);
    const rows = await api.tracks(pid);
    if (done(rows)) return rows;
    if (!unchanged(rows)) break;
  }
  throw Error(tr("noReadback"));
}
// The copy intentionally preserves repeated IDs and their order.
export async function replay(plan, tracks, wait = sleep) {
  const { api, sf, name } = plan;
  const ids = catalogIDs(tracks);
  if (!ids.length) throw Error(tr("notRestorable"));
  let before = plan.raw,
    pid = plan.pid;
  for (let i = 0; i < ids.length; i += 50) {
    await guard({ api, sf, name, pid, initial: signature(before) });
    const batch = ids.slice(i, i + 50);
    if (!pid) pid = await api.create(name, batch);
    else await api.append(pid, batch);
    before = await verify(
      api,
      pid,
      (rows) => exactAppend(rows, before, tracks.slice(i, i + 50)),
      (rows) => signature(rows) === signature(before) || rows.length === 0,
      wait,
    );
  }
  return pid;
}
