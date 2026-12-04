import ast
import json
import subprocess
import sys
import unittest
from pathlib import Path

MUTATOR_SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "mutate_python.py"

BASELINE_PY = """\
class Command:
    def __init__(self, name: str | None = None) -> None:
        self.name = name
        self.meta = {}

    def existing_helper(self, count: int) -> bool:
        if count > 0:
            return True
        return False
"""

PATCHED_PY = """\
class Command:
    def __init__(self, name: str | None = None) -> None:
        self.name = name
        self.meta = {}

    def existing_helper(self, count: int) -> bool:
        if count > 0:
            return True
        return False

    def validate_feature(self, items: list[str], limit: int = 3, strict: bool = True) -> list[str]:
        raise_guard_flag = self.meta.get("mode", "strict")
        if strict and len(items) > limit:
            raise ValueError("Too many items")
        if not strict or limit <= 0:
            self.meta["last_status"] = "relaxed"
            return []
        ordered = sorted(items)
        return ordered
"""


class MutatePythonTest(unittest.TestCase):
    def test_constructs_diverse_ast_mutants_strictly_on_touched_lines_without_executing(self) -> None:
        payload = {
            "taskId": "click-feature-test",
            "taskVersion": "abcdef123456",
            "budget": 10,
            "files": [
                {
                    "path": "src/click/core.py",
                    "baselineContent": BASELINE_PY,
                    "patchedContent": PATCHED_PY,
                    "relatedRequirementIds": ["REQ-001", "REQ-002"],
                }
            ],
        }

        proc = subprocess.run(
            [sys.executable, str(MUTATOR_SCRIPT)],
            input=json.dumps(payload),
            capture_output=True,
            text=True,
            check=True,
        )
        data = json.loads(proc.stdout)
        self.assertTrue(data["ok"])
        mutants = data["mutants"]
        self.assertGreaterEqual(len(mutants), 6)
        self.assertLessEqual(len(mutants), 10)

        operators = {m["operator"] for m in mutants}
        self.assertIn("BOOLEAN_INVERSION", operators)
        self.assertIn("BOUNDARY_MUTATION", operators)
        self.assertIn("RETURN_VALUE_MUTATION", operators)

        baseline_end_line = len(BASELINE_PY.splitlines())
        for m in mutants:
            self.assertEqual(m["sourceFile"], "src/click/core.py")
            self.assertTrue(m["touchedByReferencePatch"])
            # Must touch lines added after baseline_end_line (10)
            self.assertGreater(m["lineStart"], baseline_end_line)
            self.assertIn("--- a/src/click/core.py", m["diffPreview"])
            self.assertIn("+++ b/src/click/core.py", m["diffPreview"])
            self.assertEqual(m["relatedRequirementIds"], ["REQ-001", "REQ-002"])
            # Valid Python syntax guaranteed via ast.parse
            ast.parse(m["mutatedContent"])

    def test_enforces_budget_and_never_executes_side_effect_code(self) -> None:
        dangerous_patched = BASELINE_PY + '\nraise RuntimeError("MUST NEVER EXECUTE ON HOST")\n'
        payload = {
            "taskId": "click-safe-ast",
            "budget": 3,
            "files": [
                {
                    "path": "src/click/safe.py",
                    "baselineContent": BASELINE_PY,
                    "patchedContent": dangerous_patched,
                    "relatedRequirementIds": ["REQ-001"],
                }
            ],
        }
        proc = subprocess.run(
            [sys.executable, str(MUTATOR_SCRIPT)],
            input=json.dumps(payload),
            capture_output=True,
            text=True,
            check=True,
        )
        data = json.loads(proc.stdout)
        self.assertTrue(data["ok"])
        self.assertLessEqual(len(data["mutants"]), 3)


if __name__ == "__main__":
    unittest.main()
