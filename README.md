# Sauce Control

Source control for your family recipes. Git ideas, stitched onto the kitchen: every recipe keeps its versions, variants stay linked to the recipe they were made from, and you can always see who added what.

Built for Kiroween (Frankenstein category).

## What it does

- **Versions.** Every save is a new version. Older ones stay readable.
- **Variants.** Make your own take on a recipe (lighter, vegan, for the kids). Ask the assistant for a change: it answers with edits, never a rewritten recipe, and you see each edit in plain words and keep only what you want.
- **Update from parent.** When the original improves, a variant takes in the changes. Whatever it did not touch comes in by itself. Where both changed the same thing, you choose: keep mine or take the parent's.
- **Who added this?** Tap any ingredient or step to see who added it and when, even if it came from the original recipe.
- **Exact quantities.** Amounts are stored as exact fractions and only rounded for display, so ⅔ of an onion stays ⅔ however often you rescale.

Every visitor gets a private copy of the demo (Grandma's lasagna and three variants), kept for 24 hours. No sign-up.

## Run it

Needs Node.js 20 or newer and pnpm.

```
pnpm install
pnpm dev            # http://localhost:3000
```

With no settings it keeps data in memory and uses a built-in demo assistant, so it works with no accounts. To use a real model, copy `.env.example` to `.env.local` (never committed) and set `AI_PROVIDER=deepseek` with `DEEPSEEK_API_KEY`. See `.env.example` for every setting.

## Tests

```
pnpm check          # typecheck, lint and all unit tests (property tests at 1000 runs)
pnpm e2e            # end-to-end and accessibility tests (Playwright), desktop and phone
pnpm smoke:ai       # one real request to the configured model
pnpm dynamodb:local # DynamoDB Local; then pnpm test:dynamodb runs the store tests against it
```

## Deploy
One CloudFormation stack, `infra/sauce-control.yaml`, makes everything except the DeepSeek key:
- a DynamoDB table (pay per request; visitors' sandboxes expire through TTL),
- the server's role, which can use only that table and read only the key's parameter,
- an Amplify Hosting app that builds the `main` branch on every push,
- optionally, a monthly budget that emails you when the AWS bill nears a limit (whole account, $10 by default).

The steps, in the Region you deploy to (here `eu-west-1`):

1. Store the DeepSeek key as a SecureString parameter. It never appears in the template, the build or Amplify's settings: the server reads it when it starts. Reading the key into a variable first keeps it out of your shell history.
   ```
   read -rs DEEPSEEK_KEY
   aws ssm put-parameter --region eu-west-1 --name /sauce-control/deepseek-api-key --type SecureString --value "$DEEPSEEK_KEY"
   unset DEEPSEEK_KEY
   ```
2. Install the Amplify GitHub App on the GitHub account that owns the repository: `https://github.com/apps/aws-amplify-eu-west-1/installations/new`.
3. Create a GitHub personal access token (classic) with only the `admin:repo_hook` scope. Amplify uses it once to connect the repository and does not store it. You can delete it afterwards.
4. Create the stack. Leave `AlertEmail` out for no budget.
   ```
   read -rs GITHUB_TOKEN
   aws cloudformation deploy --region eu-west-1 --stack-name sauce-control \
     --template-file infra/sauce-control.yaml --capabilities CAPABILITY_IAM \
     --parameter-overrides GitHubAccessToken="$GITHUB_TOKEN" AlertEmail=you@example.com
   unset GITHUB_TOKEN
   ```
5. Start the first build. Later pushes to `main` build by themselves.
   ```
   APP_ID=$(aws cloudformation describe-stacks --region eu-west-1 --stack-name sauce-control --query "Stacks[0].Outputs[?OutputKey=='AppId'].OutputValue" --output text)
   aws amplify start-job --region eu-west-1 --app-id "$APP_ID" --branch-name main --job-type RELEASE
   ```
6. Open the `Url` output of the stack. `/api/health` says which model and storage the server is using, for example `{"ok":true,"model":"deepseek:deepseek-flash","storage":"dynamodb"}`. `"model":"demo"` means the key could not be read, and the server log says why.

Server settings (set by the stack): `AI_PROVIDER`, `DEEPSEEK_API_KEY_PARAMETER`, `TABLE_NAME`, `SAUCE_REGION` (Amplify does not let an app set `AWS_REGION`), `AI_DAILY_CEILING`. The build copies them into `.env.production`, because Amplify passes its settings only to the build.

To use Amazon Bedrock instead of DeepSeek, set `AI_PROVIDER=bedrock` and give the role `bedrock:InvokeModel` on the model. Bedrock needs model access granted in the account first.

## How it is built

- `src/engine`: the versioning engine. Pure TypeScript, no I/O: exact fractions, edit operations, diff, three-way merge, blame, family tree. Property-tested with fast-check.
- `src/ai`: turns a request into validated edit operations (DeepSeek, Amazon Bedrock, or the demo assistant).
- `src/store`: recipes, versions, proposals and usage limits, in memory or in DynamoDB, behind one interface with shared contract tests.
- `src/app`: the Next.js app.
- `.kiro/`: the steering documents and specs the project was built from.

## License

MIT. See [LICENSE](LICENSE).
