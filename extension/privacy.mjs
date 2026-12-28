// Choices apply to this Chrome profile, including any allowed Incognito tabs.
export const profileKey = "musicbridge.profiles.v1";
export const choiceKey = "musicbridge.retention.v1";
export const scheduleKey = "musicbridge.daily.v1";
export const writeLock = "musicbridge-write";
export async function persistent() {
  return (await chrome.storage.local.get(choiceKey))[choiceKey] === true;
}
export async function retention() {
  if (await persistent()) return "local";
  return (await chrome.storage.session.get(choiceKey))[choiceKey] === true
    ? "session"
    : "";
}
export async function dataStore() {
  const mode = await retention();
  if (!mode) throw Error("Privacy selection required");
  return chrome.storage[mode];
}
export async function clearReceipts() {
  const keys = Object.keys(await chrome.storage.session.get(null)).filter((k) =>
    k.startsWith("pending/"),
  );
  if (keys.length) await chrome.storage.session.remove(keys);
}
export async function pauseSchedules() {
  const store = chrome.storage.local;
  const jobs = (await store.get(scheduleKey))[scheduleKey] || [];
  if (jobs.some((j) => !j.paused))
    await store.set({
      [scheduleKey]: jobs.map((j) => ({ ...j, paused: true })),
    });
  await Promise.all(
    ["musicbridge.daily", "musicbridge.wake"].map((name) =>
      chrome.alarms.clear(name),
    ),
  );
}
export async function setRetention(mode) {
  if (!["local", "session", ""].includes(mode)) throw Error("Invalid mode");
  if (mode !== "local" || !(await persistent())) await pauseSchedules();
  if (mode !== "local") await chrome.storage.local.remove([profileKey]);
  await chrome.storage.session.set({ [choiceKey]: mode === "session" });
  await chrome.storage.local.set({ [choiceKey]: mode === "local" });
}
export async function erase(clearVersions) {
  const session = await chrome.storage.session.get(null);
  const jobs = (await chrome.storage.local.get(scheduleKey))[scheduleKey] || [];
  if (
    jobs.some((j) => j.blocked) ||
    Object.keys(session).some((k) => k.startsWith("pending/"))
  )
    return false;
  await setRetention("");
  await clearVersions();
  await chrome.storage.local.remove(["pairs", scheduleKey, choiceKey]);
  await chrome.storage.session.remove([
    "pairs",
    choiceKey,
    ...Object.keys(session).filter((k) => k.startsWith("version/")),
  ]);
  return true;
}
