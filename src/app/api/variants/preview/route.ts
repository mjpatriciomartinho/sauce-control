import { previewBodySchema, previewProposal } from "../../../services";
import { handleJson, variantDeps } from "../../../server/api";

/** The recipe with only the changes the person kept. Saves nothing. */
export async function POST(request: Request) {
  return handleJson(request, previewBodySchema, ({ session, body, requestId }) =>
    previewProposal(variantDeps(), { requestId, sandbox: session.sandbox, proposalId: body.proposalId, keep: body.keep }),
  );
}
