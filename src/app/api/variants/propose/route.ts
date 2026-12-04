import { proposeBodySchema, proposeVariant } from "../../../services";
import { handleJson, variantDeps } from "../../../server/api";

/** Ask the assistant for changes. Saves nothing: the proposal is kept on the server for an hour. */
export async function POST(request: Request) {
  return handleJson(request, proposeBodySchema, async ({ session, body, requestId }) =>
    proposeVariant(await variantDeps(), { requestId, sandbox: session.sandbox, user: session.member ?? "", recipeId: body.recipeId, versionId: body.versionId, prompt: body.prompt }),
  );
}
