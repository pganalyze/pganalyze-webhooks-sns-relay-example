import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { describe, it } from "node:test";
import { verifyBearerToken, verifyHmacSignature } from "../src/auth.ts";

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

describe("verifyHmacSignature", () => {
  const body = Buffer.from('{"event":"test"}');
  const signature = createHmac("sha256", "key").update(body).digest("hex");

  it("accepts a valid signature with or without the sha256= prefix", () => {
    assert.ok(verifyHmacSignature(`sha256=${signature}`, body, "key"));
    assert.ok(verifyHmacSignature(signature, body, "key"));
    assert.ok(verifyHmacSignature(signature.toUpperCase(), body, "key"));
  });

  it("rejects a signature made with another key or over another body", () => {
    assert.ok(!verifyHmacSignature(signature, body, "other-key"));
    assert.ok(!verifyHmacSignature(signature, Buffer.from('{"event":"tampered"}'), "key"));
  });

  it("rejects missing and malformed signatures", () => {
    assert.ok(!verifyHmacSignature(undefined, body, "key"));
    assert.ok(!verifyHmacSignature("", body, "key"));
    assert.ok(!verifyHmacSignature(signature.slice(0, -2), body, "key"));
    assert.ok(!verifyHmacSignature(`${signature.slice(0, -1)}z`, body, "key"));
  });
});
