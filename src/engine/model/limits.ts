/** Size limits. They bound storage, AI prompt size and merge cost (ai-variant-generation design: cost controls). */
export const LIMITS = {
  maxIngredients: 60,
  maxSteps: 60,
  maxTextLength: 500,
  maxTitleLength: 200,
  maxUnitLength: 40,
  maxAuthorLength: 100,
  maxIdLength: 64,
  maxServings: 1000,
  maxParents: 2,
  /** Longest op list in one version. The AI route has a lower cap of its own (30). */
  maxOps: 100,
} as const;
