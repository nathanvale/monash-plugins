# Figma intake record

Record every consumed Figma read in the packet's source index with these
field names, so a later intake can compare like with like. The record carries
hashes of the raw replies and native images kept in private runtime state.

| Field | Record |
| --- | --- |
| `canonicalUrl` | File link with node, without access-bearing parameters |
| `fileKey`, `nodeIds` | Exact identities read; a selected-node URL may name an ancestor |
| `fileRevision`, `lastModified` | Provider values when the reply exposes them; otherwise `unavailable` and the route that lacked them |
| `retrievedAt` | UTC ISO 8601, plus the Australia/Melbourne display |
| `operation` | Tool or command, connector version, run ID, outcome and cause code |
| `account` | Principal check run ID, outcome and seat or plan, email redacted |
| `hashes` | SHA-256 of each raw metadata, design-context and native-image reply |
| `completeness` | `complete`, `bounded` (the section read) or `truncated` (the last identity reached) |
| `gap` | Refusal class and cause as returned, or other unread scope, with its owner |

`fileRevision` comes only from a provider file-version or file-metadata value.
An MCP `serverVersion`, connector version, retrieval time or reply hash is a
different fact; keep it in its own field and leave `fileRevision` `unavailable`.

A missing field stays a named gap on its own rows. It holds no packaging,
archive or ticket work outside those rows.

## Re-intake

1. Find the prior retained record for the same file key and nodes. Keep its
   evidence unchanged and add the new record beside it.
2. Compare `fileRevision` when both records expose one. Otherwise compare
   hashes and node identities, labelled as a reply comparison.
3. Record the actual delta (added, changed, moved and absent nodes) and its
   limits. A node absent from a bounded or truncated reply is unread; a
   removed row needs a complete read of its parent scope.
4. Claim a full-file diff only from complete reads at both ends; a partial
   comparison supports only the nodes it covers.

GR09 precedent: the root baseline exposed no file version, and both old and new
page reads truncated. Across 2,509 common nodes, 434 metadata changes included
moves and width changes, so the comparison supports those node deltas and no
full-file diff.
