import { SCHEMA_VERSION } from '../../shared/constants/index.ts';
import { assertValidContract } from '../../shared/schemas/index.ts';
import type {
  BehavioralSignature,
  DiversityComparisonEntry,
  DiversityMatrix,
} from '../../shared/types/index.ts';

export interface DiversityCandidateInput {
  candidateId: string;
  title: string;
  summary: string;
  signature: BehavioralSignature;
  requirementTexts: string[];
}

function normalizeList(items: string[]): string[] {
  return Array.from(
    new Set(
      items
        .map((s) => s.trim().toLowerCase())
        .filter((s) => s.length > 0),
    ),
  ).sort();
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9_]+/)
    .filter((t) => t.length >= 3);
}

function jaccard(a: string[], b: string[]): number {
  const setA = new Set(a);
  const setB = new Set(b);
  if (setA.size === 0 && setB.size === 0) return 0;
  if (setA.size === 0 || setB.size === 0) return 0;
  let intersection = 0;
  for (const item of setA) {
    if (setB.has(item)) intersection += 1;
  }
  return intersection / (setA.size + setB.size - intersection);
}

function tfidfCosine(docA: string[], docB: string[], corpus: string[][]): number {
  if (docA.length === 0 || docB.length === 0) return 0;
  const vocab = new Set([...docA, ...docB]);
  const nDocs = Math.max(2, corpus.length);

  const idf = (term: string): number => {
    let df = 0;
    for (const d of corpus) {
      if (d.includes(term)) df += 1;
    }
    return Math.log((nDocs + 1) / (df + 1)) + 1;
  };

  const tf = (doc: string[], term: string): number => {
    let count = 0;
    for (const t of doc) {
      if (t === term) count += 1;
    }
    return count / doc.length;
  };

  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (const term of vocab) {
    const w = idf(term);
    const va = tf(docA, term) * w;
    const vb = tf(docB, term) * w;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  if (normA === 0 || normB === 0) return 0;
  return dot / (Math.sqrt(normA) * Math.sqrt(normB));
}

export class DiversityEngine {
  public normalizeSignature(sig: BehavioralSignature): BehavioralSignature {
    return {
      behavioralDomain: sig.behavioralDomain.trim().toLowerCase(),
      affectedModules: normalizeList(sig.affectedModules),
      affectedPublicApis: normalizeList(sig.affectedPublicApis),
      userVisibleOperation: sig.userVisibleOperation.trim(),
      inputConditions: normalizeList(sig.inputConditions),
      stateTransitions: normalizeList(sig.stateTransitions),
      expectedOutputs: normalizeList(sig.expectedOutputs),
      interactionConstraints: normalizeList(sig.interactionConstraints),
      acceptanceCategories: normalizeList(sig.acceptanceCategories),
    };
  }

  public comparePair(
    a: DiversityCandidateInput,
    b: DiversityCandidateInput,
    corpusTokens: string[][],
    threshold: number,
  ): DiversityComparisonEntry {
    const sigA = this.normalizeSignature(a.signature);
    const sigB = this.normalizeSignature(b.signature);

    const sameDomain = sigA.behavioralDomain === sigB.behavioralDomain;

    // 1. Structural behavioral signature similarity
    const opTokensA = tokenize(sigA.userVisibleOperation);
    const opTokensB = tokenize(sigB.userVisibleOperation);
    const sigParts = [
      sameDomain ? 1 : 0,
      jaccard(opTokensA, opTokensB),
      jaccard(sigA.inputConditions, sigB.inputConditions),
      jaccard(sigA.stateTransitions, sigB.stateTransitions),
      jaccard(sigA.expectedOutputs, sigB.expectedOutputs),
      jaccard(sigA.interactionConstraints, sigB.interactionConstraints),
      jaccard(sigA.acceptanceCategories, sigB.acceptanceCategories),
    ];
    const signatureOverlapScore = sigParts.reduce((acc, v) => acc + v, 0) / sigParts.length;

    // 2. Lexical TF-IDF cosine similarity across title, summary, operation, and requirements
    const docA = tokenize([a.title, a.summary, sigA.userVisibleOperation, ...a.requirementTexts].join(' '));
    const docB = tokenize([b.title, b.summary, sigB.userVisibleOperation, ...b.requirementTexts].join(' '));
    const lexicalSimilarityScore = tfidfCosine(docA, docB, corpusTokens);

    // 3. API & module overlap
    const modOverlap = jaccard(sigA.affectedModules, sigB.affectedModules);
    const apiOverlap = jaccard(sigA.affectedPublicApis, sigB.affectedPublicApis);
    const apiModuleOverlapScore = 0.45 * modOverlap + 0.55 * apiOverlap;

    // 4. Behavioral rule comparison (constraints + state transitions + outputs tokenized)
    const ruleTokensA = tokenize(
      [...sigA.inputConditions, ...sigA.stateTransitions, ...sigA.expectedOutputs, ...sigA.interactionConstraints].join(' '),
    );
    const ruleTokensB = tokenize(
      [...sigB.inputConditions, ...sigB.stateTransitions, ...sigB.expectedOutputs, ...sigB.interactionConstraints].join(' '),
    );
    const behavioralRuleOverlapScore = jaccard(ruleTokensA, ruleTokensB);

    let compositeSimilarityScore =
      0.30 * signatureOverlapScore +
      0.30 * lexicalSimilarityScore +
      0.25 * apiModuleOverlapScore +
      0.15 * behavioralRuleOverlapScore;

    // Catch renamed operations or cosmetic constant tweaks targeting the same API & operation
    const renamedDuplicate =
      apiOverlap >= 0.7 && (lexicalSimilarityScore >= 0.55 || behavioralRuleOverlapScore >= 0.55);
    if (renamedDuplicate) {
      compositeSimilarityScore = Math.max(compositeSimilarityScore, threshold + 0.02);
    }

    const flaggedTooSimilar = compositeSimilarityScore >= threshold;
    const rationale = flaggedTooSimilar
      ? renamedDuplicate
        ? 'Flagged near-duplicate API and behavioral rules (likely renamed/reworded variant).'
        : `Composite similarity ${compositeSimilarityScore.toFixed(3)} meets/exceeds threshold ${threshold.toFixed(2)}.`
      : `Distinct behavioral profile (composite=${compositeSimilarityScore.toFixed(3)} < ${threshold.toFixed(2)}).`;

    return {
      candidateA: a.candidateId,
      candidateB: b.candidateId,
      signatureOverlapScore: Number(signatureOverlapScore.toFixed(4)),
      lexicalSimilarityScore: Number(lexicalSimilarityScore.toFixed(4)),
      apiModuleOverlapScore: Number(apiModuleOverlapScore.toFixed(4)),
      behavioralRuleOverlapScore: Number(behavioralRuleOverlapScore.toFixed(4)),
      compositeSimilarityScore: Number(Math.min(1, compositeSimilarityScore).toFixed(4)),
      sameDomain,
      flaggedTooSimilar,
      rationale,
    };
  }

  public evaluateAgainstAccepted(
    candidate: DiversityCandidateInput,
    accepted: DiversityCandidateInput[],
    threshold: number,
  ): {
    accepted: boolean;
    maxSimilarity: number;
    mostSimilarCandidateId: string | null;
    comparisons: DiversityComparisonEntry[];
    reason: string;
  } {
    if (accepted.length === 0) {
      return {
        accepted: true,
        maxSimilarity: 0,
        mostSimilarCandidateId: null,
        comparisons: [],
        reason: 'First candidate in run; accepted into diversity baseline.',
      };
    }

    const all = [candidate, ...accepted];
    const corpusTokens = all.map((c) =>
      tokenize([c.title, c.summary, c.signature.userVisibleOperation, ...c.requirementTexts].join(' ')),
    );

    const comparisons = accepted.map((other) => this.comparePair(candidate, other, corpusTokens, threshold));
    let worst = comparisons[0];
    for (const c of comparisons) {
      if (c.compositeSimilarityScore > worst.compositeSimilarityScore) {
        worst = c;
      }
    }

    const isRejected = comparisons.some((c) => c.flaggedTooSimilar);
    return {
      accepted: !isRejected,
      maxSimilarity: worst.compositeSimilarityScore,
      mostSimilarCandidateId: worst.candidateB,
      comparisons,
      reason: isRejected
        ? `Rejected for insufficient behavioral diversity vs ${worst.candidateB} (similarity=${worst.compositeSimilarityScore.toFixed(3)} >= ${threshold.toFixed(2)}): ${worst.rationale}`
        : `Accepted: max similarity to prior candidates is ${worst.compositeSimilarityScore.toFixed(3)} (< ${threshold.toFixed(2)}).`,
    };
  }

  public buildMatrix(
    runId: string,
    candidates: DiversityCandidateInput[],
    threshold: number,
  ): DiversityMatrix {
    const acceptedList: DiversityCandidateInput[] = [];
    const acceptedCandidateIds: string[] = [];
    const rejectedCandidateIds: string[] = [];
    const decisions: DiversityMatrix['decisions'] = [];
    const pairwiseComparisons: DiversityComparisonEntry[] = [];

    const corpusTokens = candidates.map((c) =>
      tokenize([c.title, c.summary, c.signature.userVisibleOperation, ...c.requirementTexts].join(' ')),
    );

    for (let i = 0; i < candidates.length; i++) {
      const cand = candidates[i];
      const evalRes = this.evaluateAgainstAccepted(cand, acceptedList, threshold);
      for (let j = i + 1; j < candidates.length; j++) {
        pairwiseComparisons.push(this.comparePair(cand, candidates[j], corpusTokens, threshold));
      }
      if (evalRes.accepted) {
        acceptedList.push(cand);
        acceptedCandidateIds.push(cand.candidateId);
        decisions.push({
          candidateId: cand.candidateId,
          title: cand.title,
          domain: cand.signature.behavioralDomain,
          decision: 'ACCEPTED',
          maxSimilarityToAccepted: evalRes.maxSimilarity,
          mostSimilarCandidateId: evalRes.mostSimilarCandidateId,
          reason: evalRes.reason,
        });
      } else {
        rejectedCandidateIds.push(cand.candidateId);
        decisions.push({
          candidateId: cand.candidateId,
          title: cand.title,
          domain: cand.signature.behavioralDomain,
          decision: 'REJECTED',
          maxSimilarityToAccepted: evalRes.maxSimilarity,
          mostSimilarCandidateId: evalRes.mostSimilarCandidateId,
          reason: evalRes.reason,
        });
      }
    }

    const matrix: DiversityMatrix = {
      schemaVersion: SCHEMA_VERSION,
      runId,
      diversityThreshold: threshold,
      acceptedCandidateIds,
      rejectedCandidateIds,
      decisions,
      pairwiseComparisons,
      generatedAt: new Date().toISOString(),
    };
    assertValidContract('DiversityMatrix', matrix);
    return matrix;
  }
}
