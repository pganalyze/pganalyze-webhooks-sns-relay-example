import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { verifySignature, type SignatureHeaders } from "../src/auth.ts";

// The example from the Standard Webhooks spec, so the test doesn't just mirror
// the implementation's own HMAC construction.
const secret = Buffer.from("MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw", "base64");
const body = Buffer.from('{"test": 2432232314}');
const timestamp = 1614265330;
const headers: SignatureHeaders = {
  id: "msg_p5jXN8AQM9LWM0D4loKWxJek",
  timestamp: String(timestamp),
  signature: "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
};

const verify = (overrides: Partial<SignatureHeaders>, requestBody = body, now = timestamp) =>
  verifySignature(secret, { ...headers, ...overrides }, requestBody, now);

describe("verifySignature", () => {
  it("accepts a valid signature", () => {
    assert.ok(verify({}));
  });

  it("accepts a valid signature among others, as sent during secret rotation", () => {
    assert.ok(verify({ signature: `v1,Zm9vYmFy ${headers.signature}` }));
  });

  it("allows five minutes of clock skew either way", () => {
    assert.ok(verify({}, body, timestamp + 300));
    assert.ok(verify({}, body, timestamp - 300));
    assert.ok(!verify({}, body, timestamp + 301));
    assert.ok(!verify({}, body, timestamp - 301));
  });

  it("rejects missing headers", () => {
    assert.ok(!verify({ id: undefined }));
    assert.ok(!verify({ timestamp: undefined }));
    assert.ok(!verify({ signature: undefined }));
  });

  it("rejects a signature that doesn't cover this request", () => {
    assert.ok(!verify({}, Buffer.from('{"test": 2432232315}')));
    assert.ok(!verify({ id: "msg_other" }));
    assert.ok(!verifySignature(Buffer.from("other secret"), headers, body, timestamp));
  });

  it("rejects malformed signatures and timestamps", () => {
    assert.ok(!verify({ signature: "g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=" }));
    assert.ok(!verify({ signature: "v1a,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=" }));
    assert.ok(!verify({ signature: "v1," }));
    assert.ok(!verify({ timestamp: `${timestamp}.0` }));
  });
});
