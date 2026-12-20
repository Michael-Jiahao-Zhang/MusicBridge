import { tr } from "./i18n.mjs";
import { setRetention, erase, writeLock } from "./privacy.mjs";
import { clearVersions } from "./history.mjs";

export function privacyUI($, mode) {
  const panel = $("privacyPanel");
  document.body.dataset.mode = mode;
  const channel = new BroadcastChannel("musicbridge.privacy");
  channel.onmessage = () => location.reload();
  const refreshText = () => {
    $("modeTitle").textContent = tr(
      mode === "local"
        ? "localActive"
        : mode
          ? "sessionActive"
          : "privacyTitle",
    );
    $("policyLink").href =
      "https://michael-jiahao-zhang.github.io/MusicBridge/" +
      (document.documentElement.lang === "en"
        ? "privacy.html"
        : "privacy-zh.html");
  };
  refreshText();
  $("privacy").onclick = () => {
    panel.hidden = !panel.hidden;
    if (!panel.hidden) panel.scrollIntoView({ block: "nearest" });
  };
  panel.hidden = !!mode;
  $("privacy").hidden = !mode;
  $("sessionMode").hidden = mode === "session";
  $("localMode").hidden = mode === "local";
  $("stopAccess").hidden = !mode;
  $("closePrivacy").hidden = !mode;
  $("closePrivacy").onclick = () => {
    panel.hidden = true;
  };
  let changing = false;
  const change = async (next) => {
    if (changing) return;
    if (next === "erase" && !confirm(tr("eraseConfirm"))) return;
    if (mode && next !== "erase" && !confirm(tr("changeConfirm"))) return;
    changing = true;
    try {
      await navigator.locks.request(
        writeLock,
        { ifAvailable: true },
        async (lock) => {
          if (!lock) {
            $("privacyError").textContent = tr("syncBusy");
            return;
          }
          if (next === "erase") {
            if (!(await erase(clearVersions))) {
              $("privacyError").textContent = tr("eraseBlocked");
              return;
            }
          } else await setRetention(next);
          channel.postMessage("changed");
          location.reload();
        },
      );
    } catch {
      $("privacyError").textContent = tr("privacyFailed");
    } finally {
      changing = false;
    }
  };
  $("localMode").onclick = () => change("local");
  $("sessionMode").onclick = () => change("session");
  $("stopAccess").onclick = () => change("");
  $("erase").onclick = () => change("erase");
  return refreshText;
}
