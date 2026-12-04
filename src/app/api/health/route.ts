import { container } from "../../server/container";

/** For checking a deploy: which kind of model and storage the server ended up with. Names kinds only, never settings. */
export async function GET() {
  const { modelId, demoModel } = await container();
  return Response.json(
    { ok: true, model: demoModel ? "demo" : modelId, storage: process.env["TABLE_NAME"] ? "dynamodb" : "memory" },
    { headers: { "Cache-Control": "no-store" } },
  );
}

export const dynamic = "force-dynamic";
