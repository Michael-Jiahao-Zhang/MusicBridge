import { tr } from "./i18n.mjs";
// This function is serialized into Apple's MAIN world. Keep it self-contained.
// Return only playlist metadata. Authentication stays inside MusicKit.
export async function inApple({ path, query, body }) {
  if (location.origin !== "https://music.apple.com")
    return { error: "pageChanged" };
  const mk = window.MusicKit?.getInstance?.();
  if (!mk?.api?.music) return { error: "notReady" };
  if (!path) return { authorized: !!mk.isAuthorized, region: mk.storefrontId };
  const library =
    /^\/v1\/me\/library\/playlists(?:\/[\w.-]+(?:\/tracks)?)?$/.test(path);
  const lookup = path === "/v1/me/library/songs" && !body;
  const catalog =
    /^\/v1\/catalog\/[a-z]{2}\/(?:songs|search|charts|artists\/\d+\/view\/top-songs|playlists\/[\w.-]+(?:\/tracks)?)$/.test(
      path,
    );
  if (
    !(library || catalog || lookup || path === "/v1/me/storefront") ||
    (body &&
      (!library || !(path.endsWith("/playlists") || path.endsWith("/tracks"))))
  )
    return { error: "denied" };
  if (!catalog && !mk.isAuthorized) return { error: "signIn" };
  const compact = (r) => {
    const a = r.attributes || {},
      p = a.playParams || {},
      cat = r.relationships?.catalog?.data?.[0];
    return {
      id: r.id,
      type: r.type,
      name: a.name,
      artist: a.artistName,
      artistId: r.relationships?.artists?.data?.[0]?.id,
      album: a.albumName,
      ms: a.durationInMillis,
      rating: a.contentRating,
      isrc: a.isrc,
      editable: a.canEdit,
      playable: !!p.id,
      cid:
        r.type === "songs"
          ? r.id
          : r.type === "library-songs"
            ? p.catalogId || cat?.id
            : undefined,
    };
  };
  try {
    const opts = body
      ? {
          method: "POST",
          body: JSON.stringify(body),
          headers: { "Content-Type": "application/json" },
        }
      : { cache: "no-store" };
    const res = await mk.api.music(path, query || {}, opts);
    const d = res.data || {};
    if (res.status >= 400 || d.errors?.length)
      return { status: res.status, error: "rejected" };
    const data =
      d.data ||
      d.results?.songs?.data ||
      d.results?.songs?.[0]?.data ||
      (path.endsWith("/search") && d.results ? [] : undefined);
    return {
      status: res.status,
      items: data?.map(compact),
      next: d.next,
      equivalents: d.meta?.filters?.equivalents,
    };
  } catch (e) {
    return {
      status: Number(e?.response?.status || e?.status) || 0,
      error: "requestFailed",
    };
  }
}

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export async function invoke(tab, request) {
  const target = { tabId: tab.id };
  if (tab.doc) target.documentIds = [tab.doc];
  let result, documentId;
  try {
    [{ result, documentId }] = await Promise.race([
      chrome.scripting.executeScript({
        target,
        world: "MAIN",
        func: inApple,
        args: [request],
      }),
      sleep(35000).then(() => {
        throw Error();
      }),
    ]);
  } catch {
    throw Error(tr("timeout"));
  }
  if (!result) throw Error(tr("unreachable"));
  tab.doc = documentId;
  if (result.error) result.error = tr(result.error);
  return result;
}

export function client(tab, transport = invoke) {
  async function call(path, query = {}, body) {
    for (let i = 0; ; i++) {
      const r = await transport(tab, {
        path,
        query,
        ...(body ? { body } : {}),
      });
      if (!r.error) {
        if (!body && !Array.isArray(r.items))
          throw Error(tr("invalidResponse"));
        if (body && ![200, 201, 202, 204].includes(r.status))
          throw Error(tr("unknown"));
        return r;
      }
      const code = r.status;
      if (!body && i < 2 && [429, 500, 502, 503, 504].includes(code)) {
        await sleep(1300 * 2 ** i);
        continue;
      }
      const reason =
        {
          401: tr("expired"),
          403: tr("forbidden"),
          404: tr("unavailable"),
          429: tr("slowDown"),
        }[code] || r.error;
      throw Error(reason + (code ? " (HTTP " + code + ")" : ""));
    }
  }
  async function all(path, query = {}) {
    const list = [],
      seen = new Set();
    while (true) {
      const page = await call(path, query);
      list.push(...page.items);
      if (!page.next) return list;
      const next = new URL(page.next, "https://api.music.apple.com");
      if (
        next.pathname !== path ||
        seen.has(next.search) ||
        !next.searchParams.has("offset")
      )
        throw Error(tr("paging"));
      seen.add(next.search);
      query = { ...query, ...Object.fromEntries(next.searchParams) };
    }
  }
  const root = "/v1/me/library/playlists";
  const id = (x) => {
    if (!/^[\w.-]+$/.test(x) || x === "." || x === "..")
      throw Error(tr("badPlaylist"));
    return x;
  };
  const data = (ids) =>
    ids.map((x) => {
      if (!/^\d+$/.test(x)) throw Error(tr("badSong"));
      return { id: x, type: "songs" };
    });
  return {
    call,
    all,
    region: async () => {
      const sf = (await call("/v1/me/storefront")).items[0]?.id;
      if (!/^[a-z]{2}$/.test(sf)) throw Error(tr("noRegion"));
      return sf;
    },
    lists: () => all(root, { limit: 100 }),
    async tracks(pid) {
      const tracks = await all(root + "/" + id(pid) + "/tracks", {
        limit: 100,
      });
      const missing = tracks.filter(
        (t) =>
          t.type === "library-songs" && !t.cid && /^i\.[\w.-]+$/.test(t.id),
      );
      const found = new Map();
      for (let i = 0; i < missing.length; i += 25) {
        const ids = missing
          .slice(i, i + 25)
          .map((t) => t.id)
          .join(",");
        const { items } = await call("/v1/me/library/songs", {
          ids,
          include: "catalog",
        });
        for (const t of items) if (t.cid) found.set(t.id, t.cid);
      }
      for (const t of missing) if (found.has(t.id)) t.cid = found.get(t.id);
      return tracks;
    },
    async create(name, ids) {
      const r = await call(
        root,
        {},
        {
          attributes: { name },
          relationships: { tracks: { data: data(ids) } },
        },
      );
      if (!r.items?.[0]?.id) throw Error(tr("noId"));
      return r.items[0].id;
    },
    append: (pid, ids) =>
      call(root + "/" + id(pid) + "/tracks", {}, { data: data(ids) }),
    catalog: (sf, query) => call("/v1/catalog/" + sf + "/songs", query),
    search: async (sf, term, l) =>
      (
        await call("/v1/catalog/" + sf + "/search", {
          term,
          types: "songs",
          limit: 25,
          "include[songs]": "artists",
          ...(l ? { l } : {}),
        })
      ).items,
  };
}
