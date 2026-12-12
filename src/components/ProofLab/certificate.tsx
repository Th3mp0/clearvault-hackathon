import { fromBase64, sha256Text, stableStringify, toBase64 } from "./audiofingerprint";
import { catalogForCertificate } from "./catalogscan";
import type { CertificateInput, CertificatePayload, SignedCertificate } from "./interfaces";



const PLATFORM_KEY_STORAGE = 'clearvault_platform_key_v1';
const ECDSA = { name: 'ECDSA', namedCurve: 'P-256' } as const;



async function getPlatformKey(): Promise<{ privateKey: CryptoKey; publicJwk: JsonWebKey }> {
  try {
    const stored = window.localStorage.getItem(PLATFORM_KEY_STORAGE);
    if (stored) {
      const { privateJwk, publicJwk } = JSON.parse(stored) as { privateJwk: JsonWebKey; publicJwk: JsonWebKey };
      const privateKey = await window.crypto.subtle.importKey('jwk', privateJwk, ECDSA, false, ['sign']);
      return { privateKey, publicJwk };
    }
  } catch {
    // Corrupt key or blocked storage: removeItem can throw too (SecurityError).
    try {
      window.localStorage.removeItem(PLATFORM_KEY_STORAGE);
    } catch {
      /* in-memory key below */
    }
  }
  const pair = await window.crypto.subtle.generateKey(ECDSA, true, ['sign', 'verify']);
  const privateJwk = await window.crypto.subtle.exportKey('jwk', pair.privateKey);
  const publicJwk = await window.crypto.subtle.exportKey('jwk', pair.publicKey);
  try {
    window.localStorage.setItem(PLATFORM_KEY_STORAGE, JSON.stringify({ privateJwk, publicJwk }));
  } catch {
    // Fără persistență, cheia rămâne valabilă doar pentru sesiunea curentă.
  }
  return { privateKey: pair.privateKey, publicJwk };
}

export async function issueCertificate(input: CertificateInput): Promise<SignedCertificate> {
  const { decision, ai, dawProject, nullTest, metadata, catalog } = input;
  const catalogSummary = catalogForCertificate(catalog);

  const disclaimers = [
    'Certificat autoatestat, semnat cu o cheie de demonstrație păstrată în browser. În producție cheia stă pe server sau în HSM.',
    'Atestă dovezile analizate și decizia politicii ClearVault, nu autoria umană absolută.',
    'Atestarea de timp nu este ancorată RFC 3161 / OpenTimestamps.',
  ];
  if (ai.isSimulation) disclaimers.push(`Scorul AI provine din simulatorul ${ai.modelVersion}, nu dintr-un detector real.`);
  if (metadata.watermarkDetection.status === 'not_available') {
    disclaimers.push('Detecția watermark-urilor generatoarelor nu a fost efectuată.');
  }
  if (catalogSummary.state === 'skipped' || catalogSummary.state === 'unavailable') {
    disclaimers.push('Scanarea cataloagelor de înregistrări existente nu a fost efectuată; absența ei nu dovedește originalitatea.');
  } else {
    disclaimers.push(
      'Scanarea cataloagelor acoperă doar fragmentele eșantionate. Lipsa unei potriviri nu dovedește originalitatea, iar o potrivire indică similaritate, nu încălcare de drepturi.'
    );
    if (catalogSummary.isSimulation) {
      disclaimers.push('Rezultatul scanării cataloagelor provine dintr-o simulare, nu dintr-un serviciu real de recunoaștere.');
    }
  }

  const payload: CertificatePayload = {
    type: 'clearvault-proof-certificate-v1',
    trustLevel: 'platform_signed_demo',
    issuedAt: new Date().toISOString(),
    subject: {
      originalSha256: input.originalSha256,
      masteredSha256: input.masteredSha256,
      originalFingerprintDigest: input.originalFingerprintDigest,
      masteredFingerprintDigest: input.masteredFingerprintDigest,
      dawProjectSha256: dawProject?.sha256 ?? null,
    },
    decision: {
      verdict: decision.verdict,
      basis: decision.basis,
      policyVersion: decision.policyVersion,
      humanVerifiedBadge: decision.verdict === 'verified',
      reasons: decision.reasons.map((r) => ({ code: r.code, severity: r.severity, source: r.source, message: r.message })),
      evidenceGaps: input.evidenceGaps,
      review: decision.review,
    },
    checks: {
      masterMatch: {
        bitErrorRate: Number(input.masterMatch.bitErrorRate.toFixed(4)),
        offsetFrames: input.masterMatch.offsetFrames,
        isSameRecording: input.masterMatch.isSameRecording,
      },
      nullTest: {
        verdict: nullTest.verdict,
        stemCount: nullTest.stems.length,
        depthsDb: nullTest.targets.map((t) => ({ label: t.label, depthDb: t.nullDepthDb })),
      },
      dawProject: dawProject
        ? {
            filename: dawProject.filename,
            format: dawProject.format,
            structureValid: dawProject.structureValid,
            detectedDaw: dawProject.detectedDaw,
            detectedVersion: dawProject.detectedVersion,
          }
        : null,
      metadata: {
        verdict: metadata.verdict,
        findingCodes: metadata.findings.map((f) => f.code),
        watermarkDetection: metadata.watermarkDetection.status,
      },
      aiDetection: {
        score: ai.trackScore,
        modelVersion: ai.modelVersion,
        isSimulation: ai.isSimulation,
        windowScores: ai.windowScores,
      },
      kyc: { accepted: input.kycAccepted, acceptedAt: input.kycAcceptedAt },
      catalogScan: catalogSummary,
    },
    timestampEntryDigest: input.timestamp?.entryDigest ?? null,
    toolVersions: {
      fingerprint: 'clearvault-fp-v1',
      nullTest: nullTest.algorithm,
      metadataScan: metadata.algorithm,
      aiDetection: ai.modelVersion,
      catalogScan: catalogSummary.algorithm ?? 'not_performed',
      policy: decision.policyVersion,
    },
    disclaimers,
  };

  const payloadDigest = await sha256Text(stableStringify(payload));
  const { privateKey, publicJwk } = await getPlatformKey();
  const signature = toBase64(
    await window.crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(payloadDigest))
  );

  return {
    certificateId: `CV-${payloadDigest.slice(0, 16).toUpperCase()}`,
    payload,
    payloadDigest,
    signature,
    algorithm: 'ECDSA-P256-SHA256',
    publicKeyJwk: publicJwk,
  };
}

export async function verifyCertificate(
  cert: SignedCertificate,
  trustedPublicKey?: JsonWebKey
): Promise<{ digestValid: boolean; signatureValid: boolean; signerTrusted: boolean | null }> {
  const digestValid = (await sha256Text(stableStringify(cert.payload))) === cert.payloadDigest;
  let signatureValid = false;
  try {
    const key = await window.crypto.subtle.importKey('jwk', cert.publicKeyJwk, ECDSA, false, ['verify']);
    signatureValid = await window.crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      key,
      new Uint8Array(fromBase64(cert.signature)),
      new TextEncoder().encode(cert.payloadDigest)
    );
  } catch {
    signatureValid = false;
  }
  const signerTrusted = trustedPublicKey
    ? trustedPublicKey.x === cert.publicKeyJwk.x && trustedPublicKey.y === cert.publicKeyJwk.y
    : null;
  return { digestValid, signatureValid, signerTrusted };
}

// Pentru checkout (P3): certificat valid, verdict verified și fișierul livrat are exact hash-ul certificat.
export async function isCertificateValidForSale(
  cert: SignedCertificate,
  masterSha256AtCheckout: string,
  trustedPublicKey?: JsonWebKey
): Promise<boolean> {
  const check = await verifyCertificate(cert, trustedPublicKey);
  return (
    check.digestValid &&
    check.signatureValid &&
    check.signerTrusted !== false &&
    cert.payload.decision.verdict === 'verified' &&
    cert.payload.subject.masteredSha256 === masterSha256AtCheckout
  );
}

export const certificateToJson = (cert: SignedCertificate): string => JSON.stringify(cert, null, 2);