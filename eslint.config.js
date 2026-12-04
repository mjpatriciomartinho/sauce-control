import tseslint from "typescript-eslint";

// Engine rules: .kiro/steering/structure.md (dependency rule) and engine-rules.md (determinism).
const engineForbiddenImports = [
  { group: ["next", "next/*", "react", "react-dom"], message: "The engine must not depend on the web framework." },
  { group: ["@aws-sdk/*", "@smithy/*"], message: "The engine must not depend on AWS." },
  { group: ["node:*", "fs", "path", "http", "https", "net", "child_process"], message: "The engine does no I/O." },
  { group: ["**/ai", "**/ai/**", "**/store", "**/store/**", "**/app", "**/app/**"], message: "The engine imports nothing from ai, store or app." },
];

// AI layer: may use the engine, nothing from app or store. The AWS SDK is allowed only in the Bedrock client and the secret reader.
const aiForbiddenImports = [
  { group: ["next", "next/*", "react", "react-dom"], message: "The AI layer must not depend on the web framework." },
  { group: ["**/app", "**/app/**", "**/store", "**/store/**"], message: "The AI layer imports only the engine, never app or store." },
];
const awsImports = [{ group: ["@aws-sdk/*", "@smithy/*"], message: "Only src/ai/bedrock-client.ts and src/ai/secret-parameter.ts may import the AWS SDK." }];

// Store layer: may use the engine (types and parsers), nothing from app or ai. The AWS SDK only in dynamodb-store.ts.
const storeForbiddenImports = [
  { group: ["next", "next/*", "react", "react-dom"], message: "The store layer must not depend on the web framework." },
  { group: ["**/app", "**/app/**", "**/ai", "**/ai/**"], message: "The store layer imports only the engine, never app or ai." },
];

export default tseslint.config(
  { ignores: ["node_modules/**", ".next/**", "dist/**", "coverage/**", "next-env.d.ts", ".dynamodb-local/**", "test-results/**", "playwright-report/**"] },
  ...tseslint.configs.recommended,
  {
    files: ["src/engine/**/*.ts"],
    rules: {
      "no-restricted-imports": ["error", { patterns: engineForbiddenImports }],
      // Determinism: the caller supplies ids and timestamps.
      "no-restricted-properties": [
        "error",
        { object: "Math", property: "random", message: "Engine is deterministic. Ids come from the caller." },
        { object: "Date", property: "now", message: "Engine is deterministic. Timestamps come from the caller." },
        { object: "crypto", property: "randomUUID", message: "Engine is deterministic. Ids come from the caller." },
      ],
      "no-restricted-syntax": [
        "error",
        { selector: "NewExpression[callee.name='Date'][arguments.length=0]", message: "new Date() reads the clock. Pass time in." },
      ],
    },
  },
  {
    files: ["src/ai/**/*.ts"],
    rules: { "no-restricted-imports": ["error", { patterns: [...aiForbiddenImports, ...awsImports] }] },
  },
  {
    files: ["src/ai/bedrock-client.ts", "src/ai/secret-parameter.ts"],
    rules: { "no-restricted-imports": ["error", { patterns: aiForbiddenImports }] },
  },
  {
    files: ["src/store/**/*.ts"],
    rules: { "no-restricted-imports": ["error", { patterns: [...storeForbiddenImports, ...awsImports.map((p) => ({ ...p, message: "Only src/store/dynamodb-store.ts may import the AWS SDK." }))] }] },
  },
  {
    files: ["src/store/dynamodb-store.ts"],
    rules: { "no-restricted-imports": ["error", { patterns: storeForbiddenImports }] },
  },
  {
    // App code may use ai, store and engine. Never the AWS SDK directly.
    files: ["src/app/**/*.{ts,tsx}"],
    rules: { "no-restricted-imports": ["error", { patterns: awsImports.map((p) => ({ ...p, message: "The app never imports the AWS SDK: go through the ai and store layers." })) }] },
  },
  {
    // Services are plain functions that route handlers call. No framework in here.
    files: ["src/app/services/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            { group: ["next", "next/*", "react", "react-dom"], message: "Services are framework-free. Route handlers call them." },
            ...awsImports.map((p) => ({ ...p, message: "The app never imports the AWS SDK: go through the ai and store layers." })),
          ],
        },
      ],
    },
  },
);
