import { compareFingerprints, computeAudioFingerprint, createTimestampAttestation } from './ProofLab/audiofingerprint';
import { analyzeDawProject, declaredDawMatches } from './ProofLab/dawproject';
import { computeFileSha256 } from './ProofLab/hashcalculation';
import { runStemNullTest } from './ProofLab/nulltest';
import type {
    AudioFingerprint,
    AudioVerificationInput,
    AudioVerificationResult,
    EvidenceGap,
    TimestampAttestation,
} from './ProofLab/interfaces';
import { scanMetadata } from './ProofLab/metadatescan';
import { simulateAiDetection } from './ProofLab/aisimulation';
import { decide } from './ProofLab/decision';
import { issueCertificate } from './ProofLab/certificate';

export async function verifyAudioAndComputeProof(
    input: AudioVerificationInput
): Promise<AudioVerificationResult> {
    const {
        originalMp3File, masteredFile, stemFiles, dawName, dawProjectFile,
        kycAccepted, kycAcceptedAt, simulateAiClone = false, reviewDecision = null,
    } = input;
    const evidenceGaps: EvidenceGap[] = [];

    // 1. Hash-uri SHA-256
    const [originalSha256Hash, masteredSha256Hash] = await Promise.all([
        computeFileSha256(originalMp3File),
        computeFileSha256(masteredFile),
    ]);

    // 2. Fingerprint-uri și legătura demo ↔ master
    const [fpOriginal, fpMastered]: AudioFingerprint[] = await Promise.all([
        computeAudioFingerprint(originalMp3File),
        computeAudioFingerprint(masteredFile),
    ]);
    const fingerprintResult = compareFingerprints(fpOriginal, fpMastered);
    if (!fingerprintResult.isSameRecording) evidenceGaps.push('MASTER_NOT_MATCHING_ORIGINAL');

    // 3. Null test, proiect DAW și scan de metadate, în paralel
    const [nullTest, dawProject, metadata] = await Promise.all([
        runStemNullTest(stemFiles, [
            { label: 'original', file: originalMp3File },
            { label: 'master', file: masteredFile },
        ]),
        dawProjectFile ? analyzeDawProject(dawProjectFile) : Promise.resolve(null),
        scanMetadata([originalMp3File, masteredFile, ...stemFiles]),
    ]);

    if (nullTest.verdict === 'fail') evidenceGaps.push('NULL_TEST_FAILED');
    else if (nullTest.verdict === 'inconclusive') evidenceGaps.push('NULL_TEST_INCONCLUSIVE');
    if (stemFiles.length < 4) evidenceGaps.push('STEMS_INCOMPLETE');

    if (!dawProject) {
        evidenceGaps.push('DAW_PROJECT_MISSING');
    } else if (!dawProject.structureValid) {
        evidenceGaps.push(dawProject.format === 'unverifiable' ? 'DAW_PROJECT_UNVERIFIED' : 'DAW_PROJECT_INVALID');
    } else if (!declaredDawMatches(dawName, dawProject.format)) {
        evidenceGaps.push('DAW_MISMATCH');
    }

    // 4. Timestamp semnat (include hash-ul proiectului DAW)
    let timestamp: TimestampAttestation | null = null;
    if (kycAccepted && kycAcceptedAt) {
        timestamp = await createTimestampAttestation({
            originalSha256: originalSha256Hash,
            masteredSha256: masteredSha256Hash,
            originalFingerprintDigest: fpOriginal.digest,
            masteredFingerprintDigest: fpMastered.digest,
            kycDeclarationAccepted: true,
            kycAcceptedAt,
        });
    } else {
        evidenceGaps.push('KYC_NOT_ACCEPTED');
    }

    // 5. Detecție AI (simulată) și decizia în 3 stări
    const filenames = `${originalMp3File.name} ${masteredFile.name}`.toLowerCase();
    const aiDetection = simulateAiDetection(masteredSha256Hash, filenames, fpMastered.durationSec, simulateAiClone);
    const decision = decide({ ai: aiDetection, metadata, nullTest, dawProject, evidenceGaps, review: reviewDecision });

    // 6. Certificat semnat, ultimul pas
    const certificate = await issueCertificate({
        originalSha256: originalSha256Hash,
        masteredSha256: masteredSha256Hash,
        originalFingerprintDigest: fpOriginal.digest,
        masteredFingerprintDigest: fpMastered.digest,
        masterMatch: {
            bitErrorRate: fingerprintResult.bitErrorRate,
            offsetFrames: fingerprintResult.offsetFrames,
            isSameRecording: fingerprintResult.isSameRecording,
        },
        nullTest,
        dawProject,
        metadata,
        ai: aiDetection,
        kycAccepted,
        kycAcceptedAt,
        timestamp,
        decision,
        evidenceGaps,
    });

    return {
        originalSha256Hash,
        masteredSha256Hash,
        evidenceGaps,
        verdict: decision.verdict,
        timestamp,
        nullTest,
        dawProject,
        metadata,
        aiDetection,
        decision,
        certificate,
        isAiQuarantined: decision.verdict === 'quarantined',
        c2paVerified: decision.verdict === 'verified',
    };
}