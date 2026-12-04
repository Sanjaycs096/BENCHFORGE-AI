# BENCHFORGE AI — Pure-AST Mutation Engine (`MutationEngine` + `mutate_python.py`)

BENCHFORGE AI includes a dedicated Python AST mutation testing laboratory to verify that generated feature tests (`tests/test_feature.py`) actually detect broken feature implementations rather than passing vacuously.

---

## 1. Design Principles

1. **Line-Scoped Targeting Only**: `scripts/mutate_python.py` diffs baseline `src/click/*.py` against `patchedContent` from `solution/reference.patch` using `difflib.ndiff` and generates AST mutations **strictly on patch-touched lines** (never unrelated upstream Click code).
2. **Pure Static AST Transformation on Host**: Both `MutationEngine.constructMutants()` and `scripts/mutate_python.py` operate solely on source strings using Python's built-in `ast` (`ast.parse`, AST node transforms, `ast.unparse`) and never import or run target Python code on the host.
3. **Syntax Verification**: Every mutated file is re-parsed via `ast.parse()` before being emitted; syntax-invalid candidates are discarded cleanly.

---

## 2. 8 Supported AST Mutation Operators (`MUTATION_OPERATORS`)

| Operator ID | Semantic Perturbation |
| :--- | :--- |
| `BOOLEAN_INVERSION` | Inverts `if` / boolean branch predicates (`if cond:` -> `if not (cond):`) |
| `BOUNDARY_MUTATION` | Perturbs comparison operators (`<` <-> `<=`, `>` <-> `>=`, `==` <-> `!=`) or numeric boundaries |
| `REMOVED_VALIDATION_GUARD` | Replaces `raise`-bearing validation guard bodies with `pass` |
| `RETURN_VALUE_MUTATION` | Mutates boolean/constant return values or replaces return expressions with `None` |
| `LOGICAL_OPERATOR_SWAP` | Swaps `and` <-> `or` inside boolean expressions |
| `DEFAULT_VALUE_PERTURBATION` | Perturbs keyword defaults or `dict.get(..., default)` fallback values |
| `OMITTED_ERROR_HANDLING` | Drops `raise` statements inside error branches or alters `except` handlers |
| `ORDERING_MUTATION` | Perturbs loop control flow (`break`/`continue`) or sequence/slice ordering |

---

## 3. Evaluation & Scoring Rules

- **Hosted Preview (`CONSTRUCTED_ONLY`)**: Generates up to `mutationBudget` (default `8`) syntax-verified mutants and unified `diffPreview`s, sets `evaluationState: 'CONSTRUCTED_ONLY'`, `mutationScore: null`, and `status: 'BLOCKED'` — never computes fake scores.
- **Local Containerized Execution (`EXECUTED`)**: Applies each mutant inside an isolated `--network=none` Docker container and runs `tests/test_feature.py` + regression checks:
  - `KILLED`: Feature test fails cleanly on mutant without collection errors.
  - `SURVIVED`: All feature tests pass despite semantic bug.
  - `INVALID` / `TIMEOUT` / `UNRESOLVED`: Syntax/collection breakage or timeout (`exit 124`).
- **Score Formula**:
  $$\text{mutationScore} = \frac{\text{killedMutants}}{\text{killedMutants} + \text{survivingMutants}}$$
  - If `killedMutants + survivingMutants === 0`, marks `evaluationState: 'NOT_EVALUABLE'` and `status: 'FAILED'`.
  - Any `UNRESOLVED` or `TIMEOUT` mutant fails `G12_MUTATION_THRESHOLD` (`meetsThreshold: false`).
  - Default certification gate: `mutationScore >= 0.80` (`80%`) with `0` unresolved/timeout mutants.
