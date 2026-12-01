import { createHmac, timingSafeEqual } from "node:crypto";

// The tolerance Standard Webhooks libraries use. It bounds how long a captured
// request can be replayed, and needs the server's clock to be roughly right.
const TIMESTAMP_TOLERANCE_SECONDS = 5 * 60;

export interface SignatureHeaders {
  id: string | undefined;
  timestamp: string | undefined;
  signature: string | undefined;
}

/**
 * Checks a request signed per Standard Webhooks (https://www.standardwebhooks.com/):
 * an HMAC-SHA256 of the message ID, timestamp and body.
 */
export function verifySignature(
  secret: Buffer,
  { id, timestamp, signature }: SignatureHeaders,
  body: Buffer,
  nowSeconds = Date.now() / 1000,
): boolean {
  if (!id || !timestamp || !signature || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(nowSeconds - Number(timestamp)) > TIMESTAMP_TOLERANCE_SECONDS) return false;

  const expected = createHmac("sha256", secret).update(`${id}.${timestamp}.`).update(body).digest();
  // The header lists several signatures while the sender is rotating its secret.
  return signature.split(" ").some((entry) => {
    if (!entry.startsWith("v1,")) return false;
    const presented = Buffer.from(entry.slice("v1,".length), "base64");
    return presented.length === expected.length && timingSafeEqual(presented, expected);
  });
}
