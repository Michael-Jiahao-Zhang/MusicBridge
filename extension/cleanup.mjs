import { tr } from "./i18n.mjs";
import { duplicateBasis, duplicates, signature } from "./engine.mjs";
import { sleep } from "./apple.mjs";

// Anchor every group to one recording. Don't merge by transitive similarity.
export function groups(tracks, other = []) {
  const byRoot = new Map();
  const positions = new Map(tracks.map((t, i) => [t, i]));
  for (const { track, other: root, exact } of duplicates(tracks, other)) {
    if (!byRoot.has(root)) byRoot.set(root, { items: [root], exact: true });
    const g = byRoot.get(root);
    g.items.push(track);
    g.exact &&= exact;
  }
  const used = new Map();
  for (const g of byRoot.values())
    for (const t of g.items) used.set(t, (used.get(t) || 0) + 1);
  return [...byRoot.values()].map((g) => {
    const indices = g.items.map((t) => positions.get(t));
    const supported =
      g.items.every((t) => /^\d+$/.test(t.cid)) &&
      g.items.every((t) => used.get(t) === 1);
    const bases = g.items
      .slice(1)
      .map((item) => duplicateBasis(g.items[0], item));
    const basis = g.exact
      ? bases.includes("recordingDuplicate")
        ? "recordingDuplicate"
        : "catalogDuplicate"
      : bases.includes("differentCodes")
        ? "differentCodes"
        : bases.includes("near")
          ? "near"
          : "textDuplicate";
    return { ...g, indices, supported, basis };
  });
}
export async function rankings(api, sf, sets) {
  const ranks = new Map();
  const ids = [
    ...new Set(
      sets
        .flatMap((g) => g.items.map((t) => String(t.cid)))
        .filter((id) => /^\d+$/.test(id)),
    ),
  ];
  const artists = new Map();
  for (let i = 0; i < ids.length; i += 25) {
    const { items } = await api.catalog(sf, {
      ids: ids.slice(i, i + 25).join(","),
      include: "artists",
    });
    for (const t of items)
      if (/^\d+$/.test(t.artistId)) artists.set(t.id, t.artistId);
  }
  for (const artist of new Set(artists.values())) {
    const wanted = new Set(
      [...artists].filter(([, a]) => a === artist).map(([id]) => id),
    );
    for (let offset = 0; offset < 100; offset += 50) {
      const { items, next } = await api.call(
        "/v1/catalog/" + sf + "/artists/" + artist + "/view/top-songs",
        { limit: 50, offset },
      );
      items.forEach((t, i) => {
        if (wanted.has(t.id) && !ranks.has(t.id))
          ranks.set(t.id, offset + i + 1);
      });
      if (!next || [...wanted].every((id) => ranks.has(id))) break;
    }
  }
  return ranks;
}
export function recommend(group, ranks, mode) {
  if (!group.supported || mode === "manual") return -1;
  if (mode === "first") return 0;
  if (mode !== "popular") throw Error(tr("badStrategy"));
  if (new Set(group.items.map((t) => String(t.cid))).size === 1) return 0;
  let winner = -1,
    best = Infinity;
  group.items.forEach((t, i) => {
    const score = ranks.get(String(t.cid));
    if (score < best) {
      winner = i;
      best = score;
    }
  });
  return winner;
}
export function changes(sets, choices) {
  const drop = [];
  for (const [i, g] of sets.entries()) {
    const keep = choices[i];
    if (keep === -1) continue;
    if (!g.supported || !Number.isInteger(keep) || !g.items[keep])
      throw Error(tr("invalidChoice"));
    for (let j = 0; j < g.items.length; j++)
      if (j !== keep)
        drop.push({
          remove: g.items[j],
          keep: g.items[keep],
          index: g.indices[j],
          keepIndex: g.indices[keep],
        });
  }
  return drop.sort((a, b) => b.index - a.index);
}

// Serialized into the isolated world on the playlist page opened for this job.
// Only allow an exact playlist-scoped command. Never use a library delete action.
export async function removeRow(pid, cid, retained, expectedCount, occurrence) {
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  const onTarget = () =>
    location.origin === "https://music.apple.com" &&
    /^(?:\/[a-z]{2})?\/library\/playlist\/[\w.-]+\/?$/.test(
      location.pathname,
    ) &&
    location.pathname.split("/").filter(Boolean).at(-1) === pid;
  const visible = (el) =>
    el.getClientRects().length > 0 &&
    getComputedStyle(el).visibility !== "hidden";
  function matching(id) {
    return Array.from(document.querySelectorAll('[role="row"]')).filter(
      (row) =>
        visible(row) &&
        [...row.querySelectorAll("a[href]")].some((a) => {
          const u = new URL(a.href);
          return (
            u.origin === location.origin &&
            u.pathname.includes("/song/") &&
            u.pathname.split("/").filter(Boolean).at(-1) === id
          );
        }),
    );
  }
  const commands = () =>
    [...document.querySelectorAll('button,[role="menuitem"]')].filter(
      (b) =>
        visible(b) &&
        [
          "Remove from Playlist",
          "Remove From Playlist",
          "从播放列表移除",
          "从歌单移除",
          "從播放列表移除",
          "從播放清單移除",
        ].includes(b.textContent.trim()),
    );
  const fail = { ok: false };
  const undo = retained === null && expectedCount === 1 && occurrence === 0;
  if (!onTarget() || !/^\d+$/.test(cid) || (!undo && !/^\d+$/.test(retained)))
    return fail;
  for (let i = 0; i < 45; i++) {
    if (!onTarget()) return fail;
    const rows = matching(cid);
    if (
      rows.length === expectedCount &&
      rows[occurrence] &&
      (undo || matching(retained).length >= (cid === retained ? 2 : 1))
    ) {
      if (
        commands().length ||
        document.querySelector('input[type="checkbox"]:checked')
      )
        return fail;
      const row = rows[occurrence];
      const menu = [
        ...row.querySelectorAll(
          'button[aria-haspopup="true"],button[aria-haspopup="menu"]',
        ),
      ].filter((b) =>
        /^(more|更多|更多選項)$/i.test(b.getAttribute("aria-label") || ""),
      );
      if (menu.length !== 1) return fail;
      row.scrollIntoView({ block: "center" });
      menu[0].click();
      for (let j = 0; j < 25; j++) {
        await wait(100);
        const cmd = commands();
        if (!cmd.length) continue;
        if (
          !onTarget() ||
          cmd.length !== 1 ||
          !row.isConnected ||
          matching(cid)[occurrence] !== row ||
          (!undo && !matching(retained).length) ||
          document.querySelector('input[type="checkbox"]:checked')
        )
          return fail;
        cmd[0].click();
        return { ok: true };
      }
      return fail;
    }
    await wait(250);
  }
  return fail;
}

export async function executeChanges(
  api,
  plan,
  edits,
  click,
  log = () => {},
  pause = sleep,
  onVerified = () => {},
) {
  const { pid, name, sf, initial } = plan;
  const lists = await api.lists();
  if (!lists.some((p) => p.id === pid && p.editable && p.name === name))
    throw Error(tr("noEdit"));
  let expected = initial;
  let removed = 0;
  for (const e of edits) {
    if ((await api.region()) !== sf) throw Error(tr("regionChanged"));
    const raw = await api.tracks(pid);
    if (signature(raw) !== expected) throw Error(tr("changed"));
    const cid = String(e.remove.cid),
      retained = String(e.keep.cid);
    const n = raw.filter((t) => String(t.cid) === cid).length;
    const occurrence = raw
      .slice(0, e.index)
      .filter((t) => String(t.cid) === cid).length;
    if (
      !/^\d+$/.test(cid) ||
      !/^\d+$/.test(retained) ||
      String(raw[e.index]?.cid) !== cid ||
      !raw.some((t, i) => i !== e.index && String(t.cid) === retained)
    )
      throw Error(tr("notKept"));
    log(
      tr("verifying") +
        (removed + 1) +
        " / " +
        edits.length +
        " · " +
        e.remove.name,
    );
    const after = signature(raw.filter((_, i) => i !== e.index));
    if (!(await click(pid, cid, retained, n, occurrence)))
      throw Error(tr("noRow"));
    let confirmed = false;
    for (const ms of [650, 1200, 2400, 4000, 7000]) {
      await pause(ms);
      const fresh = signature(await api.tracks(pid));
      if (fresh === after) {
        confirmed = true;
        break;
      }
      if (fresh !== expected) break;
    }
    if (!confirmed) throw Error(tr("noReadback"));
    expected = after;
    removed++;
    onVerified();
  }
  return removed;
}
export async function openEditor(account, pid) {
  if (account.tab?.remote) throw Error(tr("localEditor"));
  if (!/^p\.[\w-]+$/.test(pid) || !/^[a-z]{2}$/.test(account.sf))
    throw Error(tr("wrongType"));
  const url =
    "https://music.apple.com/" + account.sf + "/library/playlist/" + pid;
  const tab = await chrome.tabs.create({
    windowId: account.tab.windowId,
    url,
    active: true,
  });
  if (tab.incognito !== account.tab.incognito) throw Error(tr("wrongWindow"));
  const current = async () => await chrome.tabs.get(tab.id);
  for (let i = 0; i < 60; i++) {
    await sleep(350);
    const info = await current();
    if (
      info.status === "complete" &&
      info.url?.startsWith("https://music.apple.com/") &&
      new URL(info.url).pathname.endsWith("/library/playlist/" + pid)
    ) {
      return async (...args) => {
        const [r] = await chrome.scripting.executeScript({
          target: { tabId: tab.id },
          world: "ISOLATED",
          func: removeRow,
          args,
        });
        return r?.result?.ok === true;
      };
    }
  }
  throw Error(tr("loadTimeout"));
}
