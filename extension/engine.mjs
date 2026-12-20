import { tr } from "./i18n.mjs";
import { sleep } from "./apple.mjs";
import {
  normalize as clean,
  title,
  sameArtist,
  distance as duration,
  version,
  discover,
  rank,
} from "./smart.mjs";
const recording = (t) =>
  /^[a-z]{2}[a-z0-9]{3}\d{7}$/i.test(t.isrc) ? t.isrc.toUpperCase() : "";
const catalog = (t) => (/^\d+$/.test(t.cid) ? String(t.cid) : "");
const playable = (t) => t.type === "songs" && t.playable && catalog(t);
const tag = (t) => t.rating || "";
const isSong = (t) => ["songs", "library-songs"].includes(t.type);
function compatible(a, b) {
  return (
    tag(a) === tag(b) &&
    (!a.ms || !b.ms || duration(a, b) <= 2500) &&
    version(a) === version(b)
  );
}
export function same(a, b) {
  if (!isSong(a) || !isSong(b)) return false;
  if (catalog(a) && catalog(a) === catalog(b)) return true;
  if (recording(a) && recording(a) === recording(b) && compatible(a, b))
    return true;
  return (
    (!catalog(a) || !catalog(b)) &&
    clean(a.name) &&
    title(a) === title(b) &&
    sameArtist(a, b) &&
    duration(a, b) <= 1200 &&
    compatible(a, b)
  );
}
// Compare localized catalog metadata only within the target storefront.
// A different release may have a second catalog ID and a different ISRC.
// Treat a near match as a reason to abstain, never as proof of a write.
function resembles(a, b) {
  return (
    isSong(a) &&
    isSong(b) &&
    !!clean(a.name) &&
    !!clean(a.artist) &&
    title(a) === title(b) &&
    sameArtist(a, b) &&
    version(a) === version(b) &&
    tag(a) === tag(b) &&
    duration(a, b) <= 3000
  );
}
export function indexOfSongs(tracks = []) {
  const keys = new Map();
  function keysOf(t) {
    return [
      catalog(t) && "c" + catalog(t),
      recording(t) && "i" + recording(t),
      title(t) && "t" + title(t),
    ].filter(Boolean);
  }
  function add(t) {
    for (const k of keysOf(t)) {
      if (!keys.has(k)) keys.set(k, []);
      keys.get(k).push(t);
    }
  }
  tracks.forEach(add);
  const find = (t, compare) => {
    for (const key of keysOf(t)) {
      const hit = keys.get(key)?.find((other) => compare(t, other));
      if (hit) return hit;
    }
  };
  return {
    add,
    exact: (t) => find(t, same),
    near: (t) => find(t, resembles),
    has: (t) => !!find(t, same),
  };
}
const unique = (values) => [...new Set(values.filter(Boolean))];
async function batches(values, n, fn) {
  const ids = unique(values);
  for (let i = 0; i < ids.length; i += n) {
    await fn(ids.slice(i, i + n));
    if (i + n < ids.length) await sleep(100);
  }
}
export async function enrich(api, sf, tracks, log = () => {}) {
  const known = new Map();
  await batches(
    tracks.filter((t) => isSong(t) && !recording(t)).map(catalog),
    50,
    async (ids) => {
      log(
        tr("recordings", sf.toUpperCase()) + known.size + " / " + tracks.length,
      );
      const { items } = await api.catalog(sf, {
        ids: ids.join(","),
        include: "artists",
      });
      items.forEach((t) => known.set(t.id, t));
    },
  );
  return tracks.map((t) => {
    const m = known.get(catalog(t));
    return m
      ? {
          ...t,
          isrc: m.isrc,
          artistId: m.artistId,
          rating: m.rating,
          ms: m.ms || t.ms,
        }
      : t;
  });
}

export async function match(source, dest, api, sf, log = () => {}, from) {
  const existing = indexOfSongs(dest);
  const rows = source.map((track) => ({
    track,
    state: !isSong(track)
      ? "unsupported"
      : existing.has(track)
        ? "exists"
        : "missing",
    options: [],
  }));
  const waiting = () => rows.filter((r) => r.state === "missing");
  function offer(r, items, method) {
    const options = items
      .filter(playable)
      .sort(
        (a, b) =>
          Number(clean(b.album) === clean(r.track.album)) -
            Number(clean(a.album) === clean(r.track.album)) ||
          duration(a, r.track) - duration(b, r.track),
      );
    if (!options.length) return;
    const best = options.find(
      (t) =>
        method === "ID" ||
        (compatible(t, r.track) &&
          (method === "Apple" ||
            (recording(t) && recording(t) === recording(r.track)))),
    );
    r.options = options.slice(0, 10);
    if (best) {
      r.pick = best;
      r.method = method;
      r.state = "add";
    }
  }
  const equivalents = new Map();
  await batches(
    waiting().map((r) => catalog(r.track)),
    10,
    async (ids) => {
      log(tr("equivalents", sf.toUpperCase(), equivalents.size));
      const { items, equivalents: map } = await api.catalog(sf, {
        "filter[equivalents]": ids.join(","),
      });
      const byId = new Map(items.map((t) => [t.id, t]));
      for (const id of ids)
        equivalents.set(
          id,
          unique([id, ...(map?.[id] || []).map((m) => m.id)])
            .map((i) => byId.get(i))
            .filter(Boolean),
        );
    },
  );
  for (const r of waiting()) {
    const options = equivalents.get(catalog(r.track)) || [];
    offer(
      r,
      options.filter((t) => t.id === catalog(r.track)),
      "ID",
    );
    if (!r.pick) offer(r, options, "Apple");
  }
  const codes = new Map();
  await batches(
    waiting().map((r) => recording(r.track)),
    5,
    async (ids) => {
      log(tr("isrc", codes.size));
      const { items } = await api.catalog(sf, {
        "filter[isrc]": ids.join(","),
      });
      for (const id of ids)
        codes.set(
          id,
          items.filter((t) => recording(t) === id),
        );
    },
  );
  for (const r of waiting()) {
    offer(r, codes.get(recording(r.track)) || [], "ISRC");
    if (r.options.length) r.state = "review";
  }
  await discover(rows, api, sf, from, log);
  resolve(rows, dest);
  return rows;
}
// Storefront A can map X to Y while storefront B maps Y to itself.
// If the other playlist already contains the accepted equivalent of a
// track, do not offer a second copy on the opposite leg of a sync.
export function reconcile(forward, reverse) {
  function linked(rows) {
    return new Set(
      rows
        .filter(
          (r) =>
            r.state === "exists" &&
            r.pick &&
            ["Apple", "ISRC", "smart"].includes(r.method),
        )
        .map((r) => catalog(r.pick))
        .filter(Boolean),
    );
  }
  const left = linked(reverse),
    right = linked(forward);
  function mark(rows, matches) {
    for (const r of rows) {
      if (
        r.state === "exists" ||
        !isSong(r.track) ||
        !matches.has(catalog(r.track))
      )
        continue;
      r.state = "exists";
      r.method = "reverse";
      delete r.pick;
    }
  }
  mark(forward, left);
  mark(reverse, right);
  // The same recording may have an English name in only one release.
  // Use the other storefront's localized comparison as a second veto.
  function mirror(rows, otherRows) {
    const peers = new Map(
      rows.filter((r) => catalog(r.track)).map((r) => [catalog(r.track), r]),
    );
    for (const r of otherRows) {
      if (r.state !== "similar" || !r.similar || !catalog(r.similar)) continue;
      const peer = peers.get(catalog(r.similar));
      if (peer?.state !== "add" || !peer.pick || !catalog(r.track)) continue;
      peer.mirrored = { pickId: catalog(peer.pick), other: r.track };
      peer.state = "similar";
      peer.similar = r.track;
    }
  }
  mirror(forward, reverse);
  mirror(reverse, forward);
}
export async function candidates(api, sf, track, term) {
  const result = await api.search(
    sf,
    term || (track.name + " " + (track.artist || "")).trim(),
  );
  return rank([track], result);
}
// The UI separates matching strings from recording evidence. Only compare
// IDs from the same catalog or compatible ISRCs as confirmed duplicates.
export function duplicateBasis(a, b) {
  if (catalog(a) && catalog(a) === catalog(b)) return "catalogDuplicate";
  if (recording(a) && recording(a) === recording(b) && compatible(a, b))
    return "recordingDuplicate";
  if (recording(a) && recording(b) && recording(a) !== recording(b))
    return "differentCodes";
  if (
    clean(a.name) &&
    clean(a.name) === clean(b.name) &&
    clean(a.artist) &&
    clean(a.artist) === clean(b.artist) &&
    sameArtist(a, b) &&
    compatible(a, b) &&
    duration(a, b) <= 1200
  )
    return "textDuplicate";
  return "near";
}
export function duplicates(tracks, otherRegion = []) {
  const aliases = new Map(
    otherRegion.filter((t) => catalog(t)).map((t) => [catalog(t), t]),
  );
  const localized = indexOfSongs(),
    original = new Map();
  const seen = indexOfSongs(),
    pairs = [];
  for (const t of tracks) {
    const exact = seen.exact(t);
    const alias = aliases.get(catalog(t));
    const counterpart = alias && localized.near(alias);
    const other = exact || seen.near(t) || original.get(counterpart);
    if (alias) {
      localized.add(alias);
      original.set(alias, t);
    }
    if (other) {
      const basis = duplicateBasis(t, other);
      pairs.push({
        track: t,
        other,
        exact: basis === "catalogDuplicate" || basis === "recordingDuplicate",
      });
    }
    seen.add(t);
  }
  return pairs;
}
export function resolve(rows, dest) {
  const have = indexOfSongs(dest),
    queued = indexOfSongs();
  for (const r of rows) {
    if (!r.pick) continue;
    delete r.similar;
    if (have.has(r.pick)) r.state = "exists";
    else if (queued.has(r.pick)) r.state = "duplicate";
    else if (r.mirrored && r.mirrored.pickId === catalog(r.pick)) {
      r.similar = r.mirrored.other;
      r.state = "similar";
    } else if ((r.similar = have.near(r.pick) || queued.near(r.pick)))
      r.state = "similar";
    else {
      r.state = "add";
      queued.add(r.pick);
    }
  }
  return rows.filter((r) => r.state === "add" && !r.skip).map((r) => r.pick);
}
export function signature(items) {
  return JSON.stringify(
    items.map((t) => [t.id, t.type, t.cid, t.name, t.artist, t.ms]),
  );
}
export function readSnapshot(text) {
  let d;
  try {
    d = JSON.parse(text);
  } catch {
    throw Error(tr("badJSON"));
  }
  const str = (s) => typeof s === "string" && s.length < 2048;
  if (
    d?.format !== "musicbridge/1" ||
    !str(d.sf) ||
    !/^[a-z]{2}$/.test(d.sf) ||
    !str(d.name) ||
    !Array.isArray(d.tracks) ||
    d.tracks.length > 100000
  )
    throw Error(tr("invalidFile"));
  const tracks = d.tracks.map((t) => {
    if (
      !t ||
      !str(t.type) ||
      ![t.name, t.artist, t.album, t.rating, t.isrc].every(
        (v) => v == null || str(v),
      )
    )
      throw Error(tr("invalidTrack"));
    return {
      type: t.type,
      name: t.name,
      artist: t.artist,
      album: t.album,
      ms: Number(t.ms) || 0,
      cid: catalog(t),
      rating: t.rating,
      isrc: recording(t),
    };
  });
  return { sf: d.sf, name: d.name, tracks };
}
export async function guard(plan) {
  const { api, sf, pid, name, initial } = plan;
  if ((await api.region()) !== sf) throw Error(tr("reconnect"));
  const lists = await api.lists();
  if (!pid) {
    if (lists.some((p) => p.name.trim() === name.trim()))
      throw Error(tr("conflict"));
  } else {
    if (
      !lists.some((p) => p.id === pid && p.name === name && p.editable === true)
    )
      throw Error(tr("destinationChanged"));
    if (signature(await api.tracks(pid)) !== initial) throw Error(tr("stale"));
  }
}

// No automatic POST retries. Keep a receipt even if a response is lost.
// A later attempt must see previous writes in Apple's library before proceeding.
export async function apply(plan, receipt, log = () => {}, wait = sleep) {
  const { api, name, sf } = plan;
  let pid = plan.pid;
  const key = sf + "/" + (pid || "new/" + name);
  const additions = resolve(plan.rows, plan.dest);
  if (!additions.length) return 0;
  await guard(plan);
  const pending = await receipt.get(key);
  if (pending?.length) {
    const have = indexOfSongs(plan.dest);
    if (!pending.every((t) => have.has(t))) throw Error(tr("pendingBatch"));
    await receipt.clear(key);
  }
  const sent = [];
  for (let i = 0; i < additions.length; i += 50) {
    const batch = additions.slice(i, i + 50);
    if ((await api.region()) !== sf) throw Error(tr("regionStop"));
    if (i > 0) {
      const current = await api.tracks(pid);
      const refreshed = indexOfSongs(current);
      if (batch.some((t) => refreshed.has(t) || refreshed.near(t)))
        throw Error(tr("batchConflict"));
    }
    log(
      tr("sending") + sf.toUpperCase() + " · " + i + " / " + additions.length,
    );
    await plan.beforeBatch?.();
    sent.push(...batch);
    await receipt.set(key, sent);
    const ids = batch.map(catalog);
    if (plan.created) await receipt.set(sf + "/" + pid, sent);
    if (!pid) {
      pid = await api.create(name, ids);
      plan.created = pid;
      await receipt.set(sf + "/" + pid, sent);
    } else await api.append(pid, ids);
    log(tr("sent", sent.length));
    let verified = false;
    for (const delay of [600, 1500, 3000, 5000, 9000]) {
      await wait(delay);
      try {
        const fresh = await api.tracks(pid);
        const have = indexOfSongs(fresh);
        if (
          sent.every((t) => have.has(t)) &&
          (!plan.confirmBatch || plan.confirmBatch(fresh, ids))
        ) {
          verified = true;
          break;
        }
      } catch {
        /* Retry only the read. */
      }
    }
    if (!verified) throw Error(tr("incomplete", sent.length));
    await receipt.clear(key);
    if (plan.created) await receipt.clear(sf + "/" + pid);
  }
  return sent.length;
}
