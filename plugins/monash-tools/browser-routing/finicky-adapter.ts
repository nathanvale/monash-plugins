import { decideRoute as productionDecideRoute } from "./index.ts";
import type { RouteDecider } from "./matcher.ts";
import { PROFILE_DESTINATIONS } from "./routing-settings.ts";

export type FinickyOpenOptions = Readonly<{
  opener: Readonly<{
    bundleId: string;
    name: string;
    path: string;
  }> | null;
}>;

export type FinickyConcreteBrowserTarget = Readonly<{
  name: "Google Chrome";
  openInBackground: false;
  profile: string;
}>;

export type FinickyBrowserResolver = (
  url: URL,
  options: FinickyOpenOptions,
) => FinickyConcreteBrowserTarget;

export type FinickyBrowserTarget = null | FinickyConcreteBrowserTarget | FinickyBrowserResolver;

export type FinickyMatcher = (url: URL, options: FinickyOpenOptions) => boolean;

export type FinickyConfig = Readonly<{
  defaultBrowser: FinickyConcreteBrowserTarget;
  handlers: Readonly<{
    browser: FinickyBrowserTarget;
    match: FinickyMatcher;
  }>[];
  options: Readonly<{
    logRequests: false;
  }>;
}>;

function targetFor(role: "work-profile" | "personal-profile"): FinickyConcreteBrowserTarget {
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
  const decisions = new WeakMap<URL, ReturnType<RouteDecider>>();
  const decisionFor = (url: URL, options: FinickyOpenOptions) => {
    const existing = decisions.get(url);
    if (existing) {
      return existing;
    }
    const decision = decideRoute(inputFor(url, options));
    decisions.set(url, decision);
    return decision;
  };

  return {
    defaultBrowser: targetFor("personal-profile"),
    handlers: [
      {
        browser: null,
        match: (url, options) => decisionFor(url, options).kind === "reject",
      },
      {
        browser: (url, options) => {
          const decision = decisionFor(url, options);
          return decision.kind === "route"
            ? targetFor(decision.destinationRole)
            : targetFor("personal-profile");
        },
        match: () => true,
      },
    ],
    options: {
      logRequests: false,
    },
  };
}
