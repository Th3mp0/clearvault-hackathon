export type UserRole = 'LABEL_AR' | 'CREATOR_B2B';

export interface StemTrack {
  id: string;
  name: 'Drums' | 'Bass' | 'Vocals' | 'Synth';
  muted: boolean;
  solo: boolean;
  frequencyHz: number;
}

export interface CastingBrief {
  id: string;
  labelName: string;
  title: string;
  genre: string;
  targetBpm: number;
  budgetEur: number;
  dealType: 'BUYOUT' | 'ROYALTY_SPLIT';
  splitPercent: number;
  deadline: string;
}

export interface PitchSubmission {
  id: string;
  briefId: string;
  title: string;
  creatorName: string;
  entityType: 'PFA' | 'SRL' | 'INDIVIDUAL';
  taxId: string;
  bpm: number;
  audioUrl?: string;
  sha256Hash: string;
  c2paVerified: boolean;
  isAiQuarantined: boolean;
  watermarkHexId: string;
  priceEur: number;
  splitPercent: number;
  status: 'AUDITION' | 'CLEARED';
  stems: StemTrack[];
}

export interface AudioEngineProps {
  activeTrack: PitchSubmission | null;
  isUnlockedMaster: boolean;
  onToggleUnlock: () => void;
  onUpdateStems: (trackId: string, updatedStems: StemTrack[]) => void;
}