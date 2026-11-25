import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConfigError, loadConfig } from "../src/config.ts";

const minimal = { WEBHOOK_BEARER_TOKEN: "token", SMS_PHONE_NUMBERS: "+14155550123" };

function problemsFor(env: NodeJS.ProcessEnv): string[] {
  try {
    loadConfig(env);
  } catch (error) {
    assert.ok(error instanceof ConfigError);
    return error.problems;
  }
  assert.fail("expected loadConfig to throw");
}

describe("loadConfig", () => {
  it("applies defaults", () => {
    const config = loadConfig(minimal);
    assert.equal(config.host, "0.0.0.0");
    assert.equal(config.port, 8080);
    assert.equal(config.webhookPath, "/webhook");
    assert.equal(config.signatureHeader, "x-hub-signature-256");
    assert.equal(config.template, "Webhook event: {{.}}");
    assert.equal(config.maxLength, 160);
    assert.equal(config.smsType, "Transactional");
    assert.deepEqual(config.targets, [{ phoneNumber: "+14155550123" }]);
  });

  it("collects phone numbers and a topic as targets", () => {
    const config = loadConfig({
      ...minimal,
      SMS_PHONE_NUMBERS: " +14155550123, +442071838750 ,",
      SNS_TOPIC_ARN: "arn:aws:sns:us-east-1:123456789012:alerts",
    });
    assert.deepEqual(config.targets, [
      { phoneNumber: "+14155550123" },
      { phoneNumber: "+442071838750" },
      { topicArn: "arn:aws:sns:us-east-1:123456789012:alerts" },
    ]);
  });

  it("accepts a topic without phone numbers", () => {
    const config = loadConfig({
      WEBHOOK_HMAC_SECRET: "secret",
      SNS_TOPIC_ARN: "arn:aws:sns:us-east-1:123456789012:alerts",
    });
    assert.deepEqual(config.targets, [{ topicArn: "arn:aws:sns:us-east-1:123456789012:alerts" }]);
  });

  it("lowercases the signature header name to match Node's header keys", () => {
    assert.equal(loadConfig({ ...minimal, WEBHOOK_SIGNATURE_HEADER: "X-Signature" }).signatureHeader, "x-signature");
  });

  it("treats blank values as unset", () => {
    assert.equal(loadConfig({ ...minimal, PORT: "  ", SMS_TEMPLATE: "" }).port, 8080);
  });

  it("requires authentication and a target", () => {
    assert.deepEqual(problemsFor({}), [
      "set WEBHOOK_BEARER_TOKEN and/or WEBHOOK_HMAC_SECRET",
      "set SMS_PHONE_NUMBERS and/or SNS_TOPIC_ARN",
    ]);
  });

  it("reports every invalid value", () => {
    const problems = problemsFor({
      ...minimal,
      SMS_PHONE_NUMBERS: "+14155550123,4155550123",
      SNS_TOPIC_ARN: "alerts",
      WEBHOOK_PATH: "webhook",
      SMS_TYPE: "transactional",
      PORT: "80a",
      SMS_MAX_LENGTH: "5000",
    });
    assert.deepEqual(problems, [
      'SMS_PHONE_NUMBERS entry "4155550123" is not an E.164 number like +14155550123',
      'SNS_TOPIC_ARN "alerts" is not an SNS topic ARN',
      'WEBHOOK_PATH must start with "/", got "webhook"',
      'SMS_TYPE must be one of Transactional, Promotional, got "transactional"',
      'PORT must be an integer from 0 to 65535, got "80a"',
      'SMS_MAX_LENGTH must be an integer from 10 to 1600, got "5000"',
    ]);
  });
});
