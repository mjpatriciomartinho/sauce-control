/**
 * Where everything lives in the one DynamoDB table (store-and-deploy design: DynamoDB layout). No AWS code here, so the
 * layout is easy to read and to test. Every key starts with `prefix` ("" in production): tests give each store its own,
 * so they can share a table without seeing each other's data.
 *
 *   pk                              sk                 what
 *   SB#<sandbox>                    META               the sandbox: counts, when it expires
 *   SB#<sandbox>                    RECIPE#<recipe>    a recipe and its head
 *   SB#<sandbox>                    VID#<version>      claims a version id in the sandbox (ids are unique across recipes)
 *   SB#<sandbox>#R#<recipe>         V#<version>        a version
 *   SB#<sandbox>                    PROPOSAL#<id>      an AI proposal, for an hour
 *   RATE#<visitor>                  H#<hour>           AI requests this hour
 *   BUDGET#<day>                    COUNT              AI requests today, for everybody
 *
 * Sandbox, recipe and version ids never contain "#" (they are checked before they get here), so keys cannot collide.
 */
export type Key = { readonly pk: string; readonly sk: string };

export const keys = (prefix = "") => ({
  sandbox: (sb: string): Key => ({ pk: `${prefix}SB#${sb}`, sk: "META" }),
  recipe: (sb: string, recipeId: string): Key => ({ pk: `${prefix}SB#${sb}`, sk: `RECIPE#${recipeId}` }),
  versionId: (sb: string, versionId: string): Key => ({ pk: `${prefix}SB#${sb}`, sk: `VID#${versionId}` }),
  version: (sb: string, recipeId: string, versionId: string): Key => ({ pk: `${prefix}SB#${sb}#R#${recipeId}`, sk: `V#${versionId}` }),
  versionsOf: (sb: string, recipeId: string): string => `${prefix}SB#${sb}#R#${recipeId}`,
  sandboxPartition: (sb: string): string => `${prefix}SB#${sb}`,
  proposal: (sb: string, id: string): Key => ({ pk: `${prefix}SB#${sb}`, sk: `PROPOSAL#${id}` }),
  rate: (visitor: string, hour: number): Key => ({ pk: `${prefix}RATE#${visitor}`, sk: `H#${hour}` }),
  budget: (day: number): Key => ({ pk: `${prefix}BUDGET#${day}`, sk: "COUNT" }),
});

/** DynamoDB's TTL wants seconds since 1970. Items are kept an hour past their last use, as a margin. */
export const ttlSeconds = (ms: number): number => Math.ceil(ms / 1000) + 3600;
