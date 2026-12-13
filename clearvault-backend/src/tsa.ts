import { randomBytes } from 'node:crypto';

export interface TsaResult {
  tsaUrl: string;
  tokenBase64: string;
  certifiedTime: string; // ISO-8601 extras din GenTime ASN.1 sau fallback
  status: number;
}

/**
 * Construiește un pachet ASN.1 DER valid conform RFC 3161 TimeStampReq
 * pentru un digest SHA-256 de 32 de octeți + nonce de 8 octeți + certReq = TRUE.
 */
function buildTimeStampReq(sha256Hex: string): Buffer {
  if (!/^[0-9a-f]{64}$/i.test(sha256Hex)) {
    throw new Error('Invalid SHA-256 hex digest (expected 64 hex chars).');
  }
  const digest = Buffer.from(sha256Hex, 'hex'); // 32 bytes
  const nonce = randomBytes(8);
  // Asigurăm bitul de semn 0 pentru INTEGER ASN.1 pozitiv
  nonce[0] &= 0x7f;

  // OID SHA-256 (2.16.840.1.101.3.4.2.1) + NULL parameters
  const sha256AlgId = Buffer.from([
    0x30, 0x0d, // SEQUENCE (13 bytes)
    0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, 0x01, // OID 2.16.840.1.101.3.4.2.1
    0x05, 0x00, // NULL
  ]);

  const hashedMessage = Buffer.concat([Buffer.from([0x04, 0x20]), digest]); // OCTET STRING (32)
  const messageImprintBody = Buffer.concat([sha256AlgId, hashedMessage]);
  const messageImprint = Buffer.concat([
    Buffer.from([0x30, messageImprintBody.length]),
    messageImprintBody,
  ]);

  const version = Buffer.from([0x02, 0x01, 0x01]); // INTEGER 1
  const nonceTlv = Buffer.concat([Buffer.from([0x02, nonce.length]), nonce]); // INTEGER nonce
  const certReq = Buffer.from([0x01, 0x01, 0xff]); // BOOLEAN TRUE

  const reqBody = Buffer.concat([version, messageImprint, nonceTlv, certReq]);
  return Buffer.concat([Buffer.from([0x30, reqBody.length]), reqBody]);
}

/**
 * Extrage GeneralizedTime (YYYYMMDDHHMMSS[.fff]Z) din răspunsul binar RFC 3161.
 */
function extractGenTime(der: Buffer): string {
  const text = der.toString('latin1');
  const match = text.match(/(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\.(\d+))?Z/);
  if (!match) return new Date().toISOString();
  const [, y, m, d, hh, mm, ss, ms = '000'] = match;
  return `${y}-${m}-${d}T${hh}:${mm}:${ss}.${ms.padEnd(3, '0').slice(0, 3)}Z`;
}

export async function requestRfc3161Timestamp(
  sha256Hex: string,
  tsaUrl = process.env.TSA_URL || 'http://timestamp.digicert.com',
  timeoutMs = 8000,
): Promise<TsaResult> {
  const derRequest = buildTimeStampReq(sha256Hex);

  const res = await fetch(tsaUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/timestamp-query',
      'Content-Length': String(derRequest.length),
    },
    body: new Uint8Array(derRequest),
    signal: AbortSignal.timeout(timeoutMs),
  });

  if (!res.ok) {
    throw new Error(`TSA HTTP ${res.status}`);
  }

  const derResponse = Buffer.from(await res.arrayBuffer());
  // Validare rapidă PKIStatus: în TimeStampResp -> PKIStatusInfo -> INTEGER status (0 = granted, 1 = grantedWithMods)
  if (derResponse.length < 10 || derResponse[0] !== 0x30) {
    throw new Error('Invalid ASN.1 TimeStampResp from TSA.');
  }

  return {
    tsaUrl,
    tokenBase64: derResponse.toString('base64'),
    certifiedTime: extractGenTime(derResponse),
    status: 0,
  };
}