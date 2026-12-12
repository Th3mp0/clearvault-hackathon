
import { catalogReasons } from './catalogdecision';
import type { DecisionInput, DecisionReason, DecisionResult, EvidenceGap, Verdict } from './interfaces';



export const POLICY = { quarantineAt: 50, reviewAt: 25 } as const;

const GAP_INFO: Record<EvidenceGap, { source: DecisionReason['source']; message: string; overridable: boolean }> = {
  DAW_NOT_RECOGNIZED: { source: 'daw_project', message: 'DAW-ul declarat nu este recunoscut.', overridable: true },
  STEMS_INCOMPLETE: { source: 'null_test', message: 'Sunt furnizate mai puțin de 4 stem-uri.', overridable: true },
  MASTER_NOT_MATCHING_ORIGINAL: { source: 'fingerprint', message: 'Masterul nu corespunde demo-ului original (fingerprint diferit).', overridable: true },
  KYC_NOT_ACCEPTED: { source: 'kyc', message: 'Declarația KYC anti-clonare nu a fost acceptată.', overridable: false },
  NULL_TEST_FAILED: { source: 'null_test', message: 'Suma stem-urilor nu se potrivește cu piesa (null test eșuat).', overridable: true },
  NULL_TEST_INCONCLUSIVE: { source: 'null_test', message: 'Null test-ul nu a putut fi rulat (fișiere nedecodabile).', overridable: true },
  DAW_PROJECT_MISSING: { source: 'daw_project', message: 'Fișierul de proiect DAW lipsește.', overridable: true },
  DAW_PROJECT_INVALID: { source: 'daw_project', message: 'Fișierul de proiect DAW nu are o structură validă.', overridable: true },
  DAW_PROJECT_UNVERIFIED: { source: 'daw_project', message: 'Formatul proiectului DAW nu poate fi verificat automat.', overridable: true },
  DAW_MISMATCH: { source: 'daw_project', message: 'DAW-ul declarat diferă de cel detectat în fișierul de proiect.', overridable: true },
};

export function decide(input: DecisionInput): DecisionResult {
  const { ai, metadata, nullTest, evidenceGaps, review } = input;
  const reasons: DecisionReason[] = [];

  if (ai.trackScore >= POLICY.quarantineAt) {
    reasons.push({
      code: 'AI_SCORE_HIGH',
      severity: 'block',
      source: 'ai_detection',
      message: `Scor AI ${ai.trackScore}/100, peste pragul de carantină (${POLICY.quarantineAt}).`,
      overridable: false,
    });
  } else if (ai.trackScore >= POLICY.reviewAt) {
    reasons.push({
      code: 'AI_SCORE_ELEVATED',
      severity: 'review',
      source: 'ai_detection',
      message: `Scor AI ${ai.trackScore}/100, în zona de verificare manuală.`,
      overridable: true,
    });
  }

  for (const f of metadata.findings) {
    reasons.push({
      code: f.code,
      severity: f.severity === 'critical' ? 'block' : f.severity === 'warning' ? 'review' : 'info',
      source: 'metadata',
      message: `${f.filename}: ${f.detail}`,
      overridable: f.severity !== 'critical',
    });
  }

  for (const gap of evidenceGaps) {
    const info = GAP_INFO[gap];
    reasons.push({ code: gap, severity: 'review', source: info.source, message: info.message, overridable: info.overridable });
  }

  reasons.push(...catalogReasons(input.catalog));

  if (nullTest.verdict === 'partial') {
    reasons.push({
      code: 'NULL_TEST_PARTIAL',
      severity: 'info',
      source: 'null_test',
      message: 'Null test parțial: normal pentru un master cu limiter și EQ.',
      overridable: true,
    });
  }
  if (ai.isSimulation) {
    reasons.push({
      code: 'AI_DETECTION_SIMULATED',
      severity: 'info',
      source: 'ai_detection',
      message: `Scorul AI provine din simulatorul ${ai.modelVersion}, nu dintr-un model real.`,
      overridable: true,
    });
  }

  const blocked = reasons.some((r) => r.severity === 'block');
  const pending = reasons.filter((r) => r.severity === 'review');
  const reviewLiftsAll = pending.every((r) => r.overridable);

  let verdict: Verdict;
  let basis: DecisionResult['basis'];

  if (blocked) {
    verdict = 'quarantined';
    basis = 'blocked';
    if (review) {
      reasons.push({
        code: 'REVIEW_CANNOT_LIFT_QUARANTINE',
        severity: 'info',
        source: 'human_review',
        message: 'Aprobarea umană nu poate ridica o carantină AI.',
        overridable: false,
      });
    }
  } else if (pending.length > 0) {
    if (review && reviewLiftsAll) {
      verdict = 'verified';
      basis = 'human_review';
      reasons.push({
        code: 'HUMAN_REVIEW_APPROVED',
        severity: 'info',
        source: 'human_review',
        message: `Aprobat manual de ${review.reviewer} la ${review.approvedAt}.`,
        overridable: false,
      });
    } else {
      verdict = 'needs_review';
      basis = 'automatic';
    }
  } else {
    verdict = 'verified';
    basis = 'automatic';
  }

  return {
    policyVersion: 'clearvault-policy-v1',
    verdict,
    basis,
    reasons,
    canSendToPayment: verdict === 'verified',
    requiresHumanReview: verdict === 'needs_review',
    aiScore: ai.trackScore,
    isSimulation: ai.isSimulation,
    review: review ?? null,
  };
}