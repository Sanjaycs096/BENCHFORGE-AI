export const SCHEMA_VERSION = '1.0.0' as const;

export const APPROVED_REPOSITORY = {
  owner: 'pallets',
  name: 'click',
  fullName: 'pallets/click',
  url: 'https://github.com/pallets/click',
  cloneUrl: 'https://github.com/pallets/click.git',
  defaultBranch: 'main',
  defaultRelease: '8.5.1',
  defaultBaselineCommit: 'cf19179e8e2fd54c601378cec9e0d21bb12b6fb1',
  expectedTestRunner: 'pytest',
  expectedLicense: 'BSD-3-Clause',
} as const;

export const HARBOR_PINNED_VERSION = '0.25.0' as const;
export const PYTHON_MINIMUM_VERSION = '3.12' as const;
export const MINIMUM_DISK_FREE_BYTES = 2 * 1024 * 1024 * 1024;
export const STALE_RUN_HEARTBEAT_MS = 90_000;

export const AVAILABLE_GEMINI_MODELS = [
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen (Recommended Free/Standard)',
    tier: 'standard',
    description: 'Fast, balanced model for repository summarization and structured JSON extraction.',
  },
  {
    id: 'gemini-3.1-flash-lite',
    label: 'Gemini 3.1 Flash Lite',
    tier: 'standard',
    description: 'Low-latency lightweight text model.',
  },
  {
    id: 'gemini-4-neon',
    label: 'Gemini 4 Neon (Paid API Key Required)',
    tier: 'paid',
    description: 'Complex reasoning, code synthesis, and architectural evaluation.',
  },
  {
    id: 'gemini-4-carbon',
    label: 'Gemini 4 Carbon (Paid API Key Required)',
    tier: 'paid',
    description: 'Deep reasoning for multi-step auditing and verification.',
  },
  {
    id: 'gemini-4-argon',
    label: 'Gemini 4 Argon (Paid API Key Required)',
    tier: 'paid',
    description: 'High-capacity reasoning model.',
  },
] as const;

export const PROMPT_VERSIONS = {
  FeatureArchitect: '2.0.0',
  RequirementCritic: '2.0.0',
  IndependentTestAuthor: '2.0.0',
  IndependentSolutionAuthor: '2.0.0',
  AlternativeSolutionAuthor: '3.0.0',
  QualityCritic: '2.0.0',
  NoveltyReviewer: '2.0.0',
  DiversityReviewer: '2.0.0',
} as const;

export const PIPELINE_STAGES = [
  'PRE_FLIGHT',
  'BASELINE_CONTEXT',
  'FEATURE_DISCOVERY',
  'NOVELTY_SCREENING',
  'DIVERSITY_SCREENING',
  'CONTRACT_GENERATION',
  'CONTRACT_REVIEW',
  'TEST_GENERATION',
  'SOLUTION_GENERATION',
  'TRACEABILITY_REVIEW',
  'PATCH_CONSTRUCTION',
  'PACKAGE_BUILD',
  'STATIC_VALIDATION',
  'CANDIDATE_REGISTRATION',
  'GENERATION_COMPLETE',
] as const;

export const VALIDATION_STAGES = [
  'VALIDATION_PREFLIGHT',
  'BASELINE_INTEGRITY',
  'HARBOR_COMPATIBILITY',
  'PACKAGE_INTEGRITY',
  'PATCH_APPLICABILITY',
  'TEST_COLLECTION',
  'ENVIRONMENT_BUILD',
  'NOP_EXECUTION',
  'NOP_RESULT_ANALYSIS',
  'ORACLE_EXECUTION',
  'ORACLE_RESULT_ANALYSIS',
  'REGRESSION_INTEGRITY',
  'MUTATION_GENERATION',
  'MUTATION_EXECUTION',
  'ALTERNATIVE_IMPLEMENTATION_CHECK',
  'REPRODUCIBILITY_CHECK',
  'QUALITY_EVALUATION',
  'PASSPORT_GENERATION',
  'CERTIFICATION_DECISION',
] as const;

export const HARBOR_OFFICIAL_CLI = {
  pinnedVersion: HARBOR_PINNED_VERSION,
  nopTemplate: 'harbor run -p <task_dir> -a nop -k 1 -o <out_dir> --no-delete -y',
  oracleTemplate: 'harbor run -p <task_dir> -a oracle -k 1 -o <out_dir> --no-delete -y',
} as const;

export const MUTATION_OPERATORS = [
  {
    id: 'BOOLEAN_INVERSION',
    label: 'Boolean Condition Inversion',
    description: 'Inverts conditional branches or boolean expressions (`if cond:` -> `if not (cond):`).',
  },
  {
    id: 'BOUNDARY_MUTATION',
    label: 'Comparison Boundary Shift',
    description: 'Perturbs comparison operators (`<` <-> `<=`, `>` <-> `>=`, `==` <-> `!=`) or `+ 1` offsets.',
  },
  {
    id: 'REMOVED_VALIDATION_GUARD',
    label: 'Removed Validation Guard',
    description: 'Replaces validation raise/guard branches with `pass` so invalid input silently slips through.',
  },
  {
    id: 'RETURN_VALUE_MUTATION',
    label: 'Incorrect Return Value',
    description: 'Alters returned booleans, constants, or replaces return expressions with `None`.',
  },
  {
    id: 'LOGICAL_OPERATOR_SWAP',
    label: 'Logical Operator Swap',
    description: 'Substitutes `and` with `or` and vice versa in compound predicates.',
  },
  {
    id: 'DEFAULT_VALUE_PERTURBATION',
    label: 'Default Value Perturbation',
    description: 'Alters default parameter values or `dict.get(..., default)` fallbacks.',
  },
  {
    id: 'OMITTED_ERROR_HANDLING',
    label: 'Omitted Error Handling',
    description: 'Removes `raise` statements or alters exception handling blocks.',
  },
  {
    id: 'ORDERING_MUTATION',
    label: 'Ordering / Reversal Perturbation',
    description: 'Perturbs list/priority ordering or loop break/continue control flow.',
  },
  {
    id: 'MISSING_STATE_UPDATE',
    label: 'Missing Feature State Update',
    description: 'Drops attribute/dictionary mutations introduced in the feature implementation.',
  },
] as const;

export const QUALITY_POLICY_DEFAULTS = {
  targetCollectionCount: 5,
  mutationBudget: 8,
  mutationMinTarget: 5,
  mutationMaxTarget: 10,
  mutationScoreThreshold: 0.8,
  repairBudget: 2,
  reproducibilityTrials: 2,
  qualityThreshold: 85,
  validationTimeoutMs: 300_000,
  harborBuildTimeoutMs: 600_000,
  maxValidationConcurrency: 1,
  allowAlternativeImplementationCheck: true,
  weights: {
    novelty: 20,
    mutation: 25,
    traceability: 25,
    reproducibility: 20,
    diversity: 10,
  },
} as const;

export const CLICK_BEHAVIOR_DOMAINS = [
  {
    id: 'parameter-source-policies',
    label: 'Parameter Source Policies',
    primaryModules: ['src/click/core.py', 'src/click/types.py'],
    description: 'Rules governing precedence, tracking, and validation across CLI, environment, and default map sources.',
  },
  {
    id: 'option-argument-interactions',
    label: 'Option & Argument Interactions',
    primaryModules: ['src/click/core.py', 'src/click/decorators.py', 'src/click/parser.py'],
    description: 'Mutual exclusion, conditional requirements, flag pairing, and callback ordering constraints.',
  },
  {
    id: 'command-registration-availability',
    label: 'Command Registration & Availability',
    primaryModules: ['src/click/core.py', 'src/click/decorators.py'],
    description: 'Dynamic command visibility, aliases, deprecation policies, and group dispatch behavior.',
  },
  {
    id: 'structured-usage-errors',
    label: 'Structured Usage & Error Reporting',
    primaryModules: ['src/click/exceptions.py', 'src/click/core.py', 'src/click/utils.py'],
    description: 'Machine-readable or structured usage diagnostics, suggestions, and exit-code policies.',
  },
  {
    id: 'configuration-hierarchy',
    label: 'Configuration & DefaultMap Hierarchy',
    primaryModules: ['src/click/core.py', 'src/click/globals.py'],
    description: 'Layered configuration inheritance, scoped overrides, and typed resolution in Context.default_map.',
  },
  {
    id: 'shell-completion-behavior',
    label: 'Shell Completion Behavior',
    primaryModules: ['src/click/shell_completion.py', 'src/click/core.py', 'src/click/types.py'],
    description: 'Completion item metadata, dynamic filtering, shell-specific escaping, and path completion rules.',
  },
  {
    id: 'context-propagation',
    label: 'Context Propagation & Isolation',
    primaryModules: ['src/click/core.py', 'src/click/globals.py', 'src/click/decorators.py'],
    description: 'Parent-child context state inheritance, scoped resources, and pass_context / make_pass_decorator policies.',
  },
  {
    id: 'command-lifecycle-hooks',
    label: 'Command Lifecycle Management',
    primaryModules: ['src/click/core.py'],
    description: 'Pre/post invocation hooks, result callbacks, cleanup callbacks, and error-handling lifecycle hooks.',
  },
  {
    id: 'help-presentation',
    label: 'Help Presentation & Formatting',
    primaryModules: ['src/click/formatting.py', 'src/click/core.py', 'src/click/termui.py'],
    description: 'Section ordering, option grouping, wrapping policies, and structured help rendering.',
  },
  {
    id: 'type-conversion-validation',
    label: 'Type Conversion & ParamType Policies',
    primaryModules: ['src/click/types.py', 'src/click/utils.py'],
    description: 'Strict conversions, range/choice constraints, composite ParamType combinators, and path checks.',
  },
] as const;

export const ALLOWED_PATCH_SOURCE_EXTENSIONS = ['.py'] as const;

export const FORBIDDEN_PATCH_PATH_PREFIXES = [
  'tests/',
  'tests',
  '.git/',
  '.git',
  '.github/',
  'solution/',
  'environment/',
  'docs/',
] as const;

export const FORBIDDEN_PATCH_EXACT_PATHS = [
  'instruction.md',
  'task.toml',
  'pyproject.toml',
  'setup.py',
  'setup.cfg',
  '.env',
  '.env.example',
] as const;

export const FULL_COMMIT_SHA_REGEX = /^[0-9a-f]{40}$/i;
export const SAFE_RELEASE_TAG_REGEX = /^[A-Za-z0-9._-]{1,64}$/;
export const SAFE_TASK_ID_REGEX = /^[a-z0-9][a-z0-9-]{2,64}$/;
export const SAFE_REQ_ID_REGEX = /^REQ-\d{3}$/;

export const PAGE_ROUTES = [
  { id: 'overview', path: '/', label: 'Overview Dashboard', shortLabel: 'Overview', group: 'Core' },
  { id: 'repository', path: '/repository', label: 'Repository Intelligence', shortLabel: 'Repository', group: 'Core' },
  { id: 'generation', path: '/generation', label: 'Generation Workspace', shortLabel: 'Generation', group: 'Pipeline' },
  { id: 'tasks', path: '/tasks', label: 'Task Registry', shortLabel: 'Tasks', group: 'Pipeline' },
  { id: 'validation', path: '/validation', label: 'Validation Center', shortLabel: 'Validation', group: 'Quality' },
  { id: 'mutation', path: '/mutation', label: 'Mutation Laboratory', shortLabel: 'Mutation', group: 'Quality' },
  { id: 'activity', path: '/activity', label: 'Agent Activity Monitor', shortLabel: 'Activity', group: 'Operations' },
  { id: 'evidence', path: '/evidence', label: 'Evidence & Reports', shortLabel: 'Evidence', group: 'Operations' },
  { id: 'settings', path: '/settings', label: 'System Settings', shortLabel: 'Settings', group: 'System' },
] as const;

export type PageId = (typeof PAGE_ROUTES)[number]['id'];

export const REQUIRED_HARBOR_PACKAGE_FILES = [
  'instruction.md',
  'task.toml',
  'environment/Dockerfile',
  'solution/solve.sh',
  'solution/reference.patch',
  'tests/test.sh',
  'tests/test_feature.py',
  'tests/fail_to_pass.json',
  'tests/pass_to_pass.json',
] as const;
