// Interprets pganalyze webhook events: https://pganalyze.com/docs/checks/webhooks

// Events that mean an issue needs attention. We ignore the
// rest (downgraded, acknowledged, resolved, and ping).
const ALERTING_EVENTS: ReadonlySet<string> = new Set([
  "issue.triggered", "issue.escalated", "issue.reopened"
]);

// SNS rejects SMS publishes over 1600 bytes.
const SNS_SMS_MAX_BYTES = 1600;

// ASCII rather than "…": one character outside the GSM-7 alphabet switches the
// whole SMS to UCS-2, which shrinks each segment from 160 to 70 characters.
const ELLIPSIS = "...";

// The parts of a pganalyze webhook event this relay reads.
// Pings carry no data, but they're ignored before it's read.
type WebhookEvent = {
  type: string;
  data: { issue: { description: string; url: string | null } };
};

export type EventOutcome =
  | { kind: "alert"; message: string }
  | { kind: "ignored"; eventType: string }
  | { kind: "invalid"; reason: string };

/** Decides what to do for a webhook body */
export function interpretEvent(body: Buffer): EventOutcome {
  try {
    const event = JSON.parse(body.toString("utf8")) as WebhookEvent;
    if (!ALERTING_EVENTS.has(event.type)) {
      return { kind: "ignored", eventType: event.type };
    }
    const { description, url } = event.data.issue;
    return { kind: "alert", message: formatSms(description.trim(), url) };
  } catch (error) {
    return { kind: "invalid", reason: String(error) };
  }
}

/**
 * Puts the link on its own line after the description. Only the description is
 * shortened to fit SNS's size limit, since a cut-off link is useless.
 */
export function formatSms(description: string, url: string | null): string {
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
