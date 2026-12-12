import type { AiDetectionResult } from "./interfaces";


const AI_KEYWORDS = ['suno', 'udio', 'ai_voice', 'rvc', 'clone', 'elevenlabs', 'synthetic'];
const WINDOW_SEC = 10;
export const SIM_MODEL_VERSION = 'simulation-v0';

export function simulateAiDetection(
  masterSha256: string,
  filenames: string,
  durationSec: number,
  forceAi: boolean
): AiDetectionResult {
  const flagged = forceAi || AI_KEYWORDS.some((kw) => filenames.includes(kw));
  const count = Math.max(1, Math.min(60, Math.ceil(durationSec / WINDOW_SEC)));
  const windowScores: AiDetectionResult['windowScores'] = [];

  for (let i = 0; i < count; i++) {
    const at = (i * 2) % 62;
    const jitter = parseInt(masterSha256.slice(at, at + 2), 16) % 5;
    const position = i / count;
    const inVocalRegion = position >= 0.35 && position <= 0.75;
    windowScores.push({
      startSec: i * WINDOW_SEC,
      endSec: Math.min(durationSec, (i + 1) * WINDOW_SEC),
      score: flagged ? (inVocalRegion ? 90 + jitter : 12 + jitter) : 2 + jitter,
    });
  }

  const mean = windowScores.reduce((sum, w) => sum + w.score, 0) / windowScores.length;
  return {
    trackScore: flagged ? 94 : Math.round(mean),
    windowScores,
    modelVersion: SIM_MODEL_VERSION,
    isSimulation: true,
  };
}