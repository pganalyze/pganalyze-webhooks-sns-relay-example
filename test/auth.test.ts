import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { verifyBearerToken } from "../src/auth.ts";

describe("verifyBearerToken", () => {
  it("accepts the configured token", () => {
    assert.ok(verifyBearerToken("Bearer s3cret", "s3cret"));
    assert.ok(verifyBearerToken("bearer s3cret", "s3cret"));
  });

  it("rejects anything else", () => {
    assert.ok(!verifyBearerToken(undefined, "s3cret"));
    assert.ok(!verifyBearerToken("s3cret", "s3cret"));
    assert.ok(!verifyBearerToken("Bearer s3cre", "s3cret"));
    assert.ok(!verifyBearerToken("Bearer s3cret extra", "s3cret"));
    assert.ok(!verifyBearerToken("Basic s3cret", "s3cret"));
  });
});
