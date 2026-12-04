import { DynamoDBClient, type DynamoDBClientConfig } from "@aws-sdk/client-dynamodb";
import {
  BatchWriteCommand,
  DeleteCommand,
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  type TransactWriteCommandInput,
} from "@aws-sdk/lib-dynamodb";
import { err, ok, parseVersion, parseWith, type ModelIssue, type Result, type Version } from "../engine";
import { keys, ttlSeconds, type Key } from "./dynamodb-keys";
import { storedProposalSchema, type ProposalStore, type ProposalStoreError, type StoredProposal } from "./proposal-store";
import type { RecipeStore } from "./recipe-store";
import { SANDBOX_TTL_MS, STORE_LIMITS, assertSandboxId, byTimeThenId, parseRecipeMeta, type RecipeMeta, type SandboxId, type StoreError } from "./types";
import { USAGE_DEFAULTS, type LimitDecision, type UsageLimiter } from "./usage-limiter";

/**
 * The three stores on one DynamoDB table (pk and sk strings, TTL on `ttl`). The only file that imports the AWS SDK for
 * storage (enforced by lint). They keep the same rules as the in-memory stores, checked by the same contract tests.
 *
 * Every rule that must hold under concurrency is one DynamoDB transaction: saving checks the head, claims the version id,
 * counts towards the limit and writes the version, all or nothing. When transactions collide DynamoDB cancels them with
 * "TransactionConflict"; those are retried, so each caller ends with a real answer (saved, or "someone saved first").
 */

export type DynamoDbOptions = {
  readonly tableName: string;
  /** A ready client, or the settings to make one (region, endpoint for DynamoDB Local). */
  readonly client?: DynamoDBDocumentClient;
  readonly clientConfig?: DynamoDBClientConfig;
  /** Put in front of every key. "" in production; tests use their own to share a table. */
  readonly keyPrefix?: string;
  readonly now?: () => number;
  readonly sandboxTtlMs?: number;
};

export function documentClient(config: DynamoDBClientConfig = {}): DynamoDBDocumentClient {
  return DynamoDBDocumentClient.from(new DynamoDBClient(config), { marshallOptions: { removeUndefinedValues: true } });
}

type Reason = { readonly Code?: string; readonly Item?: Record<string, unknown> };
type TransactItems = NonNullable<TransactWriteCommandInput["TransactItems"]>;
type TransactOutcome = { readonly ok: true } | { readonly ok: false; readonly reasons: readonly Reason[] };

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const failed = (r: Reason | undefined) => r?.Code === "ConditionalCheckFailed";
/** An attribute from a cancellation reason's item, which the SDK leaves in DynamoDB's own format. */
const rawString = (item: Record<string, unknown> | undefined, name: string): string | undefined => {
  const value = item?.[name];
  if (typeof value === "string") return value;
  return (value as { S?: string } | undefined)?.S;
};

class Table {
  readonly doc: DynamoDBDocumentClient;
  readonly name: string;
  readonly k: ReturnType<typeof keys>;
  readonly now: () => number;

  constructor(options: DynamoDbOptions) {
    this.doc = options.client ?? documentClient(options.clientConfig);
    this.name = options.tableName;
    this.k = keys(options.keyPrefix ?? "");
    this.now = options.now ?? Date.now;
  }

  async get(key: Key): Promise<Record<string, unknown> | undefined> {
    return (await this.doc.send(new GetCommand({ TableName: this.name, Key: key, ConsistentRead: true }))).Item;
  }

  /** Every item in a partition (optionally whose sk starts with `prefix`), across pages. */
  async query(pk: string, prefix?: string): Promise<Record<string, unknown>[]> {
    const items: Record<string, unknown>[] = [];
    let start: Record<string, unknown> | undefined;
    do {
      const page = await this.doc.send(
        new QueryCommand({
          TableName: this.name,
          KeyConditionExpression: prefix ? "pk = :pk AND begins_with(sk, :p)" : "pk = :pk",
          ExpressionAttributeValues: prefix ? { ":pk": pk, ":p": prefix } : { ":pk": pk },
          ConsistentRead: true,
          ...(start ? { ExclusiveStartKey: start } : {}),
        }),
      );
      items.push(...(page.Items ?? []));
      start = page.LastEvaluatedKey;
    } while (start);
    return items;
  }

  /** One transaction, retried while DynamoDB only reports conflicts with other transactions. */
  async transact(items: TransactItems): Promise<TransactOutcome> {
    for (let attempt = 0; ; attempt++) {
      try {
        await this.doc.send(new TransactWriteCommand({ TransactItems: items }));
        return { ok: true };
      } catch (cause) {
        const error = cause as { name?: string; CancellationReasons?: Reason[] };
        const conflict = error.name === "TransactionConflictException" || (error.CancellationReasons ?? []).some((r) => r.Code === "TransactionConflict");
        const definite = (error.CancellationReasons ?? []).some(failed);
        if (conflict && !definite && attempt < 12) {
          await sleep(Math.min(400, 10 * 2 ** attempt) * (0.5 + Math.random()));
          continue;
        }
        if (error.name === "TransactionCanceledException") return { ok: false, reasons: error.CancellationReasons ?? [] };
        throw cause;
      }
    }
  }

  async deleteAll(itemKeys: readonly Key[]): Promise<void> {
    for (let i = 0; i < itemKeys.length; i += 25) {
      let pending: Record<string, unknown[]> | undefined = { [this.name]: itemKeys.slice(i, i + 25).map((Key) => ({ DeleteRequest: { Key } })) };
      for (let attempt = 0; pending && Object.keys(pending).length > 0; attempt++) {
        if (attempt > 8) throw new Error("DynamoDB kept refusing to delete some items.");
        const out = await this.doc.send(new BatchWriteCommand({ RequestItems: pending as never }));
        pending = out.UnprocessedItems as Record<string, unknown[]> | undefined;
        if (pending && Object.keys(pending).length > 0) await sleep(50 * 2 ** attempt);
      }
    }
  }
}

const invalid = (message: string, issues?: readonly ModelIssue[]): Result<never, StoreError> =>
  err({ code: "invalid", message, ...(issues ? { issues } : {}) });

export class DynamoDbRecipeStore implements RecipeStore {
  private readonly t: Table;
  private readonly ttl: number;

  constructor(options: DynamoDbOptions) {
    this.t = new Table(options);
    this.ttl = options.sandboxTtlMs ?? SANDBOX_TTL_MS;
  }

  /** When this sandbox expires: fixed at its first write, so every item in it goes at the same time. */
  private async expiry(sb: SandboxId): Promise<number> {
    const meta = await this.t.get(this.t.k.sandbox(sb));
    return typeof meta?.["expiresAt"] === "number" ? meta["expiresAt"] : this.t.now() + this.ttl;
  }

  private metaUpdate(sb: SandboxId, expiresAt: number, recipes: 0 | 1) {
    return {
      Update: {
        TableName: this.t.name,
        Key: this.t.k.sandbox(sb),
        UpdateExpression: "SET recipeCount = if_not_exists(recipeCount, :zero) + :r, versionCount = if_not_exists(versionCount, :zero) + :one, expiresAt = if_not_exists(expiresAt, :exp), #ttl = if_not_exists(#ttl, :ttl)",
        ConditionExpression: "attribute_not_exists(recipeCount) OR (recipeCount < :maxR AND versionCount < :maxV)",
        ExpressionAttributeNames: { "#ttl": "ttl" },
        ExpressionAttributeValues: {
          ":zero": 0,
          ":one": 1,
          ":r": recipes,
          ":exp": expiresAt,
          ":ttl": ttlSeconds(expiresAt),
          // A new version only needs room for itself; a new recipe needs room for both.
          ":maxR": recipes === 1 ? STORE_LIMITS.maxRecipes : Number.MAX_SAFE_INTEGER,
          ":maxV": STORE_LIMITS.maxVersions,
        },
      },
    };
  }

  private claimVersion(sb: SandboxId, v: Version, ttl: number) {
    return [
      { Put: { TableName: this.t.name, Item: { ...this.t.k.versionId(sb, v.id), recipeId: v.recipeId, ttl }, ConditionExpression: "attribute_not_exists(pk)" } },
      { Put: { TableName: this.t.name, Item: { ...this.t.k.version(sb, v.recipeId, v.id), data: JSON.stringify(v), ttl }, ConditionExpression: "attribute_not_exists(pk)" } },
    ];
  }

  private parentExists(sb: SandboxId, versionId: string, recipeId?: string) {
    return {
      ConditionCheck: {
        TableName: this.t.name,
        Key: this.t.k.versionId(sb, versionId),
        ConditionExpression: recipeId ? "attribute_exists(pk) AND recipeId = :rid" : "attribute_exists(pk)",
        ...(recipeId ? { ExpressionAttributeValues: { ":rid": recipeId } } : {}),
      },
    };
  }

  async createRecipe(sb: SandboxId, recipe: RecipeMeta, first: Version): Promise<Result<void, StoreError>> {
    assertSandboxId(sb);
    const meta = parseRecipeMeta(recipe);
    if (!meta.ok) return invalid("The recipe is not valid.", meta.error.issues);
    const version = parseVersion(first);
    if (!version.ok) return invalid("The first version is not valid.", version.error.issues);
    const r = meta.value;
    const v = version.value;
    if (v.recipeId !== r.id) return invalid("The first version belongs to a different recipe.");
    if (r.parentRecipeId === null && v.parents.length !== 0) return invalid("An original recipe's first version has no parents.");
    if (r.parentRecipeId !== null && (v.parents.length !== 1 || v.parents[0] !== r.parentVersionId)) {
      return invalid("A variant's first version must have its source version as its only parent.");
    }

    const expiresAt = await this.expiry(sb);
    const ttl = ttlSeconds(expiresAt);
    const items: TransactItems = [
      this.metaUpdate(sb, expiresAt, 1),
      { Put: { TableName: this.t.name, Item: { ...this.t.k.recipe(sb, r.id), data: JSON.stringify(r), headVersionId: v.id, ttl }, ConditionExpression: "attribute_not_exists(pk)" } },
      ...this.claimVersion(sb, v, ttl),
      ...(r.parentRecipeId !== null ? [this.parentExists(sb, r.parentVersionId!, r.parentRecipeId)] : []),
    ];
    const done = await this.t.transact(items);
    if (done.ok) return ok(undefined);
    const [limit, recipeTaken, idTaken, versionTaken, source] = done.reasons;
    if (failed(source)) return invalid("The version this variant was made from does not exist.");
    if (failed(recipeTaken)) return err({ code: "duplicate_recipe", message: `Recipe "${r.id}" already exists.` });
    if (failed(idTaken) || failed(versionTaken)) return err({ code: "duplicate_version", message: `Version "${v.id}" already exists.` });
    if (failed(limit)) return err({ code: "limit_reached", message: "There are too many recipes or versions." });
    throw new Error(`Saving the recipe failed: ${done.reasons.map((x) => x.Code).join(", ")}`);
  }

  async getRecipe(sb: SandboxId, recipeId: string): Promise<RecipeMeta | null> {
    assertSandboxId(sb);
    const item = await this.t.get(this.t.k.recipe(sb, recipeId));
    return item ? (JSON.parse(item["data"] as string) as RecipeMeta) : null;
  }

  async listRecipes(sb: SandboxId): Promise<RecipeMeta[]> {
    assertSandboxId(sb);
    const recipes = (await this.t.query(this.t.k.sandboxPartition(sb), "RECIPE#")).map((i) => JSON.parse(i["data"] as string) as RecipeMeta);
    return recipes.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  }

  async getVersion(sb: SandboxId, recipeId: string, versionId: string): Promise<Version | null> {
    assertSandboxId(sb);
    const item = await this.t.get(this.t.k.version(sb, recipeId, versionId));
    return item ? (JSON.parse(item["data"] as string) as Version) : null;
  }

  async listVersions(sb: SandboxId, recipeId: string): Promise<Version[]> {
    assertSandboxId(sb);
    return (await this.t.query(this.t.k.versionsOf(sb, recipeId))).map((i) => JSON.parse(i["data"] as string) as Version).sort(byTimeThenId);
  }

  async getHead(sb: SandboxId, recipeId: string): Promise<string | null> {
    assertSandboxId(sb);
    const item = await this.t.get(this.t.k.recipe(sb, recipeId));
    return typeof item?.["headVersionId"] === "string" ? item["headVersionId"] : null;
  }

  async saveVersion(sb: SandboxId, version: Version, expectedHeadId: string): Promise<Result<void, StoreError>> {
    assertSandboxId(sb);
    const parsed = parseVersion(version);
    if (!parsed.ok) return invalid("The version is not valid.", parsed.error.issues);
    const v = parsed.value;

    const expiresAt = await this.expiry(sb);
    const ttl = ttlSeconds(expiresAt);
    const extraParents = v.parents.slice(1);
    const items: TransactItems = [
      {
        Update: {
          TableName: this.t.name,
          Key: this.t.k.recipe(sb, v.recipeId),
          UpdateExpression: "SET headVersionId = :new",
          ConditionExpression: "attribute_exists(pk) AND headVersionId = :expected",
          ExpressionAttributeValues: { ":new": v.id, ":expected": expectedHeadId },
          ReturnValuesOnConditionCheckFailure: "ALL_OLD",
        },
      },
      ...extraParents.map((p) => this.parentExists(sb, p)),
      ...this.claimVersion(sb, v, ttl),
      this.metaUpdate(sb, expiresAt, 0),
    ];

    // Checked first, like the in-memory store: a version must descend from the head it was based on.
    const head = await this.getHead(sb, v.recipeId);
    if (head === null) return err({ code: "recipe_not_found", message: `Recipe "${v.recipeId}" does not exist.` });
    if (head !== expectedHeadId) return err({ code: "head_moved", message: "Someone saved a newer version first.", headId: head });
    if (v.parents[0] !== expectedHeadId) return invalid("A new version must be made from the current head.");

    const done = await this.t.transact(items);
    if (done.ok) return ok(undefined);
    const reasons = done.reasons;
    const recipe = reasons[0];
    if (failed(recipe)) {
      const current = rawString(recipe?.Item, "headVersionId");
      if (current === undefined) return err({ code: "recipe_not_found", message: `Recipe "${v.recipeId}" does not exist.` });
      return err({ code: "head_moved", message: "Someone saved a newer version first.", headId: current });
    }
    const parentReasons = reasons.slice(1, 1 + extraParents.length);
    const missing = parentReasons.findIndex(failed);
    if (missing !== -1) return invalid(`Parent version "${extraParents[missing]}" does not exist.`);
    const [idTaken, versionTaken, limit] = reasons.slice(1 + extraParents.length);
    if (failed(idTaken) || failed(versionTaken)) return err({ code: "duplicate_version", message: `Version "${v.id}" already exists.` });
    if (failed(limit)) return err({ code: "limit_reached", message: "There are too many versions." });
    throw new Error(`Saving the version failed: ${reasons.map((x) => x.Code).join(", ")}`);
  }

  async resetSandbox(sb: SandboxId): Promise<void> {
    assertSandboxId(sb);
    const own = await this.t.query(this.t.k.sandboxPartition(sb));
    const versionKeys: Key[] = [];
    for (const item of own) {
      const sk = item["sk"] as string;
      if (sk.startsWith("RECIPE#")) {
        for (const v of await this.t.query(this.t.k.versionsOf(sb, sk.slice("RECIPE#".length)))) versionKeys.push({ pk: v["pk"] as string, sk: v["sk"] as string });
      }
    }
    // Versions first, the sandbox's own items (with META) last: a reset that stops half way leaves nothing pointing at nothing.
    await this.t.deleteAll(versionKeys);
    await this.t.deleteAll(own.map((i) => ({ pk: i["pk"] as string, sk: i["sk"] as string })));
  }

  async isExpired(sb: SandboxId, now: string): Promise<boolean> {
    assertSandboxId(sb);
    const t = Date.parse(now);
    if (Number.isNaN(t)) throw new Error("`now` must be an ISO time.");
    const meta = await this.t.get(this.t.k.sandbox(sb));
    return typeof meta?.["expiresAt"] === "number" && t >= meta["expiresAt"];
  }
}

const instant = (now: string): number => {
  const t = Date.parse(now);
  if (Number.isNaN(t)) throw new Error("`now` must be an ISO time.");
  return t;
};

export class DynamoDbProposalStore implements ProposalStore {
  private readonly t: Table;
  constructor(options: DynamoDbOptions) {
    this.t = new Table(options);
  }

  async put(sb: SandboxId, proposal: StoredProposal, now: string): Promise<Result<void, ProposalStoreError>> {
    assertSandboxId(sb);
    const time = instant(now);
    const parsed = parseWith(storedProposalSchema, proposal);
    if (!parsed.ok) return err({ code: "invalid", message: "The proposal is not valid." });
    const p = parsed.value;
    const expiresAt = Date.parse(p.expiresAt);
    if (expiresAt <= time) return err({ code: "invalid", message: "The proposal has already expired." });

    // Counting the open ones and then writing is not one step: two at once could make it 21. That is fine for a cap
    // whose only job is to stop one visitor from filling the table.
    const open = (await this.t.query(this.t.k.sandboxPartition(sb), "PROPOSAL#")).filter((i) => (i["expiresAt"] as number) > time && i["sk"] !== `PROPOSAL#${p.id}`);
    if (open.length >= STORE_LIMITS.maxProposals) return err({ code: "limit_reached", message: "There are too many open proposals." });
    try {
      await this.t.doc.send(
        new PutCommand({
          TableName: this.t.name,
          Item: { ...this.t.k.proposal(sb, p.id), data: JSON.stringify(p), expiresAt, ttl: ttlSeconds(expiresAt) },
          ConditionExpression: "attribute_not_exists(pk) OR expiresAt <= :now",
          ExpressionAttributeValues: { ":now": time },
        }),
      );
      return ok(undefined);
    } catch (cause) {
      if ((cause as { name?: string }).name === "ConditionalCheckFailedException") return err({ code: "duplicate", message: `Proposal "${p.id}" already exists.` });
      throw cause;
    }
  }

  async get(sb: SandboxId, id: string, now: string): Promise<StoredProposal | null> {
    assertSandboxId(sb);
    const time = instant(now);
    const item = await this.t.get(this.t.k.proposal(sb, id));
    return item && (item["expiresAt"] as number) > time ? (JSON.parse(item["data"] as string) as StoredProposal) : null;
  }

  async delete(sb: SandboxId, id: string, now: string): Promise<boolean> {
    assertSandboxId(sb);
    const time = instant(now);
    try {
      await this.t.doc.send(
        new DeleteCommand({ TableName: this.t.name, Key: this.t.k.proposal(sb, id), ConditionExpression: "attribute_exists(pk) AND expiresAt > :now", ExpressionAttributeValues: { ":now": time } }),
      );
      return true;
    } catch (cause) {
      if ((cause as { name?: string }).name === "ConditionalCheckFailedException") {
        // Gone, or expired: an expired one is removed as well, and counts as not there.
        await this.t.doc.send(new DeleteCommand({ TableName: this.t.name, Key: this.t.k.proposal(sb, id) }));
        return false;
      }
      throw cause;
    }
  }
}

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;

export class DynamoDbUsageLimiter implements UsageLimiter {
  private readonly t: Table;
  private readonly perVisitorPerHour: number;
  private readonly dailyCeiling: number;

  constructor(options: DynamoDbOptions & { perVisitorPerHour?: number; dailyCeiling?: number }) {
    this.t = new Table(options);
    this.perVisitorPerHour = options.perVisitorPerHour ?? USAGE_DEFAULTS.perVisitorPerHour;
    this.dailyCeiling = options.dailyCeiling ?? USAGE_DEFAULTS.dailyCeiling;
  }

  private counter(key: Key, limit: number, expiresMs: number) {
    return {
      Update: {
        TableName: this.t.name,
        Key: key,
        UpdateExpression: "SET c = if_not_exists(c, :zero) + :one, #ttl = :ttl",
        ConditionExpression: "attribute_not_exists(c) OR c < :limit",
        ExpressionAttributeNames: { "#ttl": "ttl" },
        ExpressionAttributeValues: { ":zero": 0, ":one": 1, ":limit": limit, ":ttl": ttlSeconds(expiresMs) },
      },
    };
  }

  async consume(visitor: SandboxId, now: string): Promise<LimitDecision> {
    assertSandboxId(visitor);
    const t = instant(now);
    const day = Math.floor(t / DAY_MS);
    const hour = Math.floor(t / HOUR_MS);
    // Both counters move together or not at all, so a refused request is never counted.
    const done = await this.t.transact([
      this.counter(this.t.k.budget(day), this.dailyCeiling, (day + 1) * DAY_MS),
      this.counter(this.t.k.rate(visitor, hour), this.perVisitorPerHour, (hour + 1) * HOUR_MS),
    ]);
    if (done.ok) return { allowed: true };
    if (failed(done.reasons[0])) return { allowed: false, reason: "daily_ceiling" };
    if (failed(done.reasons[1])) return { allowed: false, reason: "visitor_limit", retryAfterSeconds: Math.max(1, Math.ceil(((hour + 1) * HOUR_MS - t) / 1000)) };
    throw new Error(`Counting the AI request failed: ${done.reasons.map((x) => x.Code).join(", ")}`);
  }

  async aiAvailable(now: string): Promise<boolean> {
    const day = Math.floor(instant(now) / DAY_MS);
    const item = await this.t.get(this.t.k.budget(day));
    return !(typeof item?.["c"] === "number" && item["c"] >= this.dailyCeiling);
  }
}
