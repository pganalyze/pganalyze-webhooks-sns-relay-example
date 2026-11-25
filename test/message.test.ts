import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parsePayload, renderTemplate, truncateSms } from "../src/message.ts";

describe("parsePayload", () => {
  it("parses JSON", () => {
    assert.deepEqual(parsePayload(Buffer.from('{"a":1}')), { a: 1 });
  });

  it("falls back to the raw text", () => {
    assert.equal(parsePayload(Buffer.from("disk full on db-1")), "disk full on db-1");
  });
});

describe("renderTemplate", () => {
  const payload = {
    event: "deploy",
    status: { code: 500, ok: false },
    tags: ["prod", "eu"],
    note: null,
  };

  it("substitutes nested fields and array indexes", () => {
    assert.equal(
      renderTemplate("{{event}} {{ status.code }} {{status.ok}} {{tags.1}}", payload),
      "deploy 500 false eu",
    );
  });

  it("renders objects and arrays as JSON", () => {
    assert.equal(renderTemplate("{{status}} {{tags}}", payload), '{"code":500,"ok":false} ["prod","eu"]');
  });

  it("renders the whole payload for {{.}}", () => {
    assert.equal(renderTemplate("got {{.}}", { a: 1 }), 'got {"a":1}');
    assert.equal(renderTemplate("got {{.}}", "plain text"), "got plain text");
  });

  it("renders missing and null values as empty", () => {
    assert.equal(renderTemplate("[{{missing}}][{{status.missing.deeper}}][{{note}}]", payload), "[][][]");
  });

  it("does not expose inherited properties", () => {
    assert.equal(renderTemplate("[{{constructor}}][{{tags.map}}][{{event.length}}]", payload), "[][][]");
  });
});

describe("truncateSms", () => {
  it("leaves short messages alone", () => {
    assert.equal(truncateSms("hello", 10), "hello");
  });

  it("cuts to the character limit with an ASCII ellipsis", () => {
    assert.equal(truncateSms("abcdefghijkl", 10), "abcdefg...");
  });

  it("counts code points, not UTF-16 units", () => {
    assert.equal(truncateSms("😀".repeat(10), 10), "😀😀😀😀😀😀😀😀😀😀");
  });

  it("stays within SNS's 1600-byte limit for multibyte text", () => {
    const result = truncateSms("é".repeat(1600), 1600);
    assert.ok(Buffer.byteLength(result) <= 1600);
    assert.equal(result, `${"é".repeat(798)}...`);
  });
});
