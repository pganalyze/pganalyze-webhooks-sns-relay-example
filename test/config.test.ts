import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ConfigError, loadConfig } from "../src/config.ts";

const minimal = { WEBHOOK_SIGNING_SECRET: "whsec_Y2hhbmdlLW1l", SMS_PHONE_NUMBERS: "+14155550123" };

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
    assert.deepEqual(loadConfig(minimal), {
      host: "0.0.0.0",
      port: 8080,
      webhookPath: "/webhook",
      maxBodyBytes: 262144,
      signingSecret: Buffer.from("change-me"),
      targets: [{ phoneNumber: "+14155550123" }],
      smsType: "Transactional",
      senderId: undefined,
      originationNumber: undefined,
    });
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
      WEBHOOK_SIGNING_SECRET: "whsec_Y2hhbmdlLW1l",
      SNS_TOPIC_ARN: "arn:aws:sns:us-east-1:123456789012:alerts",
    });
    assert.deepEqual(config.targets, [{ topicArn: "arn:aws:sns:us-east-1:123456789012:alerts" }]);
  });

  it("treats blank values as unset", () => {
    assert.equal(loadConfig({ ...minimal, PORT: "  " }).port, 8080);
    assert.deepEqual(problemsFor({ ...minimal, WEBHOOK_SIGNING_SECRET: " " }), ["WEBHOOK_SIGNING_SECRET is required"]);
  });

  it("decodes the signing secret with or without its whsec_ prefix", () => {
    const unprefixed = loadConfig({ ...minimal, WEBHOOK_SIGNING_SECRET: "Y2hhbmdlLW1l" });
    assert.deepEqual(unprefixed.signingSecret, Buffer.from("change-me"));
    assert.deepEqual(problemsFor({ ...minimal, WEBHOOK_SIGNING_SECRET: "whsec_not base64!" }), [
      'WEBHOOK_SIGNING_SECRET must be base64, optionally prefixed with "whsec_"',
    ]);
  });

  it("requires a signing secret and a target", () => {
    assert.deepEqual(problemsFor({}), [
      "WEBHOOK_SIGNING_SECRET is required",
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
      MAX_BODY_BYTES: "0",
    });
    assert.deepEqual(problems, [
      'SMS_PHONE_NUMBERS entry "4155550123" is not an E.164 number like +14155550123',
      'SNS_TOPIC_ARN "alerts" is not an SNS topic ARN',
      'WEBHOOK_PATH must start with "/", got "webhook"',
      'SMS_TYPE must be one of Transactional, Promotional, got "transactional"',
      'PORT must be an integer from 0 to 65535, got "80a"',
      'MAX_BODY_BYTES must be an integer from 1 to 10485760, got "0"',
    ]);
  });
});
