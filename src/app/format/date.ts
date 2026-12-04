const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** "2 Mar 2019". Always in UTC, so the server and the browser agree. */
export const formatDay = (iso: string): string => day.format(new Date(iso));
