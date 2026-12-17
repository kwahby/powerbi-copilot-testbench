"""Check tracked files for environment literals, common credential patterns and broken local Markdown links.

This is a repository hygiene guard, not a comprehensive secret or security audit.
It prints filenames/line numbers only, never the matched content.
"""

import ast
import json
import os
import re
import subprocess
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parents[1]
EXCLUDED_PARTS = {".venv", "venv", "__pycache__", "node_modules", "dist", "coverage", "verification-output"}
# Optional and never committed: comma-separated strings that must not appear in tracked files, for example
# your tenant ID, workspace IDs, e-mail address or customer name. Matches are reported as "private term #n".
PRIVATE_TERMS = [term.strip().lower() for term in os.environ.get("TESTBENCH_PRIVATE_TERMS", "").split(",")
                 if term.strip()]
PATTERNS = {
    "private key": re.compile(r"-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----"),
    "GitHub token": re.compile(r"\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{40,})\b"),
    "bearer token": re.compile(r"Bearer\s+eyJ[A-Za-z0-9_.-]{40,}"),
    "assigned portal URL": re.compile(r"https://app\.(?:fabric\.microsoft|powerbi)\.com/groups/[0-9a-f-]{36}", re.I),
    "deployed hosting URL": re.compile(r"https://[A-Za-z0-9.-]+\.fabricapps\.net"),
    "unapproved package feed": re.compile(r"https://[^\s\"'<>)]*(?:pkgs\.visualstudio\.com|pkgs\.dev\.azure\.com)[^\s\"'<>)]*"),
}


def main():
    tracked = subprocess.run(["git", "ls-files", "-z"], cwd=ROOT, check=True, capture_output=True).stdout
    files = [ROOT / path.decode("utf-8") for path in tracked.split(b"\0") if path]
    if not files:
        raise SystemExit("No tracked files. Initialize git and stage the source before running this check.")
    failures = []
    for path in files:
        relative = path.relative_to(ROOT)
        if (EXCLUDED_PARTS.intersection(relative.parts)
                or path.name.startswith(".env") and path.name != ".env.example"
                or path.name in {".deployments.json", "local.settings.json"}
                or path.suffix in {".parquet", ".pyc"}):
            failures.append(f"{relative}: generated or local configuration must not be tracked")
        try:
            text = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        lowered = text.lower()
        for number, term in enumerate(PRIVATE_TERMS, 1):
            position = lowered.find(term)
            if position >= 0:
                failures.append(f"{relative}:{text.count(chr(10), 0, position) + 1}: private term #{number}")
        for label, pattern in PATTERNS.items():
            for match in pattern.finditer(text):
                line = text.count("\n", 0, match.start()) + 1
                failures.append(f"{relative}:{line}: {label}")
        if path.suffix == ".md":
            for link in re.findall(r"\[[^\]]*\]\(([^)]+)\)", text):
                target = urlsplit(link.strip("<>")).path
                if not target or urlsplit(link).scheme:
                    continue
                if not (path.parent / unquote(target)).is_file():
                    failures.append(f"{relative}: broken local Markdown link: {target}")
        if path.name == ".npmrc":
            failures.append(f"{relative}: custom npm registry/auth configuration must not be tracked")
        if path.name == "package-lock.json":
            for package in json.loads(text).get("packages", {}).values():
                resolved = package.get("resolved", "")
                if resolved.startswith("http") and urlsplit(resolved).hostname != "registry.npmjs.org":
                    failures.append(f"{relative}: dependency not resolved from the public npm registry")

    for notebook in (ROOT / "notebooks").glob("*/notebook-content.py"):
        assignments = {}
        for node in ast.parse(notebook.read_text(encoding="utf-8")).body:
            if isinstance(node, ast.Assign) and len(node.targets) == 1 and isinstance(node.targets[0], ast.Name):
                if node.targets[0].id in {"APP_SQL_SERVER", "APP_SQL_DATABASE", "CATALOG_WORKSPACE_IDS"}:
                    assignments[node.targets[0].id] = ast.literal_eval(node.value)
        if assignments.get("APP_SQL_SERVER") != "" or assignments.get("APP_SQL_DATABASE") != "":
            failures.append(f"{notebook.relative_to(ROOT)}: SQL deployment settings must be empty")
        if "CATALOG_WORKSPACE_IDS" in assignments and assignments["CATALOG_WORKSPACE_IDS"] != []:
            failures.append(f"{notebook.relative_to(ROOT)}: default catalog must remain All Workspaces")
    if failures:
        raise SystemExit("\n".join(failures))
    print(f"Repository hygiene and local documentation links checked ({len(files)} tracked files).")


if __name__ == "__main__":
    main()
