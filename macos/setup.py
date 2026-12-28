"""Install a user-only Chrome native messaging host. No elevated OS privileges."""
import argparse
import json
import os
import plistlib
import re
import sys
from pathlib import Path

NAME = "org.musicbridge.profiles"
LIB = Path.home() / "Library"
APP = LIB / "Application Support/MusicBridge"
MANIFEST = LIB / f"Application Support/Google/Chrome/NativeMessagingHosts/{NAME}.json"
HOST = APP / "relay.py"
LOGIN = LIB / f"LaunchAgents/{NAME}.plist"
CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"


def write(path, data, mode=0o600):
    path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    tmp = path.with_name(path.name + ".new")
    with tmp.open("xb") as f:
        os.fchmod(f.fileno(), mode)
        f.write(data)
    tmp.replace(path)


def login_item(profiles):
    if len(set(profiles)) != 2 or not all(
        re.fullmatch(r"Default|Profile [1-9]\d*", name) for name in profiles
    ):
        raise ValueError("Use two different Chrome profile directory names")
    # Launch once after the user logs in. No background monitoring or restart loop.
    return plistlib.dumps({
        "Label": NAME,
        "ProgramArguments": ["/bin/sh", "-c",
            '"$1" "--profile-directory=$2" & sleep 6; "$1" "--profile-directory=$3"; wait',
            "MusicBridge", CHROME, *profiles],
        "RunAtLoad": True,
        "LimitLoadToSessionType": "Aqua",
    })


def main():
    p = argparse.ArgumentParser(description=__doc__)
    opts = p.add_mutually_exclusive_group(required=True)
    opts.add_argument("--install", metavar="EXTENSION_ID")
    opts.add_argument("--login", nargs=2, metavar=("MAIN", "PEER"))
    opts.add_argument("--no-login", action="store_true")
    opts.add_argument("--remove", action="store_true")
    args = p.parse_args()
    if sys.platform != "darwin":
        p.error("Requires macOS and Google Chrome")
    if args.install:
        if not re.fullmatch("[a-p]{32}", args.install):
            p.error("Copy the extension ID from chrome://extensions")
        exe = sys.executable
        if any(c.isspace() for c in exe) or len(exe) > 110:
            p.error("Use a Python 3.9+ executable with a short path and no spaces")
        source = Path(__file__).with_name("relay.py").read_bytes().split(b"\n", 1)[1]
        write(HOST, f"#!{exe} -I\n".encode() + source, 0o700)
        write(MANIFEST, json.dumps({
            "name": NAME, "description": "MusicBridge local profile link",
            "path": str(HOST), "type": "stdio",
            "allowed_origins": [f"chrome-extension://{args.install}/"]
        }, indent=2).encode())
        print("Installed for this macOS user.", MANIFEST)
    elif args.login:
        if not MANIFEST.is_file() or not Path(CHROME).is_file():
            p.error("Install the host and Chrome first")
        write(LOGIN, login_item(args.login))
        print("Enabled for next macOS login.", LOGIN)
    else:
        LOGIN.unlink(missing_ok=True)
        if args.remove:
            MANIFEST.unlink(missing_ok=True)
            HOST.unlink(missing_ok=True)
        print("Login launch disabled. Quit Chrome to stop any open link.")


if __name__ == "__main__":
    main()
