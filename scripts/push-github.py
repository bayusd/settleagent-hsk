#!/usr/bin/env python3
"""Push the SettleAgent repo to GitHub via the Git Data API (gh.py helper).

Usage: python3 scripts/push-github.py "commit message"
No token is handled here — gh.py inserts the credential as a surrogate.
"""
import base64
import json
import os
import subprocess
import sys

GH = ["python3", os.path.expanduser("~/workspace/custom-connectors/custom.github/bin/gh.py")]
REPO = "bayusd/settleagent-hsk"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

EXCLUDE_DIRS = {"node_modules", "data", "data-anvil", "out", "cache", ".git", ".keys"}
EXCLUDE_PATHS = {"contracts/lib", "contracts/broadcast"}
EXCLUDE_FILES = {".DS_Store"}


def gh(method, path, data=None):
    cmd = GH + [method, path]
    if data is not None:
        cmd += ["--data", json.dumps(data)]
    r = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    lines = r.stdout.splitlines()
    if not lines or not lines[0].startswith("HTTP 2"):
        print(f"FAILED {method} {path}\n{r.stdout}\n{r.stderr}")
        sys.exit(1)
    return json.loads("\n".join(lines[1:]))


def collect():
    files = []
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in EXCLUDE_DIRS]
        for f in filenames:
            if f in EXCLUDE_FILES:
                continue
            full = os.path.join(dirpath, f)
            rel = os.path.relpath(full, ROOT)
            if any(rel == p or rel.startswith(p + os.sep) for p in EXCLUDE_PATHS):
                continue
            files.append((rel, full))
    return sorted(files)


def main():
    msg = sys.argv[1] if len(sys.argv) > 1 else "SettleAgent: initial commit"
    files = collect()
    print(f"{len(files)} files to push")
    tree = []
    for rel, full in files:
        with open(full, "rb") as fh:
            content = base64.b64encode(fh.read()).decode()
        blob = gh("POST", f"/repos/{REPO}/git/blobs", {"content": content, "encoding": "base64"})
        tree.append({"path": rel, "mode": "100644", "type": "blob", "sha": blob["sha"]})
        print(f"  blob {rel}")
    tree_resp = gh("POST", f"/repos/{REPO}/git/trees", {"tree": tree})
    head = gh("GET", f"/repos/{REPO}/git/refs/heads/main")
    parent = head["object"]["sha"]
    commit = gh("POST", f"/repos/{REPO}/git/commits", {"message": msg, "tree": tree_resp["sha"], "parents": [parent]})
    ref = gh("PATCH", f"/repos/{REPO}/git/refs/heads/main", {"sha": commit["sha"]})
    print(f"commit {commit['sha']}")
    print(f"ref {ref['ref']} -> {ref['object']['sha']}")
    print(f"https://github.com/{REPO}")


if __name__ == "__main__":
    main()
