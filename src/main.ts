import { SNSClient } from "@aws-sdk/client-sns";
import { ConfigError, loadConfig, type Config } from "./config.ts";
import { createWebhookServer } from "./server.ts";
import { createSnsSender } from "./sns.ts";

function loadConfigOrExit(): Config {
  try {
    return loadConfig(process.env);
  } catch (error) {
    if (!(error instanceof ConfigError)) throw error;
    console.error(error.message);
    process.exit(1);
  }
}

const config = loadConfigOrExit();

// Region and credentials come from the SDK's standard sources (AWS_REGION,
// AWS_PROFILE, instance or task roles, ...). The timeouts keep a stalled SNS
// call from outlasting the webhook sender's own timeout.
const client = new SNSClient({ requestHandler: { connectionTimeout: 3_000, requestTimeout: 10_000 } });

let region: string;
try {
  // Resolved eagerly so a missing region fails at startup, not on the first alert.
  region = await client.config.region();
} catch (error) {
  console.error("Could not determine the AWS region; set AWS_REGION.", error);
  process.exit(1);
}

const server = createWebhookServer(config, createSnsSender(client, config));

server.listen(config.port, config.host, () => {
  console.info(
    `Listening on ${config.host}:${config.port}${config.webhookPath}, ` +
      `relaying to ${config.targets.length} SNS target(s) in ${region}`,
  );
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    console.info(`Received ${signal}, finishing in-flight requests`);
    server.close(() => client.destroy());
  });
}
