// Employer-private data. The build gate validates this source with Zod.

import { bundleRulesOrEmpty } from "./rule-shape.ts";
import source from "./rules.v1.json";

export const APPROVED_RULES = bundleRulesOrEmpty(source);
