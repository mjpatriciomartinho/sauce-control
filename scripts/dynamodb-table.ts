/**
 * Create or delete a Sauce Control table: pk and sk strings, pay per request, TTL on `ttl` (unless --no-ttl, for tests).
 *
 *   AWS_PROFILE=<your-profile> AWS_REGION=eu-west-1 pnpm dynamodb:table create sauce-control-test --no-ttl
 *   AWS_PROFILE=<your-profile> AWS_REGION=eu-west-1 pnpm dynamodb:table delete sauce-control-test
 *
 * The production table comes from the infrastructure code instead (store-and-deploy task 9).
 */
import { CreateTableCommand, DeleteTableCommand, DynamoDBClient, UpdateTimeToLiveCommand, waitUntilTableExists, waitUntilTableNotExists } from "@aws-sdk/client-dynamodb";

const [action, name, ...flags] = process.argv.slice(2);
if (!name || (action !== "create" && action !== "delete")) {
  console.error("usage: dynamodb-table create|delete <table-name> [--no-ttl]");
  process.exit(2);
}
const endpoint = process.env["DYNAMODB_ENDPOINT"];
const client = new DynamoDBClient(endpoint ? { endpoint } : {});

if (action === "create") {
  await client.send(
    new CreateTableCommand({
      TableName: name,
      BillingMode: "PAY_PER_REQUEST",
      AttributeDefinitions: [
        { AttributeName: "pk", AttributeType: "S" },
        { AttributeName: "sk", AttributeType: "S" },
      ],
      KeySchema: [
        { AttributeName: "pk", KeyType: "HASH" },
        { AttributeName: "sk", KeyType: "RANGE" },
      ],
      Tags: [{ Key: "project", Value: "sauce-control" }],
    }),
  );
  await waitUntilTableExists({ client, maxWaitTime: 120 }, { TableName: name });
  if (!flags.includes("--no-ttl")) {
    await client.send(new UpdateTimeToLiveCommand({ TableName: name, TimeToLiveSpecification: { Enabled: true, AttributeName: "ttl" } }));
  }
  console.log(`created ${name}${flags.includes("--no-ttl") ? " (no TTL)" : " with TTL on `ttl`"}`);
} else {
  await client.send(new DeleteTableCommand({ TableName: name }));
  await waitUntilTableNotExists({ client, maxWaitTime: 120 }, { TableName: name });
  console.log(`deleted ${name}`);
}
