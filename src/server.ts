import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { verifyBearerToken, verifyHmacSignature } from "./auth.ts";
import type { Config, SmsTarget } from "./config.ts";
import { parsePayload, renderTemplate, truncateSms } from "./message.ts";

/** Sends one SMS and resolves to the provider's message ID. */
export type SendSms = (target: SmsTarget, message: string) => Promise<string>;

export type Logger = Pick<Console, "info" | "error">;

class PayloadTooLargeError extends Error {}

export function createWebhookServer(config: Config, sendSms: SendSms, logger: Logger = console): Server {
  return createServer((req, res) => {
    handle(req, res, config, sendSms, logger).catch((error: unknown) => {
      logger.error("Unhandled error while processing request:", error);
      if (res.headersSent) {
        res.destroy();
      } else {
        respond(res, 500, { error: "internal error" });
      }
    });
  });
}

async function handle(
  req: IncomingMessage,
  res: ServerResponse,
  config: Config,
  sendSms: SendSms,
  logger: Logger,
): Promise<void> {
  const path = (req.url ?? "/").split("?", 1)[0];

  if (path === "/healthz" && (req.method === "GET" || req.method === "HEAD")) {
    return respond(res, 200, { status: "ok" });
  }
  if (path !== config.webhookPath) {
    return respond(res, 404, { error: "not found" });
  }
  if (req.method !== "POST") {
    res.setHeader("allow", "POST");
    return respond(res, 405, { error: "method not allowed" });
  }

  // Checked before reading the body so unauthenticated senders can't make us buffer it.
  if (config.bearerToken && !verifyBearerToken(header(req, "authorization"), config.bearerToken)) {
    return respond(res, 401, { error: "invalid bearer token" });
  }

  let body: Buffer;
  try {
    body = await readBody(req, config.maxBodyBytes);
  } catch (error) {
    if (!(error instanceof PayloadTooLargeError)) throw error;
    // The rest of the upload is still in flight; closing stops us reading it.
    res.setHeader("connection", "close");
    return respond(res, 413, { error: `body exceeds ${config.maxBodyBytes} bytes` });
  }

  if (config.hmacSecret && !verifyHmacSignature(header(req, config.signatureHeader), body, config.hmacSecret)) {
    return respond(res, 401, { error: "invalid signature" });
  }

  const message = truncateSms(renderTemplate(config.template, parsePayload(body)), config.maxLength);
  if (message.trim() === "") {
    // SNS rejects empty messages; failing loudly beats silently dropping an alert.
    logger.error("SMS_TEMPLATE rendered an empty message; nothing sent");
    return respond(res, 422, { error: "SMS_TEMPLATE rendered an empty message for this payload" });
  }

  const delivered = await Promise.all(
    config.targets.map((target) =>
      sendSms(target, message).then(
        (messageId) => {
          logger.info(`SMS to ${describe(target)} accepted by SNS as ${messageId}`);
          return true;
        },
        (reason: unknown) => {
          logger.error(`SMS to ${describe(target)} failed:`, reason);
          return false;
        },
      ),
    ),
  );

  const sent = delivered.filter(Boolean).length;
  const failed = delivered.length - sent;
  if (failed > 0) {
    // A 5xx lets the sender retry, at the cost of repeat SMS to targets that did succeed.
    return respond(res, 502, { error: "failed to send SMS", sent, failed });
  }
  return respond(res, 200, { sent });
}

function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > limit) {
        req.removeAllListeners("data");
        req.pause();
        reject(new PayloadTooLargeError());
      } else {
        chunks.push(chunk);
      }
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function header(req: IncomingMessage, name: string): string | undefined {
  const value = req.headers[name];
  return typeof value === "string" ? value : undefined;
}

function describe(target: SmsTarget): string {
  return "phoneNumber" in target ? target.phoneNumber : target.topicArn;
}

function respond(res: ServerResponse, status: number, body: object): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}
