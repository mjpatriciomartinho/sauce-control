import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";

/**
 * Secrets the deployed server reads at start-up from AWS Systems Manager Parameter Store, so no key lives in the build
 * or in Amplify's settings. The server's role may read only the one parameter it needs.
 *
 *   DEEPSEEK_API_KEY_PARAMETER   name of a SecureString parameter holding the DeepSeek key, for example
 *                                `/sauce-control/deepseek-api-key`. Used only when DEEPSEEK_API_KEY itself is not set,
 *                                so `.env.local` keeps working in development.
 *
 * Besides `bedrock-client.ts`, this is the only file in the AI layer that imports the AWS SDK (enforced by lint).
 */

/** Reads one decrypted parameter value. A test can pass a small stand-in. */
export type ParameterReader = (name: string) => Promise<string>;

export function ssmParameterReader(options: { readonly region?: string } = {}): ParameterReader {
  let client: SSMClient | undefined;
  return async (name) => {
    client ??= new SSMClient(options.region ? { region: options.region } : {});
    const out = await client.send(new GetParameterCommand({ Name: name, WithDecryption: true }));
    const value = out.Parameter?.Value?.trim();
    if (!value) throw new Error("The parameter is empty.");
    return value;
  };
}

type Env = Readonly<Record<string, string | undefined>>;

export type LoadedSecrets = {
  /** The settings with any secret filled in. A copy: the input is not changed. */
  readonly env: Env;
  /** Set when a parameter could not be read. Names the parameter and the error type, never a value. */
  readonly warning?: string;
};

/** Fills in DEEPSEEK_API_KEY from its parameter when needed. Never throws: on failure the settings come back unchanged. */
export async function loadSecrets(env: Env, read: ParameterReader): Promise<LoadedSecrets> {
  const parameter = env["DEEPSEEK_API_KEY_PARAMETER"]?.trim();
  if (env["AI_PROVIDER"] !== "deepseek" || env["DEEPSEEK_API_KEY"]?.trim() || !parameter) return { env };
  try {
    return { env: { ...env, DEEPSEEK_API_KEY: await read(parameter) } };
  } catch (error) {
    const kind = error instanceof Error ? error.name : "UnknownError";
    return { env, warning: `Could not read the parameter ${parameter} (${kind}).` };
  }
}
