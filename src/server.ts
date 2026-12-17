import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { Webhook, WebhookVerificationError } from "standardwebhooks";
import type { Config, SmsTarget } from "./config.ts";
import { interpretEvent } from "./pganalyze.ts";

/** Sends one SMS and resolves to the provider's message ID. */
export type SendSms = (target: SmsTarget, message: string) => Promise<string>;

export type Logger = Pick<Console, "info" | "error">;

class PayloadTooLargeError extends Error {}

export function createWebhookServer(config: Config, sendSms: SendSms, logger: Logger = console): Server {
  const webhook = new Webhook(config.signingSecret);
  return createServer((req, res) => {
    handle(req, res, config, webhook, sendSms, logger).catch((error: unknown) => {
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
  webhook: Webhook,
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

  // The signature covers the body, so it can only be checked after reading the
  // body; MAX_BODY_BYTES caps what an unsigned request can make us buffer.
  let body: Buffer;
  try {
    body = await readBody(req, config.maxBodyBytes);
  } catch (error) {
    if (!(error instanceof PayloadTooLargeError)) throw error;
    // The rest of the upload is still in flight; closing stops us reading it.
    res.setHeader("connection", "close");
    return respond(res, 413, {
      error: `body exceeds ${config.maxBodyBytes} bytes`
    });
  }

  try {
    // Node joins repeated headers other than set-cookie into one string, and
    // verify() treats absent ones as missing.
    webhook.verify(
      body, req.headers as Record<string, string>, { jsonParse: false }
    );
  } catch (error) {
    if (!(error instanceof WebhookVerificationError)) throw error;
    // pganalyze's delivery log shows this, which tells a stale clock from a wrong secret.
    return respond(res, 401, {
      error: `invalid webhook signature: ${error.message}`
    });
  }

  const outcome = interpretEvent(body);
  // pganalyze keeps webhook-id the same across retries, so it ties log lines to its delivery log.
  const event = `event ${header(req, "webhook-id")}`;

  if (outcome.kind === "invalid") {
    // A 4xx tells pganalyze not to retry a payload that will never parse.
    logger.error(`Rejected ${event}: ${outcome.reason}`);
    return respond(res, 400, { error: outcome.reason });
  }

  if (outcome.kind === "ignored") {
    logger.info(`No SMS for ${event} of type ${outcome.eventType}`);
    return respond(res, 200, { sent: 0, ignored: outcome.eventType });
  }

  const delivered = await Promise.all(
    config.targets.map((target) => {
      const msg = `SMS for ${event} to ${describe(target)}`;
      return sendSms(target, outcome.message).then(
        (messageId) => {
          logger.info(`${msg} accepted by SNS as ${messageId}`);
          return true;
        },
        (reason: unknown) => {
          logger.error(`${msg} failed:`, reason);
          return false;
        },
      );
    }),
  );

  const sent = delivered.filter(Boolean).length;
  const failed = delivered.length - sent;
  if (failed > 0) {
    // A 5xx makes pganalyze retry, at the cost of repeat
    // SMS to targets that did succeed.
    return respond(res, 502, {
      error: "failed to send SMS", sent, failed
    });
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
