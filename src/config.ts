export type SmsTarget = { phoneNumber: string } | { topicArn: string };

export type SmsType = "Transactional" | "Promotional";

export interface Config {
  host: string;
  port: number;
  webhookPath: string;
  maxBodyBytes: number;
  bearerToken?: string;
  hmacSecret?: string;
  signatureHeader: string;
  targets: SmsTarget[];
  template: string;
  maxLength: number;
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

// SNS caps a single SMS publish at 1600 bytes, split into segments as needed.
export const SNS_SMS_MAX_BYTES = 1600;

const E164 = /^\+[1-9]\d{1,14}$/;
const SNS_TOPIC_ARN = /^arn:aws[\w-]*:sns:[\w-]+:\d{12}:[\w-]+$/;
const SMS_TYPES: readonly SmsType[] = ["Transactional", "Promotional"];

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

  const bearerToken = get("WEBHOOK_BEARER_TOKEN");
  const hmacSecret = get("WEBHOOK_HMAC_SECRET");
  if (!bearerToken && !hmacSecret) {
    // Without authentication anyone who finds the URL can send SMS at your expense.
    problems.push("set WEBHOOK_BEARER_TOKEN and/or WEBHOOK_HMAC_SECRET");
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

  const config: Config = {
    host: get("HOST") ?? "0.0.0.0",
    port: integer("PORT", 8080, 0, 65535),
    webhookPath,
    maxBodyBytes: integer("MAX_BODY_BYTES", 256 * 1024, 1, 10 * 1024 * 1024),
    bearerToken,
    hmacSecret,
    signatureHeader: (get("WEBHOOK_SIGNATURE_HEADER") ?? "x-hub-signature-256").toLowerCase(),
    targets: [
      ...phoneNumbers.map((phoneNumber) => ({ phoneNumber })),
      ...(topicArn ? [{ topicArn }] : []),
    ],
    template: get("SMS_TEMPLATE") ?? "Webhook event: {{.}}",
    maxLength: integer("SMS_MAX_LENGTH", 160, 10, SNS_SMS_MAX_BYTES),
    smsType: smsType as SmsType,
    senderId: get("SMS_SENDER_ID"),
    originationNumber: get("SMS_ORIGINATION_NUMBER"),
  };

  if (problems.length > 0) throw new ConfigError(problems);
  return config;
}
