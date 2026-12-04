import { randomBytes } from "node:crypto";
import { describe, it, vi } from "vitest";
import { DynamoDbProposalStore, DynamoDbRecipeStore, DynamoDbUsageLimiter, documentClient } from "../../src/store";
import { describeProposalStoreContract } from "./proposal-store.contract";
import { describeRecipeStoreContract } from "./recipe-store.contract";
import { describeSeedContract } from "./seed.contract";
import { describeUsageLimiterContract } from "./usage-limiter.contract";

/**
 * The same contract tests as the in-memory stores, against a real DynamoDB table. Skipped unless a table is given:
 *
 *   DYNAMODB_TEST_TABLE=sauce-control-test AWS_REGION=eu-west-1 AWS_PROFILE=<your-profile> pnpm test:dynamodb
 *   DYNAMODB_ENDPOINT=http://localhost:8000 DYNAMODB_TEST_TABLE=t pnpm test:dynamodb     (DynamoDB Local)
 *
 * Every store gets its own random key prefix, so tests share the table without seeing each other's data. Create the
 * table without TTL (scripts/dynamodb-table.ts --no-ttl): the contract uses fixed dates in the past, and a test table
 * should not have items deleted under it while it runs.
 */
const table = process.env["DYNAMODB_TEST_TABLE"];
const endpoint = process.env["DYNAMODB_ENDPOINT"];

if (table) {
  vi.setConfig({ testTimeout: 300_000 });
  const client = documentClient({ ...(endpoint ? { endpoint } : {}), ...(process.env["AWS_REGION"] ? { region: process.env["AWS_REGION"] } : {}) });
  const prefix = () => `t${randomBytes(6).toString("hex")}#`;
  const base = () => ({ tableName: table, client, keyPrefix: prefix() });

  describeRecipeStoreContract("DynamoDbRecipeStore", (clock) => new DynamoDbRecipeStore({ ...base(), ...(clock ? { now: clock.now, sandboxTtlMs: clock.sandboxTtlMs } : {}) }));
  describeProposalStoreContract("DynamoDbProposalStore", () => new DynamoDbProposalStore(base()));
  describeUsageLimiterContract("DynamoDbUsageLimiter", (limits) => new DynamoDbUsageLimiter({ ...base(), ...limits }));
  describeSeedContract("DynamoDbRecipeStore", () => new DynamoDbRecipeStore(base()));
} else {
  describe("DynamoDB stores", () => {
    it.skip("need DYNAMODB_TEST_TABLE: see the comment at the top of this file", () => undefined);
  });
}
