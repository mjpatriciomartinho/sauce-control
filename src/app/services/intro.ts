import { readSingleCookie } from "./cookies";

/** "How this works" is shown once, until the visitor says they have read it (web-ui R7.5). */
export const INTRO_COOKIE = "sauce_intro";
export const INTRO_SEEN = "seen";
export const INTRO_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

export const hasSeenIntro = (header: string | null | undefined): boolean => readSingleCookie(header, INTRO_COOKIE) === INTRO_SEEN;
