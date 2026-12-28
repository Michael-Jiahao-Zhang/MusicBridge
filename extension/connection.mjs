import { invoke, client } from "./apple.mjs";
import { profile, otherAccount } from "./profiles.mjs";
import { tr } from "./i18n.mjs";
export const receipt = {
  get: async (key) =>
    (await chrome.storage.session.get("pending/" + key))["pending/" + key],
  set: (key, tracks) =>
    chrome.storage.session.set({
      ["pending/" + key]: tracks.map(
        ({ type, cid, isrc, name, artist, rating, ms }) => ({
          type,
          cid,
          isrc,
          name,
          artist,
          rating,
          ms,
        }),
      ),
    }),
  clear: (key) => chrome.storage.session.remove("pending/" + key),
};

export async function connectAccounts() {
  const accounts = [];
  const config = await profile();
  const tabs = await chrome.tabs.query({ url: "https://music.apple.com/*" });
  const errors = [];
  for (const tab of tabs.sort(
    (a, b) =>
      Number(a.incognito) - Number(b.incognito) ||
      Number(b.active) - Number(a.active),
  )) {
    if (config && tab.incognito) continue;
    if (accounts.some((a) => a.tab.incognito === tab.incognito)) continue;
    try {
      const info = await invoke(tab, {});
      if (info.error) throw Error(info.error);
      if (!info.authorized) continue;
      const api = client(tab);
      const sf = await api.region(),
        lists = await api.lists();
      if (config && sf !== (config.role === "main" ? "us" : "cn")) continue;
      accounts.push({
        key: tab.incognito ? "private" : "normal",
        tab,
        sf,
        api,
        lists,
      });
    } catch (e) {
      errors.push(e.message);
    }
  }
  if (config?.role === "main") {
    try {
      accounts.push(await otherAccount());
    } catch {
      errors.push(tr("linkMissing"));
    }
  }
  return { accounts, errors };
}
