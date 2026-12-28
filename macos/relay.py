#!/usr/bin/env python3
"""Local transport for two explicitly linked MusicBridge Chrome profiles.

Use authenticated raw byte connections only. Never unpickle peer input.
"""
import fcntl
import json
import os
import re
import stat
import struct
import sys
import threading
import time
from multiprocessing import AuthenticationError
from multiprocessing.connection import Client, Listener
from pathlib import Path

LIMIT = 960 * 1024


def receive():
    n, = struct.unpack("=I", sys.stdin.buffer.read(4))
    if not 0 < n <= LIMIT:
        raise ValueError()
    data = sys.stdin.buffer.read(n)
    if len(data) != n:
        raise EOFError()
    return data


def transmit(data):
    if not 0 < len(data) <= LIMIT:
        raise ValueError()
    sys.stdout.buffer.write(struct.pack("=I", len(data)) + data)
    sys.stdout.buffer.flush()


def connect(folder, role, secret):
    os.umask(0o077)
    folder.mkdir(mode=0o700, parents=True, exist_ok=True)
    st = folder.lstat()
    if not stat.S_ISDIR(st.st_mode) or st.st_uid != os.getuid() or st.st_mode & 0o077:
        raise PermissionError()
    os.chdir(folder)  # Keep the socket path short on macOS.
    lock = open(role + ".lock", "a")
    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    if role == "main":
        Path("pair.sock").unlink(missing_ok=True)
        with Listener("pair.sock", family="AF_UNIX", authkey=secret) as server:
            while True:
                try:
                    return server.accept(), lock
                except (AuthenticationError, EOFError, OSError):
                    continue
    while True:
        try:
            return Client("pair.sock", family="AF_UNIX", authkey=secret), lock
        except (AuthenticationError, EOFError, OSError):
            time.sleep(2)


def run(origin, folder):
    if not re.fullmatch(r"chrome-extension://[a-p]{32}/", origin):
        raise ValueError()
    config = json.loads(receive())
    role = config["role"]
    if role not in ("main", "peer") or not re.fullmatch("[0-9a-f]{32}", config["code"]):
        raise ValueError()
    secret = bytes.fromhex(config["code"])
    transmit(b'{"link":"waiting"}')
    ready = threading.Event()
    channel = []

    def incoming():
        try:
            conn, lock = connect(folder, role, secret)
            channel.append(conn)
            transmit(b'{"link":"online"}')
            ready.set()
            while True:
                transmit(conn.recv_bytes(LIMIT))
        finally:
            os._exit(0)  # A broken connection invalidates all outstanding RPCs.

    threading.Thread(target=incoming, daemon=True).start()
    while True:
        data = receive()
        if not ready.wait(4):
            return
        channel[0].send_bytes(data)


if __name__ == "__main__":
    try:
        run(sys.argv[1], Path.home() / "Library/Application Support/MusicBridge/link")
    except Exception:
        os._exit(0)  # Never put input or playlist data in Chrome's logs.
