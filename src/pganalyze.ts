// Interprets pganalyze webhook events: https://pganalyze.com/docs/checks/webhooks

// Events that mean an issue needs attention. The rest (downgraded,
// acknowledged, resolved, and the ping sent by "Test and Add") would read like
// a new alert in an SMS that carries only the description and link.
const ALERTING_EVENTS: ReadonlySet<string> = new Set([
  "issue.triggered", "issue.escalated", "issue.reopened"
]);

// SNS rejects SMS publishes over 1600 bytes.
const SNS_SMS_MAX_BYTES = 1600;

// ASCII rather than "…": one character outside the GSM-7 alphabet switches the
// whole SMS to UCS-2, which shrinks each segment from 160 to 70 characters.
const ELLIPSIS = "...";

export type EventOutcome =
  | { kind: "alert"; message: string }
  | { kind: "ignored"; eventType: string }
  | { kind: "invalid"; reason: string };

/** Decides what to text for a webhook body: the issue's description and link, or nothing. */
export function interpretEvent(body: Buffer): EventOutcome {
  let event: unknown;
  try {
    event = JSON.parse(body.toString("utf8"));
  } catch {
    return { kind: "invalid", reason: "body is not JSON" };
  }

  const type = field(event, "type");
  if (typeof type !== "string") {
    return { kind: "invalid", reason: "missing event type" };
  }
  if (!ALERTING_EVENTS.has(type)) {
    return { kind: "ignored", eventType: type };
  }

  const issue = field(field(event, "data"), "issue");
  const description = field(issue, "description");
  if (typeof description !== "string" || description.trim() === "") {
    return { kind: "invalid", reason: "missing data.issue.description" };
  }
  const url = field(issue, "url");
  return { kind: "alert", message: formatSms(description.trim(), typeof url === "string" ? url : undefined) };
}

/**
 * Puts the link on its own line after the description. Only the description is
 * shortened to fit SNS's size limit, since a cut-off link is useless.
 */
export function formatSms(description: string, url: string | undefined): string {
  const suffix = url ? `\n${url}` : "";
  return truncateBytes(description, SNS_SMS_MAX_BYTES - Buffer.byteLength(suffix)) + suffix;
}

function truncateBytes(text: string, maxBytes: number): string {
  if (Buffer.byteLength(text) <= maxBytes) return text;

  const kept: string[] = [];
  let bytes = 0;
  for (const char of text) {
    bytes += Buffer.byteLength(char);
    if (bytes > maxBytes - ELLIPSIS.length) break;
    kept.push(char);
  }
  return kept.join("") + ELLIPSIS;
}

function field(value: unknown, key: string): unknown {
  return typeof value === "object" && value !== null && Object.hasOwn(value, key)
    ? (value as Record<string, unknown>)[key]
    : undefined;
}
