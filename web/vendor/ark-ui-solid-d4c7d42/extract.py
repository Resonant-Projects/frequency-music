import json
import posixpath
import re
import subprocess
import sys
from pathlib import Path

REVISION = "d4c7d4235709a7bd1f585684f2c340185700b617"
ENTRY = "src/components/navigation-menu/index.tsx"
IMPORT = re.compile(r"""(?:\b(?:from|import)\s+|\bimport\(\s*)['"]([^'"]+)['"]""")


def main():
    upstream = Path(sys.argv[1])
    output = Path(sys.argv[2])

    def upstream_file(path):
        return subprocess.check_output(
            ["git", "-C", str(upstream), "show", f"{REVISION}:{path}"]
        )

    manifest = json.loads(upstream_file("packages/solid/package.json"))
    pending = [ENTRY]
    sources = {}
    packages = set()
    while pending:
        path = pending.pop()
        if path in sources:
            continue
        source = upstream_file(f"packages/solid/{path}")
        sources[path] = source
        for specifier in IMPORT.findall(source.decode()):
            if specifier.startswith("."):
                pending.append(posixpath.normpath(posixpath.join(posixpath.dirname(path), specifier)))
            else:
                parts = specifier.split("/")
                packages.add("/".join(parts[:2]) if specifier.startswith("@") else parts[0])

    metadata = {
        key: manifest[key]
        for key in ("name", "version", "type", "description", "license", "repository", "homepage", "sideEffects")
    }
    metadata["private"] = True
    metadata["exports"] = {
        "./navigation-menu": {condition: f"./{ENTRY}" for condition in ("types", "solid", "default")}
    }
    metadata["dependencies"] = {
        package: manifest["dependencies"][package]
        for package in sorted(packages - manifest["peerDependencies"].keys())
    }
    metadata["peerDependencies"] = manifest["peerDependencies"]

    output.mkdir()
    for path, source in sorted(sources.items()):
        destination = output / path
        destination.parent.mkdir(parents=True, exist_ok=True)
        destination.write_bytes(source)
    (output / "LICENSE").write_bytes(upstream_file("LICENSE"))
    (output / "package.json").write_text(json.dumps(metadata, indent=2) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
