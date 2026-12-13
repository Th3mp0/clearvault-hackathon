import type { jsPDF } from 'jspdf';

/** Forensic sample-clearance receipt as it goes into the legal contract (Annex A) and the delivery manifest. */
export type SampleClearanceAnnex = {
  auditedAt: string; // ISO time of the forensic scan
  status: string;
  score: number;
  nullDb: number | null;
  declaration: string;
  masterSha: string;
  stems: { kind: string; sha256: string; verdict: string; similarity: number; semitones: number; reference: string | null }[];
  license: string | null;
  warranty: string;
  taxClause: string;
  audit: string[];
};

// jsPDF's core fonts are WinAnsi: fold Romanian diacritics and drop anything else outside Latin-1.
export const safe = (v: string) =>
  v
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[→]/g, '->')
    .replace(/[^\x20-\x7E -ÿ—–·]/g, '');

export const ANNEX_A_TITLE = 'Anexa A — Audit Tehnic & Dovada Paternității Umane';
const DO_NOT_TRAIN = 'Do-Not-Train: c2pa.training-mining notAllowed for AI training, generative training and data mining.';

/** Structured Annex A for JSON manifests; a track without a forensic scan yet gets an explicit pending record. */
export const annexAJson = (a?: SampleClearanceAnnex) =>
  a
    ? {
        title: ANNEX_A_TITLE,
        auditedAt: a.auditedAt,
        status: a.status,
        humanAuthorshipScore: a.score,
        nullTestDb: a.nullDb === null ? null : Number(a.nullDb.toFixed(1)),
        declaration: a.declaration,
        hashes: { alg: 'sha256', master: a.masterSha, stems: Object.fromEntries(a.stems.map((s) => [s.kind, s.sha256])) },
        verdicts: a.stems.map(({ kind, verdict, similarity, semitones, reference }) => ({ stem: kind, verdict, similarity, semitones, reference })),
        sampleLicense: a.license,
        warranty: a.warranty,
        taxClause: a.taxClause,
        doNotTrain: true,
        auditTrail: a.audit,
      }
    : { title: ANNEX_A_TITLE, status: 'NO_FORENSIC_REPORT', doNotTrain: true, note: 'Run the sample forensics scan in Casting & Proof Lab before sealing.' };

/** Appends Annex A on a new page: status, stem SHA-256 hashes, verdicts, licence, warranty, tax, Do-Not-Train, audit. */
export function writeClearanceAnnex(doc: jsPDF, a: SampleClearanceAnnex | undefined, title: string) {
  doc.addPage();
  let y = 20;
  const line = (text: string, size = 9, font: 'helvetica' | 'courier' = 'helvetica', style = 'normal', gap = 1.5) => {
    doc.setFont(font, style);
    doc.setFontSize(size);
    for (const l of doc.splitTextToSize(safe(text), 178) as string[]) {
      if (y > 280) {
        doc.addPage();
        y = 20;
      }
      doc.text(l, 16, y);
      y += size * 0.45;
    }
    y += gap;
  };
  doc.setTextColor(17, 24, 39);
  line(ANNEX_A_TITLE.toUpperCase(), 13, 'helvetica', 'bold', 2);
  line(title, 10, 'helvetica', 'bold', 3);
  if (!a) {
    line('No forensic report on file for this recording yet: run the sample forensics scan in Casting & Proof Lab, then re-export.', 9);
    line(DO_NOT_TRAIN, 8.5);
    return doc;
  }
  line(`Audited at: ${a.auditedAt}`);
  line(`Status: ${a.status}  ·  Human Authorship & Clearance Score: ${a.score}/100  ·  Stem null test: ${a.nullDb === null ? '—' : `${a.nullDb.toFixed(1)} dB`}`);
  line(`Declaration: ${a.declaration}${a.license ? `  ·  License: ${a.license}` : ''}`, 9, 'helvetica', 'normal', 3);
  line('SHA-256 fingerprints', 10, 'helvetica', 'bold');
  line(`Master  ${a.masterSha}`, 7.5, 'courier');
  for (const s of a.stems) line(`${s.kind.padEnd(7)} ${s.sha256}`, 7.5, 'courier', 'normal', 0.5);
  y += 2;
  line('Per-stem forensics', 10, 'helvetica', 'bold');
  for (const s of a.stems)
    line(`${s.kind}: ${s.verdict} · ${s.similarity}% similarity${s.reference ? ` vs ${s.reference}` : ''}${s.semitones ? ` · ${s.semitones > 0 ? '+' : ''}${s.semitones} semitones` : ''}`, 8.5, 'helvetica', 'normal', 0.5);
  y += 2;
  line('Anti-sample-infringement warranty', 10, 'helvetica', 'bold');
  line(a.warranty, 8.5);
  line('Tax clause', 10, 'helvetica', 'bold');
  line(a.taxClause, 8.5);
  line('AI training', 10, 'helvetica', 'bold');
  line(DO_NOT_TRAIN, 8.5);
  if (a.audit.length) {
    line('Producer / A&R audit trail', 10, 'helvetica', 'bold');
    for (const e of a.audit) line(e, 8, 'helvetica', 'normal', 0.5);
  }
  return doc;
}
