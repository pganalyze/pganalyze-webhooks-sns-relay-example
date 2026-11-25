# webhook-sms-relay

A small HTTP server that receives webhooks and sends each one as an SMS alert
through Amazon SNS, either directly to phone numbers, to an SNS topic with SMS
subscribers, or both.

Requires Node.js 22.18 or newer, which runs the TypeScript sources directly.

```sh
npm install
AWS_REGION=us-east-1 \
WEBHOOK_BEARER_TOKEN=change-me \
SMS_PHONE_NUMBERS=+14155550123 \
SMS_TEMPLATE='[{{severity}}] {{summary}}' \
npm start
```

## Configuration

All configuration comes from environment variables. The server checks them at
startup and lists every problem before exiting.

| Variable | Default | Description |
| --- | --- | --- |
| `WEBHOOK_BEARER_TOKEN` | | Require `Authorization: Bearer <token>` on every request. |
| `WEBHOOK_HMAC_SECRET` | | Require a hex HMAC-SHA256 signature of the raw body, with or without a `sha256=` prefix. |
| `WEBHOOK_SIGNATURE_HEADER` | `X-Hub-Signature-256` | Header that carries the HMAC signature. |
| `SMS_PHONE_NUMBERS` | | Comma-separated E.164 numbers to text directly, e.g. `+14155550123,+442071838750`. |
| `SNS_TOPIC_ARN` | | SNS topic to publish to; its SMS subscribers receive the alert. |
| `SMS_TEMPLATE` | `Webhook event: {{.}}` | Message template; see below. |
| `SMS_MAX_LENGTH` | `160` | Truncate longer messages (10–1600 characters). 160 GSM-7 characters fit one SMS segment. |
| `SMS_TYPE` | `Transactional` | `Transactional` (delivery-optimized) or `Promotional` (cost-optimized). |
| `SMS_SENDER_ID` | | Alphanumeric sender ID, in countries that support it. |
| `SMS_ORIGINATION_NUMBER` | | Origination number or toll-free number to send from. |
| `WEBHOOK_PATH` | `/webhook` | Path that accepts webhook `POST`s. |
| `HOST` | `0.0.0.0` | Interface to listen on. |
| `PORT` | `8080` | Port to listen on. |
| `MAX_BODY_BYTES` | `262144` | Larger requests are rejected with 413. |

At least one of `WEBHOOK_BEARER_TOKEN` and `WEBHOOK_HMAC_SECRET` is required, so
that nobody else can send SMS through your account. If both are set, a request
must pass both checks. At least one of `SMS_PHONE_NUMBERS` and `SNS_TOPIC_ARN` is
required.

AWS credentials and region come from the SDK's standard sources: `AWS_REGION`,
`AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`, `AWS_PROFILE`, or an instance, task or
pod role.

### Message templates

`{{path}}` placeholders are filled from the JSON payload. Use dots for nested
fields and array indexes (`{{alert.labels.instance}}`, `{{items.0.name}}`), and
`{{.}}` for the whole payload. Missing fields render as empty text, and objects
render as compact JSON. Bodies that aren't JSON are available only through
`{{.}}`, as raw text.

If a payload renders to an empty message, the server answers 422 and sends
nothing.

## Responses

| Status | Meaning |
| --- | --- |
| 200 | SNS accepted the SMS for every target. Body: `{"sent": n}`. |
| 401 | Missing or invalid bearer token or signature. |
| 404 / 405 | Wrong path, or not a `POST`. |
| 413 | Body larger than `MAX_BODY_BYTES`. |
| 422 | The template rendered an empty message. |
| 502 | SNS rejected at least one publish. Senders that retry on 5xx resend to every target, including those that already received the SMS. |

`GET /healthz` answers 200 without authentication, for load balancer and
container health checks.

## Testing a request

```sh
body='{"severity":"critical","summary":"replication lag on db-1"}'

# Bearer token
curl -X POST localhost:8080/webhook -H 'Authorization: Bearer change-me' --data-binary "$body"

# HMAC signature
sig=$(printf '%s' "$body" | openssl dgst -sha256 -hmac "$WEBHOOK_HMAC_SECRET" | sed 's/.* //')
curl -X POST localhost:8080/webhook -H "X-Hub-Signature-256: sha256=$sig" --data-binary "$body"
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
