export type SmsTarget = { phoneNumber: string } | { topicArn: string };

export type SmsType = "Transactional" | "Promotional";

export interface Config {
  host: string;
  port: number;
  webhookPath: string;
  maxBodyBytes: number;
  signingSecret: Buffer;
  targets: SmsTarget[];
  smsType: SmsType;
  senderId?: string;
  originationNumber?: string;
}

export class ConfigError extends Error {
  readonly problems: string[];

  constructor(problems: string[]) {
    super(`Invalid configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "ConfigError";
    this.problems = problems;
  }
}

const E164 = /^\+[1-9]\d{1,14}$/;
const SNS_TOPIC_ARN = /^arn:aws[\w-]*:sns:[\w-]+:\d{12}:[\w-]+$/;
const SMS_TYPES: readonly SmsType[] = ["Transactional", "Promotional"];
// Standard Webhooks secrets are base64, optionally prefixed with "whsec_".
const SIGNING_SECRET = /^(?:whsec_)?([A-Za-z0-9+/]+={0,2})$/;

/** Reads and validates configuration, reporting every problem at once. */
export function loadConfig(env: NodeJS.ProcessEnv): Config {
  const problems: string[] = [];
  const get = (name: string) => env[name]?.trim() || undefined;

  const integer = (name: string, fallback: number, min: number, max: number) => {
    const raw = get(name);
    if (raw === undefined) return fallback;
    const value = Number(raw);
    if (!/^\d+$/.test(raw) || value < min || value > max) {
      problems.push(`${name} must be an integer from ${min} to ${max}, got "${raw}"`);
      return fallback;
    }
    return value;
  };

  const rawSigningSecret = get("WEBHOOK_SIGNING_SECRET");
  const signingSecret = rawSigningSecret?.match(SIGNING_SECRET)?.[1];
  if (!rawSigningSecret) {
    // Without authentication anyone who finds the URL can send SMS at your expense.
    problems.push("WEBHOOK_SIGNING_SECRET is required");
  } else if (!signingSecret) {
    // A mangled secret would otherwise only show up as every request failing verification.
    problems.push('WEBHOOK_SIGNING_SECRET must be base64, optionally prefixed with "whsec_"');
  }

  const phoneNumbers = (get("SMS_PHONE_NUMBERS") ?? "")
    .split(",")
    .map((n) => n.trim())
    .filter((n) => n !== "");
  phoneNumbers
    .filter((n) => !E164.test(n))
    .forEach((n) => problems.push(`SMS_PHONE_NUMBERS entry "${n}" is not an E.164 number like +14155550123`));

  const topicArn = get("SNS_TOPIC_ARN");
  if (topicArn && !SNS_TOPIC_ARN.test(topicArn)) {
    problems.push(`SNS_TOPIC_ARN "${topicArn}" is not an SNS topic ARN`);
  }
  if (phoneNumbers.length === 0 && !topicArn) {
    problems.push("set SMS_PHONE_NUMBERS and/or SNS_TOPIC_ARN");
  }

  const webhookPath = get("WEBHOOK_PATH") ?? "/webhook";
  if (!webhookPath.startsWith("/")) {
    problems.push(`WEBHOOK_PATH must start with "/", got "${webhookPath}"`);
  }

  const smsType = get("SMS_TYPE") ?? "Transactional";
  if (!SMS_TYPES.includes(smsType as SmsType)) {
    problems.push(`SMS_TYPE must be one of ${SMS_TYPES.join(", ")}, got "${smsType}"`);
  }

  const port = integer("PORT", 8080, 0, 65535);
  const maxBodyBytes = integer("MAX_BODY_BYTES", 256 * 1024, 1, 10 * 1024 * 1024);

  if (problems.length > 0 || !signingSecret) throw new ConfigError(problems);
  return {
    host: get("HOST") ?? "0.0.0.0",
    port,
    webhookPath,
    maxBodyBytes,
    signingSecret: Buffer.from(signingSecret, "base64"),
    targets: [
      ...phoneNumbers.map((phoneNumber) => ({ phoneNumber })),
      ...(topicArn ? [{ topicArn }] : []),
    ],
    smsType: smsType as SmsType,
    senderId: get("SMS_SENDER_ID"),
    originationNumber: get("SMS_ORIGINATION_NUMBER"),
  };
}
