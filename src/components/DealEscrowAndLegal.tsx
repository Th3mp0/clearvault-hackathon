import { useState, useEffect, useRef } from 'react';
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
  Receipt,
  TrendingUp,
  History,
} from 'lucide-react';
import { jsPDF } from 'jspdf';
import JSZip from 'jszip';
import type { PitchSubmission } from '../types';

export interface DealEscrowAndLegalProps {
  activeTrack?: PitchSubmission | null;
  availableTracks?: PitchSubmission[];
  onSelectTrack?: (track: PitchSubmission) => void;
  onClearTrack?: (trackId: string) => void;
}

type EntityKind = 'PFA' | 'SRL' | 'INDIVIDUAL';
type TaxRegime = 'RO_B2B' | 'EU_REVERSE' | 'US_W8BEN' | 'RO_INDIVIDUAL';

interface ClearedReceipt {
  transactionId: string;
  trackId: string;
  trackTitle: string;
  creatorName: string;
  entityType: EntityKind;
  taxId: string;
  taxRegime: TaxRegime;
  grossEur: number;
  netEur: number;
  creatorSplit: number;
  coProducerSplit: number;
  labelSplit: number;
  clearedAtIso: string;
  clearedAtReadable: string;
}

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
    title: 'Orașul Sub Ploaie (Acoustic Stem)',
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

const PLATFORM_FEE_RATE = 0.06; // 6% comision tranzacțional pe volumul procesat în Escrow
const INDIVIDUAL_WITHHOLDING_RATE = 0.10; // 10% reținere la sursă pentru drepturi de autor (PF)
const BLENDED_STREAM_RATE_EUR = 0.0034; // Rată medie ponderată DSP (Spotify / Apple Music / YouTube Content ID)

const ENTITY_ALLOWED_REGIMES: Record<EntityKind, TaxRegime[]> = {
  SRL: ['RO_B2B', 'EU_REVERSE', 'US_W8BEN'],
  PFA: ['RO_B2B', 'EU_REVERSE', 'US_W8BEN'],
  INDIVIDUAL: ['RO_INDIVIDUAL', 'US_W8BEN'],
};

const TAX_REGIME_OPTIONS: Record<
  TaxRegime,
  { label: string; badge: string; note: string }
> = {
  RO_B2B: {
    label: 'România B2B (Factură fiscală / e-Factura)',
    badge: 'RO B2B',
    note: 'Decontare directă către SRL/PFA înregistrat în România. TVA aplicat conform vectorului fiscal al emitentului.',
  },
  EU_REVERSE: {
    label: 'Uniunea Europeană B2B (Reverse Charge)',
    badge: 'EU VIES',
    note: 'Facturare intracomunitară fără TVA (taxare inversă) pentru entități cu cod valid în registrul VIES.',
  },
  US_W8BEN: {
    label: 'SUA / Non-UE (Formular W-8BEN / W-8BEN-E)',
    badge: 'W-8BEN',
    note: 'Evitarea dublei impuneri conform tratatului fiscal; payout automat prin Stripe Connect Cross-Border.',
  },
  RO_INDIVIDUAL: {
    label: 'Persoană Fizică (Drepturi de autor — Reținere 10%)',
    badge: 'PF 10%',
    note: 'Necesită KYC complet; plătitorul reține la sursă impozitul de 10% pe veniturile din drepturi de autor.',
  },
};

function computeBalancedInitialSplits(creatorBase: number) {
  const clampedCreator = Math.min(100, Math.max(0, creatorBase));
  const remaining = Number((100 - clampedCreator).toFixed(1));
  const coProducer = Number((remaining * 0.4).toFixed(1));
  const label = Number((100 - clampedCreator - coProducer).toFixed(1));
  return { creator: clampedCreator, coProducer, label };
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
    .replace(/…/g, '...');
}

function validateTaxId(
  entityType: EntityKind,
  taxRegime: TaxRegime,
  rawTaxId: string
): { valid: boolean; error: string | null } {
  const cleaned = rawTaxId.trim().toUpperCase();
  if (!cleaned) {
    return { valid: false, error: 'Introdu codul fiscal (CUI/CIF) sau identificatorul KYC.' };
  }
  if (cleaned.includes('PENDING') || cleaned.includes('TEST') || cleaned.length < 4) {
    return {
      valid: false,
      error: 'Codul fiscal / KYC este incomplet sau marcat PENDING.',
    };
  }
  if (taxRegime === 'RO_B2B' && !/^(RO)?\d{2,10}$/.test(cleaned)) {
    return {
      valid: false,
      error: 'Format invalid pentru CUI România (ex: RO42981044 sau 48192034).',
    };
  }
  if (taxRegime === 'EU_REVERSE' && !/^[A-Z]{2}[A-Z0-9]{2,12}$/.test(cleaned)) {
    return {
      valid: false,
      error: 'Format invalid pentru cod VAT intracomunitar VIES (ex: DE123456789).',
    };
  }
  if (
    entityType === 'INDIVIDUAL' &&
    taxRegime === 'RO_INDIVIDUAL' &&
    !/^(\d{13}|KYC-[A-Z0-9-]{4,})$/.test(cleaned)
  ) {
    return {
      valid: false,
      error: 'Introdu un CNP valid (13 cifre) sau un ID KYC verificat (ex: KYC-RO-8821).',
    };
  }
  return { valid: true, error: null };
}

export default function DealEscrowAndLegal({
  activeTrack,
  availableTracks,
  onSelectTrack,
  onClearTrack,
}: DealEscrowAndLegalProps) {
  const [localSelectedId, setLocalSelectedId] = useState<string | null>(null);
  const escrowTimerRef = useRef<number | null>(null);

  const trackPool =
    availableTracks && availableTracks.length > 0
      ? availableTracks
      : DEMO_DEAL_CANDIDATES;

  const track =
    activeTrack ??
    trackPool.find((item) => item.id === localSelectedId) ??
    null;

  // Stare Pasul 2: Split-uri (suma țintă = 100.0%)
  const [creatorSplit, setCreatorSplit] = useState<number>(50);
  const [coProducerSplit, setCoProducerSplit] = useState<number>(20);
  const [labelSplit, setLabelSplit] = useState<number>(30);

  // Stare Pasul 2: Routing fiscal & entitate
  const [entityType, setEntityType] = useState<EntityKind>('SRL');
  const [taxIdInput, setTaxIdInput] = useState<string>('');
  const [taxRegime, setTaxRegime] = useState<TaxRegime>('RO_B2B');

  // Stare Simulator Redevențe Streaming (proiecție post-campanie / DSP)
  const [projectedStreams, setProjectedStreams] = useState<number>(750000);

  // Stare Pasul 3: Conformitate juridică, execuție Escrow & exporturi PDF/ZIP
  const [legalConsentChecked, setLegalConsentChecked] = useState<boolean>(false);
  const [isExecutingEscrow, setIsExecutingEscrow] = useState<boolean>(false);
  const [clearedReceipts, setClearedReceipts] = useState<Record<string, ClearedReceipt>>({});
  const [isBuildingZip, setIsBuildingZip] = useState<boolean>(false);
  const [lastExportNotice, setLastExportNotice] = useState<string | null>(null);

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
    setEntityType(track.entityType);
    setTaxIdInput(track.taxId);
    setTaxRegime(track.entityType === 'INDIVIDUAL' ? 'RO_INDIVIDUAL' : 'RO_B2B');
    setLegalConsentChecked(track.status === 'CLEARED');
    setLastExportNotice(null);
  }, [track]);

  const handleSelectCandidate = (candidate: PitchSubmission) => {
    setLocalSelectedId(candidate.id);
    if (onSelectTrack) {
      onSelectTrack(candidate);
    }
  };

  const handleEntityTypeChange = (nextEntity: EntityKind) => {
    setEntityType(nextEntity);
    const allowed = ENTITY_ALLOWED_REGIMES[nextEntity];
    if (!allowed.includes(taxRegime)) {
      setTaxRegime(allowed[0]);
    }
  };

  const clampPercent = (rawValue: string) => {
    const parsed = Number.parseFloat(rawValue);
    if (Number.isNaN(parsed)) return 0;
    return Math.min(100, Math.max(0, Number(parsed.toFixed(1))));
  };

  const handleAutoBalance = () => {
    const usedByCreators = Number((creatorSplit + coProducerSplit).toFixed(1));
    if (usedByCreators <= 100) {
      setLabelSplit(Number((100 - usedByCreators).toFixed(1)));
      return;
    }

    const totalCurrent = creatorSplit + coProducerSplit + labelSplit;
    if (totalCurrent <= 0) {
      setCreatorSplit(50);
      setCoProducerSplit(20);
      setLabelSplit(30);
      return;
    }

    const scaledCreator = Number(((creatorSplit / totalCurrent) * 100).toFixed(1));
    const scaledCoProd = Number(((coProducerSplit / totalCurrent) * 100).toFixed(1));
    const scaledLabel = Number((100 - scaledCreator - scaledCoProd).toFixed(1));
    setCreatorSplit(scaledCreator);
    setCoProducerSplit(scaledCoProd);
    setLabelSplit(Math.max(0, scaledLabel));
  };

  // Stare Fallback: niciun deal activ selectat încă
  if (!track) {
    return (
      <div className="max-w-5xl mx-auto p-6">
        <div className="bg-white border border-zinc-200 rounded-xl p-10 text-center flex flex-col items-center">
          <div className="w-11 h-11 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-600 flex items-center justify-center mb-4">
            <Music className="w-5 h-5" />
          </div>
          <h3 className="text-base font-semibold text-zinc-900 tracking-tight">
            Selectează o piesă pentru Rights Clearance & Escrow
          </h3>
          <p className="text-sm text-zinc-600 max-w-md mt-1 mb-6">
            Alege un pitch din lista de audiții sau încarcă unul dintre scenariile B2B de mai jos pentru a configura split-urile, regimul fiscal și contractul PDF.
          </p>
          <div className="flex flex-wrap items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => handleSelectCandidate(trackPool[0])}
              className="inline-flex items-center gap-2 px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2"
            >
              <span>Deschide Deal SRL (€5.000)</span>
              <ArrowRight className="w-4 h-4" />
            </button>
            {trackPool[1] && (
              <button
                type="button"
                onClick={() => handleSelectCandidate(trackPool[1])}
                className="inline-flex items-center gap-2 px-4 py-2 bg-white hover:bg-zinc-50 text-zinc-900 border border-zinc-200 text-sm font-medium rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
              >
                <span>Deschide Deal PFA (€1.800)</span>
              </button>
            )}
          </div>
        </div>
      </div>
    );
  }

  // Calcule financiare Upfront Sync / Master Buyout
  const totalSplitPercent = Number(
    (creatorSplit + coProducerSplit + labelSplit).toFixed(1)
  );
  const splitDelta = Number((100 - totalSplitPercent).toFixed(1));
  const isSplitValid = Math.abs(splitDelta) < 0.05;

  const platformFeeEur = Number((track.priceEur * PLATFORM_FEE_RATE).toFixed(2));
  const netEscrowEur = Number((track.priceEur - platformFeeEur).toFixed(2));

  const creatorGrossShareEur = Number(((netEscrowEur * creatorSplit) / 100).toFixed(2));
  const withholdingTaxEur =
    taxRegime === 'RO_INDIVIDUAL'
      ? Number((creatorGrossShareEur * INDIVIDUAL_WITHHOLDING_RATE).toFixed(2))
      : 0;
  const creatorPayoutEur = Number((creatorGrossShareEur - withholdingTaxEur).toFixed(2));
  const coProducerPayoutEur = Number(((netEscrowEur * coProducerSplit) / 100).toFixed(2));
  const labelPayoutEur = Number(((netEscrowEur * labelSplit) / 100).toFixed(2));

  // Calcule Proiector Redevențe Streaming (DSP Backend Royalties)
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
  const isTrackCleared = track.status === 'CLEARED' || receipt !== null;

  const canExecuteEscrow =
    !isBlockedByCompliance &&
    !isTrackCleared &&
    isSplitValid &&
    taxValidation.valid &&
    legalConsentChecked &&
    !isExecutingEscrow;

  // Pasul 3: Execuția 1-Click Escrow & propagare către restul aplicației
  const handleExecuteEscrow = () => {
    if (!canExecuteEscrow) return;
    const targetTrackId = track.id;
    setIsExecutingEscrow(true);

    escrowTimerRef.current = window.setTimeout(() => {
      const now = new Date();
      const txSuffix = Math.random().toString(36).substring(2, 8).toUpperCase();
      const newReceipt: ClearedReceipt = {
        transactionId: `pi_cv_${now.getFullYear()}_${txSuffix}`,
        trackId: targetTrackId,
        trackTitle: track.title,
        creatorName: track.creatorName,
        entityType,
        taxId: taxIdInput.trim().toUpperCase(),
        taxRegime,
        grossEur: track.priceEur,
        netEur: netEscrowEur,
        creatorSplit,
        coProducerSplit,
        labelSplit,
        clearedAtIso: now.toISOString(),
        clearedAtReadable: now.toLocaleString('ro-RO', {
          dateStyle: 'medium',
          timeStyle: 'short',
        }),
      };

      setClearedReceipts((prev) => ({
        ...prev,
        [targetTrackId]: newReceipt,
      }));
      setIsExecutingEscrow(false);
      escrowTimerRef.current = null;

      if (onClearTrack) {
        onClearTrack(targetTrackId);
      }
    }, 650);
  };

  // Pasul 3: Construire document PDF Executive B2B (jsPDF)
  const buildClearancePdfDoc = () => {
    const doc = new jsPDF({ unit: 'mm', format: 'a4' });
    const txId = receipt?.transactionId ?? `DRAFT_${track.id.toUpperCase()}`;
    const timestamp = toPdfSafeText(
      receipt?.clearedAtReadable ??
        new Date().toLocaleString('ro-RO', { dateStyle: 'medium', timeStyle: 'short' })
    );

    // Header Banner Executive (Slate-900)
    doc.setFillColor(24, 24, 27);
    doc.rect(0, 0, 210, 34, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13.5);
    doc.text('CLEARVAULT B2B — RIGHTS CLEARANCE & SPLIT AGREEMENT', 16, 15);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.5);
    doc.setTextColor(212, 212, 216);
    doc.text(
      `Escrow Ref: ${txId}   |   Data emiterii: ${timestamp}   |   Jurisdictie: ${TAX_REGIME_OPTIONS[taxRegime].badge}`,
      16,
      23
    );

    // Status Pill în Header
    if (isTrackCleared) {
      doc.setFillColor(16, 185, 129);
    } else {
      doc.setFillColor(79, 70, 229);
    }
    doc.roundedRect(154, 10, 40, 8, 1.5, 1.5, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.text(isTrackCleared ? 'ESCROW CLEARED' : 'DRAFT PREVIEW', 174, 15.2, {
      align: 'center',
    });

    // Secțiunea 1: Card Structurat Identificare Înregistrare & Audit C2PA
    doc.setTextColor(24, 24, 27);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text('1. IDENTIFICAREA INREGISTRARII & AUDIT PROVENIENTA (C2PA / AUDIOSEAL)', 16, 45);

    doc.setFillColor(250, 250, 250);
    doc.setDrawColor(228, 228, 231);
    doc.roundedRect(16, 49, 178, 42, 2, 2, 'FD');

    doc.setFontSize(9);
    doc.setFont('helvetica', 'bold');
    doc.text('Titlu Piesa:', 20, 56);
    doc.setFont('helvetica', 'normal');
    doc.text(toPdfSafeText(track.title), 54, 56);

    doc.setFont('helvetica', 'bold');
    doc.text('Titular Drepturi:', 20, 62);
    doc.setFont('helvetica', 'normal');
    doc.text(
      toPdfSafeText(`${track.creatorName} (${entityType} — ${taxIdInput.trim().toUpperCase()})`),
      54,
      62
    );

    doc.setFont('helvetica', 'bold');
    doc.text('Regim Fiscal:', 20, 68);
    doc.setFont('helvetica', 'normal');
    doc.text(toPdfSafeText(TAX_REGIME_OPTIONS[taxRegime].label), 54, 68);

    doc.setFont('helvetica', 'bold');
    doc.text('Specificatii DAW:', 20, 74);
    doc.setFont('helvetica', 'normal');
    doc.text(
      `${track.bpm} BPM  |  ${track.stems.length} Stems izolate  |  Watermark: ${track.watermarkHexId}`,
      54,
      74
    );

    doc.setFont('helvetica', 'bold');
    doc.text('SHA-256 Master:', 20, 80);
    doc.setFont('courier', 'normal');
    doc.setFontSize(7.8);
    doc.text(track.sha256Hash, 54, 80);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(5, 150, 105);
    doc.text(
      'STATUS PROVENIENTA: 100% HUMAN-MADE VERIFIED (C2PA Cryptographic Manifest Valid)',
      20,
      87
    );

    // Secțiunea 2: Tabel Structurat Financiar & Split-uri (100.0%)
    doc.setTextColor(24, 24, 27);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text('2. STRUCTURA FINANCIARA ESCROW & DISTRIBUTIE STRIPE CONNECT (100.0%)', 16, 102);

    // Sub-header sume globale
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.8);
    doc.setTextColor(82, 82, 91);
    doc.text(
      `Valoare Bruta Escrow: EUR ${track.priceEur.toFixed(2)}   |   Comision ClearVault (6.0%): -EUR ${platformFeeEur.toFixed(2)}   |   Fond Net Distribuibil: EUR ${netEscrowEur.toFixed(2)}`,
      16,
      108
    );

    // Cap de tabel
    const tableTop = 112;
    doc.setFillColor(244, 244, 245);
    doc.setDrawColor(212, 212, 216);
    doc.rect(16, tableTop, 178, 8, 'FD');

    doc.setTextColor(24, 24, 27);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.text('PARTENER / ROL CONTRACTUAL', 19, tableTop + 5.3);
    doc.text('COTA %', 102, tableTop + 5.3, { align: 'right' });
    doc.text('BRUT ALOCAT', 132, tableTop + 5.3, { align: 'right' });
    doc.text('RETINERE PF', 160, tableTop + 5.3, { align: 'right' });
    doc.text('NET PAYOUT', 190, tableTop + 5.3, { align: 'right' });

    const tableRows = [
      {
        role: toPdfSafeText(`Creator Principal (${track.creatorName})`),
        pct: `${creatorSplit.toFixed(1)}%`,
        gross: `EUR ${creatorGrossShareEur.toFixed(2)}`,
        tax: withholdingTaxEur > 0 ? `-EUR ${withholdingTaxEur.toFixed(2)}` : 'EUR 0.00',
        net: `EUR ${creatorPayoutEur.toFixed(2)}`,
      },
      {
        role: 'Co-Producator / Topliner (Colaborator)',
        pct: `${coProducerSplit.toFixed(1)}%`,
        gross: `EUR ${coProducerPayoutEur.toFixed(2)}`,
        tax: 'EUR 0.00',
        net: `EUR ${coProducerPayoutEur.toFixed(2)}`,
      },
      {
        role: 'Casa de Discuri / Sync Publisher',
        pct: `${labelSplit.toFixed(1)}%`,
        gross: `EUR ${labelPayoutEur.toFixed(2)}`,
        tax: 'EUR 0.00',
        net: `EUR ${labelPayoutEur.toFixed(2)}`,
      },
    ];

    let rowY = tableTop + 8;
    tableRows.forEach((row, idx) => {
      if (idx % 2 === 1) {
        doc.setFillColor(250, 250, 250);
        doc.rect(16, rowY, 178, 8, 'F');
      }
      doc.setDrawColor(228, 228, 231);
      doc.rect(16, rowY, 178, 8, 'S');

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.4);
      doc.setTextColor(39, 39, 42);
      doc.text(row.role, 19, rowY + 5.3);
      doc.text(row.pct, 102, rowY + 5.3, { align: 'right' });
      doc.text(row.gross, 132, rowY + 5.3, { align: 'right' });
      doc.text(row.tax, 160, rowY + 5.3, { align: 'right' });
      doc.setFont('helvetica', 'bold');
      doc.text(row.net, 190, rowY + 5.3, { align: 'right' });
      rowY += 8;
    });

    // Rând Total Tabel
    doc.setFillColor(238, 242, 255);
    doc.setDrawColor(199, 210, 254);
    doc.rect(16, rowY, 178, 8.5, 'FD');
    doc.setTextColor(49, 46, 129);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('TOTAL DISTRIBUTIE ESCROW VERIFICATA', 19, rowY + 5.6);
    doc.text(`${totalSplitPercent.toFixed(1)}%`, 102, rowY + 5.6, { align: 'right' });
    doc.text(`EUR ${netEscrowEur.toFixed(2)}`, 132, rowY + 5.6, { align: 'right' });
    doc.text(
      withholdingTaxEur > 0 ? `-EUR ${withholdingTaxEur.toFixed(2)}` : 'EUR 0.00',
      160,
      rowY + 5.6,
      { align: 'right' }
    );
    doc.text(
      `EUR ${(netEscrowEur - withholdingTaxEur).toFixed(2)}`,
      190,
      rowY + 5.6,
      { align: 'right' }
    );

    // Secțiunea 3: Clauze Juridice Anti-AI & Protecție Vocală
    const legalY = rowY + 18;
    doc.setTextColor(24, 24, 27);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.text('3. CLAUZE JURIDICE ANTI-AI, ANTI-CLONARE VOCALA & DREPTURI DE AUTOR', 16, legalY);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.6);
    doc.setTextColor(63, 63, 70);

    const legalClauses = [
      'Art. 1 (Origine Umana & Conformitate EU AI Act): Titularul declara pe propria raspundere ca inregistrarea master si compozitia muzicala sunt create 100% de autori umani, validate prin manifest C2PA si stem-uri DAW, fara generare sintetica neautorizata.',
      'Art. 2 (Interdictie Antrenare AI & Clonare Vocala): Licentiatorul / Agentia / Casa de Discuri nu dobandeste sub nicio forma dreptul de a utiliza vocea, timbrul sau stem-urile audio pentru antrenarea modelelor de inteligenta artificiala, voice-cloning sau sinteza derivata.',
      'Art. 3 (Decontare Escrow & Legea nr. 8/1996): Eliberarea fondurilor nete se executa automat prin Stripe Connect conform tabelului de split de mai sus, in baza Legii nr. 8/1996 privind dreptul de autor si drepturile conexe.',
    ];

    let clauseCursor = legalY + 6;
    legalClauses.forEach((clause) => {
      const lines = doc.splitTextToSize(clause, 178);
      doc.text(lines, 16, clauseCursor);
      clauseCursor += lines.length * 4.3 + 2.8;
    });

    // Secțiunea 4: Bloc Semnături Digitale & Footer Audit
    const sigBoxY = Math.max(clauseCursor + 8, 224);
    doc.setDrawColor(212, 212, 216);
    doc.line(16, sigBoxY, 194, sigBoxY);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.8);
    doc.setTextColor(24, 24, 27);
    doc.text('SEMNATURA DIGITALA TITULAR / CREATOR', 16, sigBoxY + 7);
    doc.text('VALIDARE ESCROW & LICENTIATOR B2B', 112, sigBoxY + 7);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(82, 82, 91);
    doc.text(toPdfSafeText(`Entitate: ${track.creatorName}`), 16, sigBoxY + 13);
    doc.text(
      `ID Fiscal: ${taxIdInput.trim().toUpperCase()} (${entityType})`,
      16,
      sigBoxY + 18
    );
    doc.text(`Amprenta Watermark: ${track.watermarkHexId}`, 16, sigBoxY + 23);

    doc.text('ClearVault Automated Escrow & Legal Engine', 112, sigBoxY + 13);
    doc.text(
      `Status Tranzactie: ${isTrackCleared ? 'FONDURI BLOCATE & ELIBERATE' : 'ASTEPTARE SEMNATURA'}`,
      112,
      sigBoxY + 18
    );
    doc.text(`Ref: ${txId}`, 112, sigBoxY + 23);

    // Footer pagină
    doc.setFontSize(7.5);
    doc.setTextColor(161, 161, 170);
    doc.text(
      `Document generat electronic de ClearVault B2B • SHA-256: ${track.sha256Hash.slice(0, 24)}...`,
      105,
      287,
      { align: 'center' }
    );

    return doc;
  };

  const handleDownloadPdf = () => {
    if (isBlockedByCompliance) return;
    const doc = buildClearancePdfDoc();
    const slug = sanitizeFileSlug(track.title);
    doc.save(`ClearVault_Contract_${slug}.pdf`);
    setLastExportNotice(`Contractul PDF a fost descărcat (ClearVault_Contract_${slug}.pdf).`);
  };

  // Pasul 3: Construire pachet complet Sync (.ZIP)
  const handleDownloadSyncZip = async () => {
    if (isBlockedByCompliance) return;
    setIsBuildingZip(true);
    try {
      const zip = new JSZip();
      const slug = sanitizeFileSlug(track.title);
      const pdfDoc = buildClearancePdfDoc();
      const pdfBlob = pdfDoc.output('blob');

      const manifest = {
        platform: 'ClearVault B2B Rights Clearance',
        generatedAt: new Date().toISOString(),
        escrowStatus: isTrackCleared ? 'CLEARED' : 'PENDING',
        transactionId: receipt?.transactionId ?? null,
        clearedAt: receipt?.clearedAtIso ?? null,
        track: {
          id: track.id,
          briefId: track.briefId,
          title: track.title,
          bpm: track.bpm,
          sha256Hash: track.sha256Hash,
          watermarkHexId: track.watermarkHexId,
          c2paVerified: track.c2paVerified,
          stems: track.stems.map((s) => s.name),
        },
        taxAndEntity: {
          creatorName: track.creatorName,
          entityType,
          taxId: taxIdInput.trim().toUpperCase(),
          taxRegime,
          withholdingTaxRate: taxRegime === 'RO_INDIVIDUAL' ? INDIVIDUAL_WITHHOLDING_RATE : 0,
        },
        financialSplits: {
          currency: 'EUR',
          grossAmountEur: track.priceEur,
          platformFeePercent: 6.0,
          platformFeeEur,
          netDistributableEur: netEscrowEur,
          withholdingTaxEur,
          allocations: [
            {
              role: 'Creator Principal',
              percent: creatorSplit,
              grossShareEur: creatorGrossShareEur,
              netPayoutEur: creatorPayoutEur,
            },
            {
              role: 'Co-Producator',
              percent: coProducerSplit,
              netPayoutEur: coProducerPayoutEur,
            },
            {
              role: 'Label / Sync Publisher',
              percent: labelSplit,
              netPayoutEur: labelPayoutEur,
            },
          ],
        },
      };

      const readmeText = [
        'CLEARVAULT B2B — ONE-STOP SYNC CLEARANCE PACKAGE',
        '================================================',
        `Piesa: ${track.title}`,
        `Creator: ${track.creatorName} (${entityType} — ${taxIdInput.trim().toUpperCase()})`,
        `Status Clearance: ${isTrackCleared ? 'CLEARED & ESCROW LOCKED' : 'DRAFT'}`,
        `Watermark Forensic ID: ${track.watermarkHexId}`,
        `SHA-256 Master Hash: ${track.sha256Hash}`,
        '',
        'Continut arhiva:',
        `1. ClearVault_Contract_${slug}.pdf — Acordul legal semnat & defalcarea split-urilor (100.0%)`,
        '2. clearance_manifest.json — Metadate tehnice C2PA, hash SHA-256 si structura Stripe Connect',
        '3. README_SYNC_DELIVERY.txt — Fisa de predare pentru agentii de publicitate / supervizori muzicali',
      ].join('\n');

      zip.file(`ClearVault_Contract_${slug}.pdf`, pdfBlob);
      zip.file('clearance_manifest.json', JSON.stringify(manifest, null, 2));
      zip.file('README_SYNC_DELIVERY.txt', readmeText);

      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const url = URL.createObjectURL(zipBlob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `ClearVault_SyncPackage_${slug}.zip`;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);

      setLastExportNotice(`Pachetul Sync ZIP a fost descărcat (ClearVault_SyncPackage_${slug}.zip).`);
    } finally {
      setIsBuildingZip(false);
    }
  };

  const allowedRegimes = ENTITY_ALLOWED_REGIMES[entityType];
  const clearedHistoryList = Object.values(clearedReceipts);

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      {/* Top Bar: Titlu + Selector Activ de Deal */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-5 border-b border-zinc-200">
        <div>
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-indigo-600 bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded">
              Deal & Legal Vault
            </span>
            <span className="text-xs text-zinc-500 font-mono tabular-nums">
              ID: {track.id}
            </span>
          </div>
          <h2 className="text-2xl font-semibold text-zinc-900 tracking-tight mt-1.5">
            1-Click Deal & Rights Clearance
          </h2>
          <p className="text-sm text-zinc-600 mt-0.5">
            Validare split-uri 100.0%, routing fiscal B2B, blocare fonduri Escrow și generare contract PDF.
          </p>
        </div>

        {/* Selector rapid de piesă */}
        <div className="flex items-center gap-2">
          <div className="relative">
            <label htmlFor="deal-track-selector" className="sr-only">
              Selectează piesa activă
            </label>
            <select
              id="deal-track-selector"
              value={track.id}
              onChange={(e) => {
                const found = trackPool.find((t) => t.id === e.target.value);
                if (found) handleSelectCandidate(found);
              }}
              className="appearance-none bg-white border border-zinc-200 hover:border-zinc-300 text-zinc-900 text-sm font-medium rounded-lg pl-3 pr-9 py-2 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
            >
              {trackPool.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.title} — {item.entityType} (€{item.priceEur.toLocaleString('ro-RO')})
                </option>
              ))}
            </select>
            <ChevronDown className="w-4 h-4 text-zinc-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
          </div>

          {!activeTrack && (
            <button
              type="button"
              onClick={() => setLocalSelectedId(null)}
              title="Resetează selecția"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-zinc-600 hover:text-zinc-900 bg-white border border-zinc-200 rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          )}
        </div>
      </div>

      {/* Indicator flux în 3 etape */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
        <div className="flex items-center gap-2 bg-white border border-zinc-200 rounded-lg px-3.5 py-2.5 text-zinc-700">
          {isBlockedByCompliance ? (
            <ShieldAlert className="w-4 h-4 text-red-600 shrink-0" />
          ) : (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          )}
          <span className="font-medium">1. Identitate & Audit C2PA</span>
        </div>
        <div className="flex items-center gap-2 bg-white border border-zinc-200 rounded-lg px-3.5 py-2.5 text-zinc-700">
          {isSplitValid && taxValidation.valid ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : (
            <span className="w-5 h-5 rounded-full bg-indigo-600 text-white font-semibold flex items-center justify-center tabular-nums shrink-0">
              2
            </span>
          )}
          <span className="font-medium">2. Split 100% & Tax Routing</span>
        </div>
        <div
          className={`flex items-center gap-2 rounded-lg px-3.5 py-2.5 border ${
            isTrackCleared
              ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
              : 'bg-white border-indigo-200 text-zinc-900'
          }`}
        >
          {isTrackCleared ? (
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
          ) : (
            <span className="w-5 h-5 rounded-full bg-indigo-600 text-white font-semibold flex items-center justify-center tabular-nums shrink-0">
              3
            </span>
          )}
          <span className="font-medium">3. Escrow & Contract PDF</span>
        </div>
      </div>

      {/* Alertă semantică dacă piesa este în carantină AI */}
      {isBlockedByCompliance && (
        <div
          role="alert"
          className="bg-red-50 border border-red-200 rounded-xl p-4 flex items-start gap-3"
        >
          <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <div className="text-sm">
            <p className="font-semibold text-red-900">
              Clearance blocat: Risc de conformitate AI / C2PA lipsă
            </p>
            <p className="text-red-700 mt-0.5">
              Această înregistrare este marcată în carantină sau nu are semnătură criptografică C2PA validă. Conform politicii B2B și EU AI Act, fondurile nu pot fi blocate în Escrow până la verificarea stem-urilor brute.
            </p>
          </div>
        </div>
      )}

      {/* Banner de confirmare după execuția Escrow */}
      {isTrackCleared && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
            <div className="text-sm">
              <p className="font-semibold text-emerald-950">
                Escrow executat & Master deblocat pentru utilizare comercială
              </p>
              <p className="text-emerald-800 text-xs mt-0.5 tabular-nums">
                {receipt
                  ? `Referință Stripe Connect: ${receipt.transactionId} • Confirmat la ${receipt.clearedAtReadable}`
                  : 'Status CLEARED activat — contractul și pachetul Sync sunt pregătite pentru descărcare.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-emerald-100/60 text-emerald-900 border border-emerald-300 text-xs font-semibold rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>Contract PDF</span>
            </button>
            <button
              type="button"
              onClick={handleDownloadSyncZip}
              disabled={isBuildingZip}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-semibold rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-600"
            >
              <Archive className="w-3.5 h-3.5" />
              <span>{isBuildingZip ? 'Se arhivează...' : 'Pachet ZIP'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Grid Principal: 2/3 Stânga + 1/3 Dreapta */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Coloana Stângă */}
        <div className="lg:col-span-2 space-y-6">
          {/* Card 1: Fișa Piesei + Audit C2PA */}
          <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
            <div className="p-5 border-b border-zinc-200 bg-zinc-50/70 flex flex-wrap justify-between items-start gap-3">
              <div>
                <span className="text-xs font-medium text-zinc-500 uppercase tracking-wider">
                  Înregistrare selectată
                </span>
                <h3 className="text-lg font-semibold text-zinc-900 mt-0.5">
                  {track.title}
                </h3>
                <div className="flex items-center gap-2 mt-1 text-xs text-zinc-600 tabular-nums">
                  <span className="font-medium text-zinc-900">{track.creatorName}</span>
                  <span className="text-zinc-300">•</span>
                  <span>{track.bpm} BPM</span>
                  <span className="text-zinc-300">•</span>
                  <span>{track.stems.length} DAW Stems</span>
                </div>
              </div>

              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border ${
                  isTrackCleared
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : isBlockedByCompliance
                    ? 'bg-red-50 text-red-700 border-red-200'
                    : 'bg-amber-50 text-amber-800 border-amber-200'
                }`}
              >
                {isTrackCleared ? (
                  <>
                    <Unlock className="w-3.5 h-3.5" />
                    <span>Cleared & Signed</span>
                  </>
                ) : isBlockedByCompliance ? (
                  <>
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>Carantină AI</span>
                  </>
                ) : (
                  <>
                    <Lock className="w-3.5 h-3.5" />
                    <span>Pending Clearance</span>
                  </>
                )}
              </span>
            </div>

            <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div className="border border-zinc-200 rounded-lg p-3.5 bg-white flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="text-zinc-500 uppercase font-medium tracking-wider block">
                    Audit C2PA & Origine
                  </span>
                  <span className="text-sm font-semibold text-zinc-900 mt-0.5 block">
                    {isBlockedByCompliance
                      ? 'Origine Neverificată'
                      : '100% Human-Made Verified'}
                  </span>
                  <span className="font-mono text-zinc-500 mt-1 flex items-center gap-1 tabular-nums">
                    <Hash className="w-3 h-3 shrink-0 text-zinc-400" />
                    {track.sha256Hash.slice(0, 12)}…{track.sha256Hash.slice(-8)}
                  </span>
                </div>
                {isBlockedByCompliance ? (
                  <ShieldAlert className="w-5 h-5 text-red-600 shrink-0" />
                ) : (
                  <ShieldCheck className="w-5 h-5 text-emerald-600 shrink-0" />
                )}
              </div>

              <div className="border border-zinc-200 rounded-lg p-3.5 bg-white flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="text-zinc-500 uppercase font-medium tracking-wider block">
                    Amprentă Forensic AudioSeal
                  </span>
                  <span className="text-sm font-mono font-semibold text-zinc-900 mt-0.5 block tabular-nums">
                    {track.watermarkHexId}
                  </span>
                  <span className="text-zinc-500 mt-1 block">
                    {isTrackCleared
                      ? 'Master deblocat fără puls de protecție'
                      : 'Protecție activă pe stream-ul de audiție'}
                  </span>
                </div>
                {isTrackCleared ? (
                  <Unlock className="w-5 h-5 text-emerald-600 shrink-0" />
                ) : (
                  <Lock className="w-5 h-5 text-indigo-600 shrink-0" />
                )}
              </div>
            </div>
          </div>

          {/* Card 2: Calculator Split-uri 100.0% */}
          <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
            <div className="p-5 border-b border-zinc-200 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-700 flex items-center justify-center">
                  <Sliders className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-base font-semibold text-zinc-900">
                    Distribuție Split-uri (Master & Publishing)
                  </h3>
                  <p className="text-xs text-zinc-600">
                    {isTrackCleared
                      ? 'Split-urile au fost blocate contractual la execuția Escrow.'
                      : 'Suma cotelor trebuie să fie exact 100.0% pentru execuția automată prin Stripe Connect.'}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-semibold border tabular-nums ${
                    isSplitValid
                      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                      : 'bg-red-50 text-red-700 border-red-200'
                  }`}
                >
                  <Scale className="w-3.5 h-3.5" />
                  <span>Total: {totalSplitPercent.toFixed(1)}%</span>
                </span>

                {!isSplitValid && !isTrackCleared && (
                  <button
                    type="button"
                    onClick={handleAutoBalance}
                    className="px-2.5 py-1 text-xs font-medium text-indigo-600 hover:text-indigo-700 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 rounded-md transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
                  >
                    Auto-balansează la 100%
                  </button>
                )}
              </div>
            </div>

            <div className="p-5 space-y-5">
              {/* Rând 1: Creator Principal */}
              <div className="space-y-2">
                <div className="flex items-center justify-between text-sm">
                  <div>
                    <span className="font-medium text-zinc-900">
                      Creator Principal ({track.creatorName})
                    </span>
                    <span className="text-xs text-zinc-500 ml-2">Master + Compoziție</span>
                  </div>
                  <div className="flex items-center gap-3 tabular-nums">
                    <span className="text-xs text-zinc-500">
                      Net:{' '}
                      <strong className="text-zinc-900 font-mono">
                        €{creatorPayoutEur.toLocaleString('ro-RO', { minimumFractionDigits: 2 })}
                      </strong>
                    </span>
                    <div className="flex items-center border border-zinc-200 rounded-md bg-white overflow-hidden focus-within:ring-2 focus-within:ring-indigo-600">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={0.5}
                        disabled={isTrackCleared}
                        aria-label="Procent Creator Principal"
                        value={creatorSplit}
                        onChange={(e) => setCreatorSplit(clampPercent(e.target.value))}
                        className="w-16 px-2 py-1 text-right text-sm font-mono font-semibold text-zinc-900 focus:outline-none disabled:bg-zinc-50 disabled:text-zinc-500"
                      />
                      <span className="px-2 py-1 text-xs text-zinc-500 bg-zinc-50 border-l border-zinc-200">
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
                  aria-label="Slider procent Creator Principal"
                  value={creatorSplit}
                  onChange={(e) => setCreatorSplit(clampPercent(e.target.value))}
                  className="w-full accent-indigo-600 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                />
              </div>

              {/* Rând 2: Co-Producător / Topliner */}
              <div className="space-y-2 pt-3 border-t border-zinc-100">
                <div className="flex items-center justify-between text-sm">
                  <div>
                    <span className="font-medium text-zinc-900">
                      Co-Producător / Topliner
                    </span>
                    <span className="text-xs text-zinc-500 ml-2">Colaborator înregistrat</span>
                  </div>
                  <div className="flex items-center gap-3 tabular-nums">
                    <span className="text-xs text-zinc-500">
                      Net:{' '}
                      <strong className="text-zinc-900 font-mono">
                        €{coProducerPayoutEur.toLocaleString('ro-RO', { minimumFractionDigits: 2 })}
                      </strong>
                    </span>
                    <div className="flex items-center border border-zinc-200 rounded-md bg-white overflow-hidden focus-within:ring-2 focus-within:ring-indigo-600">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={0.5}
                        disabled={isTrackCleared}
                        aria-label="Procent Co-Producător"
                        value={coProducerSplit}
                        onChange={(e) => setCoProducerSplit(clampPercent(e.target.value))}
                        className="w-16 px-2 py-1 text-right text-sm font-mono font-semibold text-zinc-900 focus:outline-none disabled:bg-zinc-50 disabled:text-zinc-500"
                      />
                      <span className="px-2 py-1 text-xs text-zinc-500 bg-zinc-50 border-l border-zinc-200">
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
                  aria-label="Slider procent Co-Producător"
                  value={coProducerSplit}
                  onChange={(e) => setCoProducerSplit(clampPercent(e.target.value))}
                  className="w-full accent-indigo-600 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                />
              </div>

              {/* Rând 3: Casă de Discuri / Sync Publisher */}
              <div className="space-y-2 pt-3 border-t border-zinc-100">
                <div className="flex items-center justify-between text-sm">
                  <div>
                    <span className="font-medium text-zinc-900">
                      Casă de Discuri / Sync Share
                    </span>
                    <span className="text-xs text-zinc-500 ml-2">Drepturi exploatare B2B</span>
                  </div>
                  <div className="flex items-center gap-3 tabular-nums">
                    <span className="text-xs text-zinc-500">
                      Net:{' '}
                      <strong className="text-zinc-900 font-mono">
                        €{labelPayoutEur.toLocaleString('ro-RO', { minimumFractionDigits: 2 })}
                      </strong>
                    </span>
                    <div className="flex items-center border border-zinc-200 rounded-md bg-white overflow-hidden focus-within:ring-2 focus-within:ring-indigo-600">
                      <input
                        type="number"
                        min={0}
                        max={100}
                        step={0.5}
                        disabled={isTrackCleared}
                        aria-label="Procent Casă de Discuri"
                        value={labelSplit}
                        onChange={(e) => setLabelSplit(clampPercent(e.target.value))}
                        className="w-16 px-2 py-1 text-right text-sm font-mono font-semibold text-zinc-900 focus:outline-none disabled:bg-zinc-50 disabled:text-zinc-500"
                      />
                      <span className="px-2 py-1 text-xs text-zinc-500 bg-zinc-50 border-l border-zinc-200">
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
                  aria-label="Slider procent Casă de Discuri"
                  value={labelSplit}
                  onChange={(e) => setLabelSplit(clampPercent(e.target.value))}
                  className="w-full accent-indigo-600 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                />
              </div>

              {!isSplitValid && !isTrackCleared && (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 flex items-center justify-between gap-3 text-xs text-amber-900 tabular-nums">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 text-amber-600 shrink-0" />
                    <span>
                      {splitDelta > 0
                        ? `Mai trebuie alocate ${splitDelta.toFixed(1)}% pentru a atinge 100.0%.`
                        : `Ai depășit 100.0% cu ${Math.abs(splitDelta).toFixed(1)}%.`}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={handleAutoBalance}
                    className="font-semibold underline hover:text-amber-950 shrink-0"
                  >
                    Corectează automat
                  </button>
                </div>
              )}

              {/* Sub-modul: Simulator Redevențe Streaming DSP (Backend Royalties) */}
              <div className="pt-4 border-t border-zinc-200">
                <div className="bg-zinc-50/80 border border-zinc-200 rounded-lg p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-indigo-600" />
                      <span className="text-xs font-semibold text-zinc-900">
                        Simulator Redevențe Streaming DSP (Post-Lansare)
                      </span>
                    </div>
                    <span className="text-xs font-mono font-semibold text-indigo-700 bg-indigo-50 border border-indigo-100 px-2 py-0.5 rounded tabular-nums">
                      {projectedStreams.toLocaleString('ro-RO')} stream-uri
                    </span>
                  </div>

                  <input
                    type="range"
                    min={100000}
                    max={5000000}
                    step={50000}
                    aria-label="Volum estimat stream-uri DSP"
                    value={projectedStreams}
                    onChange={(e) => setProjectedStreams(Number(e.target.value))}
                    className="w-full accent-indigo-600 cursor-pointer"
                  />

                  <div className="grid grid-cols-3 gap-2.5 pt-1 text-xs tabular-nums">
                    <div className="bg-white border border-zinc-200 rounded-md p-2.5">
                      <span className="text-zinc-500 block">Creator ({creatorSplit.toFixed(1)}%)</span>
                      <span className="font-mono font-semibold text-zinc-900 text-sm mt-0.5 block">
                        €{creatorStreamNetEur.toLocaleString('ro-RO', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="bg-white border border-zinc-200 rounded-md p-2.5">
                      <span className="text-zinc-500 block">Co-Prod ({coProducerSplit.toFixed(1)}%)</span>
                      <span className="font-mono font-semibold text-zinc-900 text-sm mt-0.5 block">
                        €{coProducerStreamNetEur.toLocaleString('ro-RO', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                    <div className="bg-white border border-zinc-200 rounded-md p-2.5">
                      <span className="text-zinc-500 block">Label ({labelSplit.toFixed(1)}%)</span>
                      <span className="font-mono font-semibold text-zinc-900 text-sm mt-0.5 block">
                        €{labelStreamNetEur.toLocaleString('ro-RO', { minimumFractionDigits: 2 })}
                      </span>
                    </div>
                  </div>

                  <p className="text-[11px] text-zinc-500 tabular-nums">
                    Ipoteză calcul: €{BLENDED_STREAM_RATE_EUR.toFixed(4)} / stream (rată medie ponderată Spotify, Apple Music & YouTube), după comisionul ClearVault (6%)
                    {taxRegime === 'RO_INDIVIDUAL' ? ' și impozitul PF de 10%.' : '.'}
                  </p>
                </div>
              </div>
            </div>
          </div>

          {/* Card 3: Entitate Fiscală & Tax Routing B2B */}
          <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
            <div className="p-5 border-b border-zinc-200 flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-zinc-100 border border-zinc-200 text-zinc-700 flex items-center justify-center">
                <Landmark className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-base font-semibold text-zinc-900">
                  Entitate Fiscală & Routing de Decontare
                </h3>
                <p className="text-xs text-zinc-600">
                  Datele juridice care vor fi înscrise în contractul PDF și în transferul Stripe Connect.
                </p>
              </div>
            </div>

            <div className="p-5 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-700 mb-1.5">
                    Formă Juridică
                  </label>
                  <div className="grid grid-cols-3 gap-1.5 bg-zinc-100 p-1 rounded-lg border border-zinc-200">
                    {(['SRL', 'PFA', 'INDIVIDUAL'] as const).map((typeOption) => (
                      <button
                        key={typeOption}
                        type="button"
                        disabled={isTrackCleared}
                        onClick={() => handleEntityTypeChange(typeOption)}
                        className={`py-1.5 px-2 rounded-md text-xs font-medium transition-colors duration-150 disabled:cursor-not-allowed ${
                          entityType === typeOption
                            ? 'bg-white text-zinc-900 shadow-xs border border-zinc-200'
                            : 'text-zinc-600 hover:text-zinc-900'
                        }`}
                      >
                        {typeOption === 'INDIVIDUAL' ? 'PF' : typeOption}
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label
                    htmlFor="fiscal-tax-id"
                    className="block text-xs font-medium text-zinc-700 mb-1.5"
                  >
                    {entityType === 'INDIVIDUAL' ? 'CNP / ID KYC' : 'CUI / CIF / VAT ID'}
                  </label>
                  <input
                    id="fiscal-tax-id"
                    type="text"
                    disabled={isTrackCleared}
                    value={taxIdInput}
                    onChange={(e) => setTaxIdInput(e.target.value)}
                    placeholder={entityType === 'INDIVIDUAL' ? 'Ex: KYC-RO-8821' : 'Ex: RO42981044'}
                    className={`w-full bg-white border rounded-lg px-3 py-2 text-sm font-mono text-zinc-900 focus:outline-none focus-visible:ring-2 disabled:bg-zinc-50 disabled:text-zinc-500 ${
                      taxValidation.valid
                        ? 'border-zinc-200 focus:border-indigo-600 focus-visible:ring-indigo-600'
                        : 'border-red-300 focus:border-red-600 focus-visible:ring-red-600'
                    }`}
                  />
                </div>

                <div>
                  <label
                    htmlFor="tax-regime-select"
                    className="block text-xs font-medium text-zinc-700 mb-1.5"
                  >
                    Jurisdicție & Regim Fiscal
                  </label>
                  <div className="relative">
                    <select
                      id="tax-regime-select"
                      disabled={isTrackCleared}
                      value={taxRegime}
                      onChange={(e) => setTaxRegime(e.target.value as TaxRegime)}
                      className="w-full appearance-none bg-white border border-zinc-200 rounded-lg pl-3 pr-8 py-2 text-sm text-zinc-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 disabled:bg-zinc-50 disabled:text-zinc-500"
                    >
                      {allowedRegimes.map((regimeKey) => (
                        <option key={regimeKey} value={regimeKey}>
                          {TAX_REGIME_OPTIONS[regimeKey].badge} — {TAX_REGIME_OPTIONS[regimeKey].label}
                        </option>
                      ))}
                    </select>
                    <ChevronDown className="w-4 h-4 text-zinc-400 pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2" />
                  </div>
                </div>
              </div>

              {!taxValidation.valid && taxValidation.error && (
                <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 flex items-center gap-2 text-xs text-red-700">
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                  <span>{taxValidation.error}</span>
                </div>
              )}

              <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-3.5 flex items-start gap-2.5 text-xs text-zinc-600">
                {entityType === 'INDIVIDUAL' ? (
                  <User className="w-4 h-4 text-zinc-500 shrink-0 mt-0.5" />
                ) : (
                  <Building2 className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                )}
                <div>
                  <span className="font-semibold text-zinc-900">
                    {TAX_REGIME_OPTIONS[taxRegime].label}:{' '}
                  </span>
                  <span>{TAX_REGIME_OPTIONS[taxRegime].note}</span>
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* Coloana Dreaptă: Sumar Escrow + Execuție 1-Click + Export PDF / ZIP */}
        <div className="space-y-4">
          <div className="bg-white border border-zinc-200 rounded-xl p-5 space-y-4">
            <div className="flex items-center justify-between">
              <h4 className="text-sm font-semibold text-zinc-900">Sumar Escrow & Split</h4>
              <span className="text-xs font-medium text-zinc-600 bg-zinc-100 border border-zinc-200 px-2 py-0.5 rounded">
                {TAX_REGIME_OPTIONS[taxRegime].badge}
              </span>
            </div>

            <div>
              <span className="text-xs font-medium text-zinc-500 uppercase tracking-wider">
                Valoare Brută Deal
              </span>
              <div className="text-3xl font-semibold text-zinc-900 tracking-tight tabular-nums mt-0.5">
                €{track.priceEur.toLocaleString('ro-RO')}{' '}
                <span className="text-sm font-normal text-zinc-500">EUR</span>
              </div>
            </div>

            {/* Defalcare comision + net */}
            <div className="space-y-2 pt-3 border-t border-zinc-200 text-sm tabular-nums">
              <div className="flex justify-between text-zinc-600">
                <span>Comision platformă (6%)</span>
                <span className="font-mono text-zinc-900">
                  −€{platformFeeEur.toLocaleString('ro-RO', { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex justify-between font-medium text-zinc-900">
                <span>Fond net distribuibil (94%)</span>
                <span className="font-mono">
                  €{netEscrowEur.toLocaleString('ro-RO', { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>

            {/* Defalcare live pe fiecare beneficiar */}
            <div className="bg-zinc-50 border border-zinc-200 rounded-lg p-3.5 space-y-2 text-xs tabular-nums">
              <div className="text-zinc-500 font-medium uppercase tracking-wider">
                Distribuție Stripe Connect ({totalSplitPercent.toFixed(1)}%)
              </div>
              <div className="flex justify-between text-zinc-700">
                <span>Creator ({creatorSplit.toFixed(1)}%)</span>
                <span className="font-mono font-semibold text-zinc-900">
                  €{creatorPayoutEur.toLocaleString('ro-RO', { minimumFractionDigits: 2 })}
                </span>
              </div>
              {withholdingTaxEur > 0 && (
                <div className="flex justify-between text-amber-800 pl-2 border-l-2 border-amber-300">
                  <span>Impozit reținut la sursă (10%)</span>
                  <span className="font-mono">
                    −€{withholdingTaxEur.toLocaleString('ro-RO', { minimumFractionDigits: 2 })}
                  </span>
                </div>
              )}
              <div className="flex justify-between text-zinc-700">
                <span>Co-Producător ({coProducerSplit.toFixed(1)}%)</span>
                <span className="font-mono font-semibold text-zinc-900">
                  €{coProducerPayoutEur.toLocaleString('ro-RO', { minimumFractionDigits: 2 })}
                </span>
              </div>
              <div className="flex justify-between text-zinc-700">
                <span>Label / Sync ({labelSplit.toFixed(1)}%)</span>
                <span className="font-mono font-semibold text-zinc-900">
                  €{labelPayoutEur.toLocaleString('ro-RO', { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>

            {/* Confirmare juridică anti-AI & clauză voce */}
            <label
              className={`flex items-start gap-2.5 text-xs select-none pt-1 ${
                isBlockedByCompliance || isTrackCleared
                  ? 'text-zinc-400 cursor-not-allowed'
                  : 'text-zinc-600 cursor-pointer'
              }`}
            >
              <input
                type="checkbox"
                checked={legalConsentChecked}
                onChange={(e) => setLegalConsentChecked(e.target.checked)}
                disabled={isBlockedByCompliance || isTrackCleared}
                className="mt-0.5 rounded border-zinc-300 text-indigo-600 focus:ring-indigo-600"
              />
              <span>
                Confirm clauza anti-clonare vocală (EU AI Act) și autorizez blocarea fondurilor în Escrow pentru decontare.
              </span>
            </label>

            {/* CTA Principal: Execute 1-Click Escrow */}
            {!isTrackCleared ? (
              <button
                type="button"
                onClick={handleExecuteEscrow}
                disabled={!canExecuteEscrow}
                className={`w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 font-medium text-sm rounded-lg transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 focus-visible:ring-offset-2 ${
                  canExecuteEscrow
                    ? 'bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer'
                    : 'bg-zinc-100 text-zinc-400 border border-zinc-200 cursor-not-allowed'
                }`}
              >
                {isExecutingEscrow ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Se blochează fondurile în Escrow...</span>
                  </>
                ) : (
                  <>
                    <Lock className="w-4 h-4" />
                    <span>
                      {isBlockedByCompliance
                        ? 'Blocat de Carantina AI'
                        : !isSplitValid
                        ? `Ajustează Split-ul (${totalSplitPercent.toFixed(1)}% / 100%)`
                        : !taxValidation.valid
                        ? 'Verifică Codul Fiscal / KYC'
                        : !legalConsentChecked
                        ? 'Bifează acordul juridic'
                        : 'Execute 1-Click Escrow & Sign'}
                    </span>
                  </>
                )}
              </button>
            ) : (
              <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 text-xs text-emerald-900 space-y-1">
                <div className="flex items-center gap-1.5 font-semibold">
                  <Receipt className="w-4 h-4 text-emerald-600" />
                  <span>Escrow Activ & Drepturi Eliberate</span>
                </div>
                {receipt && (
                  <p className="font-mono text-[11px] text-emerald-700 tabular-nums">
                    TX: {receipt.transactionId}
                  </p>
                )}
              </div>
            )}

            {/* Butoane reale de export PDF & Sync Package ZIP */}
            <div className="pt-3 border-t border-zinc-200 space-y-2">
              <button
                type="button"
                onClick={handleDownloadPdf}
                disabled={isBlockedByCompliance}
                className={`w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 ${
                  isBlockedByCompliance
                    ? 'bg-zinc-50 text-zinc-400 border-zinc-200 cursor-not-allowed'
                    : 'bg-white hover:bg-zinc-50 text-zinc-900 border-zinc-200 cursor-pointer'
                }`}
              >
                <FileText className="w-4 h-4 text-indigo-600" />
                <span>
                  {isTrackCleared
                    ? 'Descarcă Contractul Semnat (PDF)'
                    : 'Previzualizează Contractul (PDF)'}
                </span>
              </button>

              <button
                type="button"
                onClick={handleDownloadSyncZip}
                disabled={isBlockedByCompliance || isBuildingZip}
                className={`w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 ${
                  isBlockedByCompliance
                    ? 'bg-zinc-50 text-zinc-400 border-zinc-200 cursor-not-allowed'
                    : 'bg-zinc-50 hover:bg-zinc-100 text-zinc-800 border-zinc-200 cursor-pointer'
                }`}
              >
                <Archive className="w-4 h-4 text-zinc-700" />
                <span>
                  {isBuildingZip
                    ? 'Se generează arhiva ZIP...'
                    : 'Descarcă Pachetul Sync (.ZIP)'}
                </span>
              </button>

              {lastExportNotice && (
                <p className="text-[11px] text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md px-2.5 py-1.5">
                  {lastExportNotice}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Registru Acorduri Semnate în Sesiune (Audit Trail B2B) */}
      {clearedHistoryList.length > 0 && (
        <div className="bg-white border border-zinc-200 rounded-xl overflow-hidden">
          <div className="p-4 border-b border-zinc-200 bg-zinc-50/70 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <History className="w-4 h-4 text-zinc-600" />
              <h3 className="text-sm font-semibold text-zinc-900">
                Registru Tranzacții Escrow Confirmat ({clearedHistoryList.length})
              </h3>
            </div>
            <span className="text-xs text-zinc-500">Audit Trail & Arhivă Contracte</span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs tabular-nums">
              <thead className="bg-zinc-50 border-b border-zinc-200 text-zinc-500 uppercase tracking-wider">
                <tr>
                  <th className="py-2.5 px-4 font-medium">Referință TX</th>
                  <th className="py-2.5 px-4 font-medium">Înregistrare</th>
                  <th className="py-2.5 px-4 font-medium">Entitate & Regim</th>
                  <th className="py-2.5 px-4 font-medium">Split (C / P / L)</th>
                  <th className="py-2.5 px-4 font-medium text-right">Net Escrow</th>
                  <th className="py-2.5 px-4 font-medium text-right">Confirmare</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-100">
                {clearedHistoryList.map((item) => (
                  <tr key={item.transactionId} className="hover:bg-zinc-50/70">
                    <td className="py-3 px-4 font-mono font-medium text-indigo-600">
                      {item.transactionId}
                    </td>
                    <td className="py-3 px-4 font-medium text-zinc-900">
                      {item.trackTitle}
                    </td>
                    <td className="py-3 px-4 text-zinc-600">
                      {item.entityType} • {item.taxId} ({TAX_REGIME_OPTIONS[item.taxRegime].badge})
                    </td>
                    <td className="py-3 px-4 font-mono text-zinc-700">
                      {item.creatorSplit.toFixed(0)}% / {item.coProducerSplit.toFixed(0)}% /{' '}
                      {item.labelSplit.toFixed(0)}%
                    </td>
                    <td className="py-3 px-4 font-mono font-semibold text-zinc-900 text-right">
                      €{item.netEur.toLocaleString('ro-RO', { minimumFractionDigits: 2 })}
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
    </div>
  );
}