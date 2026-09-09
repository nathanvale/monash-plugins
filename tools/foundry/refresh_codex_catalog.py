#!/usr/bin/env python3
"""Refresh the pinned Codex model catalog.

The source is the OpenAI Codex ``rust-v0.153.4`` model catalog:
https://raw.githubusercontent.com/openai/codex/rust-v0.153.4/codex-rs/models-manager/models.json

This generator emits the upstream ``gpt-5.5`` ModelInfo unchanged inside the
catalog shape expected by Codex.  The source version is pinned to Codex
0.153.4.  The generated artifact is derived from the OpenAI Codex repository;
retain the repository's Apache-2.0 license terms with the artifact.
"""

from __future__ import annotations

import json
import sys
from urllib import error as urllib_error
from urllib import request as urllib_request


CODEX_VERSION = "0.153.4"
SOURCE_URL = (
    "https://raw.githubusercontent.com/openai/codex/"
    "rust-v0.153.4/codex-rs/models-manager/models.json"
)
TARGET_SLUG = "gpt-5.5"


def _usage() -> str:
    return f"Usage: {__file__} [--help]\n\nFetch the pinned Codex {CODEX_VERSION} catalog and emit only {TARGET_SLUG}."


def _load_source() -> dict[str, object]:
    request = urllib_request.Request(
        SOURCE_URL,
        headers={"Accept": "application/json"},
    )
    with urllib_request.urlopen(request, timeout=30) as response:
        payload = json.load(response)

    if not isinstance(payload, dict) or not isinstance(payload.get("models"), list):
        raise ValueError("source catalog has no models list")

    matches = [
        model
        for model in payload["models"]
        if isinstance(model, dict) and model.get("slug") == TARGET_SLUG
    ]
    if len(matches) != 1:
        raise ValueError(f"expected exactly one {TARGET_SLUG} model")

    model = matches[0]
    if not isinstance(model.get("base_instructions"), str):
        raise ValueError(f"{TARGET_SLUG} is missing base_instructions")
    if not isinstance(model.get("model_messages"), dict):
        raise ValueError(f"{TARGET_SLUG} is missing model_messages")

    # Do not reconstruct or normalize ModelInfo.  Returning this object keeps
    # every upstream field, including the instruction and message payloads.
    return {"models": [model]}


def main(argv: list[str]) -> int:
    if argv in (["--help"], ["-h"]):
        print(_usage())
        return 0
    if argv:
        print(f"error: unrecognized arguments: {' '.join(argv)}", file=sys.stderr)
        print(_usage(), file=sys.stderr)
        return 2

    try:
        catalog = _load_source()
        json.dump(catalog, sys.stdout, ensure_ascii=False, indent=2)
        sys.stdout.write("\n")
    except (OSError, ValueError, urllib_error.URLError) as exc:
        print(f"error: unable to refresh pinned Codex catalog: {type(exc).__name__}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
