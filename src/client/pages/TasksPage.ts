import { REQUIRED_HARBOR_PACKAGE_FILES } from '../../shared/constants/index.ts';
import type {
  CertificationState,
  NoveltyEvidence,
  RequirementTraceability,
  StaticValidationReport,
  StructuredFeatureContract,
  TaskWithDerivedCertification,
} from '../../shared/types/index.ts';
import { icon } from '../components/Icons.ts';
import { escapeHtml, formatIsoShort, renderEmptyState, renderStatusText, type SemanticTone } from '../components/UiHelpers.ts';
import { apiClient, type PassportVerificationItem } from '../services/apiClient.ts';
import type { AppState, AppStore } from '../state/store.ts';

type InspectorTab =
  | 'overview'
  | 'passport'
  | 'instruction'
  | 'tests'
  | 'patch'
  | 'environment'
  | 'novelty'
  | 'traceability'
  | 'validation';

let taskSearch = '';
let certFilter: CertificationState | 'ALL' = 'ALL';
let sortOrder: 'newest' | 'title' = 'newest';
let selectedTaskId: string | null = null;
let activeInspectorTab: InspectorTab = 'overview';
let loadedFilesByTask: Record<string, Record<string, string>> = {};
let loadedNoveltyByTask: Record<string, NoveltyEvidence> = {};
let loadedTraceabilityByTask: Record<string, RequirementTraceability> = {};
let loadedStaticByTask: Record<string, StaticValidationReport> = {};
let loadedPassportsByTask: Record<string, PassportVerificationItem> = {};

function isStructuredContract(c: TaskWithDerivedCertification['contract']): c is StructuredFeatureContract {
  return 'functionalRequirements' in c && Array.isArray(c.functionalRequirements);
}

function lifecycleTone(lifecycle: string | undefined): SemanticTone {
  if (lifecycle === 'AWAITING_HARBOR_VALIDATION' || lifecycle === 'PACKAGED_UNVALIDATED') return 'success';
  if (lifecycle === 'DRAFT_UNVERIFIED_BASELINE' || lifecycle === 'GENERATING') return 'warning';
  return 'error';
}

export function renderTasksPage(state: AppState): string {
  const tasks = state.tasks
    .filter((t) => {
      if (certFilter !== 'ALL' && t.certificationState !== certFilter) return false;
      if (taskSearch) {
        const q = taskSearch.toLowerCase();
        return (
          t.taskId.toLowerCase().includes(q) ||
          t.title.toLowerCase().includes(q) ||
          t.category.toLowerCase().includes(q)
        );
      }
      return true;
    })
    .sort((a, b) =>
      sortOrder === 'title' ? a.title.localeCompare(b.title) : b.createdAt.localeCompare(a.createdAt),
    );

  const selectedTask: TaskWithDerivedCertification | null =
    tasks.find((t) => t.taskId === selectedTaskId) ?? tasks[0] ?? null;

  const latestRunWithTasks =
    state.generationRuns.find((r) => r.acceptedCount > 0) ?? state.generationRuns[0] ?? null;

  return `
    <div class="space-y-6">
      <section class="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-[#253144] pb-5">
        <div>
          <h1 class="text-2xl font-bold tracking-tight text-[#F8FAFC]">Task Registry &amp; Quality Passports</h1>
          <p class="mt-1 text-sm text-[#94A3B8]">
            Artifact-backed registry for Harbor 0.25.0 feature-development packages. Certification requires all 15 mandatory gates, NOP=0.0, Oracle=1.0, mutation threshold, and verifiable Quality Passports.
          </p>
        </div>
        ${
          latestRunWithTasks && state.tasks.length > 0
            ? `<a href="/api/generation/runs/${encodeURIComponent(latestRunWithTasks.runId)}/download" download class="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-md bg-[#38BDF8] text-[#080E18] hover:bg-[#38BDF8]/90 whitespace-nowrap shrink-0">
                ${icon('download', 14)} <span>Export Batch ZIP (${escapeHtml(latestRunWithTasks.runId)})</span>
              </a>`
            : ''
        }
      </section>

      <!-- Evaluator / Developer Export Warning -->
      <section class="bg-[#101827] border border-[#253144] rounded-lg px-5 py-3 text-xs text-[#F59E0B]">
        <span class="font-semibold">Artifact Isolation Boundary:</span> Full task exports and inspector views include hidden tests and reference patches intended solely for <span class="font-mono text-[#F8FAFC]">EVALUATOR / DEVELOPER</span> inspection—never expose <span class="font-mono text-[#F8FAFC]">tests/</span> or <span class="font-mono text-[#F8FAFC]">solution/</span> to an evaluated coding agent.
      </section>

      <!-- Search / Filter / Sort Bar -->
      <section class="flex flex-wrap items-center gap-3">
        <input id="task-search-input" type="search" value="${escapeHtml(taskSearch)}" placeholder="Search task ID, title, or domain..." class="w-full sm:w-72 px-3 py-2 text-xs rounded-md bg-[#101827] border border-[#253144] text-[#F8FAFC] placeholder-[#94A3B8]/60 focus:outline-none focus:border-[#38BDF8]" />
        <select id="task-cert-filter" class="px-3 py-2 text-xs rounded-md bg-[#101827] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]">
          <option value="ALL" ${certFilter === 'ALL' ? 'selected' : ''}>All Certification States</option>
          <option value="PENDING_VALIDATION" ${certFilter === 'PENDING_VALIDATION' ? 'selected' : ''}>Pending Harbor Validation</option>
          <option value="CERTIFIED" ${certFilter === 'CERTIFIED' ? 'selected' : ''}>Certified (All 15 Gates)</option>
          <option value="REJECTED" ${certFilter === 'REJECTED' ? 'selected' : ''}>Rejected</option>
        </select>
        <select id="task-sort-select" class="px-3 py-2 text-xs rounded-md bg-[#101827] border border-[#253144] text-[#F8FAFC] focus:outline-none focus:border-[#38BDF8]">
          <option value="newest" ${sortOrder === 'newest' ? 'selected' : ''}>Sort: Newest First</option>
          <option value="title" ${sortOrder === 'title' ? 'selected' : ''}>Sort: Title A–Z</option>
        </select>
      </section>

      ${
        tasks.length === 0
          ? `
            ${renderEmptyState({
              title: 'No Generated Tasks in Workspace',
              description:
                'Run a generation pipeline in the Generation Workspace or via CLI (`npm run factory:generate`) to synthesize Harbor 0.25.0 feature-development packages.',
            })}
            <section class="bg-[#101827] border border-[#253144] rounded-lg p-6">
              <h2 class="text-sm font-semibold text-[#F8FAFC]">Required Harbor 0.25.0 Package Structure</h2>
              <div class="mt-3 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                ${REQUIRED_HARBOR_PACKAGE_FILES.map(
                  (f) => `<div class="px-3 py-2 rounded bg-[#080E18] border border-[#253144] text-xs font-mono text-[#94A3B8]">task-id/${escapeHtml(f)}</div>`,
                ).join('')}
              </div>
            </section>
          `
          : `
            <section class="grid grid-cols-1 xl:grid-cols-12 gap-6">
              <div class="xl:col-span-4 bg-[#101827] border border-[#253144] rounded-lg divide-y divide-[#253144] max-h-[820px] overflow-y-auto">
                ${tasks
                  .map(
                    (t) => `
                  <button type="button" data-select-task="${escapeHtml(t.taskId)}" class="w-full text-left p-4 hover:bg-[#131E2E] transition-colors cursor-pointer ${
                    selectedTask?.taskId === t.taskId ? 'bg-[#131E2E]' : ''
                  }">
                    <div class="flex items-center justify-between gap-2">
                      <span class="text-xs font-mono text-[#38BDF8] truncate">${escapeHtml(t.taskId)}</span>
                      ${renderStatusText(t.certificationState, t.certificationState === 'CERTIFIED' ? 'success' : t.certificationState === 'REJECTED' ? 'error' : 'warning')}
                    </div>
                    <div class="mt-1 text-sm font-semibold text-[#F8FAFC]">${escapeHtml(t.title)}</div>
                    <div class="mt-1 text-xs text-[#94A3B8] flex flex-wrap gap-2">
                      <span>${escapeHtml(t.category)}</span>
                      <span>· QI: <span class="font-mono text-[#F8FAFC]">${t.qualityEvaluation?.qualityIndex ?? 'N/A'}</span></span>
                      ${t.validationProvenance === 'IMPORTED' ? '<span class="font-mono text-[#38BDF8]">· IMPORTED</span>' : ''}
                    </div>
                  </button>
                `,
                  )
                  .join('')}
              </div>

              <div class="xl:col-span-8 bg-[#101827] border border-[#253144] rounded-lg p-6 space-y-5">
                ${selectedTask ? renderTaskInspector(selectedTask, state) : ''}
              </div>
            </section>
          `
      }
    </div>
  `;
}

function renderTaskInspector(task: TaskWithDerivedCertification, state: AppState): string {
  const tabs: Array<[InspectorTab, string]> = [
    ['overview', 'Contract'],
    ['passport', 'Quality & Passport'],
    ['instruction', 'instruction.md'],
    ['tests', 'Tests & Manifests'],
    ['patch', 'Reference Patch'],
    ['environment', 'Docker & TOML'],
    ['novelty', 'Novelty & Sig'],
    ['traceability', 'Traceability'],
    ['validation', 'Static Gate'],
  ];

  return `
    <div class="flex flex-wrap items-start justify-between gap-4 border-b border-[#253144] pb-4">
      <div>
        <div class="flex flex-wrap items-center gap-2 text-xs">
          <span class="font-mono text-[#38BDF8]">${escapeHtml(task.taskId)}</span>
          <span class="text-[#94A3B8]">·</span>
          ${renderStatusText(task.certificationState, task.certificationState === 'CERTIFIED' ? 'success' : task.certificationState === 'REJECTED' ? 'error' : 'warning')}
          ${
            task.validationProvenance
              ? `<span class="text-[#94A3B8]">·</span><span class="font-mono text-[#38BDF8]">${escapeHtml(task.validationProvenance)}</span>`
              : ''
          }
          ${
            task.lifecycleState
              ? `<span class="text-[#94A3B8]">·</span>${renderStatusText(task.lifecycleState, lifecycleTone(task.lifecycleState))}`
              : ''
          }
        </div>
        <h2 class="mt-1 text-lg font-semibold text-[#F8FAFC]">${escapeHtml(task.title)}</h2>
      </div>

      <a href="/api/tasks/${encodeURIComponent(task.taskId)}/download" download class="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#38BDF8] whitespace-nowrap shrink-0">
        ${icon('download', 13)} <span>Download Task ZIP</span>
      </a>
    </div>

    <div class="flex flex-wrap gap-1 border-b border-[#253144] pb-3" role="tablist">
      ${tabs
        .map(
          ([id, label]) => `
        <button type="button" data-inspector-tab="${id}" data-task-id="${escapeHtml(task.taskId)}" class="px-2.5 py-1.5 text-xs font-medium rounded-md cursor-pointer whitespace-nowrap ${
            activeInspectorTab === id
              ? 'bg-[#131E2E] text-[#38BDF8] border border-[#253144]'
              : 'text-[#94A3B8] hover:text-[#F8FAFC]'
          }">${escapeHtml(label)}</button>
      `,
        )
        .join('')}
    </div>

    <div>
      ${renderInspectorBody(task, state)}
    </div>
  `;
}

function renderCodeFileBox(taskId: string, filePath: string, note: string): string {
  const content = loadedFilesByTask[taskId]?.[filePath];
  if (content === undefined) {
    return `
      <div class="border border-[#253144] rounded-md bg-[#080E18] p-4 flex items-center justify-between gap-3 text-xs">
        <div>
          <div class="font-mono text-[#F8FAFC]">${escapeHtml(filePath)}</div>
          <div class="text-[#94A3B8] mt-0.5">${escapeHtml(note)}</div>
        </div>
        <button type="button" data-load-task-file="${escapeHtml(filePath)}" data-task-id="${escapeHtml(taskId)}" class="px-3 py-1.5 rounded bg-[#131E2E] border border-[#253144] text-[#38BDF8] hover:border-[#38BDF8] cursor-pointer whitespace-nowrap">Load File</button>
      </div>
    `;
  }
  return `
    <div class="border border-[#253144] rounded-md bg-[#080E18] overflow-hidden">
      <div class="px-3.5 py-2 border-b border-[#253144] bg-[#131E2E] flex items-center justify-between gap-2 text-xs">
        <span class="font-mono text-[#38BDF8]">${escapeHtml(filePath)}</span>
        <span class="text-[#94A3B8]">${escapeHtml(note)}</span>
      </div>
      <pre class="p-3.5 text-xs font-mono text-[#F8FAFC] overflow-x-auto max-h-80 leading-relaxed"><code>${escapeHtml(content)}</code></pre>
    </div>
  `;
}

function renderPassportAndQualityTab(task: TaskWithDerivedCertification, state: AppState): string {
  const qEval = task.qualityEvaluation;
  const passportCheck =
    loadedPassportsByTask[task.taskId] ??
    state.passports.find((p) => p.taskId === task.taskId) ??
    null;
  const passport = passportCheck?.passport ?? null;

  return `
    <div class="space-y-5 text-xs">
      <div class="flex flex-wrap items-center justify-between gap-3 bg-[#080E18] border border-[#253144] rounded-md p-4">
        <div class="space-y-1">
          <div class="font-semibold text-[#F8FAFC]">Quality Evaluation &amp; Cryptographic Passport</div>
          <div class="text-[#94A3B8]">
            Quality Index: <span class="font-mono text-[#38BDF8]">${qEval?.qualityIndex !== null && qEval?.qualityIndex !== undefined ? `${qEval.qualityIndex} / 100` : 'Not Evaluated'}</span> ·
            Failed Mandatory Gates: <span class="font-mono text-[#F8FAFC]">${qEval ? qEval.failedMandatoryGateIds.length : 'N/A'} / 15</span>
          </div>
        </div>
        <div class="flex flex-wrap gap-2">
          <button type="button" data-action="evaluate-quality" data-task-id="${escapeHtml(task.taskId)}" class="px-3 py-1.5 rounded bg-[#38BDF8] text-[#080E18] font-semibold hover:bg-[#38BDF8]/90 cursor-pointer whitespace-nowrap">
            Evaluate Quality &amp; Issue Report
          </button>
          <button type="button" data-action="verify-passport" data-task-id="${escapeHtml(task.taskId)}" class="px-3 py-1.5 rounded border border-[#253144] bg-[#131E2E] text-[#F8FAFC] hover:border-[#38BDF8] cursor-pointer whitespace-nowrap">
            Verify Digest / Stale Check
          </button>
        </div>
      </div>

      <!-- 5 Weighted Rubric Components -->
      ${
        qEval
          ? `
            <div class="space-y-2">
              <div class="font-semibold text-[#F8FAFC]">Weighted Quality Index Breakdown (Total Weight 100%)</div>
              <div class="grid grid-cols-1 sm:grid-cols-5 gap-2.5">
                ${qEval.components
                  .map(
                    (comp) => `
                  <div class="bg-[#080E18] border border-[#253144] rounded p-3 space-y-1">
                    <div class="text-[11px] text-[#94A3B8]">${escapeHtml(comp.label)} (${comp.weightPercent}%)</div>
                    <div class="font-mono text-base font-bold text-[#F8FAFC] tabular-nums">${comp.rawScore !== null ? comp.rawScore.toFixed(1) : 'N/A'}</div>
                    <div class="text-[11px] text-[#38BDF8]">${comp.weightedContribution !== null ? `+${comp.weightedContribution.toFixed(1)} pts` : 'Not Evaluable'}</div>
                    <div class="text-[11px] text-[#94A3B8] truncate" title="${escapeHtml(comp.rubricExplanation)}">${escapeHtml(comp.rubricExplanation)}</div>
                  </div>
                `,
                  )
                  .join('')}
              </div>
            </div>
          `
          : `<div class="bg-[#080E18] border border-[#253144] rounded p-4 text-[#94A3B8]">Click "Evaluate Quality &amp; Issue Report" to compute all 15 mandatory gates and the 5-component Quality Index.</div>`
      }

      <!-- Passport Status & Canonical SHA-256 Digest -->
      ${
        passportCheck && passport
          ? `
            <div class="bg-[#080E18] border border-[#253144] rounded-md p-4 space-y-2">
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div class="font-semibold text-[#F8FAFC]">Quality Passport (${escapeHtml(passport.reportKind ?? 'ASSESSMENT_REPORT')})</div>
                ${renderStatusText(
                  passportCheck.stale ? 'STALE (Files Changed)' : passport.status ?? 'UNVERIFIED',
                  passportCheck.stale ? 'error' : passport.status === 'CERTIFIED' ? 'success' : 'warning',
                )}
              </div>
              <dl class="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-2 border-t border-[#253144] text-[11px] font-mono">
                <div><dt class="text-[#94A3B8]">Passport ID</dt><dd class="text-[#F8FAFC]">${escapeHtml(passport.passportId)}</dd></div>
                <div><dt class="text-[#94A3B8]">Provenance</dt><dd class="text-[#38BDF8]">${escapeHtml(passport.provenance ?? 'LOCAL_EXECUTION')}</dd></div>
                <div class="sm:col-span-2"><dt class="text-[#94A3B8]">Canonical Digest SHA-256</dt><dd class="text-[#F8FAFC] break-all">${escapeHtml(passport.canonicalDigestSha256 ?? 'N/A')}</dd></div>
                <div class="sm:col-span-2"><dt class="text-[#94A3B8]">Package Artifact SHA-256</dt><dd class="text-[#F8FAFC] break-all">${escapeHtml(passport.artifactSha256 ?? 'N/A')}</dd></div>
                <div class="sm:col-span-2"><dt class="text-[#94A3B8]">Stored Path</dt><dd class="text-[#94A3B8]">${escapeHtml(passport.storedPath ?? task.passportPath ?? 'workspace/evidence/passports/...')}</dd></div>
              </dl>
              ${
                passportCheck.reasons.length > 0
                  ? `<div class="pt-2 text-[#EF4444]">Verification Notes: ${escapeHtml(passportCheck.reasons.join(' '))}</div>`
                  : ''
              }
              ${
                passport.rejectionReasons.length > 0
                  ? `<div class="pt-1 text-[#F59E0B]">Certification Blockers: ${escapeHtml(passport.rejectionReasons.join(' | '))}</div>`
                  : ''
              }
            </div>
          `
          : ''
      }

      <!-- 15 Mandatory Certification Gates -->
      ${
        qEval
          ? `
            <div class="overflow-x-auto border border-[#253144] rounded">
              <table class="w-full text-left border-collapse">
                <thead>
                  <tr class="border-b border-[#253144] bg-[#131E2E] text-[#94A3B8]">
                    <th class="py-2 px-3">Mandatory Gate (15)</th>
                    <th class="py-2 px-3">Status</th>
                    <th class="py-2 px-3">Evidence Summary</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-[#253144]/60 bg-[#080E18]">
                  ${qEval.mandatoryGates
                    .map(
                      (g) => `
                    <tr>
                      <td class="py-2 px-3 text-[#F8FAFC] font-medium">${escapeHtml(g.label)}</td>
                      <td class="py-2 px-3 whitespace-nowrap">${renderStatusText(g.passed ? 'PASSED' : 'FAILED', g.passed ? 'success' : 'error')}</td>
                      <td class="py-2 px-3 font-mono text-[#94A3B8]">${escapeHtml(g.evidenceSummary)}</td>
                    </tr>
                  `,
                    )
                    .join('')}
                </tbody>
              </table>
            </div>
          `
          : ''
      }

      <!-- Reproducibility & Alternative Implementation Summaries -->
      <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div class="bg-[#080E18] border border-[#253144] rounded p-3.5 space-y-1">
          <div class="font-semibold text-[#F8FAFC]">Reproducibility Summary</div>
          ${
            task.reproducibility
              ? `<div class="text-[#94A3B8]">Consistent: <span class="font-mono text-[#F8FAFC]">${String(task.reproducibility.consistent)}</span> · NOP: ${task.reproducibility.nopTrials.length}/${task.reproducibility.requiredTrialsPerMode} · Oracle: ${task.reproducibility.oracleTrials.length}/${task.reproducibility.requiredTrialsPerMode}</div>`
              : `<div class="text-[#94A3B8]">Not executed yet.</div>`
          }
        </div>
        <div class="bg-[#080E18] border border-[#253144] rounded p-3.5 space-y-1">
          <div class="font-semibold text-[#F8FAFC]">Alternative Implementation Cross-Check</div>
          ${
            task.alternativeImplementation
              ? `<div class="text-[#94A3B8]">Classification: <span class="font-mono text-[#38BDF8]">${escapeHtml(task.alternativeImplementation.findingClassification)}</span>${task.alternativeImplementation.skippedReason ? ` (${escapeHtml(task.alternativeImplementation.skippedReason)})` : ''}</div>`
              : `<div class="text-[#94A3B8]">Not executed yet.</div>`
          }
        </div>
      </div>

      ${
        task.repairHistory && task.repairHistory.length > 0
          ? `
            <div class="bg-[#080E18] border border-[#253144] rounded p-3.5 space-y-1">
              <div class="font-semibold text-[#F8FAFC]">Validation Repair History (${task.repairHistory.length})</div>
              ${task.repairHistory
                .map(
                  (r) => `<div class="font-mono text-[#94A3B8]">Attempt #${r.attemptNumber}: ${escapeHtml(r.failureCategory)} -> ${escapeHtml(r.outcome)} (${escapeHtml(r.reason)})</div>`,
                )
                .join('')}
            </div>
          `
          : ''
      }
    </div>
  `;
}

function renderInspectorBody(task: TaskWithDerivedCertification, state: AppState): string {
  const c = task.contract;
  if (activeInspectorTab === 'passport') {
    return renderPassportAndQualityTab(task, state);
  }
  if (activeInspectorTab === 'overview') {
    const structured = isStructuredContract(c);
    return `
      <div class="space-y-4 text-xs">
        <p class="text-sm text-[#F8FAFC] leading-relaxed">${escapeHtml(structured ? c.problemDescription : c.summary)}</p>
        <dl class="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#080E18] border border-[#253144] rounded-md p-3.5">
          <div><dt class="text-[#94A3B8]">Domain</dt><dd class="font-mono text-[#F8FAFC] mt-0.5">${escapeHtml(task.category)}</dd></div>
          <div><dt class="text-[#94A3B8]">Baseline Commit</dt><dd class="font-mono text-[#38BDF8] mt-0.5">${escapeHtml(task.baselineCommitSha)}</dd></div>
          ${
            structured
              ? `<div><dt class="text-[#94A3B8]">Contract SHA-256</dt><dd class="font-mono text-[#F8FAFC] mt-0.5 break-all">${escapeHtml(c.contractSha256)}</dd></div>
                 <div><dt class="text-[#94A3B8]">Critic Verdict</dt><dd class="font-mono text-[#22C55E] mt-0.5">${escapeHtml(c.reviewSummary.verdict)} (issues=${c.reviewSummary.issuesFound})</dd></div>`
              : ''
          }
        </dl>
        ${
          structured
            ? `
              <div class="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <div class="bg-[#080E18] border border-[#253144] rounded-md p-3.5">
                  <div class="font-semibold text-[#F8FAFC] mb-1">Existing Baseline Behavior</div>
                  <p class="text-[#94A3B8] leading-relaxed">${escapeHtml(c.existingBehavior)}</p>
                </div>
                <div class="bg-[#080E18] border border-[#253144] rounded-md p-3.5">
                  <div class="font-semibold text-[#F8FAFC] mb-1">Proposed Feature Behavior</div>
                  <p class="text-[#94A3B8] leading-relaxed">${escapeHtml(c.proposedBehavior)}</p>
                </div>
              </div>
              <div class="space-y-2">
                <div class="font-semibold text-[#F8FAFC]">Frozen Functional Requirements (${c.functionalRequirements.length})</div>
                <div class="space-y-1.5">
                  ${c.functionalRequirements
                    .map(
                      (r) => `
                    <div class="bg-[#080E18] border border-[#253144] rounded p-2.5">
                      <span class="font-mono text-[#38BDF8]">${escapeHtml(r.id)}</span>
                      <span class="font-mono text-[#94A3B8]"> [${escapeHtml(r.priority)}]</span>
                      <span class="text-[#F8FAFC] ml-1">${escapeHtml(r.description)}</span>
                      <div class="text-[11px] text-[#94A3B8] mt-1">Outcome: ${escapeHtml(r.observableOutcome)}</div>
                    </div>
                  `,
                    )
                    .join('')}
                </div>
              </div>
            `
            : ''
        }
      </div>
    `;
  }

  if (activeInspectorTab === 'instruction') {
    return renderCodeFileBox(task.taskId, 'instruction.md', 'AGENT_FACING (No solution or test leakage)');
  }

  if (activeInspectorTab === 'tests') {
    const manifest = task.testManifest;
    return `
      <div class="space-y-4">
        ${
          manifest
            ? `
              <div class="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div class="bg-[#080E18] border border-[#253144] rounded p-2.5"><div class="text-[#94A3B8]">Test Cases</div><div class="font-mono text-[#F8FAFC] mt-0.5">${manifest.testCases.length}</div></div>
                <div class="bg-[#080E18] border border-[#253144] rounded p-2.5"><div class="text-[#94A3B8]">Python AST</div><div class="font-mono text-[#22C55E] mt-0.5">${manifest.pythonAstValid === null ? 'UNCHECKED' : String(manifest.pythonAstValid)}</div></div>
                <div class="bg-[#080E18] border border-[#253144] rounded p-2.5 col-span-2"><div class="text-[#94A3B8]">Collection Mode</div><div class="font-mono text-[#38BDF8] mt-0.5">${escapeHtml(manifest.baselineCollectionMode)}</div></div>
              </div>
            `
            : ''
        }
        ${renderCodeFileBox(task.taskId, 'tests/test_feature.py', 'EVALUATOR_ONLY (Independent test suite)')}
        ${renderCodeFileBox(task.taskId, 'tests/fail_to_pass.json', 'EVALUATOR_ONLY (Feature test IDs)')}
        ${renderCodeFileBox(task.taskId, 'tests/pass_to_pass.json', 'EVALUATOR_ONLY (Baseline regression IDs)')}
        ${renderCodeFileBox(task.taskId, 'tests/test.sh', 'EVALUATOR_ONLY (Harbor 0.25.0 verifier)')}
      </div>
    `;
  }

  if (activeInspectorTab === 'patch') {
    const sol = task.solutionProposal;
    return `
      <div class="space-y-4">
        ${
          sol
            ? `
              <div class="bg-[#080E18] border border-[#253144] rounded-md p-3.5 text-xs space-y-1">
                <div>Patch Applicability: <span class="font-mono text-[#F59E0B]">${escapeHtml(sol.patchApplicability)}</span> · Size: <span class="font-mono text-[#F8FAFC]">${sol.patchBytes} B</span></div>
                <div class="text-[#94A3B8]">Edited files: <span class="font-mono text-[#F8FAFC]">${escapeHtml(sol.edits.map((e) => e.path).join(', '))}</span></div>
              </div>
            `
            : ''
        }
        ${renderCodeFileBox(task.taskId, 'solution/reference.patch', 'EVALUATOR_ONLY (Reference unified diff)')}
        ${renderCodeFileBox(task.taskId, 'solution/solve.sh', 'EVALUATOR_ONLY (Harbor 0.25.0 oracle script)')}
      </div>
    `;
  }

  if (activeInspectorTab === 'environment') {
    return `
      <div class="space-y-4">
        ${renderCodeFileBox(task.taskId, 'task.toml', 'Harbor 0.25.0 task manifest + base_commit')}
        ${renderCodeFileBox(task.taskId, 'environment/Dockerfile', 'Trusted pinned Python/Click environment')}
      </div>
    `;
  }

  if (activeInspectorTab === 'novelty') {
    const nov = loadedNoveltyByTask[task.taskId] ?? task.novelty;
    const sig = task.behavioralSignature;
    if (!nov) {
      return `<div class="text-xs text-[#94A3B8]">Novelty evidence not cached yet.</div>`;
    }
    return `
      <div class="space-y-4 text-xs">
        <div class="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div class="bg-[#080E18] border border-[#253144] rounded p-3"><div class="text-[#94A3B8]">Novelty Outcome</div><div class="font-mono text-[#22C55E] mt-1">${escapeHtml(nov.outcome)}</div></div>
          <div class="bg-[#080E18] border border-[#253144] rounded p-3"><div class="text-[#94A3B8]">Duplicate Risk Score</div><div class="font-mono text-[#F8FAFC] mt-1">${nov.duplicateRiskScore.toFixed(3)}</div></div>
          <div class="bg-[#080E18] border border-[#253144] rounded p-3"><div class="text-[#94A3B8]">Files Screened</div><div class="font-mono text-[#F8FAFC] mt-1">${nov.searchedFiles.length}</div></div>
        </div>
        <div class="bg-[#080E18] border border-[#253144] rounded p-3.5 space-y-1.5">
          <div class="font-semibold text-[#F8FAFC]">Rationale</div>
          <p class="text-[#94A3B8]">${escapeHtml(nov.rationale)}</p>
          ${nov.limitations.length > 0 ? `<div class="text-[#F59E0B] pt-1">Limitations: ${escapeHtml(nov.limitations.join('; '))}</div>` : ''}
        </div>
        ${
          sig
            ? `
              <div class="bg-[#080E18] border border-[#253144] rounded p-3.5 space-y-2">
                <div class="font-semibold text-[#F8FAFC]">Behavioral Signature (${escapeHtml(sig.behavioralDomain)})</div>
                <div class="text-[#94A3B8]">Operation: <span class="text-[#F8FAFC]">${escapeHtml(sig.userVisibleOperation)}</span></div>
                <div class="font-mono text-[#38BDF8]">Modules: ${escapeHtml(sig.affectedModules.join(', '))}</div>
                <div class="font-mono text-[#94A3B8]">APIs: ${escapeHtml(sig.affectedPublicApis.join(', '))}</div>
              </div>
            `
            : ''
        }
      </div>
    `;
  }

  if (activeInspectorTab === 'traceability') {
    const tr = loadedTraceabilityByTask[task.taskId] ?? task.traceability;
    if (!tr) {
      return `<div class="text-xs text-[#94A3B8]">Traceability matrix not available for this task.</div>`;
    }
    return `
      <div class="space-y-4 text-xs">
        <div class="flex flex-wrap items-center gap-4 bg-[#080E18] border border-[#253144] rounded p-3">
          <span>Structural Coverage: <span class="font-mono text-[#22C55E]">${Math.round(tr.coverageRatio * 100)}%</span></span>
          <span>Unmapped Reqs: <span class="font-mono text-[#F8FAFC]">${tr.unmappedRequirements?.length ?? 0}</span></span>
          <span>Unjustified Tests: <span class="font-mono text-[#F8FAFC]">${tr.unjustifiedTests?.length ?? 0}</span></span>
        </div>
        ${tr.verificationLimitation ? `<div class="text-[#F59E0B]">${escapeHtml(tr.verificationLimitation)}</div>` : ''}
        <div class="overflow-x-auto border border-[#253144] rounded">
          <table class="w-full text-left border-collapse">
            <thead>
              <tr class="border-b border-[#253144] bg-[#131E2E] text-[#94A3B8]">
                <th class="py-2 px-3">Requirement</th>
                <th class="py-2 px-3">Mapped Tests</th>
                <th class="py-2 px-3">Patch Files</th>
                <th class="py-2 px-3">Status</th>
              </tr>
            </thead>
            <tbody class="divide-y divide-[#253144]/60 bg-[#080E18]">
              ${tr.mappings
                .map(
                  (m) => `
                <tr>
                  <td class="py-2 px-3 font-mono text-[#38BDF8] whitespace-nowrap">${escapeHtml(m.requirementId)}</td>
                  <td class="py-2 px-3 font-mono text-[#F8FAFC]">${escapeHtml(m.testIdentifiers.join(', '))}</td>
                  <td class="py-2 px-3 font-mono text-[#94A3B8]">${escapeHtml(m.patchFiles.join(', '))}</td>
                  <td class="py-2 px-3 whitespace-nowrap">${renderStatusText(m.reviewStatus ?? m.status, m.status === 'PASSED' ? 'success' : 'warning')}</td>
                </tr>
              `,
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  // validation (Static Gate) tab
  const sv = loadedStaticByTask[task.taskId] ?? task.staticValidation;
  if (!sv) {
    return `<div class="text-xs text-[#94A3B8]">Static validation report not available for this task.</div>`;
  }
  return `
    <div class="space-y-4 text-xs">
      <div class="flex flex-wrap items-center gap-4 bg-[#080E18] border border-[#253144] rounded p-3">
        <span>Static Gate: ${renderStatusText(sv.overallStatus, sv.overallStatus === 'PASSED' ? 'success' : 'error')}</span>
        <span>Python AST: <span class="font-mono text-[#F8FAFC]">${sv.pythonAstChecked ? 'CHECKED' : 'NOT_CHECKED'}</span></span>
        <span>Patch Apply: <span class="font-mono text-[#F8FAFC]">${sv.patchApplyChecked ? 'CHECKED' : 'NOT_CHECKED'}</span></span>
        <span>Harbor Runtime: <span class="font-mono text-[#F59E0B]">${task.validation?.executedAt ? `EXECUTED (${formatIsoShort(task.validation.executedAt)})` : 'NOT_RUN'}</span></span>
      </div>
      <div class="overflow-x-auto border border-[#253144] rounded">
        <table class="w-full text-left border-collapse">
          <thead>
            <tr class="border-b border-[#253144] bg-[#131E2E] text-[#94A3B8]">
              <th class="py-2 px-3">Check</th>
              <th class="py-2 px-3">Severity</th>
              <th class="py-2 px-3">Status</th>
              <th class="py-2 px-3">Details</th>
            </tr>
          </thead>
          <tbody class="divide-y divide-[#253144]/60 bg-[#080E18]">
            ${sv.checks
              .map(
                (chk) => `
              <tr>
                <td class="py-2 px-3 font-mono text-[#F8FAFC] whitespace-nowrap">${escapeHtml(chk.checkId)}</td>
                <td class="py-2 px-3 font-mono text-[#94A3B8]">${escapeHtml(chk.severity)}</td>
                <td class="py-2 px-3 whitespace-nowrap">${renderStatusText(
                  chk.status,
                  chk.status === 'PASSED' ? 'success' : chk.status === 'NOT_PERFORMED' ? 'warning' : 'error',
                )}</td>
                <td class="py-2 px-3 text-[#94A3B8]">${escapeHtml(chk.details)}</td>
              </tr>
            `,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

export function attachTasksHandlers(root: HTMLElement, store: AppStore, refreshAll: () => Promise<void>): void {
  const search = root.querySelector<HTMLInputElement>('#task-search-input');
  search?.addEventListener('input', () => {
    taskSearch = search.value;
    store.setState({});
  });

  const filter = root.querySelector<HTMLSelectElement>('#task-cert-filter');
  filter?.addEventListener('change', () => {
    certFilter = filter.value as CertificationState | 'ALL';
    store.setState({});
  });

  const sort = root.querySelector<HTMLSelectElement>('#task-sort-select');
  sort?.addEventListener('change', () => {
    sortOrder = sort.value as 'newest' | 'title';
    store.setState({});
  });

  root.querySelectorAll<HTMLElement>('[data-select-task]').forEach((btn) => {
    btn.addEventListener('click', () => {
      selectedTaskId = btn.getAttribute('data-select-task');
      store.setState({});
    });
  });

  root.querySelectorAll<HTMLElement>('[data-inspector-tab]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const next = btn.getAttribute('data-inspector-tab') as InspectorTab | null;
      const taskId = btn.getAttribute('data-task-id');
      if (!next || !taskId) return;
      activeInspectorTab = next;

      try {
        if (next === 'novelty' && !loadedNoveltyByTask[taskId]) {
          loadedNoveltyByTask[taskId] = await apiClient.getTaskNovelty(taskId);
        } else if (next === 'traceability' && !loadedTraceabilityByTask[taskId]) {
          loadedTraceabilityByTask[taskId] = await apiClient.getTaskTraceability(taskId);
        } else if (next === 'validation' && !loadedStaticByTask[taskId]) {
          loadedStaticByTask[taskId] = await apiClient.getTaskStaticValidation(taskId);
        } else if (next === 'passport') {
          loadedPassportsByTask[taskId] = await apiClient.getPassport(taskId);
        }
      } catch {
        // Fallback to embedded task fields
      }

      store.setState({});
    });
  });

  root.querySelectorAll<HTMLElement>('[data-action="evaluate-quality"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const taskId = btn.getAttribute('data-task-id');
      if (!taskId) return;
      try {
        const res = await apiClient.evaluateTaskQuality(taskId);
        store.notify(
          res.certificationState === 'CERTIFIED' ? 'success' : 'info',
          `Quality Index=${res.qualityEvaluation.qualityIndex ?? 'N/A'} · State=${res.certificationState}`,
        );
        await refreshAll();
        loadedPassportsByTask[taskId] = await apiClient.getPassport(taskId).catch(() => loadedPassportsByTask[taskId]);
        store.setState({});
      } catch (err) {
        store.notify('error', err instanceof Error ? err.message : 'Quality evaluation failed.');
      }
    });
  });

  root.querySelectorAll<HTMLElement>('[data-action="verify-passport"]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const taskId = btn.getAttribute('data-task-id');
      if (!taskId) return;
      try {
        const check = await apiClient.verifyPassport(taskId);
        loadedPassportsByTask[taskId] = check;
        store.notify(
          check.stale ? 'error' : check.valid ? 'success' : 'warning',
          check.stale
            ? `Passport STALE: ${check.reasons.join(' ')}`
            : check.valid
              ? 'Passport SHA-256 & package hashes verified intact.'
              : `Assessment report verified intact (not yet CERTIFIED).`,
        );
        store.setState({});
      } catch (err) {
        store.notify('warning', err instanceof Error ? err.message : 'Passport verification unavailable.');
      }
    });
  });

  root.querySelectorAll<HTMLElement>('[data-load-task-file]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const taskId = btn.getAttribute('data-task-id');
      const filePath = btn.getAttribute('data-load-task-file');
      if (!taskId || !filePath) return;
      try {
        const res = await apiClient.getTaskFile(taskId, filePath);
        loadedFilesByTask[taskId] = {
          ...(loadedFilesByTask[taskId] ?? {}),
          [filePath]: res.content,
        };
        store.setState({});
      } catch (err) {
        store.notify('error', err instanceof Error ? err.message : 'Failed to load task file.');
      }
    });
  });
}
