import { retention, dataStore, clearReceipts } from "./privacy.mjs";
import { setupProfiles } from "./profile-ui.mjs";
import { privacyUI } from "./privacy-ui.mjs";
import { sampleCatalog } from "./demo.mjs";
import { setupDaily } from "./schedule-ui.mjs";
import { connectAccounts, receipt } from "./connection.mjs";
import {
  begin,
  finish,
  historyDB,
  undoPlan,
  replay,
  removeTail,
  catalogIDs,
} from "./history.mjs";
import { pairLists, remember } from "./pairs.mjs";
import { tr, initLanguage, changeLanguage } from "./i18n.mjs";
import {
  groups,
  rankings,
  recommend,
  changes,
  openEditor,
  executeChanges,
} from "./cleanup.mjs";
import { invoke, client } from "./apple.mjs";
import {
  match,
  reconcile,
  duplicates,
  duplicateBasis,
  resolve,
  apply,
  readSnapshot,
  enrich,
  signature,
  candidates,
  guard,
} from "./engine.mjs";

await initLanguage();
const $ = (id) => document.getElementById(id);
const node = (tag, text, cls) => {
  const el = document.createElement(tag);
  el.textContent = text || "";
  if (cls) el.className = cls;
  return el;
};
const button = (text, action, cls) => {
  const b = node("button", text, cls);
  b.onclick = action;
  return b;
};
const area = (sf) =>
  ({ us: tr("us"), cn: tr("cn"), hk: tr("hk"), tw: tr("tw"), jp: tr("jp") })[
    sf
  ] || sf.toUpperCase();
const label = (a) =>
  area(a.sf) +
  " · " +
  (a.snapshot
    ? tr("snapshot")
    : a.tab.remote
      ? tr("secondProfile")
      : a.tab.incognito
        ? tr("private")
        : tr("regular"));
const account = (id) => accounts.find((a) => a.key === $(id).value);
const selected = (side, id) =>
  account(side)?.lists.find((p) => p.id === $(id).value);
const trackCount = (n) => n + tr(n === 1 ? "trackOne" : "trackCount");
const labels = () => ({
  all: tr("all"),
  add: tr("add"),
  exists: tr("exists"),
  review: tr("review"),
  missing: tr("missing"),
  duplicate: tr("duplicate"),
  similar: tr("similar"),
  unsupported: tr("unsupported"),
});
let states = labels();
let cleanPlan;
const mode = await retention();
const privacyText = privacyUI($, mode);
const profileRole = await setupProfiles($, mode);
let saved = mode ? (await (await dataStore()).get("pairs")).pairs || [] : [];
let pairRows = [],
  batchMode = false;
const paired = () => pairLists(account("src"), account("dst"), saved);
const pinned = () =>
  paired().some(
    (p) =>
      p.manual &&
      p.left.id === $("left").value &&
      p.right.id === $("right").value,
  );

let accounts = [],
  plans = [],
  busy = false,
  trial = false,
  snapshot,
  filter = "all",
  page = 0,
  reviewing,
  revision = 0;
function status(message = "", error = false) {
  $("msg").textContent = message;
  $("msg").classList.toggle("error", error);
}
function invalidate() {
  cleanPlan = null;
  $("historyPanel").hidden = true;
  $("dailyPanel").hidden = true;
  batchMode = false;
  $("batchPanel").hidden = true;
  $("cleanup").hidden = true;
  revision++;
  plans = [];
  $("result").hidden = true;
  status();
}
function controls() {
  const a = account("src"),
    b = account("dst"),
    left = selected("src", "left"),
    right = selected("dst", "right");
  $("pair").disabled = !left || !right || !!a?.snapshot;
  $("pair").textContent = tr(pinned() ? "forgetPair" : "savePair");
  $("batch").disabled = !b || !!a?.snapshot;
  $("organize").disabled = !left?.editable || !!a?.snapshot || !!a?.tab?.remote;
  $("save").disabled = !left || !!a?.snapshot;
  $("swap").disabled = !a || !b || a.snapshot;
  $("name").hidden = !b || !!right;
  $("both").disabled = !right || !left?.editable || !!a?.snapshot;
  if ($("both").disabled) $("both").checked = false;
  $("policy").textContent = $("both").checked ? tr("bothPolicy") : tr("policy");
  $("preview").disabled = !left || !b || (!right && !$("name").value.trim());
}
async function task(fn) {
  if (busy) return;
  busy = true;
  $("msg").classList.add("busy");
  const locked = [...document.querySelectorAll("main,header,dialog[open]")];
  locked.forEach((el) => (el.inert = true));
  try {
    await fn();
  } catch (e) {
    status(e.message || tr("failed"), true);
  } finally {
    locked.forEach((el) => (el.inert = false));
    busy = false;
    $("msg").classList.remove("busy");
    controls();
  }
}
function select(el, entries, value, empty = tr("disconnected")) {
  el.replaceChildren(...entries.map(([k, v]) => new Option(v, k)));
  if (!entries.length) el.add(new Option(empty, ""));
  el.disabled = !entries.length;
  if (entries.some(([k]) => k === value)) el.value = value;
}
function fillSource(key, left, right) {
  select(
    $("src"),
    accounts.map((a) => [a.key, label(a)]),
    key,
  );
  select(
    $("left"),
    account("src")?.lists.map((p) => [
      p.id,
      p.name +
        (p.editable ? "" : tr("readOnly")) +
        (p.id === "snapshot" ? "" : " · " + p.id.slice(-5)),
    ]) || [],
    left,
    tr("noPlaylists"),
  );
  fillDest(undefined, right);
}
function fillDest(key, right) {
  const a = account("src");
  select(
    $("dst"),
    accounts
      .filter((b) => b !== a && !b.snapshot)
      .map((b) => [b.key, label(b)]),
    key,
  );
  fillLists(right);
}
function fillLists(right) {
  const b = account("dst"),
    name = selected("src", "left")?.name || "";
  const lists = b?.lists.filter((p) => p.editable === true) || [];
  const same = lists.filter((p) => p.name === name);
  select(
    $("right"),
    b
      ? [
          ["", tr("create")],
          ...lists.map((p) => [p.id, p.name + " · " + p.id.slice(-5)]),
        ]
      : [],
    right ??
      (account("src")?.snapshot
        ? same.length === 1
          ? same[0].id
          : ""
        : paired().find((p) => p.left.id === $("left").value)?.right.id || ""),
  );
  $("name").value = name;
  controls();
}
async function refresh(prefer) {
  invalidate();
  const prev = account("src")?.key,
    oldLeft = $("left").value,
    oldRight = $("right").value;
  accounts = [];
  status(tr("refreshing"));
  const result = await connectAccounts();
  accounts = result.accounts;
  const errors = result.errors;
  const count = accounts.length;
  if (snapshot) accounts.unshift(snapshot);
  fillSource(
    prefer || prev,
    prefer ? undefined : oldLeft,
    prefer ? undefined : oldRight || undefined,
  );
  const allowed = await chrome.extension.isAllowedIncognitoAccess();
  $("setup").hidden = !!profileRole || (count === 2 && !snapshot);
  showHint(count, allowed);
  status(
    errors.length && count < 2 ? errors.join(" ") : "",
    !!errors.length && count < 2,
  );
}
let hintState;
function showHint(count, allowed) {
  hintState = [count, allowed];
  $("hint").textContent =
    (count ? tr("connected", count) : "") +
    (allowed ? tr("connectHint") : tr("settingsHint"));
}
$("refresh").onclick = () => task(() => refresh());
$("settings").onclick = () =>
  chrome.tabs.create({ url: "chrome://extensions/?id=" + chrome.runtime.id });
$("us").onclick = () =>
  chrome.windows.create({
    url: "https://music.apple.com/us/new",
    incognito: false,
  });
$("cn").onclick = () =>
  task(async () => {
    if (!(await chrome.extension.isAllowedIncognitoAccess()))
      throw Error(tr("incognitoRequired"));
    await chrome.windows.create({
      url: "https://music.apple.com/cn/new",
      incognito: true,
    });
  });
$("guide").onclick = () => $("help").showModal();
$("reset").onclick = async () => {
  if (confirm(tr("clearConfirm"))) {
    await clearReceipts();
    invalidate();
    $("help").close();
    status(tr("cleared"));
  }
};
$("src").onchange = () => {
  invalidate();
  fillSource($("src").value);
};
$("dst").onchange = () => {
  invalidate();
  fillLists();
};
$("left").onchange = () => {
  invalidate();
  fillLists();
};
for (const id of ["right", "both", "name"])
  $(id).oninput = () => {
    invalidate();
    controls();
  };
$("swap").onclick = () => {
  const a = account("src"),
    b = account("dst"),
    from = $("left").value,
    to = $("right").value;
  invalidate();
  fillSource(b.key, to, from);
  fillDest(a.key, from);
};

function download(name, obj) {
  const a = node("a");
  a.download = name + ".json";
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(obj, null, 2)], { type: "application/json" }),
  );
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 3000);
}
async function read(a, p) {
  if (a.snapshot) return { tracks: a.tracks, sf: a.sf };
  if ((await a.api.region()) !== a.sf) throw Error(tr("accountChange"));
  const raw = p ? await a.api.tracks(p.id) : [];
  return {
    sf: a.sf,
    raw,
    initial: signature(raw),
    tracks: await enrich(a.api, a.sf, raw, status),
  };
}
$("save").onclick = () =>
  task(async () => {
    const a = account("src"),
      p = selected("src", "left");
    status(tr("reading"));
    const { tracks } = await read(a, p);
    const data = readSnapshot(
      JSON.stringify({
        format: "musicbridge/1",
        sf: a.sf,
        name: p.name,
        tracks,
      }),
    );
    download("MusicBridge-" + p.name, { format: "musicbridge/1", ...data });
    status(tr("saved", tracks.length));
  });
$("file").onchange = () =>
  task(async () => {
    const f = $("file").files[0];
    $("file").value = "";
    if (!f) return;
    if (f.size > 32 * 1024 * 1024) throw Error(tr("tooLarge"));
    const d = readSnapshot(await f.text());
    snapshot = {
      ...d,
      key: "file",
      snapshot: true,
      lists: [{ id: "snapshot", name: d.name }],
    };
    await refresh("file");
  });
async function makePlan(source, dest, to, p, name) {
  return {
    account: to,
    from: source.sf,
    api: to.api,
    sf: to.sf,
    pid: p?.id,
    name,
    raw: dest.raw,
    initial: dest.initial,
    dest: dest.tracks,
    rows: await match(
      source.tracks,
      dest.tracks,
      to.api,
      to.sf,
      status,
      source.sf,
    ),
  };
}
function audit() {
  const el = $("audit");
  el.replaceChildren();
  el.open = false;
  el.hidden = true;
  if (trial) return;
  const entries = [];
  for (const plan of plans.filter((p) => !p.reverse)) {
    const sides = [
      [plan.from, plan.rows.map((r) => r.track)],
      [plan.sf, plan.dest],
    ];
    entries.push(
      ...sides.flatMap(([sf, tracks], index) =>
        duplicates(tracks, sides[1 - index][1]).map((pair) => ({
          sf,
          ...pair,
          list: index ? plan.name : plan.sourceName,
        })),
      ),
    );
  }
  if (!entries.length) return;
  el.hidden = false;
  el.append(node("summary", tr("audit", entries.length)));
  el.append(node("p", tr("auditHelp")));
  for (const { sf, track, other, list } of entries) {
    const row = node("div", "", "song");
    row.append(
      node(
        "span",
        area(sf) +
          (batchMode ? " · " + list : "") +
          " · " +
          tr(duplicateBasis(track, other)),
        "badge",
      ),
      details(other),
      details(track),
    );
    el.append(row);
  }
}
function show(isTrial) {
  trial = isTrial;
  filter = "all";
  page = 0;
  $("result").hidden = false;
  $("sync").hidden = trial;
  $("summary").textContent = trial
    ? tr("demo") + area(isTrial.from) + tr("chartArrow") + area(isTrial.to)
    : tr("summary");
  status(
    trial
      ? tr(trial.offline ? "offlineHelp" : "demoHelp")
      : batchMode
        ? tr("batchReady", plans.filter((p) => !p.reverse).length)
        : tr(
            "done",
            area(account("src").sf),
            plans[0].rows.length,
            area(plans[0].sf),
            plans[0].dest.length,
          ),
  );
  audit();
  render();
  $("result").scrollIntoView({ behavior: "smooth", block: "nearest" });
}
$("preview").onclick = () =>
  task(async () => {
    invalidate();
    const a = account("src"),
      b = account("dst"),
      left = selected("src", "left"),
      right = selected("dst", "right"),
      name = right?.name || $("name").value.trim();
    if (!right && b.lists.some((p) => p.name.trim() === name))
      throw Error(tr("nameExists"));
    status(tr("readingBoth"));
    plans = await planPair(a, b, left, right, name, $("both").checked);
    show(false);
  });
async function planPair(a, b, left, right, name, twoWay) {
  const source = await read(a, left),
    dest = await read(b, right);
  const forward = await makePlan(source, dest, b, right, name);
  forward.sourceName = left.name;
  const pair = [forward];
  if (dest.tracks.length || twoWay) {
    const back = await makePlan(
      dest,
      source,
      a.snapshot ? { ...a, api: b.api } : a,
      left,
      left.name,
    );
    back.reverse = true;
    back.sourceName = name;
    reconcile(forward.rows, back.rows);
    if (twoWay) pair.push(back);
  }
  return pair;
}
$("pair").onclick = () =>
  task(async () => {
    const a = account("src"),
      b = account("dst"),
      left = selected("src", "left"),
      right = selected("dst", "right");
    if (!left || !right || a.snapshot) return;
    const forget = pinned();
    const pairs = remember(saved, a, left, b, right);
    await (await dataStore()).set({ pairs });
    saved = pairs;
    invalidate();
    status(tr(forget ? "forgotten" : "paired"));
  });
$("batch").onclick = () => {
  invalidate();
  pairRows = paired().filter((p) => !$("both").checked || p.left.editable);
  $("pairs").replaceChildren();
  $("batchInfo").textContent = tr(
    "batchInfo",
    area(account("src").sf),
    $("both").checked ? "⇄" : "→",
    area(account("dst").sf),
    pairRows.length,
  );
  for (const pair of pairRows) {
    const line = node("label", null, "song");
    const box = node("input");
    box.type = "checkbox";
    box.checked =
      pair.left.id === $("left").value && pair.right.id === $("right").value;
    pair.box = box;
    line.append(
      box,
      node(
        "div",
        pair.left.name +
          " · " +
          pair.left.id.slice(-5) +
          " → " +
          pair.right.name +
          " · " +
          pair.right.id.slice(-5),
      ),
      node("span", tr(pair.manual ? "custom" : "autoName"), "badge"),
    );
    $("pairs").append(line);
  }
  $("batchPanel").hidden = false;
  $("allPairs").disabled = !pairRows.length;
  updateBatch();
};
function updateBatch() {
  $("comparePairs").disabled = !pairRows.some((p) => p.box.checked);
  $("allPairs").textContent = tr(
    pairRows.every((p) => p.box.checked) ? "clearPairs" : "selectPairs",
  );
}
$("pairs").onchange = updateBatch;
$("allPairs").onclick = () => {
  const all = pairRows.every((p) => p.box.checked);
  for (const p of pairRows) p.box.checked = !all;
  updateBatch();
};
$("closeBatch").onclick = invalidate;
$("comparePairs").onclick = () =>
  task(async () => {
    const a = account("src"),
      b = account("dst"),
      pairs = pairRows.filter((p) => p.box.checked);
    if (!pairs.length) return;
    const pending = [];
    for (const { left, right } of pairs) {
      status(tr("readingBoth") + " " + left.name);
      pending.push(
        ...(await planPair(a, b, left, right, right.name, $("both").checked)),
      );
    }
    plans = pending;
    batchMode = true;
    $("batchPanel").hidden = true;
    show(false);
  });
$("offline").onclick = () =>
  task(async () => {
    invalidate();
    const { tracks, dest, api } = sampleCatalog();
    plans = [
      await makePlan(
        { tracks, sf: "us" },
        { tracks: dest },
        { api, sf: "cn" },
        null,
        "Night Drive",
      ),
    ];
    show({ from: "us", to: "cn", offline: true });
  });
$("trial").onclick = () => demo("us", "cn");
$("reverseTrial").onclick = () => demo("cn", "us");
function demo(from, to) {
  return task(async () => {
    invalidate();
    let [tab] = await chrome.tabs.query({ url: "https://music.apple.com/*" });
    if (!tab)
      tab = await chrome.tabs.create({
        url: "https://music.apple.com/us/new",
        active: false,
      });
    status(tr("charts"));
    for (let i = 0; i < 25; i++) {
      try {
        if (!(await invoke(tab, {})).error) break;
      } catch {}
      delete tab.doc;
      await new Promise((r) => setTimeout(r, 600));
    }
    const api = client(tab);
    const { items } = await api.call("/v1/catalog/" + from + "/charts", {
      types: "songs",
      limit: 30,
    });
    plans = [
      await makePlan(
        { tracks: items },
        { tracks: [] },
        { api, sf: to },
        null,
        tr("chartName"),
      ),
    ];
    show({ from, to });
  });
}
const methodLabel = (method) =>
  method === "smart"
    ? tr("metaMatch")
    : method === "manual"
      ? tr("picked")
      : method === "reverse"
        ? tr("reverse")
        : method;
const subtitle = (t) =>
  [
    t.artist,
    t.album,
    t.ms
      ? Math.floor(t.ms / 60000) +
        ":" +
        String(Math.floor(t.ms / 1000) % 60).padStart(2, "0")
      : "",
    t.rating,
  ]
    .filter(Boolean)
    .join(" · ");
const details = (t) => {
  const div = node("div", t.name || tr("untitled"));
  div.append(node("small", subtitle(t)));
  return div;
};
$("sample").onclick = () => {
  const all = $("sample").dataset.action === "all";
  let remaining = 3;
  for (const p of plans)
    for (const r of p.rows)
      if (r.state === "add") r.skip = !all && remaining-- <= 0;
  render();
};
function render() {
  const count = plans.reduce((n, p) => n + resolve(p.rows, p.dest).length, 0);
  $("sync").textContent = tr("addCount", count);
  $("sync").disabled = !count;
  const total = plans.reduce(
    (n, p) => n + p.rows.filter((r) => r.state === "add").length,
    0,
  );
  $("sample").hidden = trial || !total;
  $("sample").dataset.action = count < total ? "all" : "sample";
  $("sample").textContent = count < total ? tr("selectAll") : tr("sample");
  $("sample").disabled = total <= 3 && total === count;

  $("pairSummary").replaceChildren();
  if (batchMode)
    for (const p of plans) {
      const count = resolve(p.rows, p.dest).length;
      const line = node(
        "div",
        area(p.from) +
          " · " +
          p.sourceName +
          " → " +
          area(p.sf) +
          " · " +
          p.name,
        "song",
      );
      line.append(
        node(
          "span",
          tr("add") +
            " " +
            count +
            "  ·  " +
            tr("missing") +
            " " +
            p.rows.filter((r) => r.state === "missing").length +
            "  ·  " +
            tr("review") +
            " " +
            p.rows.filter((r) => r.state === "review").length,
          "badge",
        ),
      );
      $("pairSummary").append(line);
    }
  const list = plans.flatMap((p) => p.rows.map((r) => ({ p, r })));
  const filtered = list.filter(
    ({ r }) => filter === "all" || r.state === filter,
  );
  const pages = Math.max(1, Math.ceil(filtered.length / 40));
  page = Math.min(page, pages - 1);
  $("counts").replaceChildren(
    ...Object.entries(states).map(([id, name]) => {
      const n =
        id === "all"
          ? list.length
          : list.filter(({ r }) => r.state === id).length;
      return button(
        name + " " + n,
        () => {
          filter = id;
          page = 0;
          render();
        },
        id === filter ? "chosen" : "",
      );
    }),
  );
  $("rows").replaceChildren();
  for (const { p, r } of filtered.slice(page * 40, page * 40 + 40)) {
    const el = node("div", "", "song");
    if (r.state === "add" && !trial) {
      const box = node("input");
      box.type = "checkbox";
      box.checked = !r.skip;
      box.ariaLabel = tr("addSong") + r.track.name;
      box.onchange = () => {
        r.skip = !box.checked;
        render();
      };
      el.append(box);
    }
    const info = details(r.track);
    if (batchMode) info.prepend(node("small", area(p.sf) + " · " + p.name));
    if (!r.pick && r.reason) info.append(node("small", tr(r.reason)));

    if (r.pick)
      info.append(
        node(
          "small",
          "→ " + area(p.sf) + " · " + r.pick.name + " / " + subtitle(r.pick),
        ),
      );
    if (r.similar)
      info.append(
        node(
          "small",
          tr("blocked") + r.similar.name + " / " + subtitle(r.similar),
        ),
      );
    el.append(
      info,
      node(
        "span",
        (plans.length > 1 ? area(p.sf) + " · " : "") +
          (r.skip && r.state === "add" ? tr("skip") : states[r.state]) +
          (r.method ? " · " + methodLabel(r.method) : ""),
        "badge " + r.state,
      ),
    );
    if (r.pick || ["missing", "review"].includes(r.state))
      el.append(button(r.pick ? tr("change") : tr("find"), () => review(p, r)));
    $("rows").append(el);
  }
  if (!filtered.length) $("rows").append(node("p", tr("empty")));
  $("page").textContent = page + 1 + " / " + pages;
  $("prev").disabled = !page;
  $("next").disabled = page >= pages - 1;
}
$("prev").onclick = () => {
  page--;
  render();
};
$("next").onclick = () => {
  page++;
  render();
};
function review(p, r) {
  reviewing = { p, r };
  $("original").textContent =
    [
      r.track.name,
      subtitle(r.track),
      r.track.isrc ? "ISRC " + r.track.isrc : "",
      r.track.cid ? "ID " + r.track.cid : "",
    ]
      .filter(Boolean)
      .join(" · ") +
    " → " +
    area(p.sf);
  $("sourceEvidence").textContent =
    tr("sourceEvidence") + " " + (!r.pick && r.reason ? tr(r.reason) : "");
  $("term").value = [r.track.name, r.track.artist].filter(Boolean).join(" ");
  options(r.options);
  $("review").showModal();
}
function options(items) {
  $("options").replaceChildren();
  const { r } = reviewing;
  if (!items.length) $("options").append(node("p", tr("keywords")));
  for (const t of items) {
    const row = node("div", "", "song");
    const info = details(t);
    if (t.matchInfo) info.append(node("small", tr(t.matchInfo.reason)));
    row.append(
      info,
      button(tr("choose"), () => {
        r.pick = t;
        r.method = "manual";
        r.skip = false;
        $("review").close();
        render();
      }),
    );
    $("options").append(row);
  }
}
$("find").onsubmit = async (e) => {
  e.preventDefault();
  const current = reviewing,
    { p, r } = current;
  $("options").replaceChildren(node("p", tr("searching")));
  const seq = ++revision;
  try {
    const items = await candidates(
      p.api,
      p.sf,
      r.track,
      $("term").value.trim(),
    );
    if (current === reviewing && revision === seq) options(items);
  } catch (e) {
    if (current === reviewing && revision === seq)
      $("options").replaceChildren(node("p", e.message));
  }
};
$("report").onclick = () =>
  download(
    "MusicBridge-report",
    plans.map((p) => ({
      region: p.sf,
      playlist: p.name,
      rows: p.rows.map((r) => ({
        source: r.track.name,
        artist: r.track.artist,
        target: r.pick?.name,
        id: r.pick?.cid,
        method: methodLabel(r.method),
        note: !r.pick && r.reason ? tr(r.reason) : undefined,
        searches: r.searches,
        status: r.skip ? tr("skip") : states[r.state],
      })),
    })),
  );
$("sync").onclick = () => {
  if (trial || !plans.length) return;
  $("changes").replaceChildren(
    ...plans.map((p) =>
      node(
        "p",
        area(p.sf) +
          " · " +
          (p.pid ? tr("append") : tr("createAction")) +
          tr("leftQuote") +
          p.name +
          tr("rightQuote") +
          " · " +
          trackCount(resolve(p.rows, p.dest).length),
      ),
    ),
  );
  $("confirm").returnValue = "cancel";
  $("confirm").showModal();
};
$("confirm").onclose = () => {
  if ($("confirm").returnValue !== "ok" || trial) return;
  task(() =>
    navigator.locks.request(
      "musicbridge-write",
      { ifAvailable: true },
      async (lock) => {
        if (!lock) throw Error(tr("syncBusy"));
        const work = plans.filter((p) => resolve(p.rows, p.dest).length);
        let completed = [];
        $("result").hidden = true;
        try {
          for (const p of work) await guard(p);
          for (const p of work) {
            const entry = await begin(
              p,
              "syncVersion",
              resolve(p.rows, p.dest),
            );
            const n = await apply(p, receipt, status);
            await finish(entry, p.api, p.created || p.pid);
            completed.push(
              tr("playlistResult", area(p.sf), p.name, trackCount(n)),
            );
          }
        } catch (e) {
          throw Error(
            (completed.length
              ? tr("verified") + completed.join(tr("comma")) + tr("end")
              : "") +
              e.message +
              tr("retry"),
          );
        }
        const created = work.find((p) => p.created);
        await refresh();
        if (created) {
          fillLists(created.created);
        }
        status(tr("success") + completed.join(tr("comma")) + tr("end"));
      },
    ),
  );
};
const daily = setupDaily({
  durable: mode === "local",
  $,
  area,
  node,
  button,
  invalidate,
  task,
  selection: () => ({
    a: account("src"),
    b: account("dst"),
    left: selected("src", "left"),
    right: selected("dst", "right"),
    both: $("both").checked,
  }),
});
if (profileRole === "peer") document.body.classList.add("linkedPeer");
if (mode) task(() => refresh());
else controls();

$("organize").onclick = () =>
  task(async () => {
    invalidate();
    const a = account("src"),
      p = selected("src", "left");
    if (!p?.editable || !a?.api) throw Error(tr("selectEditable"));
    status(tr("scanning"));
    const src = await read(a, p);
    const b = account("dst"),
      right = selected("dst", "right");
    let aliases = [];
    if (b && right && right.name === p.name) {
      try {
        aliases = (await read(b, right)).tracks;
      } catch {
        /* A can still be checked alone. */
      }
    }
    const sets = groups(src.tracks, aliases);
    let ranks = new Map(),
      warning = false;
    if (sets.length) {
      status(tr("loadingRank", area(a.sf)));
      try {
        ranks = await rankings(a.api, a.sf, sets);
      } catch {
        warning = true;
      }
    }
    cleanPlan = {
      account: a,
      pid: p.id,
      sf: a.sf,
      name: p.name,
      raw: src.raw,
      initial: src.initial,
      sets,
      ranks,
      choices: [],
    };
    cleanPlan.size = src.tracks.length;
    cleanPlan.warning = warning;
    describeCleanup();
    $("cleanPanel").hidden = !sets.length;
    $("cleanup").hidden = false;
    $("strategy").value = "popular";
    setStrategy();
    status();
    $("cleanup").scrollIntoView({ behavior: "smooth", block: "nearest" });
  });
$("cleanClose").onclick = invalidate;
function setStrategy() {
  const { sets, ranks } = cleanPlan;
  cleanPlan.choices = sets.map((g) => recommend(g, ranks, $("strategy").value));
  displayGroups();
}
$("strategy").onchange = setStrategy;
function cleanCount() {
  const n = changes(cleanPlan.sets, cleanPlan.choices).length;
  $("cleanCount").textContent = tr("pending", n);
  $("prepareClean").disabled = !n;
}
function displayGroups() {
  const { sets, choices, ranks } = cleanPlan;
  $("groups").replaceChildren();
  for (const [i, g] of sets.entries()) {
    const block = node("fieldset");
    block.append(node("legend", g.items[0].name + " · " + tr(g.basis)));
    for (const [j, t] of [...g.items, null].entries()) {
      const choice = t ? j : -1,
        label = node("label", undefined, "song"),
        radio = node("input");
      radio.type = "radio";
      radio.name = "group-" + i;
      radio.value = String(choice);
      radio.checked = choices[i] === choice;
      radio.disabled = !g.supported;
      radio.onchange = () => {
        choices[i] = choice;
        cleanCount();
      };
      label.append(radio);
      if (t) {
        const rank = ranks.get(String(t.cid));
        label.append(
          node("span", tr("keep") + (g.indices[j] + 1), "badge"),
          details(t),
        );
        if (rank) label.append(node("span", tr("rank") + rank, "badge add"));
      } else
        label.append(node("div", g.supported ? tr("skipGroup") : tr("unsafe")));
      block.append(label);
    }
    $("groups").append(block);
  }
  cleanCount();
}
$("prepareClean").onclick = () => {
  const edits = changes(cleanPlan.sets, cleanPlan.choices);
  if (!edits.length) return;
  $("cleanName").textContent =
    area(cleanPlan.sf) +
    " · " +
    cleanPlan.name +
    tr("removalCount", edits.length);
  $("cleanItems").replaceChildren();
  for (const e of edits) {
    const row = node("div", "", "cut");
    row.append(
      node("strong", e.remove.name),
      node(
        "small",
        tr("keep") +
          (e.keepIndex + 1) +
          " · " +
          e.keep.name +
          " · " +
          subtitle(e.keep),
      ),
      node("small", tr("cut") + (e.index + 1) + " · " + subtitle(e.remove)),
    );
    $("cleanItems").append(row);
  }
  $("cleanConfirm").returnValue = "cancel";
  $("cleanConfirm").showModal();
};
$("cleanConfirm").onclose = () => {
  if ($("cleanConfirm").returnValue !== "ok" || !cleanPlan) return;
  const p = cleanPlan,
    edits = changes(p.sets, p.choices);
  if (!edits.length) return;
  task(() =>
    navigator.locks.request(
      "musicbridge-write",
      { ifAvailable: true },
      async (lock) => {
        if (!lock) throw Error(tr("writeBusy"));
        invalidate();
        status(tr("opening", area(p.sf)));
        const dashboard = await chrome.tabs.getCurrent();
        let confirmed = 0;
        try {
          await guard({ ...p, api: p.account.api });
          const dropped = new Set(edits.map((e) => e.index));
          const entry = await begin(
            p,
            "cleanVersion",
            p.raw.filter((_, i) => dropped.has(i)),
          );
          entry.expected = signature(p.raw.filter((_, i) => !dropped.has(i)));
          const perform = await openEditor(p.account, p.pid);
          const n = await executeChanges(
            p.account.api,
            p,
            edits,
            perform,
            (msg) => status(msg),
            undefined,
            () => {
              confirmed++;
            },
          );
          await finish(entry, p.account.api, p.pid);
          status(tr("removed", area(p.sf), p.name, n));
        } catch (e) {
          throw Error(tr("partial", confirmed, e.message));
        } finally {
          if (dashboard?.id)
            await chrome.tabs
              .update(dashboard.id, { active: true })
              .catch(() => {});
        }
      },
    ),
  );
};

function describeCleanup() {
  const { size, sets, warning } = cleanPlan;
  $("cleanHeading").textContent = area(cleanPlan.sf) + " · " + cleanPlan.name;
  const identical = sets.filter((g) => g.basis === "catalogDuplicate").length;
  const recordings = sets.filter(
    (g) => g.basis === "recordingDuplicate",
  ).length;
  $("cleanIntro").textContent =
    size +
    tr(size === 1 ? "entryOne" : "entries") +
    (sets.length
      ? tr("found", identical, recordings, sets.length - identical - recordings)
      : tr("noDuplicates")) +
    (warning ? tr("rankWarning") : "");
}
$("language").onchange = () =>
  task(async () => {
    const { value } = $("language");
    await changeLanguage(value);
    privacyText();
    states = labels();
    const src = $("src").value,
      dst = $("dst").value,
      left = $("left").value,
      right = $("right").value;
    const name = $("name").value,
      both = $("both").checked;
    fillSource(src, left, right);
    fillDest(dst, right);
    $("name").value = name;
    $("both").checked = both;
    if (hintState) showHint(...hintState);
    await daily.render();
    if (!$("historyPanel").hidden) await displayHistory();
    if (!$("batchPanel").hidden) {
      const checks = pairRows.map((p) => p.box.checked);
      $("batch").onclick();
      pairRows.forEach((p, i) => (p.box.checked = checks[i]));
      updateBatch();
    }
    if (cleanPlan) {
      describeCleanup();
      displayGroups();
    }
    if (!$("result").hidden && plans.length) {
      const oldPage = page,
        oldFilter = filter,
        expanded = $("audit").open;
      if (trial && !trial.offline) plans[0].name = tr("chartName");
      show(trial);
      page = oldPage;
      filter = oldFilter;
      $("audit").open = expanded;
      render();
    }
  });

$("history").onclick = () =>
  task(async () => {
    invalidate();
    await displayHistory();
  });
$("closeHistory").onclick = invalidate;
function connected(entry) {
  return accounts.find(
    (a) =>
      !a.snapshot &&
      a.key === entry.window &&
      a.sf === entry.sf &&
      a.lists.some((l) => l.id === entry.pid),
  );
}
async function displayHistory() {
  const all = await historyDB.list();
  const rows = $("historyRows");
  rows.replaceChildren();
  if (!all.length) rows.append(node("p", tr("emptyHistory")));
  for (const entry of all) {
    const row = node("article", null, "versionRow");
    const account = connected(entry);
    row.append(
      node(
        "strong",
        area(entry.sf) + " · " + entry.name + " · " + tr(entry.kind),
      ),
    );
    row.append(
      node(
        "small",
        new Date(entry.time).toLocaleString(document.documentElement.lang) +
          " · " +
          tr(entry.state) +
          " · " +
          tr("versionCounts", entry.before.length, entry.changes.length),
      ),
    );
    const actions = node("div", null, "tools");
    if (
      entry.state === "verifiedVersion" &&
      ["syncVersion", "cleanVersion"].includes(entry.kind)
    ) {
      const undo = button(tr("undo"), () => prepareHistory(entry, "undo"));
      undo.disabled = !account;
      actions.append(undo);
    }
    if (entry.before.length) {
      const copy = button(tr("copyVersion"), () =>
        prepareHistory(entry, "copyVersion"),
      );
      copy.disabled = !account;
      try {
        catalogIDs(entry.before);
      } catch {
        copy.disabled = true;
        row.append(node("small", tr("notRestorable")));
      }
      actions.append(
        copy,
        button(tr("save"), () =>
          download("MusicBridge-" + entry.name + "-" + entry.time, {
            format: "musicbridge/1",
            sf: entry.sf,
            name: entry.name,
            tracks: entry.before,
          }),
        ),
      );
    }
    if (!account) row.append(node("small", tr("connectHistory")));
    actions.append(
      button(
        tr("forgetVersion"),
        () => prepareHistory(entry, "forgetVersion"),
        "link",
      ),
    );
    row.append(actions);
    rows.append(row);
  }
  $("historyPanel").hidden = false;
}
let restoring;
function prepareHistory(entry, action) {
  status();
  restoring = { entry, action };
  $("restoreTitle").textContent = tr(action);
  $("restoreName").textContent =
    area(entry.sf) +
    " · " +
    entry.name +
    " · " +
    new Date(entry.time).toLocaleString(document.documentElement.lang);
  $("restoreInfo").textContent = tr(
    action === "forgetVersion"
      ? "forgetWarning"
      : action === "copyVersion"
        ? "copyWarning"
        : entry.kind === "syncVersion"
          ? "undoWarning"
          : "restoreWarning",
  );
  $("restoreAction").textContent = tr(action);
  $("copyName").hidden = action !== "copyVersion";
  $("copyName").value =
    entry.name.slice(0, 75) +
    " · " +
    tr("copyVersion") +
    " " +
    entry.time.toString().slice(-6);
  const items = action === "copyVersion" ? entry.before : entry.changes;
  $("restoreTracks").replaceChildren();
  if (action !== "forgetVersion")
    for (const track of items) $("restoreTracks").append(details(track));
  $("restore").returnValue = "cancel";
  $("restore").showModal();
}
$("restore").onclose = () => {
  if ($("restore").returnValue !== "ok" || !restoring) return;
  const { entry, action } = restoring;
  restoring = null;
  const name = $("copyName").value.trim();
  task(() =>
    navigator.locks.request(
      "musicbridge-write",
      { ifAvailable: true },
      async (lock) => {
        if (!lock) throw Error(tr("writeBusy"));
        const current = await historyDB.get(entry.id);
        if (!current || current.state !== entry.state)
          throw Error(tr("historyConflict"));
        if (action === "forgetVersion") {
          await historyDB.remove(entry.id);
          await displayHistory();
          return;
        }
        const a = connected(entry);
        if (
          !a ||
          (await a.api.region()) !== entry.sf ||
          !(await a.api.lists()).some((p) => p.id === entry.pid)
        )
          throw Error(tr("connectHistory"));
        status(tr("restoring"));
        const dashboard = await chrome.tabs.getCurrent();
        try {
          if (action === "copyVersion") {
            if (!name) throw Error(tr("newName"));
            const plan = {
              api: a.api,
              account: a,
              sf: a.sf,
              name,
              raw: [],
              initial: signature([]),
            };
            await guard(plan);
            const backup = await begin(plan, "copyOperation", entry.before);
            const pid = await replay(plan, entry.before);
            await finish(backup, a.api, pid);
          } else {
            const plan = await undoPlan(entry, a);
            const backup = await begin(
              plan,
              plan.clean ? "undoClean" : "undoAdd",
              entry.changes,
            );
            if (plan.clean) await replay(plan, entry.changes);
            else {
              backup.expected = signature(entry.before);
              const click = await openEditor(a, entry.pid);
              await removeTail(plan, entry, click);
            }
            await finish(backup, a.api, entry.pid);
            await historyDB.put({ ...entry, state: "undone" });
          }
          await refresh();
          await displayHistory();
          status(tr("restoreSuccess"));
        } catch (e) {
          await displayHistory();
          throw e;
        } finally {
          if (dashboard?.id)
            await chrome.tabs
              .update(dashboard.id, { active: true })
              .catch(() => {});
        }
      },
    ),
  );
};
