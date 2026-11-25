import { type MessageAttributeValue, PublishCommand, type PublishCommandOutput } from "@aws-sdk/client-sns";
import type { Config } from "./config.ts";
import type { SendSms } from "./server.ts";

export interface SnsPublisher {
  send(command: PublishCommand): Promise<PublishCommandOutput>;
}

export function createSnsSender(
  client: SnsPublisher,
  config: Pick<Config, "smsType" | "senderId" | "originationNumber">,
): SendSms {
  const attributes: Record<string, MessageAttributeValue> = {
    "AWS.SNS.SMS.SMSType": stringAttribute(config.smsType),
    ...(config.senderId && { "AWS.SNS.SMS.SenderID": stringAttribute(config.senderId) }),
    ...(config.originationNumber && {
      "AWS.MM.SMS.OriginationNumber": stringAttribute(config.originationNumber),
    }),
  };

  return async (target, message) => {
    const destination =
      "phoneNumber" in target ? { PhoneNumber: target.phoneNumber } : { TopicArn: target.topicArn };
    const output = await client.send(
      new PublishCommand({ ...destination, Message: message, MessageAttributes: attributes }),
    );
    return output.MessageId ?? "";
  };
}

function stringAttribute(value: string): MessageAttributeValue {
  return { DataType: "String", StringValue: value };
}
