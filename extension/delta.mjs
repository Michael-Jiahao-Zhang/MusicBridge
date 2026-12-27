import {
  apply,
  enrich,
  guard,
  match,
  reconcile,
  resolve,
  signature,
} from "./engine.mjs";
import { begin, finish } from "./history.mjs";
import { receipt } from "./connection.mjs";

// Playlist order is checked before writes, but a reorder alone is not an addition.
export function identity(t) {
  if (!["songs", "library-songs"].includes(t.type)) return null;
  if (/^\d+$/.test(t.cid)) return "c" + t.cid;
  return t.id ? "l" + t.id : null;
}
function uniqueSongs(tracks) {
  const songs = new Map();
  for (const item of tracks) {
    const key = identity(item);
    if (key && !songs.has(key)) songs.set(key, item);
  }
  return songs;
}
export function selectDelta(raw, previous, now = Infinity) {
  const seen = new Set(previous?.seen);
  const retries = new Map(previous?.pending?.map((t) => [t.key, t]));
  const songs = uniqueSongs(raw);
  let deferred;
  const incoming = [],
    pending = [];
  for (const [key, item] of songs) {
    const retry = retries.get(key);
    if (retry) {
      if (retry.retryAfter > now) (deferred ??= []).push(retry);
      else pending.push(item);
    } else if (!seen.has(key)) incoming.push(item);
  }
  return { incoming, pending, ...(deferred ? { deferred } : {}) };
}
export function bind(job, accounts) {
  const bound = job.ends.map(({ window, sf, pid, name }, i) => {
    const a = accounts.find(
      (x) => x.key === window && x.sf === sf && !x.snapshot,
    );
    const list = a?.lists.find((x) => x.id === pid && x.name === name);
    if (!list || ((i === 1 || job.both) && list.editable !== true)) return null;
    return a;
  });
  if (
    bound.length !== 2 ||
    !bound[0] ||
    !bound[1] ||
    bound[0].key === bound[1].key ||
    (job.ends[0].sf === job.ends[1].sf && job.ends[0].pid === job.ends[1].pid)
  )
    return null;
  return bound;
}
const certain = (r) => ["ID", "Apple", "ISRC"].includes(r.method);
function queue(rows, retryAfter) {
  return rows
    .filter(
      (r) =>
        ["missing", "review"].includes(r.state) ||
        (r.state === "add" && !certain(r)),
    )
    .map((r) => ({
      ...(retryAfter ? { retryAfter } : {}),
      key: identity(r.track),
      name: r.track.name,
      artist: r.track.artist,
      reason: r.reason || "reviewMatch",
    }));
}
function checkpoint(raw, pending) {
  return { seen: [...uniqueSongs(raw).keys()], pending };
}
async function readSide(end, account) {
  const { api } = account;
  if ((await api.region()) !== end.sf) throw Error("region");
  return api.tracks(end.pid);
}
export async function calculate(
  job,
  accounts,
  { now = Date.now(), manual = false } = {},
) {
  const bound = bind(job, accounts);
  if (!bound) return null;
  const raw = await Promise.all(bound.map((a, i) => readSide(job.ends[i], a)));
  const retryAfter = job.intervalSeconds ? now + 6 * 3600000 : 0;
  const deltas = raw.map((list, i) =>
    selectDelta(
      list,
      job.state?.[i],
      manual || !job.intervalSeconds ? Infinity : now,
    ),
  );
  const stats = { fresh: 0, retried: 0, added: 0 };
  for (const d of deltas.slice(0, job.both ? 2 : 1)) {
    stats.fresh += d.incoming.length;
    stats.retried += d.pending.length;
  }
  const candidates = [[], []],
    rows = [[], []];
  if (stats.fresh + stats.retried) {
    // Enrich the destination for deduplication. Only changed and unresolved
    // source entries are submitted for full catalog search.
    for (const [i, a] of bound.entries()) {
      candidates[i] = await enrich(a.api, a.sf, raw[i]);
    }
    for (let i = 0; i < (job.both ? 2 : 1); i++) {
      const dst = bound[1 - i];
      const ids = new Set(
        [...deltas[i].incoming, ...deltas[i].pending].map(identity),
      );
      const source = [...uniqueSongs(candidates[i]).values()].filter((t) =>
        ids.has(identity(t)),
      );
      if (!source.length) continue;
      rows[i] = await match(
        source,
        candidates[1 - i],
        dst.api,
        dst.sf,
        undefined,
        bound[i].sf,
      );
      // Reverse equivalence can be asymmetric. Probe only identifiers on the
      // opposite side, without searching the names of unchanged songs.
      if (
        rows[i].some((r) => r.state === "add" && certain(r)) &&
        candidates[1 - i].length
      ) {
        const reverse = await match(
          candidates[1 - i],
          candidates[i],
          { catalog: bound[i].api.catalog },
          bound[i].sf,
        );
        reconcile(rows[i], reverse);
      }
    }
    reconcile(rows[0], rows[1]);
  }
  const plans = [];
  for (let i = 0; i < (job.both ? 2 : 1); i++) {
    const target = 1 - i,
      account = bound[target],
      end = job.ends[target];
    const verified = rows[i].filter((r) => r.pick && certain(r));
    const plan = {
      account,
      api: account.api,
      sf: end.sf,
      pid: end.pid,
      name: end.name,
      raw: raw[target],
      initial: signature(raw[target]),
      dest: candidates[target],
      rows: verified,
      target,
    };
    if (resolve(verified, plan.dest).length) plans.push(plan);
  }
  const state = raw.map((tracks, i) =>
    checkpoint(tracks, [
      ...(deltas[i].deferred || []),
      ...queue(rows[i], retryAfter),
    ]),
  );
  return { plans, state, stats, bound, raw };
}

async function recheck(job, ctx) {
  for (const [i, account] of ctx.bound.entries()) {
    const end = job.ends[i];
    const list = (await account.api.lists()).find(
      (p) => p.id === end.pid && p.name === end.name,
    );
    if (
      !list ||
      ((job.both || i === 1) && !list.editable) ||
      signature(await readSide(end, account)) !== signature(ctx.raw[i])
    )
      throw Error("stale");
  }
}

// Run inside the same Web Lock as manual sync, cleanup and restore. Persist
// a write barrier before the first POST. Only the caller clears it, atomically
// with the next baseline after all readbacks succeed.
export async function syncDelta(
  job,
  accounts,
  barrier,
  { db, receipts = receipt, wait, now, manual } = {},
) {
  const ctx = await calculate(job, accounts, { now, manual });
  if (!ctx) return null;
  const { plans, stats, state } = ctx;
  // Do not fetch both playlists twice more on every unchanged interval.
  if (!stats.fresh && !stats.retried) return { stats, state };
  await recheck(job, ctx);
  for (const plan of plans) await guard(plan);
  for (const p of plans) {
    const added = resolve(p.rows, p.dest);
    const entry = await begin(p, "syncVersion", added, db);
    p.beforeBatch = async () => {
      await recheck(job, ctx);
      await barrier();
    };
    p.confirmBatch = (fresh, ids) => {
      if (!isAppend(fresh, ctx.raw[p.target], ids)) return false;
      ctx.raw[p.target] = fresh;
      return true;
    };
    stats.added += await apply(p, receipts, undefined, wait);
    await finish(entry, p.api, p.pid, db);
    state[p.target] = checkpoint(ctx.raw[p.target], state[p.target].pending);
  }
  await recheck(job, ctx);
  return { stats, state };
}
function isAppend(current, before, ids) {
  return (
    current.length === before.length + ids.length &&
    signature(current.slice(0, before.length)) === signature(before) &&
    ids.every((id, i) => String(current[before.length + i].cid) === id)
  );
}
