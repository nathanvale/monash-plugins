import { decideRoute as productionDecideRoute } from "./index.ts";
import type { RouteDecider } from "./matcher.ts";
import { PROFILE_DESTINATIONS } from "./rules.ts";

export type FinickyOpenOptions = Readonly<{
  opener: Readonly<{
    bundleId: string;
    name: string;
    path: string;
  }> | null;
}>;

export type FinickyBrowserTarget = null | Readonly<{
  name: "Google Chrome";
  openInBackground: false;
  profile: string;
}>;

export type FinickyMatcher = (url: URL, options: FinickyOpenOptions) => boolean;

export type FinickyConfig = Readonly<{
  defaultBrowser: Exclude<FinickyBrowserTarget, null>;
  handlers: Readonly<{
    browser: FinickyBrowserTarget;
    match: FinickyMatcher;
  }>[];
  options: Readonly<{
    checkForUpdates: true;
    hideIcon: false;
    keepRunning: true;
    logRequests: false;
  }>;
}>;

function targetFor(role: "work-profile" | "personal-profile"): Exclude<FinickyBrowserTarget, null> {
  return {
    ...PROFILE_DESTINATIONS[role],
    openInBackground: false,
  };
}

function inputFor(url: URL, options: FinickyOpenOptions) {
  return {
    opener: options.opener ? { bundleId: options.opener.bundleId } : null,
    url: url.href,
  } as const;
}

export function createFinickyConfig(
  decideRoute: RouteDecider = productionDecideRoute,
): FinickyConfig {
  return {
    defaultBrowser: targetFor("personal-profile"),
    handlers: [
      {
        browser: null,
        match: (url, options) => decideRoute(inputFor(url, options)).kind === "reject",
      },
      {
        browser: targetFor("work-profile"),
        match: (url, options) => {
          const decision = decideRoute(inputFor(url, options));
          return decision.kind === "route" && decision.destinationRole === "work-profile";
        },
      },
    ],
    options: {
      checkForUpdates: true,
      hideIcon: false,
      keepRunning: true,
      logRequests: false,
    },
  };
}
