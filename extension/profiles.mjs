import { invoke, client } from "./apple.mjs";
import { persistent, profileKey } from "./privacy.mjs";
import { tr } from "./i18n.mjs";

export const permission = { permissions: ["nativeMessaging"] };
export const hostName = "org.musicbridge.profiles";
export const linkAlarm = "musicbridge.link";
export const validCode = (code) =>
  typeof code === "string" && /^[a-f0-9]{32}$/.test(code);
export function validProfile(value) {
  return ["main", "peer"].includes(value?.role) && validCode(value.code);
}
export async function profile() {
  if (!(await persistent())) return null;
  const value = (await chrome.storage.local.get(profileKey))[profileKey];
  return validProfile(value) ? value : null;
}
const music = "https://music.apple.com/";
const regularMusic = async () =>
  (await chrome.tabs.query({})).filter(
    (t) => !t.incognito && (t.pendingUrl || t.url || "").startsWith(music),
  );
export async function ensurePage(
  role,
  tabs = regularMusic,
  create = (opts) => chrome.tabs.create(opts),
) {
  if (!["main", "peer"].includes(role)) return;
  const existing = (await tabs()).find((t) => !t.incognito);
  if (existing) return existing;
  const url = music + (role === "main" ? "us" : "cn") + "/new";
  const windows = await chrome.windows.getAll({ windowTypes: ["normal"] });
  const win = windows.find((w) => !w.incognito);
  if (win) return create({ windowId: win.id, url, active: false });
  return (
    await chrome.windows.create({ url, incognito: false, focused: false })
  ).tabs?.[0];
}

// The peer serves paged MusicKit reads and strictly shaped additions only.
// Never forward code, arbitrary URLs, DOM edits, credentials or a tab ID.
export function permitted(req) {
  const { path, body, query } = req || {};
  if (
    typeof path !== "string" ||
    !query ||
    Array.isArray(query) ||
    typeof query !== "object"
  )
    return false;
  if (
    Object.entries(query).some(
      ([k, v]) =>
        !/^[-\w.\[\]]+$/.test(k) || !["string", "number"].includes(typeof v),
    )
  )
    return false;
  const tracks = /^\/v1\/me\/library\/playlists\/p\.[\w-]+\/tracks$/.test(path);
  if (body === undefined)
    return (
      tracks ||
      [
        "/v1/me/storefront",
        "/v1/me/library/playlists",
        "/v1/me/library/songs",
      ].includes(path) ||
      /^\/v1\/catalog\/[a-z]{2}\/(songs|search)$/.test(path)
    );
  if (Object.keys(query).length || !body || typeof body !== "object")
    return false;
  const data = tracks ? body.data : body.relationships?.tracks?.data;
  if (
    !Array.isArray(data) ||
    !data.length ||
    data.length > 100 ||
    !data.every(
      (t) =>
        t?.type === "songs" &&
        typeof t.id === "string" &&
        /^\d+$/.test(t.id) &&
        Object.keys(t).length === 2,
    )
  )
    return false;
  if (tracks) return Object.keys(body).length === 1;
  return (
    path === "/v1/me/library/playlists" &&
    typeof body.attributes?.name === "string" &&
    body.attributes.name.length <= 120 &&
    Object.keys(body).length === 2 &&
    Object.keys(body.attributes).length === 1 &&
    Object.keys(body.relationships).length === 1 &&
    Object.keys(body.relationships.tracks).length === 1
  );
}
export function makePeer(discover = regularMusic, send = invoke) {
  let tabs = new Map();
  return async ({ open, ref, req }) => {
    if (open === true) {
      for (const tab of await discover()) {
        if (tab.incognito) continue;
        try {
          if (!(await send(tab, {})).authorized) continue;
          if ((await client(tab, send).region()) !== "cn") continue;
          if (!tab.doc) continue;
          const key = crypto.randomUUID();
          if (tabs.size >= 32) tabs.delete(tabs.keys().next().value);
          tabs.set(key, tab);
          return { ref: key };
        } catch {}
      }
      throw Error("offline");
    }
    const tab = tabs.get(ref);
    if (!tab || !permitted(req)) throw Error("invalid");
    if (req.body && (await client(tab, send).region()) !== "cn")
      throw Error("storefront");
    return send(tab, req);
  };
}

let port,
  role,
  link = "off",
  starting,
  opening,
  backoff;
const pending = new Map();
const background = typeof document === "undefined";
function reset() {
  const prev = port;
  port = null;
  role = null;
  link = "off";
  clearTimeout(backoff);
  prev?.disconnect();
  for (const item of pending.values()) item.reject(Error("offline"));
  pending.clear();
}
async function connect() {
  const config = await profile();
  if (!config) {
    reset();
    await chrome.alarms.clear(linkAlarm);
    return;
  }
  if (port) return;
  role = config.role;
  if (!(await chrome.alarms.get(linkAlarm)))
    await chrome.alarms.create(linkAlarm, { periodInMinutes: 1 });
  if (!(await chrome.permissions.contains(permission))) {
    link = "permission";
    return;
  }
  const channel = chrome.runtime.connectNative(hostName);
  port = channel;
  link = "waiting";
  const serve = makePeer();
  channel.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    if (port !== channel) return;
    reset();
    link = "unavailable";
    backoff = setTimeout(() => startLink().catch(() => {}), 10000);
  });
  channel.onMessage.addListener(async (msg) => {
    if (port !== channel) return;
    if (["waiting", "online"].includes(msg.link)) {
      link = msg.link;
      return;
    }
    if (link !== "online" || typeof msg.id !== "string") return;
    if (role === "main") {
      const item = pending.get(msg.id);
      if (!item) return;
      pending.delete(msg.id);
      if (msg.fail) item.reject(Error("offline"));
      else item.resolve(msg.result);
    } else if (role === "peer" && msg.request) {
      let response;
      try {
        if ((await profile())?.role !== "peer") throw Error();
        if (msg.request.open === true) await restorePage();
        const result = await serve(msg.request);
        response = { id: msg.id, result };
      } catch {
        response = { id: msg.id, fail: true };
      }
      if (port === channel) channel.postMessage(response);
    }
  });
  channel.postMessage(config);
}
export function startLink() {
  starting ??= connect().finally(() => {
    starting = null;
  });
  return starting;
}
let justOpened;
export async function restorePage() {
  const config = await profile();
  if (!config) return;
  // onStartup, worker activation and overdue alarms can all run before
  // Chrome commits the first navigation and exposes its URL.
  if (justOpened?.role === config.role && Date.now() < justOpened.until)
    return justOpened.tab;
  opening ??= ensurePage(config.role)
    .then((tab) => {
      if (tab)
        justOpened = { role: config.role, tab, until: Date.now() + 5000 };
      return tab;
    })
    .finally(() => {
      opening = null;
    });
  return opening;
}
export async function reconfigure() {
  await starting?.catch(() => {});
  reset();
  await startLink();
  if (role) await restorePage();
}
async function request(payload) {
  if (!background) {
    const response = await chrome.runtime.sendMessage({
      type: "profile",
      request: payload,
    });
    if (!response?.ok) throw Error(tr("linkMissing"));
    return response.value;
  }
  if (!port || role !== "main" || link !== "online" || pending.size >= 64)
    throw Error(tr("linkMissing"));
  const id = crypto.randomUUID();
  let timer;
  try {
    return await new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject });
      timer = setTimeout(() => reject(Error(tr("timeout"))), 45000);
      port.postMessage({ id, request: payload });
    });
  } finally {
    clearTimeout(timer);
    pending.delete(id);
  }
}
export async function handleProfile(message) {
  await startLink();
  if (message.action === "status") return { link, role };
  if (message.action === "open") {
    await restorePage();
    return { link, role };
  }
  return { ok: true, value: await request(message.request) };
}
export async function otherAccount() {
  const { ref } = await request({ open: true });
  if (!ref) throw Error(tr("linkMissing"));
  const tab = { remote: true };
  const api = client(tab, (_, req) => request({ ref, req }));
  const sf = await api.region();
  if (sf !== "cn") throw Error(tr("linkMissing"));
  // Keep the existing slot so 0.8 jobs retain their IDs and checkpoints.
  return { key: "private", tab, api, sf, lists: await api.lists() };
}
