import json
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ANALYZER_SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "analyze_repository.py"


class AnalyzeRepositoryTest(unittest.TestCase):
    def test_extracts_public_symbols_imports_and_tests_without_executing_code(self) -> None:
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "src" / "click").mkdir(parents=True)
            (root / "tests").mkdir(parents=True)

            # Include side-effect code that would raise if imported/executed
            (root / "src" / "click" / "sample.py").write_text(
                'raise RuntimeError("must never execute")\n\n'
                'import sys\n'
                'from .core import Command\n\n'
                'class SampleGroup:\n'
                '    """Sample group docstring."""\n'
                '    def add(self, name: str) -> None:\n'
                '        """Add command."""\n'
                '        pass\n\n'
                'def public_helper(flag: bool = False) -> int:\n'
                '    return 1\n\n'
                'def _private_helper() -> None:\n'
                '    pass\n',
                encoding="utf-8",
            )
            (root / "tests" / "test_sample.py").write_text(
                'def test_public_helper() -> None:\n'
                '    assert True\n',
                encoding="utf-8",
            )
            (root / "pyproject.toml").write_text(
                '[project]\nname = "click"\ndependencies = ["colorama; platform_system == \'Windows\'"]\n',
                encoding="utf-8",
            )

            proc = subprocess.run(
                [sys.executable, str(ANALYZER_SCRIPT), str(root)],
                capture_output=True,
                text=True,
                check=True,
            )
            data = json.loads(proc.stdout)
            self.assertEqual(data["analysisMode"], "PYTHON_AST")
            self.assertEqual(data["sourceFiles"], ["src/click/sample.py"])
            self.assertEqual(data["testFiles"], ["tests/test_sample.py"])
            self.assertIn("tests/test_sample.py::test_public_helper", data["discoveredTestIdentifiers"])
            self.assertTrue(any(s["name"] == "SampleGroup" and s["isPublic"] for s in data["symbols"]))
            self.assertTrue(any(s["name"] == "_private_helper" and not s["isPublic"] for s in data["symbols"]))
            self.assertTrue(len(data["dependencies"]) == 1)


if __name__ == "__main__":
    unittest.main()
