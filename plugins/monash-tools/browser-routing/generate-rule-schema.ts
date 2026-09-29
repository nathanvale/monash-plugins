import * as z from "zod";
import { ruleDocumentSchema } from "./rule-document.ts";

const schema = z.toJSONSchema(ruleDocumentSchema);
await Bun.write(
  new URL("./rules.v1.schema.json", import.meta.url),
  `${JSON.stringify(schema, null, 2)}\n`,
);
