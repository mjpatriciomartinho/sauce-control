import { approveBodySchema, approveProposal } from "../../../services";
import { handleJson, variantDeps } from "../../../server/api";

/** Save the kept changes as a new variant. The only one of the three that saves anything. */
export async function POST(request: Request) {
  return handleJson(request, approveBodySchema, async ({ session, body, requestId }) =>
    approveProposal(await variantDeps(), {
      requestId,
      sandbox: session.sandbox,
      user: session.member ?? "",
      proposalId: body.proposalId,
      keep: body.keep,
      target: { kind: "variant", name: body.name },
    }),
  );
}
