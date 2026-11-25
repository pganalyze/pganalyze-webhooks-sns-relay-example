import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import { loadConfig, type SmsTarget } from "../src/config.ts";
import { createWebhookServer, type Logger, type SendSms } from "../src/server.ts";

const silent: Logger = { info: () => {}, error: () => {} };

interface Sent {
  target: SmsTarget;
  message: string;
}

async function startServer(env: NodeJS.ProcessEnv, sendSms: SendSms) {
  const server = createWebhookServer(loadConfig({ PORT: "0", ...env }), sendSms, silent);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

function recordingSender(sent: Sent[]): SendSms {
  return async (target, message) => {
    sent.push({ target, message });
    return `msg-${sent.length}`;
  };
}

describe("webhook server with a bearer token", () => {
  const sent: Sent[] = [];
  let baseUrl: string;
  let close: () => void;

  before(async () => {
    const started = await startServer(
      {
        WEBHOOK_BEARER_TOKEN: "s3cret",
        SMS_PHONE_NUMBERS: "+14155550123,+442071838750",
        SMS_TEMPLATE: "{{severity}}: {{message}}",
        MAX_BODY_BYTES: "1024",
      },
      recordingSender(sent),
    );
    baseUrl = started.baseUrl;
    close = () => started.server.close();
  });
  after(() => close());
  beforeEach(() => {
    sent.length = 0;
  });

  const post = (body: string, headers: Record<string, string> = { authorization: "Bearer s3cret" }) =>
    fetch(`${baseUrl}/webhook`, { method: "POST", body, headers });

  it("relays the rendered message to every phone number", async () => {
    const res = await post(JSON.stringify({ severity: "critical", message: "db-1 is down" }));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { sent: 2 });
    assert.deepEqual(sent, [
      { target: { phoneNumber: "+14155550123" }, message: "critical: db-1 is down" },
      { target: { phoneNumber: "+442071838750" }, message: "critical: db-1 is down" },
    ]);
  });

  it("ignores query strings when matching the path", async () => {
    const res = await fetch(`${baseUrl}/webhook?source=test`, {
      method: "POST",
      body: '{"severity":"info","message":"hi"}',
      headers: { authorization: "Bearer s3cret" },
    });
    assert.equal(res.status, 200);
  });

  it("rejects a missing or wrong token without sending", async () => {
    assert.equal((await post("{}", {})).status, 401);
    assert.equal((await post("{}", { authorization: "Bearer nope" })).status, 401);
    assert.deepEqual(sent, []);
  });

  it("rejects bodies over MAX_BODY_BYTES", async () => {
    // fetch() aborts the upload when the server answers early and closes, so use a raw request.
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(`${baseUrl}/webhook`, { method: "POST", headers: { authorization: "Bearer s3cret" } });
      req.on("response", (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on("error", reject);
      req.end("x".repeat(64 * 1024));
    });
    assert.equal(status, 413);
    assert.deepEqual(sent, []);
  });

  it("still sends when only some template fields are missing", async () => {
    const res = await post('{"message":"no severity"}');
    assert.equal(res.status, 200);
    assert.equal(sent[0]?.message, ": no severity");
  });

  it("only accepts POST on the webhook path", async () => {
    const res = await fetch(`${baseUrl}/webhook`);
    assert.equal(res.status, 405);
    assert.equal(res.headers.get("allow"), "POST");
  });

  it("answers 404 elsewhere and 200 on /healthz", async () => {
    assert.equal((await fetch(`${baseUrl}/other`, { method: "POST" })).status, 404);
    assert.equal((await fetch(`${baseUrl}/healthz`)).status, 200);
  });
});

describe("webhook server with an HMAC secret", () => {
  const sent: Sent[] = [];
  let baseUrl: string;
  let close: () => void;

  before(async () => {
    const started = await startServer(
      {
        WEBHOOK_HMAC_SECRET: "hmac-key",
        WEBHOOK_SIGNATURE_HEADER: "X-Signature",
        SNS_TOPIC_ARN: "arn:aws:sns:us-east-1:123456789012:alerts",
        SMS_TEMPLATE: "{{text}}",
      },
      recordingSender(sent),
    );
    baseUrl = started.baseUrl;
    close = () => started.server.close();
  });
  after(() => close());
  beforeEach(() => {
    sent.length = 0;
  });

  const sign = (body: string) => `sha256=${createHmac("sha256", "hmac-key").update(body).digest("hex")}`;
  const post = (body: string, signature: string) =>
    fetch(`${baseUrl}/webhook`, { method: "POST", body, headers: { "x-signature": signature } });

  it("relays a correctly signed payload to the topic", async () => {
    const body = '{"text":"backup failed"}';
    const res = await post(body, sign(body));
    assert.equal(res.status, 200);
    assert.deepEqual(sent, [
      { target: { topicArn: "arn:aws:sns:us-east-1:123456789012:alerts" }, message: "backup failed" },
    ]);
  });

  it("rejects a signature over a different body", async () => {
    const res = await post('{"text":"tampered"}', sign('{"text":"backup failed"}'));
    assert.equal(res.status, 401);
    assert.deepEqual(sent, []);
  });

  it("answers 422 instead of sending an empty SMS", async () => {
    const body = '{"other":"field"}';
    const res = await post(body, sign(body));
    assert.equal(res.status, 422);
    assert.deepEqual(sent, []);
  });
});

describe("webhook server when SNS fails", () => {
  it("answers 502 so the sender retries, after attempting every target", async () => {
    const attempted: string[] = [];
    const { server, baseUrl } = await startServer(
      { WEBHOOK_BEARER_TOKEN: "t", SMS_PHONE_NUMBERS: "+14155550123,+14155550124" },
      async (target, _message) => {
        const number = "phoneNumber" in target ? target.phoneNumber : target.topicArn;
        attempted.push(number);
        if (number.endsWith("23")) throw new Error("throttled");
        return "msg";
      },
    );
    try {
      const res = await fetch(`${baseUrl}/webhook`, {
        method: "POST",
        body: "{}",
        headers: { authorization: "Bearer t" },
      });
      assert.equal(res.status, 502);
      assert.deepEqual(await res.json(), { error: "failed to send SMS", sent: 1, failed: 1 });
      assert.deepEqual(attempted, ["+14155550123", "+14155550124"]);
    } finally {
      server.close();
    }
  });
});
