import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { formatSms, interpretEvent } from "../src/pganalyze.ts";
import { pganalyzeEvent } from "./fixtures.ts";

const body = (value: unknown) => Buffer.from(JSON.stringify(value));
const issueUrl = "https://app.pganalyze.com/databases/678/checks/queries/slowness/12345";

describe("interpretEvent", () => {
  for (const type of ["issue.triggered", "issue.escalated", "issue.reopened"]) {
    it(`texts the description and link for ${type}`, () => {
      assert.deepEqual(interpretEvent(body(pganalyzeEvent(type))), {
        kind: "alert",
        message: `Slow queries on prod-db\n${issueUrl}`,
      });
    });
  }

  for (const type of ["issue.downgraded", "issue.acknowledged", "issue.resolved", "ping", "issue.something_new"]) {
    it(`ignores ${type}`, () => {
      assert.deepEqual(interpretEvent(body(pganalyzeEvent(type))), { kind: "ignored", eventType: type });
    });
  }

  it("ignores a ping regardless of its payload", () => {
    assert.deepEqual(interpretEvent(body({ type: "ping" })), { kind: "ignored", eventType: "ping" });
  });

  it("sends the description alone when there is no link", () => {
    assert.deepEqual(interpretEvent(body(pganalyzeEvent("issue.triggered", { url: null }))), {
      kind: "alert",
      message: "Slow queries on prod-db",
    });
  });

  it("rejects payloads it can't text", () => {
    const rejections = [
      { payload: Buffer.from("not json"), reason: /^SyntaxError/ },
      { payload: body({ type: "issue.triggered" }), reason: /^TypeError/ },
      { payload: body({ type: "issue.triggered", data: { issue: {} } }), reason: /^TypeError/ },
    ];
    for (const { payload, reason } of rejections) {
      const outcome = interpretEvent(payload);
      assert.equal(outcome.kind, "invalid");
      assert.match((outcome as { reason: string }).reason, reason);
    }
  });
});

describe("formatSms", () => {
  it("shortens only the description to stay within SNS's 1600-byte limit", () => {
    const message = formatSms("é".repeat(1000), issueUrl);
    assert.ok(Buffer.byteLength(message) <= 1600);
    assert.ok(message.endsWith(`...\n${issueUrl}`));
  });

  it("leaves messages within the limit alone", () => {
    assert.equal(formatSms("Disk almost full", issueUrl), `Disk almost full\n${issueUrl}`);
  });
});
