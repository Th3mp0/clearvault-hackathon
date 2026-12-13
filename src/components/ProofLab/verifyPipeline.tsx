import { compareFingerprints, computeAudioFingerprint, createTimestampAttestation } from './audiofingerprint';
import { analyzeDawProject, declaredDawMatches } from './dawproject';
import { computeFileSha256 } from './hashcalculation';
import { runStemNullTest } from './nulltest';
import type {
    AudioFingerprint,
    AudioVerificationInput,
    AudioVerificationResult,
    EvidenceGap,
    TimestampAttestation,
} from './interfaces';
import { scanMetadata } from './metadatescan';
import { scanCatalog, type CatalogScanOutcome } from './catalogscan';
import { simulateAiDetection } from './aisimulation';
import { decide } from './decision';
import { issueCertificate } from './certificate';

export async function verifyAudioAndComputeProof(
    input: AudioVerificationInput,
    onStep: (step: number) => void = () => {},
): Promise<AudioVerificationResult> {
    const {
        originalMp3File,
        masteredFile,
        stemFiles,
        dawName,
        dawProjectFile,
        kycAccepted,
        kycAcceptedAt,
        simulateAiClone = false,
        reviewDecision = null,
        catalogScanConsent,
        simulateCatalogMatch = false,
        onCatalogProgress,
    } = input;

    const evidenceGaps: EvidenceGap[] = [];

    if (!window.isSecureContext || !window.crypto?.subtle) {
        throw new Error('Proof Lab necesită HTTPS sau localhost (Web Crypto indisponibil).');
    }

    // 1. Hash-uri SHA-256
    onStep(0);
    const [originalSha256Hash, masteredSha256Hash] = await Promise.all([
        computeFileSha256(originalMp3File),
        computeFileSha256(masteredFile),
    ]);

    // 2. Fingerprint-uri și legătura demo ↔ master
    onStep(1);
    const fingerprintOrEmpty = (file: File): Promise<AudioFingerprint> =>
        computeAudioFingerprint(file).catch(() => ({
            algorithm: 'clearvault-fp-v1',
            sampleRate: 11025,
            durationSec: 0,
            frames: new Uint32Array(0),
            digest: '',
        }));

    const [fpOriginal, fpMastered]: AudioFingerprint[] = await Promise.all([
        fingerprintOrEmpty(originalMp3File),
        fingerprintOrEmpty(masteredFile),
    ]);

    const fingerprintResult = compareFingerprints(fpOriginal, fpMastered);
    if (!fingerprintResult.isSameRecording) evidenceGaps.push('MASTER_NOT_MATCHING_ORIGINAL');

    // 3. Null test, proiect DAW, metadate și catalog în paralel
    onStep(2);
    const [nullTest, dawProject, metadata, catalog] = await Promise.all([
        runStemNullTest(stemFiles, [
            { label: 'original', file: originalMp3File },
            { label: 'master', file: masteredFile },
        ]),
        dawProjectFile ? analyzeDawProject(dawProjectFile) : Promise.resolve(null),
        scanMetadata([originalMp3File, masteredFile, ...stemFiles]),
        scanCatalog({
            master: masteredFile,
            stems: stemFiles,
            consent: catalogScanConsent,
            simulateMatch: simulateCatalogMatch,
            onProgress: onCatalogProgress,
        }).catch(
            (e): CatalogScanOutcome => ({
                state: 'unavailable',
                code: 'error',
                message: e instanceof Error ? e.message : String(e),
                errors: [],
            }),
        ),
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

    // 4. Timestamp semnat !!!De facut mai serios!!!
    onStep(3);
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

    // 5. Detecție AI și decizie !!!E pur bullshit, de refacut complet, se bazeaza pe verdictul API-ului de detectie AI
    onStep(4);
    const filenames = `${originalMp3File.name} ${masteredFile.name}`.toLowerCase();
    const aiDetection = simulateAiDetection(masteredSha256Hash, filenames, fpMastered.durationSec, simulateAiClone);
    const decision = decide({ ai: aiDetection, metadata, nullTest, dawProject, evidenceGaps, review: reviewDecision, catalog });

    // 6. Certificat semnat
    onStep(5);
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
        catalog,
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
        catalog,
        isAiQuarantined: decision.verdict === 'quarantined',
        c2paVerified: decision.verdict === 'verified' && metadata.files.some((f) => f.c2paManifestPresent),
    };
}