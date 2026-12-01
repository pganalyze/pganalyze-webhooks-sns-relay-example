import { createHmac } from "node:crypto";

/**
 * Headers that sign `body` with `secret` the way pganalyze does. Built without
 * standardwebhooks so the tests don't check the library against itself.
 */
export function signedHeaders(body: string, secret: Buffer, timestamp = Math.floor(Date.now() / 1000)) {
  const id = "0193a6c4-5e1f-7c2a-9b3d-4f8e2a1c6d70";
  const signature = createHmac("sha256", secret).update(`${id}.${timestamp}.${body}`).digest("base64");
  return { "webhook-id": id, "webhook-timestamp": String(timestamp), "webhook-signature": `v1,${signature}` };
}

/** A pganalyze webhook event shaped like the example in https://pganalyze.com/docs/checks/webhooks */
export function pganalyzeEvent(type: string, issue: Record<string, unknown> = {}) {
  return {
    type,
    id: "0193a6c4-5e1f-7c2a-9b3d-4f8e2a1c6d70",
    timestamp: "2026-11-24T15:47:00Z",
    version: 1,
    organization: { id: "org-1", slug: "acme" },
    data: {
      endpoint: { id: "ep-1", name: "SMS relay" },
      issue: {
        id: "12345",
        severity: "critical",
        state: "triggered",
        checkKind: "queries/slowness",
        description: "Slow queries on prod-db",
        queryText: null,
        details: {},
        createdAt: "2026-11-24T15:40:00Z",
        updatedAt: "2026-11-24T15:46:00Z",
        url: "https://app.pganalyze.com/databases/678/checks/queries/slowness/12345",
        references: [],
        ...issue,
      },
      server: { id: "srv-1", name: "prod-db", url: "https://app.pganalyze.com/servers/srv-1", tags: {} },
      database: { id: "678", name: "app" },
      alertRules: [{ id: "rule-1", name: "Critical issues" }],
      alertDestinations: [{ id: "dest-1", name: "SMS relay" }],
    },
  };
}
