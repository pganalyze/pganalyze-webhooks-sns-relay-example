import { createHash, timingSafeEqual } from "node:crypto";

/** Checks an `Authorization: Bearer <token>` header value. */
export function verifyBearerToken(header: string | undefined, token: string): boolean {
  const presented = header?.match(/^Bearer\s+(\S+)\s*$/i)?.[1];
  if (presented === undefined) return false;
  // Comparing digests keeps timingSafeEqual's equal-length requirement from
  // leaking the token's length.
  return timingSafeEqual(sha256(presented), sha256(token));
}

function sha256(value: string): Buffer {
  return createHash("sha256").update(value).digest();
}
