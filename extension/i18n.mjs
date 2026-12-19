import { messages } from "./messages.mjs";

let language = "zh";

export function resolveLanguage(preference, browserLocale) {
  if (preference === "en" || preference === "zh") return preference;
  return /^zh(?:[-_]|$)/i.test(browserLocale) ? "zh" : "en";
}

export function translate(locale, key, ...args) {
  if (!Object.hasOwn(messages, key)) throw Error("Unknown message " + key);
  const template = messages[key][locale === "en" ? 1 : 0];
  return template.replace(/\{(\d+)\}/g, (_, i) => String(args[i]));
}

export function tr(key, ...args) {
  return translate(language, key, ...args);
}

function renderLanguage(locale) {
  language = locale;
  document.documentElement.lang = language === "zh" ? "zh-Hans" : "en";
  document.getElementById("language").value = language;
  for (const element of document.querySelectorAll("[data-msg]")) {
    element.textContent = tr(
      element.dataset.msg,
      chrome.runtime.getManifest().version,
    );
  }
  for (const attr of ["title", "placeholder", "aria-label"]) {
    const name = "data-" + attr;
    for (const element of document.querySelectorAll("[" + name + "]")) {
      element.setAttribute(attr, tr(element.getAttribute(name)));
    }
  }
}

export async function initLanguage() {
  const { language: preference } = await chrome.storage.local.get("language");
  renderLanguage(resolveLanguage(preference, chrome.i18n.getUILanguage()));
}

export async function changeLanguage(value) {
  const locale = resolveLanguage(value, chrome.i18n.getUILanguage());
  await chrome.storage.local.set({ language: locale });
  renderLanguage(locale);
}
