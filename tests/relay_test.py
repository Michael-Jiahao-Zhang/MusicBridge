"""Real native frames across independent hosts, with synthetic playlist data."""
import json
import os
from pathlib import Path
import plistlib
import select
import struct
import subprocess
import sys
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / 'macos'))
from setup import login_item


class Link(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.home = temp.name

    def start(self, role, code="b" * 32):
        proc = subprocess.Popen([sys.executable, "-I", str(ROOT / 'macos/relay.py'),
                                 "chrome-extension://" + "a" * 32 + "/"],
                                env={**os.environ, "HOME": self.home},
                                stdin=subprocess.PIPE, stdout=subprocess.PIPE, bufsize=0)
        def stop():
            proc.stdin.close()
            try:
                proc.wait(timeout=2)
            except subprocess.TimeoutExpired:
                proc.kill()
                proc.wait()
            proc.stdout.close()
        self.addCleanup(stop)
        self.send(proc, dict(role=role, code=code))
        self.assertEqual(self.read(proc), {"link": "waiting"})
        return proc

    def send(self, proc, obj):
        data = json.dumps(obj).encode()
        proc.stdin.write(struct.pack("=I", len(data)) + data)
        proc.stdin.flush()

    def read(self, proc):
        self.assertTrue(select.select([proc.stdout], [], [], 8)[0], 'timeout')
        header = proc.stdout.read(4)
        self.assertEqual(len(header), 4)
        size, = struct.unpack("=I", header)
        data = b""
        while len(data) < size:
            part = proc.stdout.read(size - len(data))
            self.assertTrue(part)
            data += part
        return json.loads(data)

    def test_restart(self):
        for roles in [("main", "peer"), ("peer", "main")]:
            first, second = map(self.start, roles)
            for p in [first, second]:
                self.assertEqual(self.read(p), {"link":"online"})
            for a,b in ((first,second), (second,first)):
                obj = {"id":"fixture", "list":"借来的歌" * 2000}
                self.send(a, obj)
                self.assertEqual(self.read(b), obj)
            first.stdin.close()
            first.wait(timeout=4)
            second.wait(timeout=4)
        for file in Path(self.home).rglob("*"):
            if file.is_file():
                self.assertEqual(file.stat().st_size, 0)

    def test_wrong_key(self):
        primary = self.start("main")
        other = self.start("peer", "e"*32)
        self.assertFalse(select.select([primary.stdout, other.stdout], [], [], 3)[0])
        other.stdin.close()
        other.wait(timeout=3)
        peer = self.start("peer")
        self.assertEqual(self.read(peer), {"link":"online"})
        self.assertEqual(self.read(primary), {"link":"online"})

    def test_login_launch(self):
        for invalid in [["Profile 1"]*2,["Default","../../test"],["Default","Profile 2; echo"]]:
            self.assertRaises(ValueError,login_item,invalid)
        login = plistlib.loads(login_item(["Default","Profile 4"]))
        self.assertTrue(login["RunAtLoad"])
        self.assertNotIn("KeepAlive",login)
        self.assertEqual(login["ProgramArguments"][-2:],["Default","Profile 4"])

if __name__ == "__main__":
    unittest.main()
