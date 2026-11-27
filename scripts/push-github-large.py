#!/usr/bin/env python3
"""Push SettleAgent repo to GitHub via the Git Data API — large-file safe.

Same flow as scripts/push-github.py, but request bodies are sent via urllib
directly instead of through gh.py's --data argv (argv caps ~2 MB, so the
1.7 MB demo mp4 blob broke push-github.py with 'Argument list too long').
Credential handling mirrors gh.py: dynamic_credentials inserts a surrogate and
Muse swaps in the real token only for api.github.com. No token is handled here.

Usage: python3 scripts/push-github-large.py "commit message"
"""
import base64
import json
import os
import sys
import urllib.error
import urllib.request

sys.path.insert(0, "/opt/muse/skills/custom-connector-setup/bin")
from dynamic_credentials import add_surrogate_to_request, read_json_response

REPO = "bayusd/settleagent-hsk"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

EXCLUDE_DIRS = {"node_modules", "data", "data-anvil", "out", "cache", ".git", ".keys"}
EXCLUDE_PATHS = {"contracts/lib", "contracts/broadcast"}
EXCLUDE_FILES = {".DS_Store"}


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        raise RuntimeError("redirect refused, verify the endpoint")


def gh(method, path, data=None):
    url = "https://api.github.com" + path
    body = json.dumps(data).encode() if data is not None else None
    req = urllib.request.Request(url, data=body, method=method)
    req.add_header("Accept", "application/vnd.github+json")
    req.add_header("X-GitHub-Api-Version", "2022-11-28")
    req.add_header("User-Agent", "muse-agent")
    if body is not None:
        req.add_header("Content-Type", "application/json")
    add_surrogate_to_request(req, "custom.github", allowed_hosts=["api.github.com"])
    opener = urllib.request.build_opener(NoRedirect())
    try:
        with opener.open(req, timeout=120) as resp:
            return read_json_response(resp)
    except urllib.error.HTTPError as err:
        try:
            detail = read_json_response(err)
        except Exception:
            detail = {"error": "unreadable error body"}
        print(f"FAILED {method} {path} HTTP {err.code}\n{json.dumps(detail, indent=1)}")
        sys.exit(1)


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
    msg = sys.argv[1] if len(sys.argv) > 1 else "SettleAgent: live testnet deploy"
    files = collect()
    print(f"{len(files)} files to push")
    tree = []
    for rel, full in files:
        with open(full, "rb") as fh:
            content = base64.b64encode(fh.read()).decode()
        blob = gh("POST", f"/repos/{REPO}/git/blobs",
                  {"content": content, "encoding": "base64"})
        tree.append({"path": rel, "mode": "100644", "type": "blob", "sha": blob["sha"]})
        print(f"  blob {rel} {blob['sha'][:12]}")
    tree_resp = gh("POST", f"/repos/{REPO}/git/trees", {"tree": tree})
    head = gh("GET", f"/repos/{REPO}/git/refs/heads/main")
    parent = head["object"]["sha"]
    commit = gh("POST", f"/repos/{REPO}/git/commits",
                {"message": msg, "tree": tree_resp["sha"], "parents": [parent]})
    ref = gh("PATCH", f"/repos/{REPO}/git/refs/heads/main", {"sha": commit["sha"]})
    print(f"commit {commit['sha']}")
    print(f"ref {ref['ref']} -> {ref['object']['sha']}")
    print(f"https://github.com/{REPO}")


if __name__ == "__main__":
    main()
