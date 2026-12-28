"""Build deterministic user, store and submission archives using only Python."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo
import hashlib
import json
import os
import struct
import sys

root = Path(__file__).resolve().parents[1]
ext = root / "extension"
store = root / "store"
out = Path(sys.argv[1]) if len(sys.argv) == 2 else root / "dist"
out.mkdir(parents=True, exist_ok=True)


def check(value, reason):
    if not value:
        raise ValueError(reason)


def png(path, w, h, channels=2):
    header = path.read_bytes()[:26]
    check(header[:8] == b"\x89PNG\r\n\x1a\n" and
          struct.unpack(">IIBB", header[16:26]) == (w, h, 8, channels), str(path))


def collect(folder, allowed):
    files = {}
    for path in sorted(folder.rglob("*")):
        check(not path.is_symlink(), f"Unexpected symlink {path}")
        if path.is_dir() or path.name == ".DS_Store":
            continue
        key = path.relative_to(folder).as_posix()
        check((path.suffix in allowed or key == "vendor/LICENSE.opencc-js") and
              not any(s.startswith(".") for s in Path(key).parts), key)
        files[key] = path.read_bytes()
    return files


def write(name, content):
    target = out / name
    with ZipFile(target, "w") as archive:
        for key, value in sorted(content.items()):
            info = ZipInfo(key, (2020, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, value)
    with ZipFile(target) as archive:
        check(archive.testzip() is None, name)
    print(hashlib.sha256(target.read_bytes()).hexdigest(), name)
    return target.read_bytes()


manifest = json.loads((ext / "manifest.json").read_text())
version = manifest["version"]
check(version == json.loads((root / "package.json").read_text())["version"], "Version mismatch")
if os.environ.get("GITHUB_REF_TYPE") == "tag":
    check(os.environ["GITHUB_REF_NAME"] == "v" + version, "Wrong release tag")
check(manifest["manifest_version"] == 3 and
      sorted(manifest["permissions"]) == ["alarms", "scripting", "storage"] and
      manifest.get("optional_permissions") == ["nativeMessaging"] and
      manifest["host_permissions"] == ["https://music.apple.com/*"], "Review permissions")
for loc, folder in (("en", "en"), ("zh_CN", "zh-CN")):
    strings = json.loads((ext / "_locales" / loc / "messages.json").read_text())
    for key, limit in (("extensionName", 75), ("extensionDescription", 132)):
        check(0 < len(strings[key]["message"]) <= limit, key)
    shots = sorted((store / folder).glob("*.png"))
    check(len(shots) == 5, folder)
    for shot in shots:
        png(shot, 1280, 800)
    check((store / folder / "description.txt").is_file(), folder)
png(ext / "icon128.png", 128, 128, 6)
png(store / "small.png", 440, 280)
png(store / "marquee.png", 1400, 560)
files = collect(ext, {".html", ".mjs", ".js", ".css", ".json", ".png", ".md"})
license_text = (root / "LICENSE").read_bytes()
check("manifest.json" in files and "index.html" in files and
      manifest["background"]["service_worker"] in files, "Missing extension entry")
write("MusicBridge-Chrome.zip", {"extension/" + k: v for k, v in files.items()} |
      {"LICENSE": license_text} | {
          "macos/" + name: (root / "macos" / name).read_bytes()
          for name in ("README.md", "relay.py", "setup.py")
      })
upload = write("MusicBridge-WebStore.zip", files | {"LICENSE": license_text})
kit = collect(store, {".png", ".md", ".txt"})
write("MusicBridge-Submission-Kit.zip", kit | {
    "MusicBridge-WebStore.zip": upload,
    "icon128.png": files["icon128.png"],
    "privacy.html": (root / "docs/privacy.html").read_bytes(),
    "privacy-zh.html": (root / "docs/privacy-zh.html").read_bytes(),
    "site.css": (root / "docs/site.css").read_bytes(),
    "icon.png": (root / "docs/icon.png").read_bytes(),
    "index.html": (root / "docs/index.html").read_bytes(),
    "zh.html": (root / "docs/zh.html").read_bytes(),
    "records.svg": (root / "docs/records.svg").read_bytes(),
} | {p.name: p.read_bytes() for p in (root / "docs").glob("*-*.png")})
