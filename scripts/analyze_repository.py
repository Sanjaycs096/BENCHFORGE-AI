#!/usr/bin/env python3
"""
Deterministic, read-only Python AST analyzer for BENCHFORGE AI.
Never imports or executes target repository modules.
Outputs structured JSON to stdout.
"""

from __future__ import annotations

import ast
import hashlib
import json
import os
import re
import sys
from pathlib import Path
from typing import Any

ANALYZER_VERSION = "1.0.0-python-ast"

IGNORED_DIRS = {
    ".git",
    ".venv",
    "venv",
    "__pycache__",
    ".pytest_cache",
    ".mypy_cache",
    ".tox",
    "node_modules",
    "dist",
    "build",
}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest()


def safe_unparse(node: ast.AST | None) -> str:
    if node is None:
        return ""
    try:
        return ast.unparse(node)
    except Exception:
        return ""


def format_signature(node: ast.FunctionDef | ast.AsyncFunctionDef) -> str:
    args = node.args
    parts: list[str] = []

    positional = list(args.posonlyargs) + list(args.args)
    defaults = [None] * (len(positional) - len(args.defaults)) + list(args.defaults)

    for idx, (arg, default) in enumerate(zip(positional, defaults)):
        item = arg.arg
        if arg.annotation is not None:
            ann = safe_unparse(arg.annotation)
            if ann:
                item += f": {ann}"
        if default is not None:
            dval = safe_unparse(default)
            if dval:
                item += f" = {dval}"
        parts.append(item)
        if idx + 1 == len(args.posonlyargs) and len(args.posonlyargs) > 0:
            parts.append("/")

    if args.vararg is not None:
        v = f"*{args.vararg.arg}"
        if args.vararg.annotation is not None:
            ann = safe_unparse(args.vararg.annotation)
            if ann:
                v += f": {ann}"
        parts.append(v)
    elif args.kwonlyargs:
        parts.append("*")

    for kwarg, kwdefault in zip(args.kwonlyargs, args.kw_defaults):
        item = kwarg.arg
        if kwarg.annotation is not None:
            ann = safe_unparse(kwarg.annotation)
            if ann:
                item += f": {ann}"
        if kwdefault is not None:
            dval = safe_unparse(kwdefault)
            if dval:
                item += f" = {dval}"
        parts.append(item)

    if args.kwarg is not None:
        k = f"**{args.kwarg.arg}"
        if args.kwarg.annotation is not None:
            ann = safe_unparse(args.kwarg.annotation)
            if ann:
                k += f": {ann}"
        parts.append(k)

    prefix = "async def " if isinstance(node, ast.AsyncFunctionDef) else "def "
    ret = ""
    if node.returns is not None:
        r_ann = safe_unparse(node.returns)
        if r_ann:
            ret = f" -> {r_ann}"
    return f"{prefix}{node.name}({', '.join(parts)}){ret}"


def classify_file(rel_path: str) -> str:
    lower = rel_path.lower()
    name = os.path.basename(lower)
    if lower.startswith("tests/") or "/tests/" in lower or name.startswith("test_") or name.endswith("_test.py"):
        if lower.endswith(".py"):
            return "test"
    if lower.endswith(".py"):
        return "source"
    if lower.endswith((".md", ".rst", ".txt")) or lower.startswith("docs/"):
        return "docs"
    if name in {
        "pyproject.toml",
        "setup.cfg",
        "setup.py",
        "tox.ini",
        "manifest.in",
    } or (name.startswith("requirements") and lower.endswith(".txt")):
        return "config"
    return "other"


def extract_dependencies(root: Path, config_files: list[str]) -> list[str]:
    deps: list[str] = []
    seen: set[str] = set()

    def add_dep(val: str) -> None:
        clean = val.strip().strip('"').strip("'").strip(",")
        if clean and clean not in seen and not clean.startswith("#"):
            seen.add(clean)
            deps.append(clean)

    for rel in config_files:
        p = root / rel
        if not p.is_file():
            continue
        try:
            text = p.read_text(encoding="utf-8", errors="replace")
        except Exception:
            continue
        name = os.path.basename(rel).lower()
        if name == "pyproject.toml":
            m = re.search(r"dependencies\s*=\s*\[(.*?)\]", text, re.DOTALL)
            if m:
                for item in re.findall(r'["\']([^"\']+)["\']', m.group(1)):
                    add_dep(item)
        elif name.startswith("requirements") and name.endswith(".txt"):
            for line in text.splitlines():
                line = line.strip()
                if line and not line.startswith("#") and not line.startswith("-"):
                    add_dep(line)
        elif name == "setup.cfg":
            in_install_req = False
            for line in text.splitlines():
                if re.match(r"^\s*install_requires\s*=", line):
                    in_install_req = True
                    continue
                if in_install_req:
                    if line.startswith((" ", "\t")) and line.strip():
                        add_dep(line)
                    elif line.strip() and not line.startswith("#"):
                        in_install_req = False
    return deps


def analyze_python_file(
    rel_path: str,
    full_path: Path,
    category: str,
) -> tuple[list[dict[str, Any]], list[str], list[str], list[str], list[str]]:
    """
    Returns (symbols, imports, internal_deps, test_identifiers, parse_warnings).
    """
    symbols: list[dict[str, Any]] = []
    imports: list[str] = []
    internal_deps: list[str] = []
    test_identifiers: list[str] = []
    warnings: list[str] = []

    try:
        source = full_path.read_text(encoding="utf-8", errors="replace")
        tree = ast.parse(source, filename=rel_path)
    except SyntaxError as exc:
        warnings.append(f"SyntaxError parsing {rel_path}: {exc.msg} (line {exc.lineno})")
        return symbols, imports, internal_deps, test_identifiers, warnings
    except Exception as exc:
        warnings.append(f"Failed parsing {rel_path}: {exc}")
        return symbols, imports, internal_deps, test_identifiers, warnings

    module_dotted = rel_path[:-3].replace("/", ".")
    if module_dotted.startswith("src."):
        module_dotted = module_dotted[4:]

    seen_imports: set[str] = set()
    seen_internal: set[str] = set()

    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name not in seen_imports:
                    seen_imports.add(alias.name)
                    imports.append(alias.name)
                if alias.name == "click" or alias.name.startswith("click."):
                    if alias.name not in seen_internal:
                        seen_internal.add(alias.name)
                        internal_deps.append(alias.name)
        elif isinstance(node, ast.ImportFrom):
            mod = node.module or ""
            if node.level > 0:
                rel_mod = "." * node.level + mod
                if rel_mod not in seen_imports:
                    seen_imports.add(rel_mod)
                    imports.append(rel_mod)
                if rel_mod not in seen_internal:
                    seen_internal.add(rel_mod)
                    internal_deps.append(rel_mod)
            elif mod:
                if mod not in seen_imports:
                    seen_imports.add(mod)
                    imports.append(mod)
                if mod == "click" or mod.startswith("click."):
                    if mod not in seen_internal:
                        seen_internal.add(mod)
                        internal_deps.append(mod)

    for node in tree.body:
        if isinstance(node, ast.ClassDef):
            is_public = not node.name.startswith("_")
            bases = [safe_unparse(b) for b in node.bases if safe_unparse(b)]
            sig = f"class {node.name}({', '.join(bases)})" if bases else f"class {node.name}"
            doc = ast.get_docstring(node)
            symbols.append(
                {
                    "schemaVersion": "1.0.0",
                    "name": node.name,
                    "qualifiedName": f"{module_dotted}.{node.name}",
                    "kind": "class",
                    "modulePath": rel_path,
                    "lineStart": int(node.lineno),
                    "lineEnd": int(getattr(node, "end_lineno", node.lineno) or node.lineno),
                    "signature": sig,
                    "docstring": doc,
                    "isPublic": is_public,
                    "parentClass": None,
                }
            )
            for child in node.body:
                if isinstance(child, (ast.FunctionDef, ast.AsyncFunctionDef)):
                    m_public = is_public and not child.name.startswith("_")
                    m_doc = ast.get_docstring(child)
                    symbols.append(
                        {
                            "schemaVersion": "1.0.0",
                            "name": child.name,
                            "qualifiedName": f"{module_dotted}.{node.name}.{child.name}",
                            "kind": "method",
                            "modulePath": rel_path,
                            "lineStart": int(child.lineno),
                            "lineEnd": int(getattr(child, "end_lineno", child.lineno) or child.lineno),
                            "signature": format_signature(child),
                            "docstring": m_doc,
                            "isPublic": m_public,
                            "parentClass": node.name,
                        }
                    )
                    if category == "test" and node.name.startswith("Test") and child.name.startswith("test_"):
                        test_identifiers.append(f"{rel_path}::{node.name}::{child.name}")
        elif isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            is_public = not node.name.startswith("_")
            doc = ast.get_docstring(node)
            symbols.append(
                {
                    "schemaVersion": "1.0.0",
                    "name": node.name,
                    "qualifiedName": f"{module_dotted}.{node.name}",
                    "kind": "function",
                    "modulePath": rel_path,
                    "lineStart": int(node.lineno),
                    "lineEnd": int(getattr(node, "end_lineno", node.lineno) or node.lineno),
                    "signature": format_signature(node),
                    "docstring": doc,
                    "isPublic": is_public,
                    "parentClass": None,
                }
            )
            if category == "test" and node.name.startswith("test_"):
                test_identifiers.append(f"{rel_path}::{node.name}")

    return symbols, imports, internal_deps, test_identifiers, warnings


def analyze_directory(target_dir: Path) -> dict[str, Any]:
    if not target_dir.is_dir():
        raise FileNotFoundError(f"Target directory does not exist: {target_dir}")

    all_rel_files: list[str] = []
    for root, dirs, files in os.walk(target_dir):
        dirs[:] = sorted([d for d in dirs if d not in IGNORED_DIRS])
        for fname in sorted(files):
            full = Path(root) / fname
            if full.is_symlink():
                continue
            rel = full.relative_to(target_dir).as_posix()
            all_rel_files.append(rel)

    source_files: list[str] = []
    test_files: list[str] = []
    doc_files: list[str] = []
    config_files: list[str] = []
    modules: list[dict[str, Any]] = []
    symbols: list[dict[str, Any]] = []
    discovered_tests: list[str] = []
    file_hashes: dict[str, str] = {}
    limitations: list[str] = []

    for rel in all_rel_files:
        full = target_dir / rel
        cat = classify_file(rel)
        try:
            size_bytes = full.stat().st_size
            file_hash = sha256_file(full)
        except Exception:
            continue

        if cat == "source":
            source_files.append(rel)
            file_hashes[rel] = file_hash
            syms, imps, int_deps, _, warns = analyze_python_file(rel, full, cat)
            symbols.extend(syms)
            limitations.extend(warns)
            modules.append(
                {
                    "path": rel,
                    "category": "source",
                    "sha256": file_hash,
                    "sizeBytes": size_bytes,
                    "imports": imps,
                    "internalDependencies": int_deps,
                    "symbolCount": len(syms),
                    "testIdentifiers": [],
                }
            )
        elif cat == "test":
            test_files.append(rel)
            file_hashes[rel] = file_hash
            syms, imps, int_deps, test_ids, warns = analyze_python_file(rel, full, cat)
            symbols.extend(syms)
            discovered_tests.extend(test_ids)
            limitations.extend(warns)
            modules.append(
                {
                    "path": rel,
                    "category": "test",
                    "sha256": file_hash,
                    "sizeBytes": size_bytes,
                    "imports": imps,
                    "internalDependencies": int_deps,
                    "symbolCount": len(syms),
                    "testIdentifiers": test_ids,
                }
            )
        elif cat == "docs":
            doc_files.append(rel)
            file_hashes[rel] = file_hash
        elif cat == "config":
            config_files.append(rel)
            file_hashes[rel] = file_hash

    dependencies = extract_dependencies(target_dir, config_files)

    return {
        "analyzerVersion": ANALYZER_VERSION,
        "analysisMode": "PYTHON_AST",
        "totalFiles": len(all_rel_files),
        "sourceFiles": source_files,
        "testFiles": test_files,
        "documentationFiles": doc_files,
        "buildConfigFiles": config_files,
        "dependencies": dependencies,
        "modules": modules,
        "symbols": symbols,
        "discoveredTestIdentifiers": discovered_tests,
        "fileHashes": file_hashes,
        "limitations": limitations,
    }


def main() -> int:
    if len(sys.argv) != 2:
        print("Usage: analyze_repository.py <directory>", file=sys.stderr)
        return 2
    target = Path(sys.argv[1]).resolve()
    result = analyze_directory(target)
    json.dump(result, sys.stdout)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
