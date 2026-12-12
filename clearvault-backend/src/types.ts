export interface ClipMeta {
  startSec: number;
  durationSec: number;
  stem: string | null; // null = clip of the full track
}

export type MatchKind = 'identical_recording' | 'sample_overlap';

export interface MatchSegment {
  uploadStartSec: number;
  uploadEndSec: number;
  refPlayOffsetSec: number | null; // position reported by ACRCloud in the reference track
  stem: string | null;
  score: number; // 0..100
}

export interface CatalogMatch {
  kind: MatchKind;
  source: 'vendor_api';
  referenceId: string;
  referenceTitle: string | null;
  referenceArtist: string | null;
  referenceAlbum: string | null;
  referenceLabel: string | null;
  referenceReleaseDate: string | null;
  isrc: string | null;
  confidence: number; // 0..1
  overlapRatio: number; // share of scanned seconds that matched this reference
  segments: MatchSegment[];
  matchedStem: string | null;
  isSimulation: boolean;
}

export interface ScanError {
  clipIndex: number;
  code: number;
  message: string;
}

export interface CatalogScanResult {
  algorithm: 'acrcloud-identify-v1' | 'simulation-catalog-v0';
  status: 'completed' | 'partial' | 'unavailable';
  clipsScanned: number;
  clipsFailed: number;
  scannedSeconds: number;
  matches: CatalogMatch[];
  coverageNote: string;
  consentGiven: boolean;
  errors: ScanError[];
}
