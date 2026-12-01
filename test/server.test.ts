import assert from "node:assert/strict";
import { request } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import { loadConfig, type SmsTarget } from "../src/config.ts";
import { createWebhookServer, type Logger, type SendSms } from "../src/server.ts";
import { pganalyzeEvent } from "./fixtures.ts";

const silent: Logger = { info: () => {}, error: () => {} };
const auth = { authorization: "Bearer s3cret" };
const triggered = JSON.stringify(pganalyzeEvent("issue.triggered"));
const expectedSms = "Slow queries on prod-db\nhttps://app.pganalyze.com/databases/678/checks/queries/slowness/12345";

interface Sent {
  target: SmsTarget;
  message: string;
}

async function startServer(env: NodeJS.ProcessEnv, sendSms: SendSms) {
  const server = createWebhookServer(
    loadConfig({ PORT: "0", WEBHOOK_BEARER_TOKEN: "s3cret", ...env }),
    sendSms,
    silent,
  );
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return { server, baseUrl: `http://127.0.0.1:${port}` };
}

describe("webhook server", () => {
  const sent: Sent[] = [];
  let baseUrl: string;
  let close: () => void;

  before(async () => {
    const started = await startServer(
      {
        SMS_PHONE_NUMBERS: "+14155550123",
        SNS_TOPIC_ARN: "arn:aws:sns:us-east-1:123456789012:alerts",
        MAX_BODY_BYTES: "4096",
      },
      async (target, message) => {
        sent.push({ target, message });
        return `msg-${sent.length}`;
      },
    );
    baseUrl = started.baseUrl;
    close = () => started.server.close();
  });
  after(() => close());
  beforeEach(() => {
    sent.length = 0;
  });

  const post = (body: string, headers: Record<string, string> = auth) =>
    fetch(`${baseUrl}/webhook`, { method: "POST", body, headers });

  it("texts the issue description and link to every target", async () => {
    const res = await post(triggered);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { sent: 2 });
    assert.deepEqual(sent, [
      { target: { phoneNumber: "+14155550123" }, message: expectedSms },
      { target: { topicArn: "arn:aws:sns:us-east-1:123456789012:alerts" }, message: expectedSms },
    ]);
  });

  it("acknowledges non-alerting events without texting", async () => {
    const res = await post(JSON.stringify(pganalyzeEvent("issue.resolved")));
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { sent: 0, ignored: "issue.resolved" });
    assert.deepEqual(sent, []);
  });

  it("passes pganalyze's test ping only with the right token", async () => {
    const ping = JSON.stringify({ type: "ping" });
    assert.equal((await post(ping)).status, 200);
    assert.equal((await post(ping, { authorization: "Bearer nope" })).status, 401);
    assert.deepEqual(sent, []);
  });

  it("rejects a missing or wrong token without texting", async () => {
    assert.equal((await post(triggered, {})).status, 401);
    assert.equal((await post(triggered, { authorization: "Bearer nope" })).status, 401);
    assert.deepEqual(sent, []);
  });

  it("answers 400 for payloads it can't text, so pganalyze doesn't retry", async () => {
    const res = await post(JSON.stringify({ type: "issue.triggered", data: {} }));
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: "missing data.issue.description" });
    assert.equal((await post("not json")).status, 400);
    assert.deepEqual(sent, []);
  });

  it("rejects bodies over MAX_BODY_BYTES", async () => {
    // fetch() aborts the upload when the server answers early and closes, so use a raw request.
    const status = await new Promise<number | undefined>((resolve, reject) => {
      const req = request(`${baseUrl}/webhook`, { method: "POST", headers: auth });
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

  it("ignores query strings when matching the path", async () => {
    const res = await fetch(`${baseUrl}/webhook?source=test`, { method: "POST", body: triggered, headers: auth });
    assert.equal(res.status, 200);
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

describe("webhook server when SNS fails", () => {
  it("answers 502 so pganalyze retries, after attempting every target", async () => {
    const attempted: string[] = [];
    const { server, baseUrl } = await startServer(
      { SMS_PHONE_NUMBERS: "+14155550123,+14155550124" },
      async (target, _message) => {
        const number = "phoneNumber" in target ? target.phoneNumber : target.topicArn;
        attempted.push(number);
        if (number.endsWith("23")) throw new Error("throttled");
        return "msg";
      },
    );
    try {
      const res = await fetch(`${baseUrl}/webhook`, { method: "POST", body: triggered, headers: auth });
      assert.equal(res.status, 502);
      assert.deepEqual(await res.json(), { error: "failed to send SMS", sent: 1, failed: 1 });
      assert.deepEqual(attempted, ["+14155550123", "+14155550124"]);
    } finally {
      server.close();
    }
  });
});
