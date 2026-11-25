import { SNS_SMS_MAX_BYTES } from "./config.ts";

// ASCII rather than "…": one character outside the GSM-7 alphabet switches the
// whole SMS to UCS-2, which shrinks each segment from 160 to 70 characters.
const ELLIPSIS = "...";

const PLACEHOLDER = /\{\{\s*([^{}]*?)\s*\}\}/g;

/** Parses the body as JSON, falling back to the raw text for non-JSON payloads. */
export function parsePayload(body: Buffer): unknown {
  const text = body.toString("utf8");
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * Replaces `{{path.to.field}}` placeholders with values from the payload, and
 * `{{.}}` with the whole payload. Missing fields render as an empty string;
 * objects and arrays render as compact JSON.
 */
export function renderTemplate(template: string, payload: unknown): string {
  return template.replace(PLACEHOLDER, (_, path: string) => formatValue(lookup(payload, path)));
}

/**
 * Shortens the message to at most `maxLength` characters and SNS's byte limit,
 * marking a cut with a trailing ellipsis.
 */
export function truncateSms(message: string, maxLength: number): string {
  const chars = Array.from(message);
  if (chars.length <= maxLength && Buffer.byteLength(message) <= SNS_SMS_MAX_BYTES) {
    return message;
  }

  const byteBudget = SNS_SMS_MAX_BYTES - ELLIPSIS.length;
  const kept: string[] = [];
  let bytes = 0;
  for (const char of chars.slice(0, maxLength - ELLIPSIS.length)) {
    bytes += Buffer.byteLength(char);
    if (bytes > byteBudget) break;
    kept.push(char);
  }
  return kept.join("") + ELLIPSIS;
}

function lookup(payload: unknown, path: string): unknown {
  if (path === ".") return payload;
  return path
    .split(".")
    .reduce<unknown>(
      (value, key) =>
        typeof value === "object" && value !== null && Object.hasOwn(value, key)
          ? (value as Record<string, unknown>)[key]
          : undefined,
      payload,
    );
}

function formatValue(value: unknown): string {
  if (value === undefined || value === null) return "";
  if (typeof value === "string") return value;
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}
