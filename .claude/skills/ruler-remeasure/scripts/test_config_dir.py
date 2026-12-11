#!/usr/bin/env python3
"""Check that log.py and timeline.py read under CLAUDE_CONFIG_DIR, not only HOME/.claude.

usage: python3 -I test_config_dir.py
"""
import json
import os
import subprocess
import sys
import tempfile
import unittest

HERE = os.path.dirname(os.path.abspath(__file__))


class ConfigDir(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        root = os.path.realpath(self.tmp.name)
        self.home = os.path.join(root, "home")
        self.cfg = os.path.join(root, "cfg")
        self.proj = os.path.join(root, "proj")
        for d in (self.home, self.cfg, self.proj):
            os.makedirs(d)

    def run_script(self, name, env_extra, cwd=None):
        env = {"PATH": os.environ.get("PATH", ""), "HOME": self.home}
        env.update(env_extra)
        return subprocess.run([sys.executable, "-I", os.path.join(HERE, name)], env=env,
                              cwd=cwd or self.home, capture_output=True, text=True)

    def test_log_under_config_dir(self):
        d = os.path.join(self.cfg, "plugins", "data", "ruler-inline", "sessions")
        os.makedirs(d)
        with open(os.path.join(d, "s1.jsonl"), "w") as f:
            f.write(json.dumps({"t": 1.5, "event": "loaded", "load_reason": "compact",
                                "file_path": "/x/CLAUDE.md"}) + "\n")
        r = self.run_script("log.py", {"CLAUDE_CONFIG_DIR": self.cfg})
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("CLAUDE.md", r.stdout)

    def test_log_falls_back_to_home(self):
        d = os.path.join(self.home, ".claude", "plugins", "data", "ruler-inline", "sessions")
        os.makedirs(d)
        with open(os.path.join(d, "s1.jsonl"), "w") as f:
            f.write(json.dumps({"t": 1.5, "event": "loaded", "file_path": "/x/CLAUDE.md"}) + "\n")
        r = self.run_script("log.py", {})
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("CLAUDE.md", r.stdout)

    def test_timeline_under_config_dir(self):
        slug = self.proj.replace("/", "-").replace(".", "-").replace("_", "-")
        d = os.path.join(self.cfg, "projects", slug)
        os.makedirs(d)
        with open(os.path.join(d, "s.jsonl"), "w") as f:
            f.write(json.dumps({"type": "user", "timestamp": "2026-01-01T00:00:00.000Z",
                                "message": {"content": "hello"}}) + "\n")
        r = self.run_script("timeline.py", {"CLAUDE_CONFIG_DIR": self.cfg}, cwd=self.proj)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("hello", r.stdout)


if __name__ == "__main__":
    unittest.main()
