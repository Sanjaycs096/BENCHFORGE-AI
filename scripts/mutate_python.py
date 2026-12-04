#!/usr/bin/env python3
"""
Safe pure-AST Python mutant constructor for BENCHFORGE AI Phase 3 Mutation Laboratory.
Reads JSON on stdin, applies syntax-verified AST mutations strictly on lines touched by
reference.patch, and prints structured mutant definitions with unified diffs to stdout.
Never executes target repository code or generated tests.
"""

import ast
import copy
import difflib
import hashlib
import json
import sys
from typing import Any, Dict, List, Set, Tuple


def compute_changed_line_numbers(baseline: str, patched: str) -> Set[int]:
    diff_lines = difflib.ndiff(baseline.splitlines(), patched.splitlines())
    patched_line = 0
    changed: Set[int] = set()
    for line in diff_lines:
        tag = line[:2]
        if tag == "  ":
            patched_line += 1
        elif tag == "+ ":
            patched_line += 1
            changed.add(patched_line)
        elif tag == "- ":
            # Anchor nearby context line if line was deleted
            changed.add(max(1, patched_line + 1))
    return changed


class AstMutantCandidateCollector(ast.NodeVisitor):
    def __init__(self, source_lines: List[str], touched_lines: Set[int]):
        self.source_lines = source_lines
        self.touched_lines = touched_lines
        self.candidates: List[Dict[str, Any]] = []
        self.seen_keys: Set[Tuple[str, int, int, str]] = set()

    def _is_touched(self, node: ast.AST) -> bool:
        lineno = getattr(node, "lineno", None)
        end_lineno = getattr(node, "end_lineno", lineno)
        if lineno is None:
            return False
        if not self.touched_lines:
            return True
        return any(l in self.touched_lines for l in range(lineno, (end_lineno or lineno) + 1))

    def _add_candidate(
        self,
        operator: str,
        node_index_path: List[Any],
        lineno: int,
        end_lineno: int,
        transform_id: str,
        description: str,
    ) -> None:
        key = (operator, lineno, end_lineno, transform_id)
        if key in self.seen_keys:
            return
        self.seen_keys.add(key)
        self.candidates.append(
            {
                "operator": operator,
                "lineno": lineno,
                "end_lineno": end_lineno,
                "transform_id": transform_id,
                "description": description,
            }
        )

    def visit_If(self, node: ast.If) -> Any:
        if self._is_touched(node):
            self._add_candidate(
                "BOOLEAN_INVERSION",
                [],
                node.lineno,
                node.test.end_lineno or node.lineno,
                f"if_invert:{node.lineno}:{node.col_offset}",
                "Invert if branch condition",
            )
            # Check if guard raises exception -> REMOVED_VALIDATION_GUARD
            for stmt in node.body:
                if isinstance(stmt, ast.Raise):
                    self._add_candidate(
                        "REMOVED_VALIDATION_GUARD",
                        [],
                        node.lineno,
                        node.end_lineno or node.lineno,
                        f"remove_guard:{node.lineno}:{node.col_offset}",
                        "Disable validation raise guard",
                    )
                    break
        self.generic_visit(node)

    def visit_Compare(self, node: ast.Compare) -> Any:
        if self._is_touched(node) and len(node.ops) >= 1:
            op = node.ops[0]
            if isinstance(op, (ast.Lt, ast.LtE, ast.Gt, ast.GtE, ast.Eq, ast.NotEq, ast.Is, ast.IsNot, ast.In, ast.NotIn)):
                self._add_candidate(
                    "BOUNDARY_MUTATION",
                    [],
                    node.lineno,
                    node.end_lineno or node.lineno,
                    f"cmp:{node.lineno}:{node.col_offset}",
                    "Perturb comparison/boundary operator",
                )
        self.generic_visit(node)

    def visit_BoolOp(self, node: ast.BoolOp) -> Any:
        if self._is_touched(node) and isinstance(node.op, (ast.And, ast.Or)):
            self._add_candidate(
                "LOGICAL_OPERATOR_SWAP",
                [],
                node.lineno,
                node.end_lineno or node.lineno,
                f"boolop:{node.lineno}:{node.col_offset}",
                "Swap logical and/or operator",
            )
        self.generic_visit(node)

    def visit_Return(self, node: ast.Return) -> Any:
        if self._is_touched(node) and node.value is not None:
            self._add_candidate(
                "RETURN_VALUE_MUTATION",
                [],
                node.lineno,
                node.end_lineno or node.lineno,
                f"ret:{node.lineno}:{node.col_offset}",
                "Mutate return value",
            )
        self.generic_visit(node)

    def visit_Raise(self, node: ast.Raise) -> Any:
        if self._is_touched(node):
            self._add_candidate(
                "OMITTED_ERROR_HANDLING",
                [],
                node.lineno,
                node.end_lineno or node.lineno,
                f"raise:{node.lineno}:{node.col_offset}",
                "Omit explicit raise error handling",
            )
        self.generic_visit(node)

    def visit_Call(self, node: ast.Call) -> Any:
        if self._is_touched(node) and isinstance(node.func, ast.Attribute):
            if node.func.attr == "get" and len(node.args) >= 2:
                self._add_candidate(
                    "DEFAULT_VALUE_PERTURBATION",
                    [],
                    node.lineno,
                    node.end_lineno or node.lineno,
                    f"dict_get:{node.lineno}:{node.col_offset}",
                    "Perturb dict.get default fallback value",
                )
            elif node.func.attr == "sorted" or node.func.attr == "sort":
                self._add_candidate(
                    "ORDERING_MUTATION",
                    [],
                    node.lineno,
                    node.end_lineno or node.lineno,
                    f"sort:{node.lineno}:{node.col_offset}",
                    "Perturb sorting order",
                )
        elif self._is_touched(node) and isinstance(node.func, ast.Name) and node.func.id == "sorted":
            self._add_candidate(
                "ORDERING_MUTATION",
                [],
                node.lineno,
                node.end_lineno or node.lineno,
                f"sorted:{node.lineno}:{node.col_offset}",
                "Reverse sorted() result order",
            )
        self.generic_visit(node)

    def visit_Assign(self, node: ast.Assign) -> Any:
        if self._is_touched(node) and isinstance(node.value, ast.Constant):
            if isinstance(node.value.value, (bool, int, float, str)):
                self._add_candidate(
                    "DEFAULT_VALUE_PERTURBATION",
                    [],
                    node.lineno,
                    node.end_lineno or node.lineno,
                    f"assign_const:{node.lineno}:{node.col_offset}",
                    "Perturb assigned default literal",
                )
        if self._is_touched(node):
            for tgt in node.targets:
                if isinstance(tgt, (ast.Attribute, ast.Subscript)):
                    self._add_candidate(
                        "MISSING_STATE_UPDATE",
                        [],
                        node.lineno,
                        node.end_lineno or node.lineno,
                        f"state_assign:{node.lineno}:{node.col_offset}",
                        "Drop feature state mutation assignment",
                    )
                    break
        self.generic_visit(node)

    def visit_FunctionDef(self, node: ast.FunctionDef) -> Any:
        if self._is_touched(node) and node.args.defaults:
            self._add_candidate(
                "DEFAULT_VALUE_PERTURBATION",
                [],
                node.lineno,
                node.lineno,
                f"fn_default:{node.lineno}:{node.col_offset}",
                "Perturb function default parameter value",
            )
        self.generic_visit(node)


class SingleTransformApplier(ast.NodeTransformer):
    def __init__(self, target_transform_id: str):
        self.target_transform_id = target_transform_id
        self.applied = False

    def visit_If(self, node: ast.If) -> Any:
        self.generic_visit(node)
        if not self.applied and f"if_invert:{node.lineno}:{node.col_offset}" == self.target_transform_id:
            self.applied = True
            node.test = ast.UnaryOp(op=ast.Not(), operand=node.test)
            return node
        if not self.applied and f"remove_guard:{node.lineno}:{node.col_offset}" == self.target_transform_id:
            self.applied = True
            return ast.Pass()
        return node

    def visit_Compare(self, node: ast.Compare) -> Any:
        self.generic_visit(node)
        if not self.applied and f"cmp:{node.lineno}:{node.col_offset}" == self.target_transform_id and node.ops:
            op = node.ops[0]
            swap_map = {
                ast.Lt: ast.LtE(),
                ast.LtE: ast.Lt(),
                ast.Gt: ast.GtE(),
                ast.GtE: ast.Gt(),
                ast.Eq: ast.NotEq(),
                ast.NotEq: ast.Eq(),
                ast.Is: ast.IsNot(),
                ast.IsNot: ast.Is(),
                ast.In: ast.NotIn(),
                ast.NotIn: ast.In(),
            }
            for cls, repl in swap_map.items():
                if isinstance(op, cls):
                    node.ops[0] = repl
                    self.applied = True
                    break
        return node

    def visit_BoolOp(self, node: ast.BoolOp) -> Any:
        self.generic_visit(node)
        if not self.applied and f"boolop:{node.lineno}:{node.col_offset}" == self.target_transform_id:
            node.op = ast.Or() if isinstance(node.op, ast.And) else ast.And()
            self.applied = True
        return node

    def visit_Return(self, node: ast.Return) -> Any:
        if not self.applied and f"ret:{node.lineno}:{node.col_offset}" == self.target_transform_id:
            self.applied = True
            if isinstance(node.value, ast.Constant) and isinstance(node.value.value, bool):
                node.value = ast.Constant(value=not node.value.value)
            elif isinstance(node.value, ast.Constant) and node.value.value is None:
                node.value = ast.Constant(value=False)
            else:
                node.value = ast.Constant(value=None)
        return node

    def visit_Raise(self, node: ast.Raise) -> Any:
        if not self.applied and f"raise:{node.lineno}:{node.col_offset}" == self.target_transform_id:
            self.applied = True
            return ast.Pass()
        return node

    def visit_Call(self, node: ast.Call) -> Any:
        self.generic_visit(node)
        if not self.applied and f"dict_get:{node.lineno}:{node.col_offset}" == self.target_transform_id:
            if len(node.args) >= 2:
                arg1 = node.args[1]
                if isinstance(arg1, ast.Constant) and isinstance(arg1.value, bool):
                    node.args[1] = ast.Constant(value=not arg1.value)
                elif isinstance(arg1, ast.Constant) and isinstance(arg1.value, int):
                    node.args[1] = ast.Constant(value=arg1.value + 1)
                else:
                    node.args[1] = ast.Constant(value="__mutated_default__")
                self.applied = True
        elif not self.applied and (
            f"sort:{node.lineno}:{node.col_offset}" == self.target_transform_id
            or f"sorted:{node.lineno}:{node.col_offset}" == self.target_transform_id
        ):
            toggled = False
            for kw in node.keywords:
                if kw.arg == "reverse" and isinstance(kw.value, ast.Constant) and isinstance(kw.value.value, bool):
                    kw.value = ast.Constant(value=not kw.value.value)
                    toggled = True
            if not toggled:
                node.keywords.append(ast.keyword(arg="reverse", value=ast.Constant(value=True)))
            self.applied = True
        return node

    def visit_Assign(self, node: ast.Assign) -> Any:
        if not self.applied and f"assign_const:{node.lineno}:{node.col_offset}" == self.target_transform_id:
            if isinstance(node.value, ast.Constant):
                val = node.value.value
                if isinstance(val, bool):
                    node.value = ast.Constant(value=not val)
                elif isinstance(val, (int, float)):
                    node.value = ast.Constant(value=val + 1)
                elif isinstance(val, str):
                    node.value = ast.Constant(value=f"{val}_mutated")
                self.applied = True
            return node
        if not self.applied and f"state_assign:{node.lineno}:{node.col_offset}" == self.target_transform_id:
            self.applied = True
            return ast.Pass()
        return node

    def visit_FunctionDef(self, node: ast.FunctionDef) -> Any:
        self.generic_visit(node)
        if not self.applied and f"fn_default:{node.lineno}:{node.col_offset}" == self.target_transform_id:
            if node.args.defaults:
                last_def = node.args.defaults[-1]
                if isinstance(last_def, ast.Constant) and isinstance(last_def.value, bool):
                    node.args.defaults[-1] = ast.Constant(value=not last_def.value)
                    self.applied = True
                elif isinstance(last_def, ast.Constant) and isinstance(last_def.value, int):
                    node.args.defaults[-1] = ast.Constant(value=last_def.value + 1)
                    self.applied = True
                elif isinstance(last_def, ast.Constant) and last_def.value is None:
                    node.args.defaults[-1] = ast.Constant(value="__mutated__")
                    self.applied = True
        return node


def build_mutants(payload: Dict[str, Any]) -> Dict[str, Any]:
    task_id = str(payload.get("taskId", "task"))
    task_version = str(payload.get("taskVersion", "1.0.0"))
    budget = max(1, min(25, int(payload.get("budget", 8))))
    files = payload.get("files", [])

    mutants: List[Dict[str, Any]] = []
    errors: List[str] = []

    all_file_candidates: List[Tuple[Dict[str, Any], ast.AST, Dict[str, Any]]] = []
    for fentry in files:
        fpath = str(fentry.get("path", ""))
        baseline = str(fentry.get("baselineContent", ""))
        patched = str(fentry.get("patchedContent", ""))
        if not fpath or not patched:
            continue
        try:
            tree = ast.parse(patched)
        except SyntaxError as exc:
            errors.append(f"SyntaxError parsing patched {fpath}: {exc}")
            continue
        touched = compute_changed_line_numbers(baseline, patched)
        collector = AstMutantCandidateCollector(patched.splitlines(), touched)
        collector.visit(tree)
        for cand in collector.candidates:
            all_file_candidates.append((fentry, tree, cand))

    # Spread selection across diverse mutation operators first
    selected: List[Tuple[Dict[str, Any], ast.AST, Dict[str, Any]]] = []
    used_operators: Set[str] = set()
    for item in all_file_candidates:
        if len(selected) >= budget:
            break
        op = item[2]["operator"]
        if op not in used_operators:
            selected.append(item)
            used_operators.add(op)
    for item in all_file_candidates:
        if len(selected) >= budget:
            break
        if item not in selected:
            selected.append(item)

    idx = 0
    for fentry, orig_tree, cand in selected:
        fpath = str(fentry["path"])
        patched = str(fentry["patchedContent"])
        req_ids = list(fentry.get("relatedRequirementIds") or ["REQ-001"])
        tree_copy = copy.deepcopy(orig_tree)
        applier = SingleTransformApplier(cand["transform_id"])
        mutated_tree = applier.visit(tree_copy)
        ast.fix_missing_locations(mutated_tree)
        if not applier.applied:
            continue
        try:
            mutated_source = ast.unparse(mutated_tree) + "\n"
            ast.parse(mutated_source)
        except Exception as exc:
            errors.append(f"Failed unparse/compile for {cand['operator']} at {fpath}:{cand['lineno']}: {exc}")
            continue

        # Normalize original source through ast.unparse once for clean minimal AST diff
        canonical_patched = ast.unparse(orig_tree) + "\n"
        if mutated_source == canonical_patched:
            continue

        diff_lines = list(
            difflib.unified_diff(
                canonical_patched.splitlines(),
                mutated_source.splitlines(),
                fromfile=f"a/{fpath}",
                tofile=f"b/{fpath}",
                lineterm="",
                n=2,
            )
        )
        diff_text = "\n".join(diff_lines)
        idx += 1
        mutant_id = f"mut-{idx:03d}"
        orig_lines = patched.splitlines()
        s_line = max(1, int(cand["lineno"]))
        e_line = min(len(orig_lines), max(s_line, int(cand["end_lineno"])))
        orig_snippet = "\n".join(orig_lines[s_line - 1 : e_line])[:300]

        # Extract mutated snippet lines around diff hunks
        added = [l[1:] for l in diff_lines if l.startswith("+") and not l.startswith("+++")]
        mutated_snippet = "\n".join(added[:6])[:300] or "<removed>"

        mutants.append(
            {
                "mutantId": mutant_id,
                "taskId": task_id,
                "taskVersion": task_version,
                "operator": cand["operator"],
                "sourceFile": fpath,
                "lineStart": s_line,
                "lineEnd": e_line,
                "originalSnippet": orig_snippet,
                "mutatedSnippet": mutated_snippet,
                "diffPreview": diff_text[:1800],
                "mutatedContent": mutated_source,
                "patchSha256": hashlib.sha256(diff_text.encode("utf-8")).hexdigest(),
                "relatedRequirementIds": req_ids,
                "touchedByReferencePatch": True,
            }
        )

    return {
        "ok": True,
        "taskId": task_id,
        "totalCandidatesDiscovered": len(all_file_candidates),
        "mutants": mutants,
        "errors": errors,
    }


def main() -> int:
    raw = sys.stdin.read()
    try:
        payload = json.loads(raw)
    except Exception as exc:
        print(json.dumps({"ok": False, "error": f"Invalid JSON input: {exc}", "mutants": []}))
        return 1
    result = build_mutants(payload)
    print(json.dumps(result))
    return 0


if __name__ == "__main__":
    sys.exit(main())
