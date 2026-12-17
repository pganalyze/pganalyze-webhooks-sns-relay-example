# webhook-sms-relay

Receives [pganalyze webhook](https://pganalyze.com/docs/checks/webhooks) events
and texts the issue's description and a link to it through Amazon SNS, either
directly to phone numbers, to an SNS topic with SMS subscribers, or both:

```
Slow queries on prod-db
https://app.pganalyze.com/databases/678/checks/queries/slowness/12345
```

Requires Node.js 22.18 or newer, which runs the TypeScript sources directly.

```sh
npm install
AWS_REGION=us-east-1 \
WEBHOOK_SIGNING_SECRET=whsec_Y2hhbmdlLW1l \
SMS_PHONE_NUMBERS=+14155550123 \
npm start
```

## Which events send an SMS

| Event | SMS |
| --- | --- |
| `issue.triggered`, `issue.escalated`, `issue.reopened` | Yes |
| `issue.downgraded`, `issue.acknowledged`, `issue.resolved` | No |
| `ping` (sent by "Test and Add") | No |

The message has no event type in it, so it only goes out for events that need
attention. Other events still need a valid signature and get a 200 response.
Which issues and severities reach the webhook is set by your pganalyze alert
rules.

## Configuration

All configuration comes from environment variables. The server checks them at
startup and lists every problem before exiting.

| Variable | Default | Description |
| --- | --- | --- |
| `WEBHOOK_SIGNING_SECRET` | required | pganalyze's webhook signing secret, e.g. `whsec_...`. Requests not signed with it are rejected. |
| `SMS_PHONE_NUMBERS` | | Comma-separated E.164 numbers to text directly, e.g. `+14155550123,+442071838750`. |
| `SNS_TOPIC_ARN` | | SNS topic to publish to; its SMS subscribers receive the alert. |
| `SMS_TYPE` | `Transactional` | `Transactional` (delivery-optimized) or `Promotional` (cost-optimized). |
| `SMS_SENDER_ID` | | Alphanumeric sender ID, in countries that support it. |
| `SMS_ORIGINATION_NUMBER` | | Origination number or toll-free number to send from. |
| `WEBHOOK_PATH` | `/webhook` | Path that accepts webhook `POST`s. |
| `HOST` | `0.0.0.0` | Interface to listen on. |
| `PORT` | `8080` | Port to listen on. |
| `MAX_BODY_BYTES` | `262144` | Larger requests are rejected with 413. |

At least one of `SMS_PHONE_NUMBERS` and `SNS_TOPIC_ARN` is required.

AWS credentials and region come from the SDK's standard sources: `AWS_REGION`,
`AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`, `AWS_PROFILE`, or an instance, task or
pod role.

## pganalyze setup

pganalyze only delivers to HTTPS URLs that resolve to a public address. This
server speaks plain HTTP, so run it behind a load balancer or reverse proxy that
terminates TLS.

pganalyze signs every request following [Standard
Webhooks](https://www.standardwebhooks.com/). Copy the **Signing secret** from
pganalyze's Webhooks panel into `WEBHOOK_SIGNING_SECRET` and start the server.
It rejects requests whose signature doesn't match, or whose `webhook-timestamp`
is more than 5 minutes from its own clock, so keep the clock synchronized.

Then add a webhook with the public HTTPS URL that routes to `WEBHOOK_PATH`, e.g.
`https://alerts.example.com/webhook`. "Test and Add" sends a `ping`, which
passes once the signature verifies. Then add the webhook as a destination on
the alert rules that should page by SMS.

The signing secret is shared by every webhook in the pganalyze organization.
When it's rotated, pganalyze signs with both the old and new secret for 7 days,
so update `WEBHOOK_SIGNING_SECRET` within that window.

## Responses

| Status | Meaning |
| --- | --- |
| 200 | SNS accepted the SMS for every target (`{"sent": n}`), or the event doesn't send one (`{"sent": 0, "ignored": "<type>"}`). |
| 400 | The body isn't JSON, or an alerting event has no `data.issue.description`. The error is the parser's or runtime's message. pganalyze doesn't retry these. |
| 401 | Missing or invalid signature, or a `webhook-timestamp` more than 5 minutes off. |
| 404 / 405 | Wrong path, or not a `POST`. |
| 413 | Body larger than `MAX_BODY_BYTES`. |
| 502 | SNS rejected at least one publish. pganalyze retries, up to 7 attempts over about 4 hours, and each retry texts every target again, including those that already received the SMS. |

`GET /healthz` answers 200 without authentication, for load balancer and
container health checks.

Log lines include pganalyze's `webhook-id` header, which matches the event in
pganalyze's delivery log.

## Testing a request

Sign the request with the server's `WEBHOOK_SIGNING_SECRET`:

```sh
SECRET=whsec_Y2hhbmdlLW1l
BODY='{"type":"issue.triggered","data":{"issue":{"description":"Slow queries on prod-db","url":"https://app.pganalyze.com/databases/678/checks/queries/slowness/12345"}}}'
ID=msg_test TS=$(date +%s)
KEY=$(printf %s "${SECRET#whsec_}" | base64 -d | od -An -v -tx1 | tr -d ' \n')
SIG=$(printf %s "$ID.$TS.$BODY" | openssl dgst -sha256 -mac HMAC -macopt "hexkey:$KEY" -binary | base64)
curl -X POST localhost:8080/webhook \
  -H "webhook-id: $ID" -H "webhook-timestamp: $TS" -H "webhook-signature: v1,$SIG" \
  --data-binary "$BODY"
```

## AWS setup

The server needs `sns:Publish`. Publishing directly to phone numbers requires
`"Resource": "*"`. If you only use a topic, scope it to the topic ARN:

```json
{
  "Version": "2012-10-17",
  "Statement": [{ "Effect": "Allow", "Action": "sns:Publish", "Resource": "*" }]
}
```

New AWS accounts start in the SNS SMS sandbox, which only delivers to verified
destination numbers. Some countries, including the US, also require a registered
origination identity, such as a toll-free number or 10DLC campaign, before SMS
is delivered. See [Amazon SNS SMS
messaging](https://docs.aws.amazon.com/sns/latest/dg/sns-mobile-phone-number-as-subscriber.html).

## Development

```sh
npm test           # node:test suites in test/
npm run typecheck  # tsc, no emit
```
