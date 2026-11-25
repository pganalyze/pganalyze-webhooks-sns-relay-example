import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/** Checks an `Authorization: Bearer <token>` header value. */
export function verifyBearerToken(header: string | undefined, token: string): boolean {
  const presented = header?.match(/^Bearer\s+(\S+)\s*$/i)?.[1];
  if (presented === undefined) return false;
  // Comparing digests keeps timingSafeEqual's equal-length requirement from
  // leaking the token's length.
  return timingSafeEqual(sha256(presented), sha256(token));
}

/**
 * Checks a hex HMAC-SHA256 signature of the raw body, with or without a
 * `sha256=` prefix (the format GitHub and many other senders use).
 */
export function verifyHmacSignature(header: string | undefined, body: Buffer, secret: string): boolean {
  const hex = header?.trim().replace(/^sha256=/i, "");
  if (hex === undefined || !/^[0-9a-f]{64}$/i.test(hex)) return false;
  const expected = createHmac("sha256", secret).update(body).digest();
  return timingSafeEqual(Buffer.from(hex, "hex"), expected);
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}
