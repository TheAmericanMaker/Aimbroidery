#!/usr/bin/env python3
"""Generate the distributable third-party notice file from locked dependencies."""

from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile

ROOT = Path(__file__).resolve().parents[1]
TAURI_DIR = ROOT / "src-tauri"
OUTPUT = TAURI_DIR / "THIRD-PARTY-NOTICES.txt"
LICENSE_NAME = re.compile(r"^(licen[cs]e|copying|notice)(\..*)?$", re.IGNORECASE)


def run(command: list[str], *, cwd: Path) -> str:
    return subprocess.run(
        command,
        cwd=cwd,
        check=True,
        text=True,
        encoding="utf-8",
        stdout=subprocess.PIPE,
    ).stdout


def pnpm_command(*args: str) -> list[str]:
    if os.name == "nt":
        return ["cmd.exe", "/d", "/s", "/c", "pnpm", *args]
    return ["corepack", "pnpm", *args]


def javascript_notices() -> str:
    inventory = json.loads(
        run(
            pnpm_command("licenses", "list", "--prod", "--json"),
            cwd=ROOT,
        )
    )
    packages: list[dict[str, object]] = []
    license_texts: dict[str, dict[str, object]] = {}

    for entries in inventory.values():
        for entry in entries:
            expression = str(entry.get("license") or "").strip()
            if not expression or expression.upper() == "UNLICENSED":
                raise RuntimeError(f"missing license metadata for {entry['name']}")

            license_file: Path | None = None
            for package_path in entry.get("paths", []):
                root = Path(package_path)
                if not root.is_dir():
                    continue
                candidates = sorted(
                    path for path in root.iterdir() if path.is_file() and LICENSE_NAME.match(path.name)
                )
                if candidates:
                    license_file = candidates[0]
                    break

            package = {
                "name": entry["name"],
                "versions": ", ".join(entry.get("versions", [])),
                "license": expression,
                "author": str(entry.get("author") or "").strip(),
                "homepage": str(entry.get("homepage") or "").strip(),
                "license_file": license_file is not None,
            }
            packages.append(package)

            if license_file is not None:
                text = license_file.read_text(encoding="utf-8", errors="replace").strip()
                digest = hashlib.sha256(text.encode()).hexdigest()
                group = license_texts.setdefault(digest, {"text": text, "packages": []})
                group["packages"].append(f"{package['name']} {package['versions']}")

    packages.sort(key=lambda package: (str(package["name"]).lower(), str(package["versions"])))

    lines = [
        "Aimbroidery JavaScript Third-Party Notices",
        "Generated from pnpm-lock.yaml using pnpm's production license inventory.",
        "",
        "COMPONENTS",
        "==========",
    ]
    for package in packages:
        lines.append(f"{package['name']} {package['versions']} — {package['license']}")
        if package["author"]:
            lines.append(f"Author: {package['author']}")
        if package["homepage"]:
            lines.append(f"Source: {package['homepage']}")
        if not package["license_file"]:
            lines.append("License file: not shipped by package; SPDX metadata shown above")
        lines.append("")

    lines.extend(["LICENSE TEXTS", "=============", ""])
    groups = sorted(
        license_texts.values(),
        key=lambda group: str(group["packages"][0]).lower(),
    )
    for group in groups:
        lines.extend(
            [
                "------------------------------------------------------------------------------",
                "Applies to: " + ", ".join(sorted(group["packages"])),
                "------------------------------------------------------------------------------",
                str(group["text"]),
                "",
            ]
        )

    return "\n".join(lines).rstrip() + "\n"


def rust_notices() -> str:
    with tempfile.TemporaryDirectory() as temp_dir:
        output = Path(temp_dir) / "rust-notices.txt"
        subprocess.run(
            [
                "cargo",
                "about",
                "generate",
                "--locked",
                "--fail",
                "about.hbs",
                "--output-file",
                str(output),
            ],
            cwd=TAURI_DIR,
            check=True,
        )
        return output.read_text(encoding="utf-8")


def generate() -> str:
    combined = (
        "Aimbroidery Third-Party Notices\n"
        "================================\n\n"
        "This file accompanies compiled Aimbroidery distributions. Components remain\n"
        "subject to their respective licenses.\n\n"
        + javascript_notices()
        + "\n"
        + rust_notices()
    )
    return "\n".join(line.rstrip() for line in combined.splitlines()) + "\n"


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="fail if the generated file is stale")
    args = parser.parse_args()
    generated = generate()

    if args.check:
        if not OUTPUT.exists() or OUTPUT.read_text(encoding="utf-8") != generated:
            raise SystemExit("src-tauri/THIRD-PARTY-NOTICES.txt is stale; run pnpm notices:generate")
        print("third_party_notices_current=true")
        return

    OUTPUT.write_text(generated, encoding="utf-8")
    print(f"wrote {OUTPUT.relative_to(ROOT)} ({len(generated)} bytes)")


if __name__ == "__main__":
    main()
