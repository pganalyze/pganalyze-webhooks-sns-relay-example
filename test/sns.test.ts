import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { PublishCommand, PublishCommandOutput } from "@aws-sdk/client-sns";
import { createSnsSender, type SnsPublisher } from "../src/sns.ts";

function fakeClient(commands: PublishCommand[]): SnsPublisher {
  return {
    async send(command) {
      commands.push(command);
      return { MessageId: "m-1", $metadata: {} } satisfies PublishCommandOutput;
    },
  };
}

describe("createSnsSender", () => {
  it("publishes directly to a phone number as a transactional SMS", async () => {
    const commands: PublishCommand[] = [];
    const send = createSnsSender(fakeClient(commands), { smsType: "Transactional" });

    assert.equal(await send({ phoneNumber: "+14155550123" }, "hello"), "m-1");
    assert.deepEqual(commands.map((c) => c.input), [
      {
        PhoneNumber: "+14155550123",
        Message: "hello",
        MessageAttributes: {
          "AWS.SNS.SMS.SMSType": { DataType: "String", StringValue: "Transactional" },
        },
      },
    ]);
  });

  it("publishes to a topic with the optional sender attributes", async () => {
    const commands: PublishCommand[] = [];
    const send = createSnsSender(fakeClient(commands), {
      smsType: "Promotional",
      senderId: "Alerts",
      originationNumber: "+18005550100",
    });

    await send({ topicArn: "arn:aws:sns:us-east-1:123456789012:alerts" }, "hello");
    assert.deepEqual(commands.map((c) => c.input), [
      {
        TopicArn: "arn:aws:sns:us-east-1:123456789012:alerts",
        Message: "hello",
        MessageAttributes: {
          "AWS.SNS.SMS.SMSType": { DataType: "String", StringValue: "Promotional" },
          "AWS.SNS.SMS.SenderID": { DataType: "String", StringValue: "Alerts" },
          "AWS.MM.SMS.OriginationNumber": { DataType: "String", StringValue: "+18005550100" },
        },
      },
    ]);
  });
});
