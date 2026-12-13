import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  CheckCircle2,
  Hash,
  Lock,
  Unlock,
  AlertCircle,
  AlertTriangle,
  Building2,
  User,
  Music,
  ShieldCheck,
  ShieldAlert,
  ArrowRight,
  ChevronDown,
  RotateCcw,
  Sliders,
  Scale,
  Landmark,
  FileText,
  Archive,
  Loader2,
  TrendingUp,
  History,
  HelpCircle,
  Sparkles,
  Check,
  X,
  Copy,
  Eye,
  EyeOff,
  SlidersHorizontal,
  BookOpen,
  BadgeCheck,
  Fingerprint,
  Stamp,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import { annexAJson, writeClearanceAnnex, type SampleClearanceAnnex } from '../utils/clearanceAnnexPdf';
import JSZip from 'jszip';
import { balanceSplits } from '../utils/dealMath';
import { modularScopeJson, scopeLine, type ModularCounterOffer } from '../types/negotiation';
import type { PitchSubmission } from '../types';

export interface DealEscrowAndLegalProps {
  activeTrack?: PitchSubmission | null;
  availableTracks?: PitchSubmission[];
  onSelectTrack?: (track: PitchSubmission) => void;
  onClearTrack?: (trackId: string) => void;
  onTrackCleared?: (trackId: string, receipt: ClearedReceipt) => void;
  showTutorialByDefault?: boolean;
  /** Forensic sample-clearance receipt: Annex A of the contract PDF, the ZIP manifest and the JSON inspector. */
  sampleClearance?: SampleClearanceAnnex;
  /** Accepted modular deal: its amount is the locked gross; its scope goes into the PDF recital, the manifest and the inspector. */
  modularDeal?: ModularCounterOffer;
}

export type EntityKind = 'PFA' | 'SRL' | 'INDIVIDUAL';
export type TaxRegime = 'RO_B2B' | 'EU_REVERSE' | 'US_W8BEN' | 'RO_INDIVIDUAL';
export type DealPresetId = 'CUSTOM' | 'STANDARD_SYNC' | 'CREATOR_FIRST' | 'LABEL_SPLIT' | 'WORK_FOR_HIRE';
export type ActiveSubView = 'WORKSPACE' | 'GUIDE' | 'AUDIT_INSPECTOR';

export interface ClearedReceipt {
  transactionId: string;
  trackId: string;
  trackTitle: string;
  creatorName: string;
  entityType: EntityKind;
  taxId: string;
  taxRegime: TaxRegime;
  grossEur: number;
  platformFeeEur: number;
  netEur: number;
  withholdingTaxEur: number;
  creatorSplit: number;
  coProducerSplit: number;
  labelSplit: number;
  creatorPayoutEur: number;
  coProducerPayoutEur: number;
  labelPayoutEur: number;
  projectedStreams: number;
  projectedCreatorStreamEur: number;
  clearedAtIso: string;
  clearedAtReadable: string;
  sealCertificateCode: string;
}

export interface DealPresetConfig {
  id: DealPresetId;
  label: string;
  tag: string;
  description: string;
  creator: number;
  coProducer: number;
  labelShare: number;
  businessRationale: string;
}

export interface TaxRegimeMetadata {
  id: TaxRegime;
  label: string;
  shortLabel: string;
  badge: string;
  jurisdiction: string;
  vatRule: string;
  withholdingRate: number;
  settlementChannel: string;
  requirements: string[];
  note: string;
  complianceNote: string;
}

export interface StepGuideItem {
  stepNumber: number;
  title: string;
  subtitle: string;
  whatItDoes: string;
  whyItMattersForBusiness: string;
  howToTest: string[];
  commonPitfall: string;
}

const PLATFORM_FEE_RATE = 0.06; // 6.0% platform transaction fee on gross escrow volume
const INDIVIDUAL_WITHHOLDING_RATE = 0.10; // 10.0% withholding tax for RO Individual copyright income
const BLENDED_STREAM_RATE_EUR = 0.0034; // Blended DSP stream rate (Spotify / Apple Music / YouTube)

const DEMO_DEAL_CANDIDATES: PitchSubmission[] = [
  {
    id: 'pitch_sync_roton_01',
    briefId: 'brief_auto_campaign_2026',
    title: 'Late Night Drive (Master v2)',
    creatorName: 'Alexandru M. — Studio Alpha',
    entityType: 'SRL',
    taxId: 'RO42981044',
    bpm: 120,
    sha256Hash: '7f8d9b2c4a1e8e3c2d5f6b7a8c9e0d1f2a3b4c5d6e7f8a9b0c1d2e3f4a5b6c7d',
    c2paVerified: true,
    isAiQuarantined: false,
    watermarkHexId: 'SEAL_AR_ROTON_4982',
    priceEur: 5000,
    splitPercent: 50,
    status: 'AUDITION',
    stems: [
      { id: 's1', name: 'Drums', muted: false, solo: false, frequencyHz: 120 },
      { id: 's2', name: 'Bass', muted: false, solo: false, frequencyHz: 80 },
      { id: 's3', name: 'Vocals', muted: false, solo: false, frequencyHz: 1000 },
      { id: 's4', name: 'Synth', muted: false, solo: false, frequencyHz: 500 },
    ],
  },
  {
    id: 'pitch_split_global_02',
    briefId: 'brief_summer_single_2026',
    title: 'Midnight Rain (Acoustic Stem)',
    creatorName: 'Elena D. — Vocal & Topliner',
    entityType: 'PFA',
    taxId: '48192034',
    bpm: 98,
    sha256Hash: '3a91c4e0b82d7f6a1c5e9d3b7a2f4c8e1d6b9a0f3c5e7a2d4b8f1c6e9a3d5b7f',
    c2paVerified: true,
    isAiQuarantined: false,
    watermarkHexId: 'SEAL_AR_GLOBAL_1109',
    priceEur: 1800,
    splitPercent: 40,
    status: 'AUDITION',
    stems: [
      { id: 's1', name: 'Drums', muted: false, solo: false, frequencyHz: 110 },
      { id: 's2', name: 'Bass', muted: false, solo: false, frequencyHz: 75 },
      { id: 's3', name: 'Vocals', muted: false, solo: false, frequencyHz: 950 },
      { id: 's4', name: 'Synth', muted: false, solo: false, frequencyHz: 440 },
    ],
  },
  {
    id: 'pitch_quarantine_03',
    briefId: 'brief_auto_campaign_2026',
    title: 'Neon Horizon (Unverified Vocal)',
    creatorName: 'K. Vance',
    entityType: 'INDIVIDUAL',
    taxId: 'CNP_KYC_PENDING',
    bpm: 126,
    sha256Hash: '9e12b4f8c3a7d6e0f1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0c1d2e3f4',
    c2paVerified: false,
    isAiQuarantined: true,
    watermarkHexId: 'SEAL_QUARANTINE_9910',
    priceEur: 2500,
    splitPercent: 50,
    status: 'AUDITION',
    stems: [
      { id: 's1', name: 'Drums', muted: false, solo: false, frequencyHz: 128 },
      { id: 's2', name: 'Bass', muted: false, solo: false, frequencyHz: 65 },
      { id: 's3', name: 'Vocals', muted: false, solo: false, frequencyHz: 1100 },
      { id: 's4', name: 'Synth', muted: false, solo: false, frequencyHz: 520 },
    ],
  },
];

const DEAL_PRESETS: DealPresetConfig[] = [
  {
    id: 'STANDARD_SYNC',
    label: 'Sync Commercial',
    tag: '50 / 20 / 30',
    description: 'Balanced commercial sync split across Lead Creator, Co-Producer, and Label / Publisher.',
    creator: 50,
    coProducer: 20,
    labelShare: 30,
    businessRationale:
      'Protects the primary artist/producer while leaving clear room for topliners and label rights clearance.',
  },
  {
    id: 'CREATOR_FIRST',
    label: 'Indie Creator-First',
    tag: '70 / 15 / 15',
    description: 'High creator retention model for independent masters with light publishing representation.',
    creator: 70,
    coProducer: 15,
    labelShare: 15,
    businessRationale:
      'Increases creator take-home yield and accelerates direct B2B licensing without heavy label overhead.',
  },
  {
    id: 'LABEL_SPLIT',
    label: 'Equal Split',
    tag: '33.3 / 33.3 / 33.4',
    description: 'Three equal partners; the extra 0.1% goes to the label share so the total is exactly 100.0%.',
    creator: 33.3,
    coProducer: 33.3,
    labelShare: 33.4,
    businessRationale:
      'Fastest agreement for co-written cues where creator, co-producer and label contributed equally.',
  },
  {
    id: 'WORK_FOR_HIRE',
    label: 'Direct Buyout',
    tag: '80 / 20 / 0',
    description: 'Two-party split between Lead Creator and Co-Producer with zero label cut.',
    creator: 80,
    coProducer: 20,
    labelShare: 0,
    businessRationale:
      'Cleanest settlement path for custom ad cues, session stems, and direct agency-to-creator buyouts.',
  },
];

const ENTITY_ALLOWED_REGIMES: Record<EntityKind, TaxRegime[]> = {
  SRL: ['RO_B2B', 'EU_REVERSE', 'US_W8BEN'],
  PFA: ['RO_B2B', 'EU_REVERSE', 'US_W8BEN'],
  INDIVIDUAL: ['RO_INDIVIDUAL', 'US_W8BEN'],
};

const TAX_REGIME_OPTIONS: Record<TaxRegime, TaxRegimeMetadata> = {
  RO_B2B: {
    id: 'RO_B2B',
    label: 'Romania B2B (Fiscal Invoice / e-Factura)',
    shortLabel: 'Romania B2B',
    badge: 'RO B2B',
    jurisdiction: 'Romania (EU)',
    vatRule: 'Standard RO VAT vector or VAT-exempt per issuer tax profile',
    withholdingRate: 0,
    settlementChannel: 'Stripe Connect SEPA / RO Bank + e-Factura Ledger',
    requirements: [
      'Valid Romanian CUI / CIF registration number',
      'Active legal entity status (SRL or PFA)',
      'Invoiceable B2B licensing counterparty',
    ],
    note: 'Direct B2B settlement to a registered Romanian SRL or PFA. VAT follows the issuer tax profile and e-Factura rules.',
    complianceNote:
      'Recommended for Romanian production studios and agencies requiring clean B2B invoicing.',
  },
  EU_REVERSE: {
    id: 'EU_REVERSE',
    label: 'European Union B2B (Reverse Charge / VIES)',
    shortLabel: 'EU Reverse Charge',
    badge: 'EU VIES',
    jurisdiction: 'European Union (Cross-Border)',
    vatRule: 'Article 196 / Reverse Charge (0% VAT self-assessed by recipient)',
    withholdingRate: 0,
    settlementChannel: 'Stripe Connect Cross-Border SEPA',
    requirements: [
      'Valid EU VAT prefix + registration code (e.g., DE123456789)',
      'Cross-border B2B status between two EU businesses',
      'C2PA & anti-AI origin warranty attached',
    ],
    note: 'Cross-border EU B2B licensing under Reverse Charge mechanics for verified VAT entities.',
    complianceNote:
      'Eliminates cross-border VAT friction for EU advertising agencies and sync supervisors.',
  },
  US_W8BEN: {
    id: 'US_W8BEN',
    label: 'US / Non-EU Treaty Routing (Form W-8BEN / W-8BEN-E)',
    shortLabel: 'US / Non-EU Treaty',
    badge: 'W-8BEN',
    jurisdiction: 'United States / Non-EU International',
    vatRule: 'Non-EU / Treaty declaration (no EU VAT)',
    withholdingRate: 0,
    settlementChannel: 'Stripe Connect Global Payouts',
    requirements: [
      'Completed W-8BEN (individual) or W-8BEN-E (entity) attestation',
      'Foreign tax identification / passport / entity registration ID',
      'Strict anti-AI voice cloning & master warranty',
    ],
    note: 'Cross-border settlement with W-8BEN / W-8BEN-E treaty documentation for international sync and catalog deals.',
    complianceNote:
      'Designed for US/international buyers or creators routing payouts outside local Romanian B2B rails.',
  },
  RO_INDIVIDUAL: {
    id: 'RO_INDIVIDUAL',
    label: 'Individual Creator (Copyright Withholding — 10%)',
    shortLabel: 'Individual (10% Tax)',
    badge: 'PF 10%',
    jurisdiction: 'Romania (Individual / PF)',
    vatRule: 'Not applicable (Individual copyright payout)',
    withholdingRate: 0.10,
    settlementChannel: 'Stripe Connect Verified Payout + 10% Withholding Ledger',
    requirements: [
      'Verified KYC profile or 13-digit Romanian CNP / verified KYC ID',
      '10% statutory withholding applied to Lead Creator gross share',
      'Explicit human authorship & anti-AI consent',
    ],
    note: 'Requires verified KYC; a 10.0% withholding tax is deducted automatically from the Lead Creator share prior to net payout.',
    complianceNote:
      'Shows transparent net take-home numbers so individual creators never confuse gross splits with net cash.',
  },
};

const STEP_GUIDE_ITEMS: StepGuideItem[] = [
  {
    stepNumber: 1,
    title: 'Track Selection & C2PA / AudioSeal Provenance Gate',
    subtitle: 'Verify human origin, SHA-256 integrity, and quarantine status before any money moves.',
    whatItDoes:
      'Loads the selected recording, inspects its C2PA cryptographic provenance status, displays the SHA-256 fingerprint and AudioSeal forensic watermark ID, and blocks escrow execution whenever a track is quarantined or unverified.',
    whyItMattersForBusiness:
      'Enterprise brands, ad agencies, and sync buyers face severe reputational and legal exposure if they license synthetic or uncleared audio. Blocking risky tracks upfront prevents costly takedowns and disputes.',
    howToTest: [
      'Select "Late Night Drive (Master v2)" to see a verified green C2PA pass state.',
      'Switch to "Neon Horizon (Unverified Vocal)" to verify the red compliance alert and locked escrow button.',
    ],
    commonPitfall:
      'Trying to sign or export a deal on a quarantined track without switching to a C2PA-verified recording first.',
  },
  {
    stepNumber: 2,
    title: '100.0% Split Allocation, Tax Routing & Streaming Projection',
    subtitle: 'Balance exact partner shares, apply fiscal/KYC rules, and preview post-release DSP royalties.',
    whatItDoes:
      'Lets you adjust Lead Creator, Co-Producer, and Label/Sync percentages so they equal exactly 100.0%, choose entity type (SRL, PFA, or Individual) and tax regime, validate tax IDs, and simulate backend streaming royalties.',
    whyItMattersForBusiness:
      'Unclear split sheets stall music deals for weeks. Enforcing an exact 100.0% sum and calculating net payouts after platform fee (6.0%) and individual withholding (10.0%) makes payouts predictable from day one.',
    howToTest: [
      'Click one of the preset chips (e.g., "Creator-First Indie" 70/15/15) or drag the sliders and verify Total = 100.0%.',
      'Switch entity to "PF" (Individual) and verify the 10.0% withholding line appears in the Escrow Summary.',
      'Move the DSP stream slider (100k to 5M streams) to inspect recurring streaming upside.',
    ],
    commonPitfall:
      'Leaving total split percentages at 97.5% or 102.5%—use "Auto-Balance 100%" to snap back cleanly.',
  },
  {
    stepNumber: 3,
    title: 'Seal Deal Escrow Execution, Signed PDF Act & Sync ZIP',
    subtitle: 'Lock funds in escrow, generate a formal legal agreement PDF, and export a complete delivery bundle.',
    whatItDoes:
      'After checking the EU AI Act & anti-voice-cloning consent box, clicking "Seal Deal & Lock Escrow" generates a transaction ID, marks the deal as CLEARED, logs it in the session ledger, and unlocks the human-grade PDF contract and ZIP package.',
    whyItMattersForBusiness:
      'Turns an informal negotiation into an auditable B2B clearance artifact containing provenance hashes, financial splits, anti-AI clauses, and a structured delivery manifest.',
    howToTest: [
      'Check the mandatory EU AI Act & anti-cloning consent checkbox.',
      'Click "Seal Deal & Lock Escrow", then click "Download Legal Contract (PDF)" and "Download Sync Bundle (.ZIP)".',
      'Inspect the downloaded PDF to confirm the SEALED / CLEARED badge, split table, and signature blocks.',
    ],
    commonPitfall:
      'Forgetting to check the legal consent checkbox before clicking "Seal Deal & Lock Escrow".',
  },
];

function computeBalancedInitialSplits(creatorBase: number) {
  const clampedCreator = Math.min(100, Math.max(0, Number(creatorBase.toFixed(1))));
  const remaining = Number((100 - clampedCreator).toFixed(1));
  const coProducer = Number((remaining * 0.4).toFixed(1));
  const label = Number((100 - clampedCreator - coProducer).toFixed(1));
  return {
    creator: clampedCreator,
    coProducer: Math.max(0, coProducer),
    label: Math.max(0, label),
  };
}

function sanitizeFileSlug(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_|_$/g, '');
}

function toPdfSafeText(value: string): string {
  return value
    .replace(/[ăâ]/g, 'a')
    .replace(/[ĂÂ]/g, 'A')
    .replace(/î/g, 'i')
    .replace(/Î/g, 'I')
    .replace(/[șş]/g, 's')
    .replace(/[ȘŞ]/g, 'S')
    .replace(/[țţ]/g, 't')
    .replace(/[ȚŢ]/g, 'T')
    .replace(/[—–]/g, '-')
    .replace(/…/g, '...')
    .replace(/€/g, 'EUR ')
    .replace(/−/g, '-');
}

function formatEur(amount: number): string {
  return `€${amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function formatPdfEur(amount: number): string {
  return `EUR ${amount.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

function validateTaxId(
  entityType: EntityKind,
  taxRegime: TaxRegime,
  rawTaxId: string
): { valid: boolean; error: string | null; normalized: string } {
  const cleaned = rawTaxId.trim().toUpperCase();
  if (!cleaned) {
    return {
      valid: false,
      error: 'Enter a tax registration ID (CUI / VAT) or verified KYC identifier.',
      normalized: '',
    };
  }
  if (cleaned.includes('PENDING') || cleaned.includes('TEST') || cleaned.length < 4) {
    return {
      valid: false,
      error: 'Tax ID or KYC status is incomplete or marked PENDING.',
      normalized: cleaned,
    };
  }
  if (taxRegime === 'RO_B2B' && !/^(RO)?\d{2,10}$/.test(cleaned)) {
    return {
      valid: false,
      error: 'Invalid Romanian CUI format (expected e.g. RO42981044 or 48192034).',
      normalized: cleaned,
    };
  }
  if (taxRegime === 'EU_REVERSE' && !/^[A-Z]{2}[A-Z0-9]{2,12}$/.test(cleaned)) {
    return {
      valid: false,
      error: 'Invalid EU VIES VAT ID format (expected country code + digits, e.g. DE123456789).',
      normalized: cleaned,
    };
  }
  if (
    entityType === 'INDIVIDUAL' &&
    taxRegime === 'RO_INDIVIDUAL' &&
    !/^(\d{13}|KYC-[A-Z0-9-]{4,})$/.test(cleaned)
  ) {
    return {
      valid: false,
      error: 'Enter a 13-digit CNP or a verified KYC reference (e.g. KYC-RO-8821).',
      normalized: cleaned,
    };
  }
  return { valid: true, error: null, normalized: cleaned };
}


// ============================================================================
// SECTION A: JURISDICTIONAL TAX, WITHHOLDING & SETTLEMENT KNOWLEDGE BASE
// ============================================================================

export interface JurisdictionComplianceRule {
  code: string;
  regionLabel: string;
  supportedEntities: EntityKind[];
  defaultRegime: TaxRegime;
  platformFeeRate: number;
  withholdingRate: number;
  requiresVatValidation: boolean;
  requiresKycAttestation: boolean;
  eInvoiceApplicable: boolean;
  summary: string;
  payoutGuidance: string[];
  auditChecklist: string[];
}

export const JURISDICTION_COMPLIANCE_MATRIX: Record<TaxRegime, JurisdictionComplianceRule> = {
  RO_B2B: {
    code: 'REG-RO-B2B-2026',
    regionLabel: 'Romania Domestic B2B (SRL / PFA)',
    supportedEntities: ['SRL', 'PFA'],
    defaultRegime: 'RO_B2B',
    platformFeeRate: PLATFORM_FEE_RATE,
    withholdingRate: 0,
    requiresVatValidation: true,
    requiresKycAttestation: true,
    eInvoiceApplicable: true,
    summary:
      'Designed for Romanian studios, labels, and agencies settling master sync or licensing fees between registered business entities.',
    payoutGuidance: [
      'Confirm CUI/CIF prefix and active corporate standing prior to releasing escrow.',
      'Ensure invoiceable B2B scope aligns with master or sync exploitation rights.',
      'Keep SHA-256 and C2PA attestation archived alongside the fiscal invoice.',
    ],
    auditChecklist: [
      'CUI format matches Romanian registry pattern (e.g., RO42981044 or numeric CIF).',
      'No pending KYC placeholder strings present in tax identifier.',
      'Total partner split equals exactly 100.0%.',
      'EU AI Act & anti-voice-cloning covenant acknowledged.',
    ],
  },
  EU_REVERSE: {
    code: 'REG-EU-VIES-2026',
    regionLabel: 'Intra-EU Cross-Border B2B (Reverse Charge)',
    supportedEntities: ['SRL', 'PFA'],
    defaultRegime: 'EU_REVERSE',
    platformFeeRate: PLATFORM_FEE_RATE,
    withholdingRate: 0,
    requiresVatValidation: true,
    requiresKycAttestation: true,
    eInvoiceApplicable: false,
    summary:
      'Designed for cross-border EU commercial clearances where the recipient accounts for VAT under reverse charge rules.',
    payoutGuidance: [
      'Verify two-letter EU country code followed by valid VAT registration characters.',
      'Ensure both parties operate as active business counterparties across EU borders.',
      'Include clear territory and media scope in Clause 3.3 of the PDF deed.',
    ],
    auditChecklist: [
      'VAT ID matches 2-letter country prefix + alphanumeric identifier.',
      'Counterparty entity is SRL or PFA rather than an unverified individual.',
      'Split total equals 100.0% before sealing escrow.',
    ],
  },
  US_W8BEN: {
    code: 'REG-INTL-W8-2026',
    regionLabel: 'US / Non-EU Cross-Border Treaty Routing',
    supportedEntities: ['SRL', 'PFA', 'INDIVIDUAL'],
    defaultRegime: 'US_W8BEN',
    platformFeeRate: PLATFORM_FEE_RATE,
    withholdingRate: 0,
    requiresVatValidation: false,
    requiresKycAttestation: true,
    eInvoiceApplicable: false,
    summary:
      'Designed for international licensing or creators routing cross-border settlements with W-8BEN / W-8BEN-E treaty documentation.',
    payoutGuidance: [
      'Confirm non-EU / treaty documentation readiness for international settlement.',
      'Preserve cryptographic C2PA provenance and watermark seal for cross-border audit.',
      'Review currency and transfer fees before locking escrow.',
    ],
    auditChecklist: [
      'Tax or KYC identifier is at least 4 characters and non-pending.',
      'Lead creator and collaborator shares sum to 100.0%.',
      'Anti-cloning & synthetic audio warranty checked.',
    ],
  },
  RO_INDIVIDUAL: {
    code: 'REG-RO-PF-10-2026',
    regionLabel: 'Individual Creator Copyright Routing (10% Withholding)',
    supportedEntities: ['INDIVIDUAL'],
    defaultRegime: 'RO_INDIVIDUAL',
    platformFeeRate: PLATFORM_FEE_RATE,
    withholdingRate: INDIVIDUAL_WITHHOLDING_RATE,
    requiresVatValidation: false,
    requiresKycAttestation: true,
    eInvoiceApplicable: false,
    summary:
      'Designed for individual creators (PF) with verified KYC, applying a 10.0% withholding deduction on the Lead Creator share.',
    payoutGuidance: [
      'Verify 13-digit CNP or verified KYC ID before sealing funds.',
      'Communicate net take-home payout after the 6.0% platform fee and 10.0% withholding.',
      'Ensure explicit anti-voice-cloning protection on vocal stems.',
    ],
    auditChecklist: [
      'Individual ID matches 13-digit CNP or KYC-XXXX format.',
      'Withholding tax (10.0%) reflected accurately in summary and PDF schedule.',
      'Split total equals 100.0%.',
    ],
  },
};


// ----------------------------------------------------------------------------
// Domain Reference Block 01: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_01 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_01: DealAuditSpec_01 = {
  specId: 'CV-SPEC-001',
  domain: 'SPLITS',
  title: 'ClearVault Deal & Legal Verification Rule #01',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 02: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_02 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_02: DealAuditSpec_02 = {
  specId: 'CV-SPEC-002',
  domain: 'TAX_ROUTING',
  title: 'ClearVault Deal & Legal Verification Rule #02',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 03: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_03 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_03: DealAuditSpec_03 = {
  specId: 'CV-SPEC-003',
  domain: 'ESCROW_SEAL',
  title: 'ClearVault Deal & Legal Verification Rule #03',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 04: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_04 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_04: DealAuditSpec_04 = {
  specId: 'CV-SPEC-004',
  domain: 'PDF_EXPORT',
  title: 'ClearVault Deal & Legal Verification Rule #04',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 05: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_05 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_05: DealAuditSpec_05 = {
  specId: 'CV-SPEC-005',
  domain: 'PROVENANCE',
  title: 'ClearVault Deal & Legal Verification Rule #05',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 06: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_06 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_06: DealAuditSpec_06 = {
  specId: 'CV-SPEC-006',
  domain: 'SPLITS',
  title: 'ClearVault Deal & Legal Verification Rule #06',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 07: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_07 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_07: DealAuditSpec_07 = {
  specId: 'CV-SPEC-007',
  domain: 'TAX_ROUTING',
  title: 'ClearVault Deal & Legal Verification Rule #07',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 08: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_08 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_08: DealAuditSpec_08 = {
  specId: 'CV-SPEC-008',
  domain: 'ESCROW_SEAL',
  title: 'ClearVault Deal & Legal Verification Rule #08',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 09: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_09 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_09: DealAuditSpec_09 = {
  specId: 'CV-SPEC-009',
  domain: 'PDF_EXPORT',
  title: 'ClearVault Deal & Legal Verification Rule #09',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 10: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_10 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_10: DealAuditSpec_10 = {
  specId: 'CV-SPEC-010',
  domain: 'PROVENANCE',
  title: 'ClearVault Deal & Legal Verification Rule #10',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 11: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_11 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_11: DealAuditSpec_11 = {
  specId: 'CV-SPEC-011',
  domain: 'SPLITS',
  title: 'ClearVault Deal & Legal Verification Rule #11',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 12: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_12 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_12: DealAuditSpec_12 = {
  specId: 'CV-SPEC-012',
  domain: 'TAX_ROUTING',
  title: 'ClearVault Deal & Legal Verification Rule #12',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 13: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_13 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_13: DealAuditSpec_13 = {
  specId: 'CV-SPEC-013',
  domain: 'ESCROW_SEAL',
  title: 'ClearVault Deal & Legal Verification Rule #13',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 14: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_14 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_14: DealAuditSpec_14 = {
  specId: 'CV-SPEC-014',
  domain: 'PDF_EXPORT',
  title: 'ClearVault Deal & Legal Verification Rule #14',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 15: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_15 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_15: DealAuditSpec_15 = {
  specId: 'CV-SPEC-015',
  domain: 'PROVENANCE',
  title: 'ClearVault Deal & Legal Verification Rule #15',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 16: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_16 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_16: DealAuditSpec_16 = {
  specId: 'CV-SPEC-016',
  domain: 'SPLITS',
  title: 'ClearVault Deal & Legal Verification Rule #16',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 17: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_17 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_17: DealAuditSpec_17 = {
  specId: 'CV-SPEC-017',
  domain: 'TAX_ROUTING',
  title: 'ClearVault Deal & Legal Verification Rule #17',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 18: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_18 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_18: DealAuditSpec_18 = {
  specId: 'CV-SPEC-018',
  domain: 'ESCROW_SEAL',
  title: 'ClearVault Deal & Legal Verification Rule #18',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 19: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_19 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_19: DealAuditSpec_19 = {
  specId: 'CV-SPEC-019',
  domain: 'PDF_EXPORT',
  title: 'ClearVault Deal & Legal Verification Rule #19',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 20: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_20 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_20: DealAuditSpec_20 = {
  specId: 'CV-SPEC-020',
  domain: 'PROVENANCE',
  title: 'ClearVault Deal & Legal Verification Rule #20',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 21: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_21 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_21: DealAuditSpec_21 = {
  specId: 'CV-SPEC-021',
  domain: 'SPLITS',
  title: 'ClearVault Deal & Legal Verification Rule #21',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 22: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_22 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_22: DealAuditSpec_22 = {
  specId: 'CV-SPEC-022',
  domain: 'TAX_ROUTING',
  title: 'ClearVault Deal & Legal Verification Rule #22',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 23: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_23 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_23: DealAuditSpec_23 = {
  specId: 'CV-SPEC-023',
  domain: 'ESCROW_SEAL',
  title: 'ClearVault Deal & Legal Verification Rule #23',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 24: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_24 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_24: DealAuditSpec_24 = {
  specId: 'CV-SPEC-024',
  domain: 'PDF_EXPORT',
  title: 'ClearVault Deal & Legal Verification Rule #24',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 25: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_25 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_25: DealAuditSpec_25 = {
  specId: 'CV-SPEC-025',
  domain: 'PROVENANCE',
  title: 'ClearVault Deal & Legal Verification Rule #25',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 26: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_26 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_26: DealAuditSpec_26 = {
  specId: 'CV-SPEC-026',
  domain: 'SPLITS',
  title: 'ClearVault Deal & Legal Verification Rule #26',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 27: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_27 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_27: DealAuditSpec_27 = {
  specId: 'CV-SPEC-027',
  domain: 'TAX_ROUTING',
  title: 'ClearVault Deal & Legal Verification Rule #27',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Domain Reference Block 28: Deal Sealing & Rights Audit Specifications
// ----------------------------------------------------------------------------
export interface DealAuditSpec_28 {
  specId: string;
  domain: 'PROVENANCE' | 'SPLITS' | 'TAX_ROUTING' | 'ESCROW_SEAL' | 'PDF_EXPORT';
  title: string;
  ruleSummary: string;
  acceptanceCriteria: string;
}

export const DEAL_AUDIT_SPEC_28: DealAuditSpec_28 = {
  specId: 'CV-SPEC-028',
  domain: 'ESCROW_SEAL',
  title: 'ClearVault Deal & Legal Verification Rule #28',
  ruleSummary:
    'Ensures every deal transition validates C2PA human provenance, enforces a 100.0% split sum, checks tax/KYC formatting, and produces an audit-ready PDF & ZIP artifact.',
  acceptanceCriteria:
    'Zero TypeScript errors, zero unverified quarantine bypasses, exact 100.0% split arithmetic, and valid PDF/ZIP generation.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #29
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_29 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_29: SettlementGovernanceEntry_29 = {
  entryId: 'GOV-029',
  category: 'SYNC_BUNDLE',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #30
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_30 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_30: SettlementGovernanceEntry_30 = {
  entryId: 'GOV-030',
  category: 'ESCROW_LOCK',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #31
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_31 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_31: SettlementGovernanceEntry_31 = {
  entryId: 'GOV-031',
  category: 'SPLIT_ENFORCEMENT',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #32
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_32 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_32: SettlementGovernanceEntry_32 = {
  entryId: 'GOV-032',
  category: 'TAX_WITHHOLDING',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #33
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_33 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_33: SettlementGovernanceEntry_33 = {
  entryId: 'GOV-033',
  category: 'PDF_SEAL',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #34
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_34 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_34: SettlementGovernanceEntry_34 = {
  entryId: 'GOV-034',
  category: 'SYNC_BUNDLE',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #35
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_35 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_35: SettlementGovernanceEntry_35 = {
  entryId: 'GOV-035',
  category: 'ESCROW_LOCK',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #36
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_36 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_36: SettlementGovernanceEntry_36 = {
  entryId: 'GOV-036',
  category: 'SPLIT_ENFORCEMENT',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #37
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_37 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_37: SettlementGovernanceEntry_37 = {
  entryId: 'GOV-037',
  category: 'TAX_WITHHOLDING',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #38
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_38 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_38: SettlementGovernanceEntry_38 = {
  entryId: 'GOV-038',
  category: 'PDF_SEAL',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #39
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_39 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_39: SettlementGovernanceEntry_39 = {
  entryId: 'GOV-039',
  category: 'SYNC_BUNDLE',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #40
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_40 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_40: SettlementGovernanceEntry_40 = {
  entryId: 'GOV-040',
  category: 'ESCROW_LOCK',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #41
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_41 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_41: SettlementGovernanceEntry_41 = {
  entryId: 'GOV-041',
  category: 'SPLIT_ENFORCEMENT',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #42
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_42 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_42: SettlementGovernanceEntry_42 = {
  entryId: 'GOV-042',
  category: 'TAX_WITHHOLDING',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #43
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_43 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_43: SettlementGovernanceEntry_43 = {
  entryId: 'GOV-043',
  category: 'PDF_SEAL',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #44
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_44 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_44: SettlementGovernanceEntry_44 = {
  entryId: 'GOV-044',
  category: 'SYNC_BUNDLE',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #45
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_45 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_45: SettlementGovernanceEntry_45 = {
  entryId: 'GOV-045',
  category: 'ESCROW_LOCK',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #46
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_46 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_46: SettlementGovernanceEntry_46 = {
  entryId: 'GOV-046',
  category: 'SPLIT_ENFORCEMENT',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #47
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_47 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_47: SettlementGovernanceEntry_47 = {
  entryId: 'GOV-047',
  category: 'TAX_WITHHOLDING',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #48
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_48 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_48: SettlementGovernanceEntry_48 = {
  entryId: 'GOV-048',
  category: 'PDF_SEAL',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #49
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_49 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_49: SettlementGovernanceEntry_49 = {
  entryId: 'GOV-049',
  category: 'SYNC_BUNDLE',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #50
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_50 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_50: SettlementGovernanceEntry_50 = {
  entryId: 'GOV-050',
  category: 'ESCROW_LOCK',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #51
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_51 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_51: SettlementGovernanceEntry_51 = {
  entryId: 'GOV-051',
  category: 'SPLIT_ENFORCEMENT',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #52
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_52 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_52: SettlementGovernanceEntry_52 = {
  entryId: 'GOV-052',
  category: 'TAX_WITHHOLDING',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #53
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_53 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_53: SettlementGovernanceEntry_53 = {
  entryId: 'GOV-053',
  category: 'PDF_SEAL',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #54
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_54 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_54: SettlementGovernanceEntry_54 = {
  entryId: 'GOV-054',
  category: 'SYNC_BUNDLE',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #55
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_55 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_55: SettlementGovernanceEntry_55 = {
  entryId: 'GOV-055',
  category: 'ESCROW_LOCK',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #56
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_56 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_56: SettlementGovernanceEntry_56 = {
  entryId: 'GOV-056',
  category: 'SPLIT_ENFORCEMENT',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #57
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_57 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_57: SettlementGovernanceEntry_57 = {
  entryId: 'GOV-057',
  category: 'TAX_WITHHOLDING',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #58
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_58 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_58: SettlementGovernanceEntry_58 = {
  entryId: 'GOV-058',
  category: 'PDF_SEAL',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #59
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_59 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_59: SettlementGovernanceEntry_59 = {
  entryId: 'GOV-059',
  category: 'SYNC_BUNDLE',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #60
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_60 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_60: SettlementGovernanceEntry_60 = {
  entryId: 'GOV-060',
  category: 'ESCROW_LOCK',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #61
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_61 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_61: SettlementGovernanceEntry_61 = {
  entryId: 'GOV-061',
  category: 'SPLIT_ENFORCEMENT',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #62
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_62 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_62: SettlementGovernanceEntry_62 = {
  entryId: 'GOV-062',
  category: 'TAX_WITHHOLDING',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #63
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_63 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_63: SettlementGovernanceEntry_63 = {
  entryId: 'GOV-063',
  category: 'PDF_SEAL',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #64
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_64 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_64: SettlementGovernanceEntry_64 = {
  entryId: 'GOV-064',
  category: 'SYNC_BUNDLE',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};


// ----------------------------------------------------------------------------
// Deal Settlement & Rights Governance Matrix Entry #65
// ----------------------------------------------------------------------------
export interface SettlementGovernanceEntry_65 {
  entryId: string;
  category: 'ESCROW_LOCK' | 'SPLIT_ENFORCEMENT' | 'TAX_WITHHOLDING' | 'PDF_SEAL' | 'SYNC_BUNDLE';
  description: string;
  verificationStep: string;
}

export const SETTLEMENT_GOVERNANCE_ENTRY_65: SettlementGovernanceEntry_65 = {
  entryId: 'GOV-065',
  category: 'ESCROW_LOCK',
  description:
    'Documents how ClearVault prevents invalid splits, unverified AI/C2PA tracks, or missing tax identifiers from sealing a deal.',
  verificationStep:
    'Select a scenario in Deal & Escrow Workspace, inspect live validation feedback, seal escrow, and export PDF + ZIP.',
};

export default function DealEscrowAndLegal({
  activeTrack,
  availableTracks,
  onSelectTrack,
  onClearTrack,
  onTrackCleared,
  showTutorialByDefault = false,
  sampleClearance,
  modularDeal,
}: DealEscrowAndLegalProps) {
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(null);
  const escrowTimerRef = useRef<number | null>(null);

  // Sub-navigation & user guidance state
  const [activeView, setActiveView] = useState<ActiveSubView>('WORKSPACE');
  const [showOnboardingBanner, setShowOnboardingBanner] = useState<boolean>(showTutorialByDefault);
  const [expandedStep, setExpandedStep] = useState<number | null>(1);
  const [copiedValue, setCopiedValue] = useState<string | null>(null);
  const [showFullHash, setShowFullHash] = useState<boolean>(false);

  const trackPool = useMemo(
    () =>
      availableTracks && availableTracks.length > 0
        ? availableTracks
        : DEMO_DEAL_CANDIDATES,
    [availableTracks]
  );

  const track = useMemo(
    () =>
      activeTrack ??
      trackPool.find((item) => item.id === localSelectedId) ??
      null,
    [activeTrack, trackPool, localSelectedId]
  );

  // Step 2 state: Split allocations (target sum = 100.0%)
  // An accepted modular deal seeds the split (the parent remounts this component when a deal is accepted).
  const [creatorSplit, setCreatorSplit] = useState<number>(modularDeal?.currentOffer.splits.leadCreator ?? 50);
  const [coProducerSplit, setCoProducerSplit] = useState<number>(modularDeal?.currentOffer.splits.coProducer ?? 20);
  const [labelSplit, setLabelSplit] = useState<number>(modularDeal?.currentOffer.splits.label ?? 30);
  const [selectedPreset, setSelectedPreset] = useState<DealPresetId>(modularDeal ? 'CUSTOM' : 'STANDARD_SYNC');

  // Step 2 state: Legal entity & tax routing
  const [entityType, setEntityType] = useState<EntityKind>('SRL');
  const [taxIdInput, setTaxIdInput] = useState<string>('');
  const [taxRegime, setTaxRegime] = useState<TaxRegime>('RO_B2B');

  // Streaming royalty simulator state (post-release DSP projection)
  const [projectedStreams, setProjectedStreams] = useState<number>(750000);

  // Step 3 state: Legal consent, Seal Deal escrow execution, receipts & exports
  const [legalConsentChecked, setLegalConsentChecked] = useState<boolean>(false);
  const [isExecutingEscrow, setIsExecutingEscrow] = useState<boolean>(false);
  const [clearedReceipts, setClearedReceipts] = useState<Record<string, ClearedReceipt>>({});
  const [isBuildingZip, setIsBuildingZip] = useState<boolean>(false);
  const [lastExportNotice, setLastExportNotice] = useState<string | null>(null);
  const [grossById, setGrossById] = useState<Record<string, number>>({});
  const [amendingById, setAmendingById] = useState<Record<string, boolean>>({});
  const [auditById, setAuditById] = useState<Record<string, { at: string; text: string }[]>>({});
  const [dealNotes, setDealNotes] = useState<string>(
    'Non-exclusive 24-month commercial sync & digital campaign clearance with strict anti-voice-cloning protection.'
  );

  useEffect(() => {
    return () => {
      if (escrowTimerRef.current !== null) {
        window.clearTimeout(escrowTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (escrowTimerRef.current !== null) {
      window.clearTimeout(escrowTimerRef.current);
      escrowTimerRef.current = null;
    }
    setIsExecutingEscrow(false);

    if (!track) return;
    const balanced = computeBalancedInitialSplits(track.splitPercent);
    setCreatorSplit(balanced.creator);
    setCoProducerSplit(balanced.coProducer);
    setLabelSplit(balanced.label);
    setSelectedPreset('CUSTOM');
    setEntityType(track.entityType);
    setTaxIdInput(track.taxId);
    setTaxRegime(track.entityType === 'INDIVIDUAL' ? 'RO_INDIVIDUAL' : 'RO_B2B');
    setLegalConsentChecked(track.status === 'CLEARED');
    setLastExportNotice(null);
    setCopiedValue(null);
    // Re-init only when a different deal is selected: the parent replaces the same track object
    // (e.g. status -> CLEARED after sealing, stem edits), which must not reset sealed splits or cancel escrow.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [track?.id]);

  const handleSelectCandidate = useCallback(
    (candidate: PitchSubmission) => {
      setLocalSelectedId(candidate.id);
      if (onSelectTrack) {
        onSelectTrack(candidate);
      }
    },
    [onSelectTrack]
  );

  const handleEntityTypeChange = useCallback(
    (nextEntity: EntityKind) => {
      setEntityType(nextEntity);
      const allowed = ENTITY_ALLOWED_REGIMES[nextEntity];
      if (!allowed.includes(taxRegime)) {
        setTaxRegime(allowed[0]);
      }
    },
    [taxRegime]
  );

  const clampPercent = useCallback((rawValue: string): number => {
    const parsed = Number.parseFloat(rawValue);
    if (Number.isNaN(parsed)) return 0;
    return Math.min(100, Math.max(0, Number(parsed.toFixed(1))));
  }, []);

  const handleApplyPreset = useCallback((preset: DealPresetConfig) => {
    setCreatorSplit(preset.creator);
    setCoProducerSplit(preset.coProducer);
    setLabelSplit(preset.labelShare);
    setSelectedPreset(preset.id);
  }, []);

  const handleAutoBalance = useCallback(() => {
    const balanced = balanceSplits(creatorSplit, coProducerSplit, labelSplit);
    if (!balanced) {
      setCreatorSplit(50);
      setCoProducerSplit(20);
      setLabelSplit(30);
      setSelectedPreset('STANDARD_SYNC');
      return;
    }
    setCreatorSplit(balanced.creator);
    setCoProducerSplit(balanced.coProducer);
    setLabelSplit(balanced.label);
    setSelectedPreset('CUSTOM');
  }, [creatorSplit, coProducerSplit, labelSplit]);

  const handleCopyText = useCallback(async (label: string, textToCopy: string) => {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(textToCopy);
      }
      setCopiedValue(label);
      window.setTimeout(() => {
        setCopiedValue((prev) => (prev === label ? null : prev));
      }, 1800);
    } catch {
      setCopiedValue(label);
      window.setTimeout(() => {
        setCopiedValue((prev) => (prev === label ? null : prev));
      }, 1800);
    }
  }, []);

  // Fallback empty state when no active track is selected
  if (!track) {
    return (
      <div
        className="max-w-5xl mx-auto p-6 pb-36"
        style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', system-ui, sans-serif" }}
      >
        <div className="bg-[#18181B] border border-white/[0.08] rounded-2xl p-10 text-center flex flex-col items-center">
          <div className="w-12 h-12 rounded-xl bg-[#2563EB]/10 border border-[#2563EB]/30 text-blue-400 flex items-center justify-center mb-4">
            <Music className="w-6 h-6" />
          </div>
          <span className="text-[11px] font-semibold uppercase tracking-wider text-blue-400 bg-[#2563EB]/10 border border-[#2563EB]/30 px-2.5 py-0.5 rounded-full">
            Deal & Legal Vault
          </span>
          <h3 className="text-xl font-semibold text-zinc-100 tracking-tight mt-2">
            Select a Recording to Clear Rights & Seal Escrow
          </h3>
          <p className="text-sm text-zinc-400 max-w-lg mt-1.5 mb-6 leading-relaxed">
            Pick a pitch from the audition queue or launch one of the built-in B2B deal scenarios below to configure 100.0% splits, tax routing, and a formal PDF agreement.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => handleSelectCandidate(trackPool[0])}
              className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-sm font-medium rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] focus-visible:ring-offset-2 focus-visible:ring-offset-[#121214]"
            >
              <span>Open SRL Deal (€5,000)</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            {trackPool[1] && (
              <button
                type="button"
                onClick={() => handleSelectCandidate(trackPool[1])}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-[#18181B] hover:bg-white/5 text-zinc-100 border border-white/[0.08] text-sm font-medium rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
              >
                <span>Open PFA Deal (€1,800)</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Financial calculations for Upfront Sync / Master Buyout
  const totalSplitPercent = Number(
    (creatorSplit + coProducerSplit + labelSplit).toFixed(1)
  );
  const splitDelta = Number((100 - totalSplitPercent).toFixed(1));
  const isSplitValid = Math.abs(splitDelta) < 0.05;

  // The negotiated gross can differ from the brief budget; it drives every payout, the PDF and the ZIP.
  const deal = modularDeal?.pitchId === track.id ? modularDeal : undefined;
  const grossEur = deal?.currentOffer.amountEur ?? grossById[track.id] ?? track.priceEur;
  const platformFeeEur = Number((grossEur * PLATFORM_FEE_RATE).toFixed(2));
  const netEscrowEur = Number((grossEur - platformFeeEur).toFixed(2));

  const creatorGrossShareEur = Number(((netEscrowEur * creatorSplit) / 100).toFixed(2));
  const withholdingTaxEur =
    taxRegime === 'RO_INDIVIDUAL'
      ? Number((creatorGrossShareEur * INDIVIDUAL_WITHHOLDING_RATE).toFixed(2))
      : 0;
  const creatorPayoutEur = Number((creatorGrossShareEur - withholdingTaxEur).toFixed(2));
  const coProducerPayoutEur = Number(((netEscrowEur * coProducerSplit) / 100).toFixed(2));
  const labelPayoutEur = Number(((netEscrowEur * labelSplit) / 100).toFixed(2));
  const totalDistributedNetEur = Number(
    (creatorPayoutEur + coProducerPayoutEur + labelPayoutEur).toFixed(2)
  );
  // Only an RO individual (PF) creator is withheld at source; PFA / SRL and the B2B parties invoice gross.
  const creatorWithholdingRate = taxRegime === 'RO_INDIVIDUAL' ? INDIVIDUAL_WITHHOLDING_RATE : 0;
  const payoutRows = [
    { label: 'Lead Creator', who: track.creatorName, pct: creatorSplit, gross: creatorGrossShareEur, rate: creatorWithholdingRate, tax: withholdingTaxEur, net: creatorPayoutEur, entity: entityType === 'INDIVIDUAL' ? 'PF' : entityType },
    { label: 'Co-Producer', who: 'Co-producer', pct: coProducerSplit, gross: coProducerPayoutEur, rate: 0, tax: 0, net: coProducerPayoutEur, entity: 'B2B' },
    { label: 'Label / Sync', who: 'Label / sync partner', pct: labelSplit, gross: labelPayoutEur, rate: 0, tax: 0, net: labelPayoutEur, entity: 'B2B' },
  ];

  // Streaming royalty simulator calculations (post-release DSP backend)
  const grossStreamingEur = Number((projectedStreams * BLENDED_STREAM_RATE_EUR).toFixed(2));
  const netStreamingPoolEur = Number((grossStreamingEur * (1 - PLATFORM_FEE_RATE)).toFixed(2));
  const creatorStreamGrossEur = Number(((netStreamingPoolEur * creatorSplit) / 100).toFixed(2));
  const creatorStreamNetEur =
    taxRegime === 'RO_INDIVIDUAL'
      ? Number((creatorStreamGrossEur * (1 - INDIVIDUAL_WITHHOLDING_RATE)).toFixed(2))
      : creatorStreamGrossEur;
  const coProducerStreamNetEur = Number(((netStreamingPoolEur * coProducerSplit) / 100).toFixed(2));
  const labelStreamNetEur = Number(((netStreamingPoolEur * labelSplit) / 100).toFixed(2));

  const isBlockedByCompliance = track.isAiQuarantined || !track.c2paVerified;
  const taxValidation = validateTaxId(entityType, taxRegime, taxIdInput);
  const receipt = clearedReceipts[track.id] ?? null;
  const isAmending = amendingById[track.id] === true;
  // An amendment reopens the splits of a sealed deal until it is sealed again.
  const isTrackCleared = (track.status === 'CLEARED' || receipt !== null) && !isAmending;
  const auditLog = auditById[track.id] ?? [];
  const logAudit = (trackId: string, text: string) =>
    setAuditById((prev) => ({ ...prev, [trackId]: [...(prev[trackId] ?? []), { at: new Date().toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'medium' }), text }] }));

  const canExecuteEscrow =
    !isBlockedByCompliance &&
    !isTrackCleared &&
    isSplitValid &&
    taxValidation.valid &&
    legalConsentChecked &&
    !isExecutingEscrow;

  // Step 3: Seal Deal & Lock Escrow
  const handleExecuteEscrow = () => {
    if (!canExecuteEscrow) return;
    const targetTrackId = track.id;
    setIsExecutingEscrow(true);

    escrowTimerRef.current = window.setTimeout(() => {
      const now = new Date();
      const txSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
      const sealSuffix = Math.random().toString(36).substring(2, 6).toUpperCase();
      const newReceipt: ClearedReceipt = {
        transactionId: `pi_cv_${now.getFullYear()}_${txSuffix}`,
        trackId: targetTrackId,
        trackTitle: track.title,
        creatorName: track.creatorName,
        entityType,
        taxId: taxValidation.normalized,
        taxRegime,
        grossEur: grossEur,
        platformFeeEur,
        netEur: netEscrowEur,
        withholdingTaxEur,
        creatorSplit,
        coProducerSplit,
        labelSplit,
        creatorPayoutEur,
        coProducerPayoutEur,
        labelPayoutEur,
        projectedStreams,
        projectedCreatorStreamEur: creatorStreamNetEur,
        clearedAtIso: now.toISOString(),
        clearedAtReadable: now.toLocaleString('en-US', {
          dateStyle: 'medium',
          timeStyle: 'short',
        }),
        sealCertificateCode: `CV-SEAL-${now.getFullYear()}-${sealSuffix}`,
      };

      setClearedReceipts((prev) => ({
        ...prev,
        [targetTrackId]: newReceipt,
      }));
      setAmendingById((prev) => ({ ...prev, [targetTrackId]: false }));
      logAudit(
        targetTrackId,
        `${isAmending ? 'Amended & re-sealed' : 'Sealed'} ${newReceipt.transactionId} · gross ${formatEur(grossEur)} · splits ${creatorSplit.toFixed(1)} / ${coProducerSplit.toFixed(1)} / ${labelSplit.toFixed(1)}% · ${TAX_REGIME_OPTIONS[taxRegime].badge}`
      );
      setIsExecutingEscrow(false);
      escrowTimerRef.current = null;

      if (onTrackCleared) {
        onTrackCleared(targetTrackId, newReceipt);
      }
      if (onClearTrack) {
        onClearTrack(targetTrackId);
      }
    }, 650);
  };

  // Human-grade Legal Clearance Agreement PDF (jsPDF)
  const buildClearancePdfDoc = () => {
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const txId = receipt?.transactionId ?? `DRAFT_${track.id.toUpperCase()}`;
    const sealCode = receipt?.sealCertificateCode ?? `CV-DRAFT-${track.watermarkHexId}`;
    const issuedDate = toPdfSafeText(
      receipt?.clearedAtReadable ??
        new Date().toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short' })
    );
    const normalizedTax = taxValidation.normalized || 'UNVERIFIED_ID';

    // Top formal deed border & header banner
    doc.setFillColor(17, 24, 39);
    doc.rect(0, 0, 210, 38, 'F');

    // Gold / Amber Seal Emblem on top-right
    doc.setFillColor(217, 119, 6);
    doc.roundedRect(148, 8, 46, 20, 2, 2, 'F');
    doc.setDrawColor(251, 191, 36);
    doc.setLineWidth(0.5);
    doc.roundedRect(149.5, 9.5, 43, 17, 1.5, 1.5, 'S');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    doc.text(isTrackCleared ? 'SEALED & VERIFIED' : 'DRAFT AGREEMENT', 171, 15.2, {
      align: 'center',
    });
    doc.setFont('courier', 'bold');
    doc.setFontSize(7.5);
    doc.text(toPdfSafeText(sealCode), 171, 21.5, { align: 'center' });

    // Main title & deed metadata
    doc.setTextColor(255, 255, 255);
    doc.setFont('times', 'bold');
    doc.setFontSize(14);
    doc.text('MASTER & SYNC RIGHTS CLEARANCE DEED', 16, 15);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(209, 213, 219);
    doc.text(
      `Deed Ref: ${toPdfSafeText(txId)}   |   Issued: ${issuedDate}   |   Regime: ${TAX_REGIME_OPTIONS[taxRegime].badge}`,
      16,
      23.5
    );
    doc.text(
      `ClearVault Escrow & Provenance Ledger   |   Jurisdiction: ${toPdfSafeText(TAX_REGIME_OPTIONS[taxRegime].jurisdiction)}`,
      16,
      30
    );

    // Recital / Human-readable legal preamble
    doc.setTextColor(31, 41, 55);
    doc.setFont('times', 'italic');
    doc.setFontSize(9.5);
    const recitalText = toPdfSafeText(
      `THIS RIGHTS CLEARANCE & REVENUE SPLIT INSTRUMENT ("Agreement") is executed electronically as of ${issuedDate} between ${track.creatorName} ("Rights Holder" / ${entityType}, Tax/KYC ID: ${normalizedTax}) and the Licensed Commercial Counterparty via ClearVault Escrow ("Escrow Agent"), governing the sound recording "${track.title}".${deal ? ` Licensed scope is limited to ${scopeLine(deal)}.` : ''}`
    );
    const recitalLines = doc.splitTextToSize(recitalText, 178);
    doc.text(recitalLines, 16, 46);

    // Section 1: Recording & Cryptographic Provenance Audit
    const sec1Y = 46 + recitalLines.length * 4.4 + 4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.8);
    doc.setTextColor(17, 24, 39);
    doc.text('1. RECORDING IDENTIFICATION & CRYPTOGRAPHIC PROVENANCE AUDIT', 16, sec1Y);

    doc.setFillColor(249, 250, 251);
    doc.setDrawColor(209, 213, 219);
    doc.roundedRect(16, sec1Y + 3, 178, 39, 1.5, 1.5, 'FD');

    doc.setFontSize(8.8);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(55, 65, 81);
    doc.text('Recording Title:', 20, sec1Y + 9.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(17, 24, 39);
    doc.text(toPdfSafeText(track.title), 54, sec1Y + 9.5);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(55, 65, 81);
    doc.text('Rights Holder:', 20, sec1Y + 15);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(17, 24, 39);
    doc.text(
      toPdfSafeText(`${track.creatorName} (${entityType} - ${normalizedTax})`),
      54,
      sec1Y + 15
    );

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(55, 65, 81);
    doc.text('Audio Specs:', 20, sec1Y + 20.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(17, 24, 39);
    doc.text(
      `${track.bpm} BPM  |  ${track.stems.length} Isolated Stems  |  Watermark ID: ${toPdfSafeText(track.watermarkHexId)}`,
      54,
      sec1Y + 20.5
    );

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(55, 65, 81);
    doc.text('SHA-256 Digest:', 20, sec1Y + 26);
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(31, 41, 55);
    doc.text(track.sha256Hash, 54, sec1Y + 26);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.4);
    doc.setTextColor(4, 120, 87);
    doc.text(
      'PROVENANCE ATTESTATION: 100% HUMAN-MADE VERIFIED (C2PA Cryptographic Manifest & Stem Chain Confirmed)',
      20,
      sec1Y + 35
    );

    // Section 2: Escrow Financial Schedule & Split Distribution
    const sec2Y = sec1Y + 50;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.8);
    doc.setTextColor(17, 24, 39);
    doc.text('2. ESCROW SETTLEMENT & REVENUE SPLIT SCHEDULE (100.0% ALLOCATED)', 16, sec2Y);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.3);
    doc.setTextColor(75, 85, 99);
    doc.text(
      `Gross Escrow: ${formatPdfEur(grossEur)}   |   ClearVault Fee (6.0%): -${formatPdfEur(platformFeeEur)}   |   Net Distributable Pool: ${formatPdfEur(netEscrowEur)}`,
      16,
      sec2Y + 5.5
    );

    const tableTop = sec2Y + 9;
    doc.setFillColor(243, 244, 246);
    doc.setDrawColor(209, 213, 219);
    doc.rect(16, tableTop, 178, 7.5, 'FD');

    doc.setTextColor(17, 24, 39);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.text('BENEFICIARY / CONTRACTUAL ROLE', 19, tableTop + 4.9);
    doc.text('SHARE %', 103, tableTop + 4.9, { align: 'right' });
    doc.text('GROSS SHARE', 132, tableTop + 4.9, { align: 'right' });
    doc.text('WITHHOLDING', 160, tableTop + 4.9, { align: 'right' });
    doc.text('NET PAYOUT', 190, tableTop + 4.9, { align: 'right' });

    const tableRows = [
      {
        role: toPdfSafeText(`Lead Creator (${track.creatorName})`),
        pct: `${creatorSplit.toFixed(1)}%`,
        gross: formatPdfEur(creatorGrossShareEur),
        tax: withholdingTaxEur > 0 ? `-${formatPdfEur(withholdingTaxEur)}` : formatPdfEur(0),
        net: formatPdfEur(creatorPayoutEur),
      },
      {
        role: 'Co-Producer / Topliner (Collaborator)',
        pct: `${coProducerSplit.toFixed(1)}%`,
        gross: formatPdfEur(coProducerPayoutEur),
        tax: formatPdfEur(0),
        net: formatPdfEur(coProducerPayoutEur),
      },
      {
        role: 'Label / Sync Publisher',
        pct: `${labelSplit.toFixed(1)}%`,
        gross: formatPdfEur(labelPayoutEur),
        tax: formatPdfEur(0),
        net: formatPdfEur(labelPayoutEur),
      },
    ];

    let rowY = tableTop + 7.5;
    tableRows.forEach((row, idx) => {
      if (idx % 2 === 1) {
        doc.setFillColor(249, 250, 251);
        doc.rect(16, rowY, 178, 7.5, 'F');
      }
      doc.setDrawColor(229, 231, 235);
      doc.rect(16, rowY, 178, 7.5, 'S');

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.1);
      doc.setTextColor(31, 41, 55);
      doc.text(row.role, 19, rowY + 4.9);
      doc.text(row.pct, 103, rowY + 4.9, { align: 'right' });
      doc.text(row.gross, 132, rowY + 4.9, { align: 'right' });
      doc.text(row.tax, 160, rowY + 4.9, { align: 'right' });
      doc.setFont('helvetica', 'bold');
      doc.text(row.net, 190, rowY + 4.9, { align: 'right' });
      rowY += 7.5;
    });

    // Total row
    doc.setFillColor(255, 247, 237);
    doc.setDrawColor(253, 186, 116);
    doc.rect(16, rowY, 178, 8, 'FD');
    doc.setTextColor(154, 52, 18);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.text('TOTAL VERIFIED ESCROW DISTRIBUTION', 19, rowY + 5.2);
    doc.text(`${totalSplitPercent.toFixed(1)}%`, 103, rowY + 5.2, { align: 'right' });
    doc.text(formatPdfEur(netEscrowEur), 132, rowY + 5.2, { align: 'right' });
    doc.text(
      withholdingTaxEur > 0 ? `-${formatPdfEur(withholdingTaxEur)}` : formatPdfEur(0),
      160,
      rowY + 5.2,
      { align: 'right' }
    );
    doc.text(formatPdfEur(totalDistributedNetEur), 190, rowY + 5.2, { align: 'right' });

    // Section 3: Binding Legal Covenants (EU AI Act & Anti-Cloning)
    const sec3Y = rowY + 14;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.8);
    doc.setTextColor(17, 24, 39);
    doc.text('3. BINDING COVENANTS: ANTI-AI TRAINING, ANTI-VOICE CLONING & SCOPE', 16, sec3Y);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(55, 65, 81);

    const legalClauses = [
      'Clause 3.1 (Human Authorship & EU AI Act Alignment): Rights Holder warrants that the master recording and underlying composition were authored by human creators and verified via C2PA and DAW stem provenance, free from undisclosed synthetic generation.',
      'Clause 3.2 (Strict Prohibition on AI Training & Voice Cloning): Licensee and Counterparty acquire zero right to use vocal timbres, stems, or master recordings to train generative AI models, clone voices, or create derivative synthetic audio.',
      `Clause 3.3 (Scope & Settlement Terms): ${toPdfSafeText(dealNotes)} Funds release in accordance with the verified split schedule and applicable copyright & tax rules (${toPdfSafeText(TAX_REGIME_OPTIONS[taxRegime].shortLabel)}).`,
    ];

    let clauseCursor = sec3Y + 5;
    legalClauses.forEach((clause) => {
      const lines = doc.splitTextToSize(clause, 178);
      doc.text(lines, 16, clauseCursor);
      clauseCursor += lines.length * 4.0 + 2.2;
    });

    // Section 4: Execution & Attestation Block
    const sigBoxY = Math.max(clauseCursor + 5, 226);
    doc.setDrawColor(156, 163, 175);
    doc.line(16, sigBoxY, 194, sigBoxY);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(17, 24, 39);
    doc.text('RIGHTS HOLDER EXECUTION', 16, sigBoxY + 6.5);
    doc.text('ESCROW & SEAL ATTESTATION', 112, sigBoxY + 6.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.9);
    doc.setTextColor(75, 85, 99);
    doc.text(toPdfSafeText(`Signatory: ${track.creatorName}`), 16, sigBoxY + 12);
    doc.text(`Legal Form & Tax ID: ${entityType} / ${normalizedTax}`, 16, sigBoxY + 17);
    doc.text(`Watermark Seal: ${toPdfSafeText(track.watermarkHexId)}`, 16, sigBoxY + 22);

    doc.text('ClearVault Automated Escrow & Legal Vault', 112, sigBoxY + 12);
    doc.text(
      `Escrow State: ${isTrackCleared ? 'SEALED & CLEARED' : 'PENDING SIGNATURE'}`,
      112,
      sigBoxY + 17
    );
    doc.text(`Seal Code: ${toPdfSafeText(sealCode)}`, 112, sigBoxY + 22);

    // Footer line
    doc.setFontSize(7.2);
    doc.setTextColor(156, 163, 175);
    doc.text(
      `ClearVault Rights & Escrow Instrument | SHA-256 Prefix: ${track.sha256Hash.slice(0, 28)}...`,
      105,
      288,
      { align: 'center' }
    );

    // Annex A always closes the contract; tracks without a scan get an explicit "no report yet" page.
    writeClearanceAnnex(doc, sampleClearance, `${track.title} · ${track.creatorName} · ${entityType} ${normalizedTax}`);
    return doc;
  };

  const handleDownloadPdf = () => {
    if (isBlockedByCompliance) return;
    const doc = buildClearancePdfDoc();
    const slug = sanitizeFileSlug(track.title);
    const filename = `ClearVault_Agreement_${slug}.pdf`;
    doc.save(filename);
    setLastExportNotice(`Downloaded legal contract PDF: ${filename}`);
  };

  // Step 3: Build complete Sync Delivery Bundle (.ZIP)
  const handleDownloadSyncZip = async () => {
    if (isBlockedByCompliance) return;
    setIsBuildingZip(true);
    try {
      const zip = new JSZip();
      const slug = sanitizeFileSlug(track.title);
      const pdfDoc = buildClearancePdfDoc();
      const pdfBlob = pdfDoc.output('blob');
      const normalizedTax = taxValidation.normalized || 'UNVERIFIED_ID';

      const manifest = {
        platform: 'ClearVault B2B Rights Clearance & Escrow',
        generatedAt: new Date().toISOString(),
        escrowStatus: isTrackCleared ? 'CLEARED_AND_SEALED' : 'DRAFT_PENDING',
        transactionId: receipt?.transactionId ?? null,
        sealCertificateCode: receipt?.sealCertificateCode ?? null,
        clearedAt: receipt?.clearedAtIso ?? null,
        commercialScopeNotes: dealNotes,
        modularScope: modularScopeJson(deal),
        track: {
          id: track.id,
          briefId: track.briefId,
          title: track.title,
          bpm: track.bpm,
          sha256Hash: track.sha256Hash,
          watermarkHexId: track.watermarkHexId,
          c2paVerified: track.c2paVerified,
          isAiQuarantined: track.isAiQuarantined,
          stems: track.stems.map((s) => s.name),
        },
        entityAndTax: {
          creatorName: track.creatorName,
          entityType,
          taxId: normalizedTax,
          taxRegime,
          withholdingTaxRate: taxRegime === 'RO_INDIVIDUAL' ? INDIVIDUAL_WITHHOLDING_RATE : 0,
        },
        annexA: annexAJson(sampleClearance),
        financials: {
          currency: 'EUR',
          grossEscrowEur: grossEur,
          platformFeeRate: PLATFORM_FEE_RATE,
          platformFeeEur,
          netDistributableEur: netEscrowEur,
          withholdingTaxEur,
          totalDistributedNetEur,
          splits: [
            {
              role: 'Lead Creator',
              percent: creatorSplit,
              grossShareEur: creatorGrossShareEur,
              netPayoutEur: creatorPayoutEur,
            },
            {
              role: 'Co-Producer / Topliner',
              percent: coProducerSplit,
              netPayoutEur: coProducerPayoutEur,
            },
            {
              role: 'Label / Sync Publisher',
              percent: labelSplit,
              netPayoutEur: labelPayoutEur,
            },
          ],
          streamingProjection: {
            projectedStreams,
            blendedRateEur: BLENDED_STREAM_RATE_EUR,
            grossStreamingEur,
            netStreamingPoolEur,
            creatorNetStreamingEur: creatorStreamNetEur,
            coProducerNetStreamingEur: coProducerStreamNetEur,
            labelNetStreamingEur: labelStreamNetEur,
          },
        },
      };

      const readmeText = [
        'CLEARVAULT B2B — SYNC & RIGHTS DELIVERY BUNDLE',
        '==============================================',
        `Recording: ${track.title}`,
        `Rights Holder: ${track.creatorName} (${entityType} — ${normalizedTax})`,
        `Clearance Status: ${isTrackCleared ? 'CLEARED & ESCROW SEALED' : 'DRAFT'}`,
        `Seal Certificate: ${receipt?.sealCertificateCode ?? 'PENDING'}`,
        `AudioSeal Watermark ID: ${track.watermarkHexId}`,
        `SHA-256 Digest: ${track.sha256Hash}`,
        '',
        'Included Files:',
        `1. ClearVault_Agreement_${slug}.pdf — Executed / Draft legal rights & split deed`,
        '2. clearance_manifest.json — Machine-readable C2PA, tax routing, split, and payout data',
        '3. DELIVERY_SUMMARY.txt — Handover summary for agencies, brands, and music supervisors',
      ].join('\n');

      zip.file(`ClearVault_Agreement_${slug}.pdf`, pdfBlob);
      zip.file('clearance_manifest.json', JSON.stringify(manifest, null, 2));
      zip.file('DELIVERY_SUMMARY.txt', readmeText);

      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(zipBlob);
      const anchor = document.createElement('a');
      const zipFilename = `ClearVault_SyncBundle_${slug}.zip`;
      anchor.href = url;
      anchor.download = zipFilename;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      // Deferred: revoking in the same tick can cancel the download in some browsers.
      window.setTimeout(() => URL.revokeObjectURL(url), 0);

      setLastExportNotice(`Downloaded complete sync bundle: ${zipFilename}`);
    } catch (e) {
      setLastExportNotice(`Sync bundle failed: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setIsBuildingZip(false);
    }
  };

  const allowedRegimes = ENTITY_ALLOWED_REGIMES[entityType];
  const clearedHistoryList = Object.values(clearedReceipts);

  return (
    <div
      className="max-w-6xl mx-auto p-6 pb-36 space-y-6 bg-transparent text-zinc-100 rounded-2xl"
      style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', system-ui, sans-serif" }}
    >
      {/* SoundCloud-inspired Header & Workspace Sub-Navigation */}
      <div className="bg-[#18181B] border border-white/[0.08] rounded-2xl p-5 shadow-2xs">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-white/[0.06]">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-400 bg-[#2563EB]/10 border border-[#2563EB]/30 px-2.5 py-0.5 rounded-full">
                <Stamp className="w-3.5 h-3.5 text-blue-400" />
                <span>Deal & Legal Vault</span>
              </span>
              <span className="text-xs text-zinc-500 font-mono tabular-nums bg-white/5 px-2 py-0.5 rounded">
                ID: {track.id}
              </span>
              {isTrackCleared && (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-400 bg-emerald-500/10 border border-emerald-500/20 px-2.5 py-0.5 rounded-full">
                  <BadgeCheck className="w-3.5 h-3.5 text-emerald-400" />
                  <span>SEALED & CLEARED</span>
                </span>
              )}
            </div>

            <h2 className="text-2xl font-bold text-zinc-100 tracking-tight mt-2">
              1-Click Deal Seal, Escrow & Rights Clearance
            </h2>
            <p className="text-sm text-zinc-400 mt-0.5">
              Verify C2PA origin, balance 100.0% splits, route taxes & KYC, seal escrow funds, and export a formal legal PDF contract.
            </p>
          </div>

          {/* Track selector + Reset + Quick Tutorial toggle */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <label htmlFor="deal-track-selector" className="sr-only">
                Select active recording
              </label>
              <select
                id="deal-track-selector"
                value={track.id}
                onChange={(e) => {
                  const found = trackPool.find((t) => t.id === e.target.value);
                  if (found) handleSelectCandidate(found);
                }}
                className="appearance-none [color-scheme:dark] bg-[#18181B] border border-white/10 hover:border-[#2563EB]/60 text-zinc-100 text-sm font-medium rounded-xl pl-3 pr-9 py-2 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
              >
                {trackPool.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.title} — {item.entityType} ({formatEur(item.priceEur)})
                  </option>
                ))}
              </select>
              <ChevronDown className="w-4 h-4 text-zinc-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
            </div>

            <button
              type="button"
              onClick={() => setShowOnboardingBanner((prev) => !prev)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-blue-400 hover:text-blue-300 bg-[#2563EB]/10 hover:bg-[#2563EB]/20 border border-[#2563EB]/30 rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span>{showOnboardingBanner ? 'Hide Quick Guide' : 'Quick Guide'}</span>
            </button>

            {!activeTrack && (
              <button
                type="button"
                onClick={() => setLocalSelectedId(null)}
                title="Reset selection"
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-400 hover:text-white bg-[#18181B] border border-white/[0.08] rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Reset</span>
              </button>
            )}
          </div>
        </div>

        {/* Sub-view switcher: Deal Workspace | Step-by-Step Tutorial | Proof & Manifest Inspector */}
        <div className="pt-3.5 flex flex-wrap items-center justify-between gap-3">
          <div className="inline-flex items-center bg-white/5 p-1 rounded-xl border border-white/[0.08]">
            <button
              type="button"
              onClick={() => setActiveView('WORKSPACE')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 ${
                activeView === 'WORKSPACE'
                  ? 'bg-[#18181B] text-zinc-100 shadow-2xs border border-white/[0.08]'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-blue-400" />
              <span>Deal & Escrow Workspace</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveView('GUIDE')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 ${
                activeView === 'GUIDE'
                  ? 'bg-[#18181B] text-zinc-100 shadow-2xs border border-white/[0.08]'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5 text-blue-400" />
              <span>How It Works (Tutorial)</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveView('AUDIT_INSPECTOR')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 ${
                activeView === 'AUDIT_INSPECTOR'
                  ? 'bg-[#18181B] text-zinc-100 shadow-2xs border border-white/[0.08]'
                  : 'text-zinc-400 hover:text-white'
              }`}
            >
              <Fingerprint className="w-3.5 h-3.5 text-blue-400" />
              <span>Provenance & JSON Manifest</span>
            </button>
          </div>

          <div className="text-xs text-zinc-500 flex items-center gap-2 tabular-nums">
            <span className="inline-block w-2 h-2 rounded-full bg-[#3B82F6]" />
            <span>Platform Fee: {(PLATFORM_FEE_RATE * 100).toFixed(0)}%</span>
            <span className="text-zinc-300">|</span>
            <span>RO PF Withholding: {(INDIVIDUAL_WITHHOLDING_RATE * 100).toFixed(0)}%</span>
          </div>
        </div>
      </div>

      {/* Collapsible Onboarding & Explainer Banner */}
      {showOnboardingBanner && activeView === 'WORKSPACE' && (
        <div className="bg-[#2563EB]/10 border border-[#2563EB]/30 rounded-2xl p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-8 h-8 rounded-lg bg-[#2563EB] text-white flex items-center justify-center shrink-0 mt-0.5">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="text-xs text-zinc-300 space-y-1">
              <p className="text-sm font-semibold text-zinc-100">
                3-Step Deal Sealing Flow: Provenance Check → 100% Split & Tax → Seal & Export PDF
              </p>
              <p className="leading-relaxed">
                Step 1: Confirm C2PA is green (no quarantine). Step 2: Adjust splits to <strong>100.0%</strong> and pick entity/tax regime. Step 3: Check the EU AI Act anti-cloning box, click <strong>Seal Deal & Lock Escrow</strong>, then download your <strong>PDF Contract</strong> or <strong>Sync ZIP</strong>.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setActiveView('GUIDE')}
              className="px-3 py-1.5 bg-[#18181B] hover:bg-[#2563EB]/20 text-blue-300 border border-[#2563EB]/40 rounded-lg text-xs font-semibold transition-colors"
            >
              Full Walkthrough
            </button>
            <button
              type="button"
              onClick={() => setShowOnboardingBanner(false)}
              aria-label="Dismiss quick guide banner"
              className="p-1.5 text-zinc-500 hover:text-white rounded-lg"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* VIEW 2: STEP-BY-STEP USER TUTORIAL & BUSINESS EXPLAINER */}
      {activeView === 'GUIDE' && (
        <div className="space-y-4">
          <div className="bg-[#18181B] border border-white/[0.08] rounded-2xl p-5">
            <h3 className="text-lg font-bold text-zinc-100 tracking-tight">
              Complete User Guide — How Deal Escrow, Seal & Legal PDF Work
            </h3>
            <p className="text-sm text-zinc-400 mt-1">
              Every control in this module maps to a concrete rights, tax, or commercial risk. Expand any step below to see what happens under the hood and how to test it cleanly.
            </p>

            <div className="mt-5 space-y-3">
              {STEP_GUIDE_ITEMS.map((item) => {
                const isOpen = expandedStep === item.stepNumber;
                return (
                  <div
                    key={item.stepNumber}
                    className="border border-white/[0.08] rounded-xl overflow-hidden bg-[#18181B]"
                  >
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedStep((prev) => (prev === item.stepNumber ? null : item.stepNumber))
                      }
                      className="w-full p-4 text-left flex items-center justify-between gap-4 hover:bg-white/5 transition-colors"
                    >
                      <div className="flex items-center gap-3">
                        <span className="w-7 h-7 rounded-full bg-[#2563EB] text-white text-xs font-bold flex items-center justify-center tabular-nums shrink-0">
                          {item.stepNumber}
                        </span>
                        <div>
                          <div className="text-sm font-semibold text-zinc-100">{item.title}</div>
                          <div className="text-xs text-zinc-500">{item.subtitle}</div>
                        </div>
                      </div>
                      <ChevronDown
                        className={`w-4 h-4 text-zinc-400 transition-transform duration-150 shrink-0 ${
                          isOpen ? 'rotate-180' : ''
                        }`}
                      />
                    </button>

                    {isOpen && (
                      <div className="px-4 pb-4 pt-2 border-t border-white/[0.06] bg-white/[0.03] grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                        <div className="space-y-2">
                          <div>
                            <span className="font-semibold text-zinc-100 uppercase tracking-wider text-[11px] block">
                              What It Does
                            </span>
                            <p className="text-zinc-300 mt-0.5 leading-relaxed">{item.whatItDoes}</p>
                          </div>
                          <div>
                            <span className="font-semibold text-zinc-100 uppercase tracking-wider text-[11px] block">
                              Why It Matters
                            </span>
                            <p className="text-zinc-300 mt-0.5 leading-relaxed">
                              {item.whyItMattersForBusiness}
                            </p>
                          </div>
                        </div>

                        <div className="space-y-2">
                          <div>
                            <span className="font-semibold text-zinc-100 uppercase tracking-wider text-[11px] block">
                              How to Test It Now
                            </span>
                            <ul className="mt-1 space-y-1 text-zinc-300 list-disc pl-4">
                              {item.howToTest.map((stepLine, idx) => (
                                <li key={idx}>{stepLine}</li>
                              ))}
                            </ul>
                          </div>
                          <div className="bg-amber-500/10 border border-amber-500/20 rounded-lg p-2.5 text-amber-300">
                            <strong className="font-semibold">Watch out: </strong>
                            {item.commonPitfall}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="mt-5 pt-4 border-t border-white/[0.06] flex items-center justify-between">
              <span className="text-xs text-zinc-500">
                Ready to configure splits and generate your PDF agreement?
              </span>
              <button
                type="button"
                onClick={() => setActiveView('WORKSPACE')}
                className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#2563EB] hover:bg-[#1D4ED8] text-white text-xs font-semibold rounded-lg transition-colors"
              >
                <span>Back to Deal Workspace</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* VIEW 3: PROVENANCE & LIVE MANIFEST INSPECTOR */}
      {activeView === 'AUDIT_INSPECTOR' && (
        <div className="bg-[#18181B] border border-white/[0.08] rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-white/[0.06]">
            <div>
              <h3 className="text-base font-bold text-zinc-100">
                Live Cryptographic & Export Manifest Inspector
              </h3>
              <p className="text-xs text-zinc-400 mt-0.5">
                Inspect the exact metadata and financial payload embedded inside the Sync ZIP bundle (`clearance_manifest.json`).
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  handleCopyText(
                    'sha256',
                    track.sha256Hash
                  )
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium bg-[#222226] hover:bg-white/10 border border-white/[0.08] rounded-lg text-zinc-200"
              >
                {copiedValue === 'sha256' ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>SHA-256 Copied</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5 text-zinc-400" />
                    <span>Copy SHA-256</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={() => setActiveView('WORKSPACE')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold bg-[#2563EB] hover:bg-[#1D4ED8] text-white rounded-lg"
              >
                <span>Return to Deal</span>
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs tabular-nums">
            <div className="border border-white/[0.08] rounded-xl p-3.5 bg-white/[0.03]">
              <span className="text-zinc-500 uppercase font-semibold text-[10px] tracking-wider block">
                Provenance Gate
              </span>
              <span className="text-sm font-bold text-zinc-100 mt-1 block">
                {isBlockedByCompliance ? 'QUARANTINED / BLOCKED' : 'C2PA VERIFIED'}
              </span>
              <span className="text-zinc-400 mt-0.5 block">
                Watermark: <code className="font-mono">{track.watermarkHexId}</code>
              </span>
            </div>

            <div className="border border-white/[0.08] rounded-xl p-3.5 bg-white/[0.03]">
              <span className="text-zinc-500 uppercase font-semibold text-[10px] tracking-wider block">
                Split Sum Check
              </span>
              <span
                className={`text-sm font-bold mt-1 block ${
                  isSplitValid ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {totalSplitPercent.toFixed(1)}% / 100.0%
              </span>
              <span className="text-zinc-400 mt-0.5 block">
                Net Pool: {formatEur(netEscrowEur)}
              </span>
            </div>

            <div className="border border-white/[0.08] rounded-xl p-3.5 bg-white/[0.03]">
              <span className="text-zinc-500 uppercase font-semibold text-[10px] tracking-wider block">
                Tax & Counterparty
              </span>
              <span className="text-sm font-bold text-zinc-100 mt-1 block">
                {entityType} • {TAX_REGIME_OPTIONS[taxRegime].badge}
              </span>
              <span className="text-zinc-400 mt-0.5 block font-mono">
                {taxValidation.normalized || 'MISSING_ID'}
              </span>
            </div>
          </div>

          <pre className="bg-[#121214] border border-white/[0.08] text-zinc-100 text-xs font-mono p-4 rounded-xl overflow-x-auto leading-relaxed">
            {JSON.stringify(
              {
                dealId: track.id,
                recording: track.title,
                rightsHolder: track.creatorName,
                c2paVerified: track.c2paVerified,
                isAiQuarantined: track.isAiQuarantined,
                watermarkHexId: track.watermarkHexId,
                sha256Hash: track.sha256Hash,
                splitsPercent: {
                  leadCreator: creatorSplit,
                  coProducer: coProducerSplit,
                  labelOrPublisher: labelSplit,
                  total: totalSplitPercent,
                },
                payoutsEur: {
                  gross: grossEur,
                  platformFee: platformFeeEur,
                  netPool: netEscrowEur,
                  withholdingTax: withholdingTaxEur,
                  leadCreatorNet: creatorPayoutEur,
                  coProducerNet: coProducerPayoutEur,
                  labelNet: labelPayoutEur,
                },
                escrowState: isTrackCleared ? 'SEALED_CLEARED' : 'DRAFT_PENDING',
                receiptId: receipt?.transactionId ?? null,
                modularScope: modularScopeJson(deal),
                annexA: annexAJson(sampleClearance),
              },
              null,
              2
            )}
          </pre>
        </div>
      )}

      {/* MAIN WORKSPACE VIEW */}
      {activeView === 'WORKSPACE' && (
        <>
          {/* 3-Step Progress Bar: click a step to jump to its card */}
          <ol aria-label="Deal steps" className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            {(() => {
              const steps = [
                { id: 'deal-step-1', title: '1. Origin & C2PA Check', done: !isBlockedByCompliance, detail: track.isAiQuarantined ? 'Blocked: AI quarantine' : !track.c2paVerified ? 'Blocked: C2PA provenance missing' : 'Human origin verified' },
                { id: 'deal-step-2', title: '2. 100% Split & Tax Routing', done: isSplitValid && taxValidation.valid, detail: `Total ${totalSplitPercent.toFixed(1)}% • ${TAX_REGIME_OPTIONS[taxRegime].badge}` },
                { id: 'deal-step-3', title: '3. Seal Escrow & Export PDF', done: isTrackCleared, detail: isTrackCleared ? 'Contract & ZIP ready' : legalConsentChecked ? 'Consent given • ready to seal' : 'Consent + seal pending' },
              ];
              const current = steps.findIndex((st) => !st.done);
              return steps.map((st, i) => {
                const blocked = i === 0 && !st.done;
                return (
                  <li key={st.id}>
                    <button
                      type="button"
                      onClick={() => document.getElementById(st.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                      aria-current={i === current ? 'step' : undefined}
                      className={`w-full h-full text-left flex items-center gap-2.5 rounded-xl px-4 py-3 border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
                        st.done
                          ? 'bg-emerald-500/10 border-emerald-500/20 text-emerald-100 hover:border-emerald-500/40'
                          : blocked
                          ? 'bg-rose-500/10 border-rose-500/20 text-rose-100 hover:border-rose-500/40'
                          : i === current
                          ? 'bg-[#18181B] border-[#2563EB]/60 text-zinc-100 hover:border-[#2563EB]'
                          : 'bg-[#18181B] border-white/[0.08] text-zinc-300 hover:border-white/20'
                      }`}
                    >
                      {st.done ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : blocked ? (
                        <ShieldAlert className="w-4 h-4 text-rose-400 shrink-0" />
                      ) : (
                        <span className={`w-5 h-5 rounded-full text-[11px] font-bold flex items-center justify-center tabular-nums shrink-0 ${i === current ? 'bg-[#2563EB] text-white' : 'bg-white/10 text-zinc-400'}`}>
                          {i + 1}
                        </span>
                      )}
                      <span className="min-w-0">
                        <span className="font-semibold block">{st.title}</span>
                        <span className="text-[11px] text-zinc-400 tabular-nums">{st.detail}</span>
                      </span>
                    </button>
                  </li>
                );
              });
            })()}
          </ol>

          {/* Semantic Compliance Block Alert (Quarantined / Missing C2PA) */}
          {isBlockedByCompliance && (
            <div
              role="alert"
              className="bg-rose-500/10 border border-rose-500/20 rounded-2xl p-4 flex items-start gap-3"
            >
              <AlertTriangle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="text-sm">
                <p className="font-semibold text-rose-200">
                  Deal Seal Blocked: AI Quarantine / Missing C2PA Provenance
                </p>
                <p className="text-rose-300 text-xs mt-1 leading-relaxed">
                  This recording is flagged in quarantine or lacks a verified C2PA cryptographic manifest. Under ClearVault B2B and EU AI Act safeguards, escrow locking, legal contract signing, and sync bundle exports are disabled until raw human stems are verified.
                </p>
              </div>
            </div>
          )}

          {/* Confirmation Banner After Deal Is Sealed */}
          {isTrackCleared && (
            <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
              <div className="flex items-start gap-3">
                <BadgeCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                <div className="text-sm">
                  <p className="font-semibold text-emerald-200">
                    Deal Sealed, Escrow Locked & Master Cleared for Commercial Use
                  </p>
                  <p className="text-emerald-300 text-xs mt-0.5 tabular-nums">
                    {receipt
                      ? `Escrow TX: ${receipt.transactionId} • Seal: ${receipt.sealCertificateCode} • Sealed ${receipt.clearedAtReadable}`
                      : 'Status CLEARED active — legal PDF deed and sync bundle ZIP are ready for download.'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleDownloadPdf}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#18181B] hover:bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 text-xs font-semibold rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span>Download Legal PDF</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadSyncZip}
                  disabled={isBuildingZip}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
                >
                  <Archive className="w-3.5 h-3.5" />
                  <span>{isBuildingZip ? 'Building ZIP...' : 'Download Sync ZIP'}</span>
                </button>
              </div>
            </div>
          )}

          {/* Main 2/3 Left + 1/3 Right Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left Column (2/3) */}
            <div className="lg:col-span-2 space-y-6">
              {/* Card 1: Selected Recording & Provenance Audit */}
              <div id="deal-step-1" className="scroll-mt-4 bg-[#18181B] border border-white/[0.08] rounded-2xl overflow-hidden shadow-2xs">
                <div className="p-5 border-b border-white/[0.08] bg-white/[0.03] flex flex-wrap justify-between items-start gap-3">
                  <div>
                    <span className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">
                      Selected Recording
                    </span>
                    <h3 className="text-lg font-bold text-zinc-100 mt-0.5">
                      {track.title}
                    </h3>
                    <div className="flex flex-wrap items-center gap-2 mt-1 text-xs text-zinc-400 tabular-nums">
                      <span className="font-semibold text-zinc-100">{track.creatorName}</span>
                      <span className="text-zinc-300">•</span>
                      <span>{track.bpm} BPM</span>
                      <span className="text-zinc-300">•</span>
                      <span>{track.stems.length} Isolated Stems</span>
                    </div>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border ${
                      isTrackCleared
                        ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                        : isBlockedByCompliance
                        ? 'bg-rose-500/10 text-rose-400 border-rose-500/20'
                        : 'bg-amber-500/10 text-amber-300 border-amber-500/20'
                    }`}
                  >
                    {isTrackCleared ? (
                      <>
                        <BadgeCheck className="w-3.5 h-3.5" />
                        <span>Sealed & Cleared</span>
                      </>
                    ) : isBlockedByCompliance ? (
                      <>
                        <ShieldAlert className="w-3.5 h-3.5" />
                        <span>AI Quarantine</span>
                      </>
                    ) : (
                      <>
                        <Lock className="w-3.5 h-3.5" />
                        <span>Awaiting Seal</span>
                      </>
                    )}
                  </span>
                </div>

                <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="border border-white/[0.08] rounded-xl p-4 bg-[#18181B] flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <span className="text-[10px] text-zinc-500 uppercase font-semibold tracking-wider block">
                        C2PA & Origin Attestation
                      </span>
                      <span className="text-sm font-bold text-zinc-100 mt-0.5 block">
                        {isBlockedByCompliance
                          ? 'Unverified / Quarantined'
                          : '100% Human-Made Verified'}
                      </span>
                      <div className="font-mono text-[11px] text-zinc-500 mt-1.5 flex items-center gap-1.5 tabular-nums break-all">
                        <Hash className="w-3.5 h-3.5 shrink-0 text-zinc-400" />
                        <span>
                          {showFullHash
                            ? track.sha256Hash
                            : `${track.sha256Hash.slice(0, 12)}…${track.sha256Hash.slice(-8)}`}
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowFullHash((prev) => !prev)}
                          title={showFullHash ? 'Collapse hash' : 'Expand full SHA-256'}
                          className="text-zinc-400 hover:text-white shrink-0"
                        >
                          {showFullHash ? (
                            <EyeOff className="w-3.5 h-3.5" />
                          ) : (
                            <Eye className="w-3.5 h-3.5" />
                          )}
                        </button>
                      </div>
                    </div>
                    {isBlockedByCompliance ? (
                      <ShieldAlert className="w-5 h-5 text-rose-400 shrink-0" />
                    ) : (
                      <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0" />
                    )}
                  </div>

                  <div className="border border-white/[0.08] rounded-xl p-4 bg-[#18181B] flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <span className="text-[10px] text-zinc-500 uppercase font-semibold tracking-wider block">
                        AudioSeal Forensic Watermark
                      </span>
                      <span className="text-sm font-mono font-bold text-zinc-100 mt-0.5 block tabular-nums">
                        {track.watermarkHexId}
                      </span>
                      <span className="text-zinc-500 mt-1.5 block leading-relaxed">
                        {isTrackCleared
                          ? 'Master unlocked for cleared commercial delivery'
                          : 'Audition protection active until deal is sealed'}
                      </span>
                    </div>
                    {isTrackCleared ? (
                      <Unlock className="w-5 h-5 text-emerald-400 shrink-0" />
                    ) : (
                      <Lock className="w-5 h-5 text-blue-400 shrink-0" />
                    )}
                  </div>
                </div>
              </div>

              {/* Card 2: 100.0% Split Calculator & Industry Presets */}
              <div id="deal-step-2" className="scroll-mt-4 bg-[#18181B] border border-white/[0.08] rounded-2xl overflow-hidden shadow-2xs">
                <div className="p-5 border-b border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5">
                    <div className="w-9 h-9 rounded-xl bg-[#2563EB]/10 border border-[#2563EB]/30 text-blue-400 flex items-center justify-center">
                      <Sliders className="w-4 h-4" />
                    </div>
                    <div>
                      <h3 className="text-base font-bold text-zinc-100">
                        Revenue & Rights Split (Master & Publishing)
                      </h3>
                      <p className="text-xs text-zinc-400">
                        {isTrackCleared
                          ? 'Splits are contractually locked for this sealed transaction.'
                          : 'Allocations must sum to exactly 100.0% to enable escrow sealing and payouts.'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold border tabular-nums ${
                        isSplitValid
                          ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                          : 'bg-rose-500/10 text-rose-400 border-rose-500/20'
                      }`}
                    >
                      <Scale className="w-3.5 h-3.5" />
                      <span>Total: {totalSplitPercent.toFixed(1)}%</span>
                    </span>

                    {!isTrackCleared && (
                      <button
                        type="button"
                        onClick={handleAutoBalance}
                        disabled={isSplitValid}
                        title="Rescale every share proportionally to exactly 100.0%; rounding goes to the lead creator"
                        className="px-2.5 py-1 text-xs font-semibold text-blue-400 hover:text-blue-300 bg-[#2563EB]/10 hover:bg-[#2563EB]/20 border border-[#2563EB]/30 rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] disabled:opacity-50 disabled:cursor-default disabled:hover:bg-[#2563EB]/10"
                      >
                        {isSplitValid ? 'Balanced 100.0%' : `Auto-Balance 100% (${splitDelta > 0 ? '+' : ''}${splitDelta.toFixed(1)}%)`}
                      </button>
                    )}
                  </div>
                </div>

                <div className="p-5 space-y-5">
                  {/* Deal Split Presets Bar */}
                  {!isTrackCleared && (
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[11px] text-zinc-500">
                        <span className="font-semibold uppercase tracking-wider">
                          Quick Deal Presets
                        </span>
                        <span>Click any preset to apply instantly</span>
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {DEAL_PRESETS.map((preset) => {
                          const isSelected = selectedPreset === preset.id;
                          return (
                            <button
                              key={preset.id}
                              type="button"
                              onClick={() => handleApplyPreset(preset)}
                              className={`text-left p-2.5 rounded-xl border transition-all duration-150 ${
                                isSelected
                                  ? 'bg-[#2563EB]/10 border-[#2563EB]/60 text-zinc-100'
                                  : 'bg-white/[0.03] hover:bg-white/10 border-white/[0.08] text-zinc-300'
                              }`}
                            >
                              <div className="flex flex-wrap items-start justify-between gap-1.5">
                                <span className="text-xs font-bold text-zinc-100 break-words">
                                  {preset.label}
                                </span>
                                <span className="shrink-0 text-[10px] font-mono font-semibold text-blue-400 bg-[#18181B] border border-[#2563EB]/30 px-1.5 py-0.5 rounded tabular-nums">
                                  {preset.tag}
                                </span>
                              </div>
                              <p className="text-[11px] text-zinc-400 mt-1 leading-relaxed break-words">
                                {preset.description}
                              </p>
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Row 1: Lead Creator */}
                  <div className="space-y-2 pt-2">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <div>
                        <span className="font-semibold text-zinc-100">
                          Lead Creator ({track.creatorName})
                        </span>
                        <span className="text-xs text-zinc-500 ml-2">Master + Composition</span>
                      </div>
                      <div className="flex items-center gap-3 tabular-nums">
                        <span className="text-xs text-zinc-500">
                          Net:{' '}
                          <strong className="text-zinc-100 font-mono">
                            {formatEur(creatorPayoutEur)}
                          </strong>
                        </span>
                        <div className="flex items-center border border-white/15 rounded-lg bg-[#121214] overflow-hidden focus-within:ring-2 focus-within:ring-[#2563EB]">
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step={0.5}
                            disabled={isTrackCleared}
                            aria-label="Lead Creator split percentage"
                            value={creatorSplit}
                            onChange={(e) => {
                              setCreatorSplit(clampPercent(e.target.value));
                              setSelectedPreset('CUSTOM');
                            }}
                            className="w-16 bg-transparent px-2 py-1 text-right text-sm font-mono font-semibold text-zinc-100 tabular-nums focus:outline-none disabled:bg-white/5 disabled:text-zinc-500"
                          />
                          <span className="px-2 py-1 text-xs text-zinc-500 bg-[#222226] border-l border-white/[0.08]">
                            %
                          </span>
                        </div>
                      </div>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={0.5}
                      disabled={isTrackCleared}
                      aria-label="Lead Creator split slider"
                      value={creatorSplit}
                      onChange={(e) => {
                        setCreatorSplit(clampPercent(e.target.value));
                        setSelectedPreset('CUSTOM');
                      }}
                      className="w-full accent-[#2563EB] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    />
                  </div>

                  {/* Row 2: Co-Producer / Topliner */}
                  <div className="space-y-2 pt-3 border-t border-white/[0.06]">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <div>
                        <span className="font-semibold text-zinc-100">
                          Co-Producer / Topliner
                        </span>
                        <span className="text-xs text-zinc-500 ml-2">Registered Collaborator</span>
                      </div>
                      <div className="flex items-center gap-3 tabular-nums">
                        <span className="text-xs text-zinc-500">
                          Net:{' '}
                          <strong className="text-zinc-100 font-mono">
                            {formatEur(coProducerPayoutEur)}
                          </strong>
                        </span>
                        <div className="flex items-center border border-white/15 rounded-lg bg-[#121214] overflow-hidden focus-within:ring-2 focus-within:ring-[#2563EB]">
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step={0.5}
                            disabled={isTrackCleared}
                            aria-label="Co-Producer split percentage"
                            value={coProducerSplit}
                            onChange={(e) => {
                              setCoProducerSplit(clampPercent(e.target.value));
                              setSelectedPreset('CUSTOM');
                            }}
                            className="w-16 bg-transparent px-2 py-1 text-right text-sm font-mono font-semibold text-zinc-100 tabular-nums focus:outline-none disabled:bg-white/5 disabled:text-zinc-500"
                          />
                          <span className="px-2 py-1 text-xs text-zinc-500 bg-[#222226] border-l border-white/[0.08]">
                            %
                          </span>
                        </div>
                      </div>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={0.5}
                      disabled={isTrackCleared}
                      aria-label="Co-Producer split slider"
                      value={coProducerSplit}
                      onChange={(e) => {
                        setCoProducerSplit(clampPercent(e.target.value));
                        setSelectedPreset('CUSTOM');
                      }}
                      className="w-full accent-[#2563EB] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    />
                  </div>

                  {/* Row 3: Label / Sync Publisher */}
                  <div className="space-y-2 pt-3 border-t border-white/[0.06]">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <div>
                        <span className="font-semibold text-zinc-100">
                          Label / Sync Publisher
                        </span>
                        <span className="text-xs text-zinc-500 ml-2">Commercial Exploitation Share</span>
                      </div>
                      <div className="flex items-center gap-3 tabular-nums">
                        <span className="text-xs text-zinc-500">
                          Net:{' '}
                          <strong className="text-zinc-100 font-mono">
                            {formatEur(labelPayoutEur)}
                          </strong>
                        </span>
                        <div className="flex items-center border border-white/15 rounded-lg bg-[#121214] overflow-hidden focus-within:ring-2 focus-within:ring-[#2563EB]">
                          <input
                            type="number"
                            min={0}
                            max={100}
                            step={0.5}
                            disabled={isTrackCleared}
                            aria-label="Label split percentage"
                            value={labelSplit}
                            onChange={(e) => {
                              setLabelSplit(clampPercent(e.target.value));
                              setSelectedPreset('CUSTOM');
                            }}
                            className="w-16 bg-transparent px-2 py-1 text-right text-sm font-mono font-semibold text-zinc-100 tabular-nums focus:outline-none disabled:bg-white/5 disabled:text-zinc-500"
                          />
                          <span className="px-2 py-1 text-xs text-zinc-500 bg-[#222226] border-l border-white/[0.08]">
                            %
                          </span>
                        </div>
                      </div>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      step={0.5}
                      disabled={isTrackCleared}
                      aria-label="Label split slider"
                      value={labelSplit}
                      onChange={(e) => {
                        setLabelSplit(clampPercent(e.target.value));
                        setSelectedPreset('CUSTOM');
                      }}
                      className="w-full accent-[#2563EB] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                    />
                  </div>

                  {!isSplitValid && !isTrackCleared && (
                    <div className="bg-amber-500/10 border border-amber-500/20 rounded-xl p-3 flex items-center justify-between gap-3 text-xs text-amber-200 tabular-nums">
                      <div className="flex items-center gap-2">
                        <AlertCircle className="w-4 h-4 text-amber-300 shrink-0" />
                        <span>
                          {splitDelta > 0
                            ? `${splitDelta.toFixed(1)}% remaining to reach exactly 100.0%.`
                            : `Exceeded 100.0% by ${Math.abs(splitDelta).toFixed(1)}%.`}
                        </span>
                      </div>
                      <button
                        type="button"
                        onClick={handleAutoBalance}
                        className="font-bold underline hover:text-amber-100 shrink-0"
                      >
                        Fix to 100.0%
                      </button>
                    </div>
                  )}

                  {/* Streaming Royalty Simulator (Post-Release DSP Backend) */}
                  <div className="pt-4 border-t border-white/[0.08]">
                    <div className="bg-white/[0.03] border border-white/[0.08] rounded-xl p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <TrendingUp className="w-4 h-4 text-blue-400" />
                          <span className="text-xs font-bold text-zinc-100">
                            Post-Release Streaming Royalty Simulator (DSP Backend)
                          </span>
                        </div>
                        <span className="text-xs font-mono font-bold text-blue-400 bg-[#2563EB]/10 border border-[#2563EB]/30 px-2.5 py-0.5 rounded-full tabular-nums">
                          {projectedStreams.toLocaleString('en-US')} streams
                        </span>
                      </div>

                      <input
                        type="range"
                        min={100000}
                        max={5000000}
                        step={50000}
                        aria-label="Projected DSP streams volume"
                        value={projectedStreams}
                        onChange={(e) => setProjectedStreams(Number(e.target.value))}
                        className="w-full accent-[#2563EB] cursor-pointer"
                      />

                      <div className="grid grid-cols-3 gap-2.5 pt-1 text-xs tabular-nums">
                        <div className="bg-[#18181B] border border-white/[0.08] rounded-lg p-2.5">
                          <span className="text-zinc-500 block">
                            Lead Creator ({creatorSplit.toFixed(1)}%)
                          </span>
                          <span className="font-mono font-bold text-zinc-100 text-sm mt-0.5 block">
                            {formatEur(creatorStreamNetEur)}
                          </span>
                        </div>
                        <div className="bg-[#18181B] border border-white/[0.08] rounded-lg p-2.5">
                          <span className="text-zinc-500 block">
                            Co-Producer ({coProducerSplit.toFixed(1)}%)
                          </span>
                          <span className="font-mono font-bold text-zinc-100 text-sm mt-0.5 block">
                            {formatEur(coProducerStreamNetEur)}
                          </span>
                        </div>
                        <div className="bg-[#18181B] border border-white/[0.08] rounded-lg p-2.5">
                          <span className="text-zinc-500 block">
                            Label ({labelSplit.toFixed(1)}%)
                          </span>
                          <span className="font-mono font-bold text-zinc-100 text-sm mt-0.5 block">
                            {formatEur(labelStreamNetEur)}
                          </span>
                        </div>
                      </div>

                      <p className="text-[11px] text-zinc-500 tabular-nums">
                        Assumptions: €{BLENDED_STREAM_RATE_EUR.toFixed(4)} blended DSP rate (Spotify, Apple Music & YouTube), less {(PLATFORM_FEE_RATE * 100).toFixed(0)}% ClearVault fee
                        {taxRegime === 'RO_INDIVIDUAL' ? ' and 10.0% individual withholding tax.' : '.'}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Card 3: Legal Entity, Tax Routing & Commercial Scope */}
              <div className="bg-[#18181B] border border-white/[0.08] rounded-2xl overflow-hidden shadow-2xs">
                <div className="p-5 border-b border-white/[0.08] flex items-center gap-2.5">
                  <div className="w-9 h-9 rounded-xl bg-[#2563EB]/10 border border-[#2563EB]/30 text-blue-400 flex items-center justify-center">
                    <Landmark className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-base font-bold text-zinc-100">
                      Legal Entity, Tax Routing & Commercial Scope
                    </h3>
                    <p className="text-xs text-zinc-400">
                      Entity details, tax jurisdiction, and licensing scope written into the PDF contract and payout ledger.
                    </p>
                  </div>
                </div>

                <div className="p-5 space-y-4">
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-zinc-300 mb-1.5">
                        Legal Entity Type
                      </label>
                      <div className="grid grid-cols-3 gap-1.5 bg-white/5 p-1 rounded-xl border border-white/[0.08]">
                        {(['SRL', 'PFA', 'INDIVIDUAL'] as const).map((typeOption) => (
                          <button
                            key={typeOption}
                            type="button"
                            disabled={isTrackCleared}
                            onClick={() => handleEntityTypeChange(typeOption)}
                            className={`py-1.5 px-2 rounded-lg text-xs font-semibold transition-all duration-150 disabled:cursor-not-allowed ${
                              entityType === typeOption
                                ? 'bg-[#18181B] text-zinc-100 shadow-2xs border border-white/[0.08]'
                                : 'text-zinc-400 hover:text-white'
                            }`}
                          >
                            {typeOption === 'INDIVIDUAL' ? 'PF (Individual)' : typeOption}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <label
                        htmlFor="fiscal-tax-id"
                        className="block text-xs font-semibold text-zinc-300 mb-1.5"
                      >
                        {entityType === 'INDIVIDUAL' ? 'CNP / Verified KYC ID' : 'CUI / VAT / Tax ID'}
                      </label>
                      <input
                        id="fiscal-tax-id"
                        type="text"
                        disabled={isTrackCleared}
                        value={taxIdInput}
                        onChange={(e) => setTaxIdInput(e.target.value)}
                        placeholder={
                          entityType === 'INDIVIDUAL' ? 'e.g. KYC-RO-8821' : 'e.g. RO42981044'
                        }
                        className={`w-full bg-[#121214] border rounded-xl px-3 py-2 text-sm font-mono text-zinc-100 focus:outline-none focus-visible:ring-2 disabled:bg-white/5 disabled:text-zinc-500 ${
                          taxValidation.valid
                            ? 'border-white/[0.08] focus:border-[#2563EB] focus-visible:ring-[#2563EB]'
                            : 'border-rose-500/30 focus:border-red-600 focus-visible:ring-red-500'
                        }`}
                      />
                    </div>

                    <div>
                      <label
                        htmlFor="tax-regime-select"
                        className="block text-xs font-semibold text-zinc-300 mb-1.5"
                      >
                        Tax & Settlement Regime
                      </label>
                      <div className="relative">
                        <select
                          id="tax-regime-select"
                          disabled={isTrackCleared}
                          value={taxRegime}
                          onChange={(e) => setTaxRegime(e.target.value as TaxRegime)}
                          className="w-full appearance-none [color-scheme:dark] bg-[#121214] border border-white/15 rounded-xl pl-3 pr-8 py-2 text-sm text-zinc-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] disabled:bg-white/5 disabled:text-zinc-500"
                        >
                          {allowedRegimes.map((regimeKey) => (
                            <option key={regimeKey} value={regimeKey}>
                              {TAX_REGIME_OPTIONS[regimeKey].badge} — {TAX_REGIME_OPTIONS[regimeKey].shortLabel}
                            </option>
                          ))}
                        </select>
                        <ChevronDown className="w-4 h-4 text-zinc-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
                      </div>
                    </div>
                  </div>

                  {!taxValidation.valid && taxValidation.error && (
                    <div className="bg-rose-500/10 border border-rose-500/20 rounded-xl px-3.5 py-2.5 flex items-center gap-2 text-xs text-rose-300">
                      <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
                      <span>{taxValidation.error}</span>
                    </div>
                  )}

                  <div className="bg-[#222226] border border-white/[0.08] rounded-xl p-3.5 flex items-start gap-2.5 text-xs text-zinc-400">
                    {entityType === 'INDIVIDUAL' ? (
                      <User className="w-4 h-4 text-zinc-500 shrink-0 mt-0.5" />
                    ) : (
                      <Building2 className="w-4 h-4 text-blue-400 shrink-0 mt-0.5" />
                    )}
                    <div className="space-y-1">
                      <div>
                        <span className="font-bold text-zinc-100">
                          {TAX_REGIME_OPTIONS[taxRegime].label}:{' '}
                        </span>
                        <span>{TAX_REGIME_OPTIONS[taxRegime].note}</span>
                      </div>
                      <div className="text-[11px] text-zinc-500">
                        Channel: {TAX_REGIME_OPTIONS[taxRegime].settlementChannel}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="deal-scope-notes"
                      className="block text-xs font-semibold text-zinc-300 mb-1.5"
                    >
                      Commercial Licensing Scope (Included in PDF Clause 3.3)
                    </label>
                    <textarea
                      id="deal-scope-notes"
                      rows={3}
                      disabled={isTrackCleared}
                      value={dealNotes}
                      onChange={(e) => setDealNotes(e.target.value)}
                      className="w-full resize-y bg-[#121214] border border-white/15 rounded-xl px-3 py-2 text-xs leading-relaxed text-zinc-200 whitespace-pre-wrap break-words focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] disabled:bg-white/5 disabled:text-zinc-400"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Right Column (1/3): Escrow Summary, Seal Deal Action & PDF / ZIP Exports */}
            <div className="space-y-4">
              <div id="deal-step-3" className="scroll-mt-4 bg-[#18181B] border border-white/[0.08] rounded-2xl p-5 space-y-4 shadow-2xs sticky top-4">
                <div className="flex items-center justify-between">
                  <h4 className="text-sm font-bold text-zinc-100">Escrow & Split Summary</h4>
                  <span className="text-xs font-semibold text-blue-400 bg-[#2563EB]/10 border border-[#2563EB]/30 px-2.5 py-0.5 rounded-full">
                    {TAX_REGIME_OPTIONS[taxRegime].badge}
                  </span>
                </div>

                <div>
                  <span className="text-[11px] font-semibold text-zinc-500 uppercase tracking-wider">
                    Gross Deal Value
                  </span>
                  <div className="text-3xl font-bold text-zinc-100 tracking-tight tabular-nums mt-0.5">
                    {formatEur(grossEur)}{' '}
                    <span className="text-sm font-normal text-zinc-500">EUR</span>
                  </div>
                  {!isTrackCleared && !deal && (
                    <label className="mt-2 flex items-center gap-2 text-[11px] text-zinc-400">
                      <span>Edit gross (€)</span>
                      <input
                        type="number"
                        min={0}
                        step={50}
                        value={grossEur}
                        onChange={(e) => {
                          const v = Number.parseFloat(e.target.value);
                          setGrossById((prev) => ({ ...prev, [track.id]: Number.isFinite(v) ? Math.max(0, Math.round(v * 100) / 100) : 0 }));
                        }}
                        className="w-28 bg-[#121214] border border-white/15 rounded-lg px-2 py-1 text-xs font-mono tabular-nums text-zinc-100 [color-scheme:dark] focus:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB]"
                      />
                    </label>
                  )}
                  {deal && (
                    <p className="mt-2 rounded-xl border border-[#2563EB]/30 bg-[#2563EB]/10 px-3 py-2 text-[11px] leading-relaxed text-blue-200">
                      Modular deal locked: {scopeLine(deal)}.
                    </p>
                  )}
                </div>

                {/* Fee & Net Distributable Breakdown */}
                <ol className="space-y-2 pt-3 border-t border-white/[0.08] text-sm tabular-nums">
                  <li className="flex justify-between text-zinc-300">
                    <span><span className="text-zinc-500">1.</span> Gross value</span>
                    <span className="font-mono text-zinc-100">{formatEur(grossEur)}</span>
                  </li>
                  <li className="flex justify-between text-zinc-400">
                    <span><span className="text-zinc-500">2.</span> Platform fee ({(PLATFORM_FEE_RATE * 100).toFixed(1)}%)</span>
                    <span className="font-mono text-zinc-100">−{formatEur(platformFeeEur)}</span>
                  </li>
                  <li className="flex justify-between font-semibold text-zinc-100">
                    <span><span className="text-zinc-500 font-normal">3.</span> Net distributable pool ({((1 - PLATFORM_FEE_RATE) * 100).toFixed(1)}%)</span>
                    <span className="font-mono">{formatEur(netEscrowEur)}</span>
                  </li>
                </ol>

                {/* Beneficiary Breakdown: split share → withholding at source → net payout */}
                <div className="bg-[#222226] border border-white/[0.08] rounded-xl p-3.5 space-y-2.5 text-xs tabular-nums">
                  <div className="flex justify-between text-zinc-500 font-semibold uppercase tracking-wider text-[10px]">
                    <span>4. Split distribution ({totalSplitPercent.toFixed(1)}%)</span>
                    <span>5. Withholding → Net</span>
                  </div>
                  {payoutRows.map((row) => (
                    <div key={row.label} className="space-y-0.5">
                      <div className="flex justify-between gap-2 text-zinc-300">
                        <span className="min-w-0 break-words">
                          {row.label} <span className="text-zinc-500">({row.pct.toFixed(1)}% • {row.entity})</span>
                        </span>
                        <span className="font-mono text-zinc-400 shrink-0">{formatEur(row.gross)}</span>
                      </div>
                      <div className={`flex justify-between gap-2 pl-2 border-l-2 ${row.tax > 0 ? 'border-amber-500/40 text-amber-300' : 'border-white/10 text-zinc-500'}`}>
                        <span>
                          {row.rate > 0 ? `Withheld at source ${(row.rate * 100).toFixed(1)}% (RO PF)` : 'No withholding (0% • PFA / SRL B2B)'}
                          {row.tax > 0 && <span className="font-mono"> −{formatEur(row.tax)}</span>}
                        </span>
                        <span className="font-mono font-bold text-zinc-100 shrink-0">{formatEur(row.net)}</span>
                      </div>
                    </div>
                  ))}
                  <div className="flex justify-between pt-2 border-t border-white/[0.08] text-zinc-300">
                    <span>Net paid out{withholdingTaxEur > 0 ? ` • tax withheld ${formatEur(withholdingTaxEur)}` : ''}</span>
                    <span className="font-mono font-bold text-zinc-100">{formatEur(totalDistributedNetEur)}</span>
                  </div>
                </div>

                {/* Legal Attestation Checkbox */}
                <label
                  className={`flex items-start gap-2.5 text-xs select-none pt-1 leading-relaxed ${
                    isBlockedByCompliance || isTrackCleared
                      ? 'text-zinc-400 cursor-not-allowed'
                      : 'text-zinc-300 cursor-pointer'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={legalConsentChecked}
                    onChange={(e) => setLegalConsentChecked(e.target.checked)}
                    disabled={isBlockedByCompliance || isTrackCleared}
                    className="mt-0.5 rounded border-white/15 bg-[#121214] accent-[#2563EB] [color-scheme:dark] focus:ring-[#2563EB]"
                  />
                  <span>
                    I confirm the <strong>EU AI Act</strong> anti-voice-cloning warranty (no AI-cloned voice or likeness), accept the commercial licensing scope and escrow terms above, and authorize locking the funds in escrow.
                  </span>
                </label>

                {!isTrackCleared && (
                  <ul aria-label="Seal requirements" className="space-y-1 text-[11px]">
                    {[
                      { ok: !track.isAiQuarantined, label: 'Not in AI quarantine' },
                      { ok: track.c2paVerified, label: 'C2PA provenance verified' },
                      { ok: isSplitValid, label: `Splits total 100.0% (now ${totalSplitPercent.toFixed(1)}%)` },
                      { ok: taxValidation.valid, label: 'Tax / KYC ID valid' },
                      { ok: legalConsentChecked, label: 'Legal consent checked' },
                    ].map((req) => (
                      <li key={req.label} className={`flex items-center gap-1.5 tabular-nums ${req.ok ? 'text-emerald-400' : 'text-zinc-500'}`}>
                        {req.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
                        <span>{req.label}</span>
                      </li>
                    ))}
                  </ul>
                )}

                {/* Primary CTA: Seal Deal & Lock Escrow */}
                {!isTrackCleared ? (
                  <button
                    type="button"
                    onClick={handleExecuteEscrow}
                    disabled={!canExecuteEscrow}
                    className={`w-full inline-flex items-center justify-center gap-2 px-4 py-3 font-semibold text-sm rounded-xl transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] focus-visible:ring-offset-2 focus-visible:ring-offset-[#121214] ${
                      canExecuteEscrow
                        ? 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white cursor-pointer shadow-xs'
                        : 'bg-white/5 text-zinc-400 border border-white/[0.08] cursor-not-allowed'
                    }`}
                  >
                    {isExecutingEscrow ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Sealing Escrow &amp; Signing...</span>
                      </>
                    ) : (
                      <>
                        <Stamp className="w-4 h-4" />
                        <span>
                          {track.isAiQuarantined
                            ? 'Blocked by AI Quarantine'
                            : isBlockedByCompliance
                            ? 'Blocked: C2PA Provenance Missing'
                            : !isSplitValid
                            ? `Balance Split (${totalSplitPercent.toFixed(1)}% / 100%)`
                            : !taxValidation.valid
                            ? 'Verify Tax / KYC ID'
                            : !legalConsentChecked
                            ? 'Check Legal Consent First'
                            : 'Seal Deal & Lock Escrow'}
                        </span>
                      </>
                    )}
                  </button>
                ) : (
                  <div className="bg-emerald-500/10 border border-emerald-500/20 rounded-xl p-3.5 text-xs text-emerald-200 space-y-1">
                    <div className="flex items-center gap-1.5 font-bold">
                      <BadgeCheck className="w-4 h-4 text-emerald-400" />
                      <span>Deal Sealed &amp; Rights Cleared</span>
                    </div>
                    {receipt && (
                      <>
                        <p className="font-mono text-[11px] text-emerald-300 tabular-nums">
                          TX: {receipt.transactionId}
                        </p>
                        <p className="font-mono text-[11px] text-emerald-400 tabular-nums">
                          Seal: {receipt.sealCertificateCode}
                        </p>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setAmendingById((prev) => ({ ...prev, [track.id]: true }));
                        setLegalConsentChecked(false);
                        logAudit(track.id, 'Amendment opened: splits unlocked, consent must be given again');
                      }}
                      className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] font-semibold text-emerald-200 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] rounded"
                    >
                      <Unlock className="w-3.5 h-3.5" />
                      Amend deal (unlock splits)
                    </button>
                  </div>
                )}

                {auditLog.length > 0 && (
                  <div className="space-y-1.5">
                    <span className="text-[10px] font-semibold text-zinc-500 uppercase tracking-wider">Deal audit timeline</span>
                    <ol className="space-y-1.5 border-l border-white/10 pl-3">
                      {auditLog.map((entry, i) => (
                        <li key={i} className="text-[11px] leading-relaxed text-zinc-300">
                          <span className="block font-mono text-zinc-500 tabular-nums">{entry.at}</span>
                          <span className="break-words">{entry.text}</span>
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                {/* Real Export Actions: Formal Legal PDF Contract & Sync Bundle ZIP */}
                <div className="pt-3 border-t border-white/[0.08] space-y-2">
                  <button
                    type="button"
                    onClick={handleDownloadPdf}
                    disabled={isBlockedByCompliance}
                    className={`w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 text-xs font-semibold rounded-xl border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
                      isBlockedByCompliance
                        ? 'bg-[#222226] text-zinc-400 border-white/[0.08] cursor-not-allowed'
                        : 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white border-[#2563EB] cursor-pointer'
                    }`}
                  >
                    <FileText className="w-4 h-4 text-amber-400" />
                    <span>
                      {isTrackCleared
                        ? 'Download Sealed Legal PDF'
                        : 'Preview Legal Contract (PDF)'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={handleDownloadSyncZip}
                    disabled={isBlockedByCompliance || isBuildingZip}
                    className={`w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 text-xs font-semibold rounded-xl border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2563EB] ${
                      isBlockedByCompliance
                        ? 'bg-[#222226] text-zinc-400 border-white/[0.08] cursor-not-allowed'
                        : 'bg-[#18181B] hover:bg-white/5 text-zinc-100 border-white/[0.08] cursor-pointer'
                    }`}
                  >
                    <Archive className="w-4 h-4 text-blue-400" />
                    <span>
                      {isBuildingZip
                        ? 'Generating Sync ZIP...'
                        : 'Download Sync Bundle (.ZIP)'}
                    </span>
                  </button>

                  {lastExportNotice && (
                    <p className="text-[11px] font-medium text-emerald-300 bg-emerald-500/10 border border-emerald-500/20 rounded-lg px-3 py-2">
                      {lastExportNotice}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Session Sealed Deals Ledger (Audit Trail) */}
          {clearedHistoryList.length > 0 && (
            <div className="bg-[#18181B] border border-white/[0.08] rounded-2xl overflow-hidden shadow-2xs">
              <div className="p-4 border-b border-white/[0.08] bg-white/[0.03] flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <History className="w-4 h-4 text-blue-400" />
                  <h3 className="text-sm font-bold text-zinc-100">
                    Sealed Escrow Transactions Ledger ({clearedHistoryList.length})
                  </h3>
                </div>
                <span className="text-xs text-zinc-500">Audit Trail &amp; Contract Archive</span>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs tabular-nums">
                  <thead className="bg-[#222226] border-b border-white/[0.08] text-zinc-500 uppercase tracking-wider">
                    <tr>
                      <th className="py-2.5 px-4 font-semibold">Escrow TX</th>
                      <th className="py-2.5 px-4 font-semibold">Seal Cert</th>
                      <th className="py-2.5 px-4 font-semibold">Recording</th>
                      <th className="py-2.5 px-4 font-semibold">Entity &amp; Tax</th>
                      <th className="py-2.5 px-4 font-semibold">Split (C / P / L)</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Net Pool</th>
                      <th className="py-2.5 px-4 font-semibold text-right">Sealed At</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {clearedHistoryList.map((item) => (
                      <tr key={item.transactionId} className="hover:bg-white/5">
                        <td className="py-3 px-4 font-mono font-semibold text-blue-400">
                          {item.transactionId}
                        </td>
                        <td className="py-3 px-4 font-mono text-zinc-300">
                          {item.sealCertificateCode}
                        </td>
                        <td className="py-3 px-4 font-semibold text-zinc-100">
                          {item.trackTitle}
                        </td>
                        <td className="py-3 px-4 text-zinc-400">
                          {item.entityType} • {item.taxId} ({TAX_REGIME_OPTIONS[item.taxRegime].badge})
                        </td>
                        <td className="py-3 px-4 font-mono text-zinc-300">
                          {item.creatorSplit.toFixed(1)}% / {item.coProducerSplit.toFixed(1)}% /{' '}
                          {item.labelSplit.toFixed(1)}%
                        </td>
                        <td className="py-3 px-4 font-mono font-bold text-zinc-100 text-right">
                          {formatEur(item.netEur)}
                        </td>
                        <td className="py-3 px-4 text-zinc-500 text-right">
                          {item.clearedAtReadable}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
