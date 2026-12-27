import hashlib
import json
import os
import subprocess
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile


def main():
    archives = list(Path("artifacts/chrome").glob("*.zip"))
    if len(archives) != 1:
        raise SystemExit(f"Expected one Chrome ZIP, found {len(archives)}.")
    archive_path = archives[0]
    digest = hashlib.sha256(archive_path.read_bytes()).hexdigest()
    version = json.loads(Path("package.json").read_text(encoding="utf-8"))["version"]
    if os.environ.get("GITHUB_REF_TYPE") == "tag":
        tag = os.environ["GITHUB_REF_NAME"]
        if tag != f"v{version}":
            raise SystemExit(f"Release tag {tag} does not match package version {version}.")

    with TemporaryDirectory(prefix="rist-chrome-zip-") as extension_dir:
        with ZipFile(archive_path) as archive:
            try:
                manifest = json.loads(archive.read("manifest.json"))
            except KeyError:
                raise SystemExit("The Chrome ZIP is missing manifest.json at its root.") from None
            if manifest.get("version") != version:
                raise SystemExit(
                    f"Expected Chrome manifest version {version}, found {manifest.get('version')}."
                )
            if manifest.get("manifest_version") != 3:
                raise SystemExit("Expected a Manifest V3 Chrome extension.")
            archive.extractall(extension_dir)

        subprocess.run(
            [
                "npm", "exec", "--offline", "--", "playwright", "test",
                "release-engines.spec.js",
                "context-grouping.spec.js",
                "--output=test-results/chrome-zip",
                "--reporter=list",
            ],
            env={**os.environ, "RIST_CHROME_EXTENSION_PATH": extension_dir},
            check=True,
        )

    if hashlib.sha256(archive_path.read_bytes()).hexdigest() != digest:
        raise SystemExit("The Chrome ZIP changed during verification.")
    print(f"Verified {archive_path} (version {version}, SHA-256 {digest})")
    if output := os.environ.get("GITHUB_OUTPUT"):
        with open(output, "a", encoding="utf-8") as file:
            file.write(f"path={archive_path}\n")
    if summary := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(summary, "a", encoding="utf-8") as file:
            file.write(
                f"### Verified Chrome ZIP\n\n"
                f"- File `{archive_path.name}`\n"
                f"- Version `{version}`\n"
                f"- SHA-256 `{digest}`\n"
            )


if __name__ == "__main__":
    main()
