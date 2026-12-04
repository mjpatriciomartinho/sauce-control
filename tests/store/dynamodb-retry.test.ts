import type { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { describe, expect, it } from "vitest";
import { DynamoDbUsageLimiter } from "../../src/store";

/**
 * Real DynamoDB cancels a transaction with "TransactionConflict" when another one touches the same item at the same time.
 * DynamoDB Local handles requests one at a time and never does, so the contract tests cannot reach this. These use a
 * stand-in client that answers like DynamoDB does.
 */

const VISITOR = "visitor-aaaaaaaaaaaaaaaa";
const NOW = "2025-01-01T10:00:00Z";

type Reason = { Code: string };
const cancelled = (...codes: string[]) => Object.assign(new Error("Transaction cancelled"), { name: "TransactionCanceledException", CancellationReasons: codes.map((Code): Reason => ({ Code })) });

function fakeClient(answers: Array<Error | "ok">) {
  const sent: string[] = [];
  const client = {
    send: async (command: { constructor: { name: string } }) => {
      sent.push(command.constructor.name);
      if (command.constructor.name !== "TransactWriteCommand") return {};
      const next = answers.shift();
      if (next === undefined) throw new Error("no more answers scripted");
      if (next instanceof Error) throw next;
      return {};
    },
  } as unknown as DynamoDBDocumentClient;
  return { client, sent };
}
const limiter = (client: DynamoDBDocumentClient) => new DynamoDbUsageLimiter({ tableName: "t", client, perVisitorPerHour: 10, dailyCeiling: 100 });

describe("DynamoDB transactions that collide", () => {
  it("are tried again until they go through", async () => {
    const { client, sent } = fakeClient([cancelled("TransactionConflict", "None"), cancelled("None", "TransactionConflict"), "ok"]);
    expect(await limiter(client).consume(VISITOR, NOW)).toEqual({ allowed: true });
    expect(sent.filter((c) => c === "TransactWriteCommand")).toHaveLength(3);
  });

  it("also when DynamoDB names the conflict itself rather than in the reasons", async () => {
    const conflict = Object.assign(new Error("conflict"), { name: "TransactionConflictException" });
    const { client } = fakeClient([conflict, "ok"]);
    expect(await limiter(client).consume(VISITOR, NOW)).toEqual({ allowed: true });
  });

  it("are not retried when a condition really failed, even if something else also conflicted", async () => {
    const { client, sent } = fakeClient([cancelled("ConditionalCheckFailed", "TransactionConflict")]);
    expect(await limiter(client).consume(VISITOR, NOW)).toEqual({ allowed: false, reason: "daily_ceiling" });
    expect(sent.filter((c) => c === "TransactWriteCommand")).toHaveLength(1);
  });

  it("give the right answer once the retry finds the limit reached", async () => {
    const { client } = fakeClient([cancelled("None", "TransactionConflict"), cancelled("None", "ConditionalCheckFailed")]);
    expect(await limiter(client).consume(VISITOR, NOW)).toMatchObject({ allowed: false, reason: "visitor_limit" });
  });

  it("pass other errors straight up, without retrying", async () => {
    const throttled = Object.assign(new Error("slow down"), { name: "ProvisionedThroughputExceededException" });
    const { client, sent } = fakeClient([throttled]);
    await expect(limiter(client).consume(VISITOR, NOW)).rejects.toThrow("slow down");
    expect(sent.filter((c) => c === "TransactWriteCommand")).toHaveLength(1);
  });
});
