import type { StemTrack } from "../../types";
import type { fingerprintForManifest } from "./audiofingerprint";
import type { CatalogCertificateSummary, CatalogScanOutcome, CatalogScanProgress } from "./catalogscan";

export interface AudioFingerprint {
  algorithm: 'clearvault-fp-v1';
  sampleRate: number;
  durationSec: number;
  frames: Uint32Array;
  digest: string;
}

export interface FingerprintComparison {
  bitErrorRate: number;
  offsetFrames: number;
  comparedFrames: number;
  isSameRecording: boolean;
}

export interface TimestampAttestation {
  scheme: 'clearvault-signed-chain-v1';
  trustLevel: 'rfc3161_tsa' | 'self_attested';
  bundleDigest: string;
  clientTime: string;
  serverTime: string | null;
  previousEntryDigest: string | null;
  entryDigest: string;
  signature: string;
  publicKeyJwk: JsonWebKey;
  // Câmpuri noi RFC 3161 TSA (prezente când trustLevel === 'rfc3161_tsa')
  tsaAuthority?: string;
  tsaTokenBase64?: string;
  tsaCertifiedTime?: string;
}

export interface AudioVerificationInput {
  originalMp3File: File;
  masteredFile: File;// ex: 'Ableton Live 12', 'Logic Pro', 'FL Studio', 'Pro Tools'
  stems: StemTrack[];
  simulateAiClone?: boolean; // Optional: flag pentru butonul "Simulate AI Voice Clone Quarantine"
  kycAccepted: boolean;
  kycAcceptedAt: string | null; // setat în UI la bifarea checkbox-ului
  stemFiles: File[];                 // dacă StemTrack conține File: stems.map((s) => s.file)
  dawName: string;
  dawProjectFile: File | null;
  reviewDecision?: ReviewDecision | null; // setat doar după aprobarea unui reviewer
  catalogScanConsent: boolean;       // checkbox in the UI
  simulateCatalogMatch?: boolean;    // stage demo button, mock backend only
  onCatalogProgress?: (p: CatalogScanProgress) => void;
}


export interface AudioVerificationResult {
  originalSha256Hash: string;
  masteredSha256Hash: string;
  isAiQuarantined: boolean;
  c2paVerified: boolean;
  evidenceGaps: EvidenceGap[];
  verdict: Verdict;
  timestamp: TimestampAttestation | null;
  nullTest: NullTestResult;
  dawProject: DawProjectAnalysis | null;
  metadata: MetadataScanResult;
  aiDetection: AiDetectionResult;
  decision: DecisionResult;
  certificate: SignedCertificate;
  catalog: CatalogScanOutcome;
}

export type Verdict = 'verified' | 'needs_review' | 'quarantined';

export type EvidenceGap =
  | 'DAW_NOT_RECOGNIZED'
  | 'STEMS_INCOMPLETE'
  | 'MASTER_NOT_MATCHING_ORIGINAL'
  | 'KYC_NOT_ACCEPTED'
  | 'NULL_TEST_FAILED'
  | 'NULL_TEST_INCONCLUSIVE'
  | 'DAW_PROJECT_MISSING'
  | 'DAW_PROJECT_INVALID'
  | 'DAW_PROJECT_UNVERIFIED'
  | 'DAW_MISMATCH';

export interface FileProof {
  filename: string;
  sizeBytes: number;
  sha256: string;
  fingerprint: ReturnType<typeof fingerprintForManifest>;
}

export interface StemProof {
  name: string;
  sha256: string | null; // null dacă StemTrack nu conține fișierul
}

export interface ProofEvidence {
  schemaVersion: 1;
  createdAt: string; // ISO

  // 1. Fișiere
  original: FileProof;
  master: FileProof;
  masterMatch: {
    bitErrorRate: number;
    offsetFrames: number;
    isSameRecording: boolean;
  };

  // 2. Producție
  production: {
    daw: string;
    stems: StemProof[];
  };

  // 3. Declarație KYC
  kyc: {
    accepted: boolean;
    acceptedAt: string | null;
    statement: string;
  };

  // 4. Detecție AI (simulată în demo)
  aiDetection: {
    score: number; // 0..100
    isSimulation: boolean;
    modelVersion: string;
    windowScores: { startSec: number; endSec: number; score: number }[];
  };

  // 5. Timestamp semnat
  timestamp: TimestampAttestation | null;

  // 6. Rezultat final
  evidenceGaps: EvidenceGap[];
  verdict: Verdict;
  c2paVerified: boolean;
  c2paManifest: Record<string, unknown> | null;
}

export interface ProvenanceBundleInput {
  originalSha256: string;
  masteredSha256: string;
  originalFingerprintDigest: string;
  masteredFingerprintDigest: string;
  kycDeclarationAccepted: boolean;
  kycAcceptedAt: string;
}

export type NullTestLevel = 'strong' | 'partial' | 'fail';

export interface NullTestWindow {
  startSec: number;
  endSec: number;
  depthDb: number;
}

export interface NullTestTargetResult {
  label: 'original' | 'master';
  lagSamples: number;
  gain: number;
  correlation: number;
  nullDepthDb: number;
  level: NullTestLevel;
  windows: NullTestWindow[];
}

export interface NullTestStemInfo {
  filename: string;
  durationSec: number;
  rmsDb: number;
  isSilent: boolean;
  durationMatchesTarget: boolean;
}

export interface NullTestResult {
  algorithm: 'clearvault-nulltest-v1';
  sampleRateHz: number;
  stems: NullTestStemInfo[];
  targets: NullTestTargetResult[];
  verdict: NullTestLevel | 'inconclusive';
  note: string | null;
}

export interface NullTestTarget {
  label: 'original' | 'master';
  file: File;
}

export type DawProjectFormat = 'ableton' | 'fl_studio' | 'reaper' | 'logic' | 'unverifiable';

export interface DawProjectAnalysis {
  filename: string;
  sizeBytes: number;
  sha256: string;
  format: DawProjectFormat;
  structureValid: boolean;
  detectedDaw: string | null;
  detectedVersion: string | null;
  trackCount: number | null;
  details: string;
}
export type FindingSeverity = 'info' | 'warning' | 'critical';

export type FindingCode =
  | 'AI_GENERATOR_TAG'
  | 'AI_SOURCE_DECLARED'
  | 'AI_SOURCE_COMPOSITE'
  | 'STEM_SEPARATION_TOOL'
  | 'ASSISTIVE_AI_TOOL'
  | 'C2PA_MANIFEST_PRESENT'
  | 'METADATA_UNREADABLE';

export interface MetadataFinding {
  code: FindingCode;
  severity: FindingSeverity;
  filename: string;
  field: string;
  value: string;
  detail: string;
}

export interface MetadataFileScan {
  filename: string;
  container: 'mp3' | 'wav' | 'unknown';
  fields: Record<string, string>;
  c2paManifestPresent: boolean;
}

export interface MetadataScanResult {
  algorithm: 'clearvault-metascan-v1';
  files: MetadataFileScan[];
  findings: MetadataFinding[];
  verdict: 'ai_declared' | 'suspicious' | 'no_signals';
  watermarkDetection: { status: 'not_available'; note: string };
}

export interface Signature {
  label: string;
  pattern: RegExp;
  kind: 'generator' | 'separator' | 'assistive';
}

export interface ParsedMeta {
  container: 'mp3' | 'wav';
  fields: Record<string, string>;
  raw: string;
  c2pa: boolean;
}
export interface AiDetectionResult {
  trackScore: number; // 0..100
  windowScores: { startSec: number; endSec: number; score: number }[];
  modelVersion: string;
  isSimulation: boolean;
}

export interface ReviewDecision {
  reviewer: string;
  approvedAt: string;
  note: string;
}

export type ReasonSeverity = 'block' | 'review' | 'info';

export interface DecisionReason {
  code: string;
  severity: ReasonSeverity;
  source: 'ai_detection' | 'metadata' | 'null_test' | 'daw_project' | 'fingerprint' | 'kyc' | 'human_review' | 'catalog';
  message: string;
  overridable: boolean;
}

export interface DecisionResult {
  policyVersion: 'clearvault-policy-v1';
  verdict: Verdict;
  basis: 'automatic' | 'human_review' | 'blocked';
  reasons: DecisionReason[];
  canSendToPayment: boolean;
  requiresHumanReview: boolean;
  aiScore: number;
  isSimulation: boolean;
  review: ReviewDecision | null;
}

export interface DecisionInput {
  ai: AiDetectionResult;
  metadata: MetadataScanResult;
  nullTest: NullTestResult;
  dawProject: DawProjectAnalysis | null;
  evidenceGaps: EvidenceGap[];
  review: ReviewDecision | null;
  catalog: CatalogScanOutcome;   // <-- nou
}
export interface CertificatePayload {
  type: 'clearvault-proof-certificate-v1';
  trustLevel: 'platform_signed_demo';
  issuedAt: string;
  subject: {
    originalSha256: string;
    masteredSha256: string;
    originalFingerprintDigest: string;
    masteredFingerprintDigest: string;
    dawProjectSha256: string | null;
  };
  decision: {
    verdict: DecisionResult['verdict'];
    basis: DecisionResult['basis'];
    policyVersion: DecisionResult['policyVersion'];
    humanVerifiedBadge: boolean;
    reasons: { code: string; severity: string; source: string; message: string }[];
    evidenceGaps: string[];
    review: DecisionResult['review'];
  };
  checks: {
    masterMatch: { bitErrorRate: number; offsetFrames: number; isSameRecording: boolean };
    nullTest: { verdict: NullTestResult['verdict']; stemCount: number; depthsDb: { label: string; depthDb: number }[] };
    dawProject: { filename: string; format: string; structureValid: boolean; detectedDaw: string | null; detectedVersion: string | null } | null;
    metadata: { verdict: MetadataScanResult['verdict']; findingCodes: string[]; watermarkDetection: string };
    aiDetection: { score: number; modelVersion: string; isSimulation: boolean; windowScores: AiDetectionResult['windowScores'] };
    kyc: { accepted: boolean; acceptedAt: string | null };
    catalogScan: CatalogCertificateSummary;
  };
  timestampEntryDigest: string | null;
  toolVersions: Record<string, string>;
  disclaimers: string[];
}

export interface SignedCertificate {
  certificateId: string;
  payload: CertificatePayload;
  payloadDigest: string;
  signature: string;
  algorithm: 'ECDSA-P256-SHA256';
  publicKeyJwk: JsonWebKey;
}

export interface CertificateInput {
  originalSha256: string;
  masteredSha256: string;
  originalFingerprintDigest: string;
  masteredFingerprintDigest: string;
  masterMatch: { bitErrorRate: number; offsetFrames: number; isSameRecording: boolean };
  nullTest: NullTestResult;
  dawProject: DawProjectAnalysis | null;
  metadata: MetadataScanResult;
  ai: AiDetectionResult;
  kycAccepted: boolean;
  kycAcceptedAt: string | null;
  timestamp: TimestampAttestation | null;
  decision: DecisionResult;
  evidenceGaps: string[];
  catalog: CatalogScanOutcome;
}
