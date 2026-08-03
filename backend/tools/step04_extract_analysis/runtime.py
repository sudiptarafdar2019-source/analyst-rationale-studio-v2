"""Runtime for Step 4 — Extract Analysis (via ai_router).

The model now returns STRICT JSON — a list of {stock, analysis, confidence} — so
the review UI can render an editable, per-stock structured view with a confidence
badge. Downstream is unchanged: `items_to_text()` renders the classic
STOCK\\nanalysis text (which Step 5 parses), so only the review layer sees JSON.

Keeps the line-respecting chunker and the read-only overlap context. JSON parsing
is tolerant, and falls back to the old text-block parsing so a model that ignores
the JSON instruction never hard-fails the pipeline.
"""
from __future__ import annotations

import json
import re
import time

from services import ai_router
from tools._identity import identity_block
from tools.step04_extract_analysis.schema import get_effective_config, parse_aliases

TASK = "extract"

_VALID_CONF = {"high", "moderate", "low"}


def coerce_confidence(value) -> str:
    s = str(value or "").strip().lower()
    if s in _VALID_CONF:
        return s
    if s in ("medium", "mid", "med"):
        return "moderate"
    return "moderate"


def parse_items(raw: str) -> list[dict] | None:
    """Parse a model response into [{stock, analysis, confidence}].

    Tolerant: accepts a bare JSON array, a fenced array, or an object wrapping the
    list under a common key. Returns None only when no JSON list can be found (the
    caller then falls back to text-block parsing).
    """
    if not raw:
        return None
    text = raw.strip()
    text = re.sub(r"^```[a-zA-Z]*\s*", "", text).strip()
    text = re.sub(r"\s*```$", "", text).strip()
    data = None
    try:
        data = json.loads(text)
    except Exception:
        m = re.search(r"\[.*\]", text, re.DOTALL)
        if m:
            try:
                data = json.loads(m.group(0))
            except Exception:
                data = None
    if data is None:
        return None
    if isinstance(data, dict):
        for k in ("stocks", "items", "calls", "data", "result", "results"):
            if isinstance(data.get(k), list):
                data = data[k]
                break
        else:
            data = [data]
    if not isinstance(data, list):
        return None
    items: list[dict] = []
    for el in data:
        if not isinstance(el, dict):
            continue
        stock = str(el.get("stock") or el.get("symbol") or el.get("name") or "").strip()
        analysis = str(el.get("analysis") or el.get("view") or el.get("rationale") or "").strip()
        if not stock or not analysis:
            continue
        items.append({"stock": stock, "analysis": analysis,
                      "confidence": coerce_confidence(el.get("confidence"))})
    return items


def items_to_text(items: list[dict]) -> str:
    """Render items as the STOCK\\nanalysis text that Step 5 parses. Analysis is
    flattened to one line so the deterministic parser is unambiguous."""
    parts: list[str] = []
    for it in items or []:
        stock = str(it.get("stock", "")).strip()
        analysis = " ".join(str(it.get("analysis", "")).split())
        if stock and analysis:
            parts.append(f"{stock}\n{analysis}")
    return "\n\n".join(parts).strip()


def text_to_items(text: str) -> list[dict]:
    """Fallback: parse classic STOCK\\nanalysis blocks into items (confidence
    'moderate'). Used for legacy jobs and when a model ignores the JSON format."""
    items: list[dict] = []
    for blk in re.split(r"\n[ \t]*\n+", _normalise_blocks(text or "")):
        lines = [ln.strip() for ln in blk.splitlines() if ln.strip()]
        if len(lines) < 2:
            continue
        items.append({"stock": lines[0], "analysis": " ".join(lines[1:]), "confidence": "moderate"})
    return items

_PREAMBLE_RX = re.compile(
    r"^(?:here(?:'s| is)|below is|the (?:extracted|reformatted|following))[^\n]*\n+",
    re.IGNORECASE,
)


def _split_into_chunks(text: str, max_chars: int) -> list[str]:
    text = (text or "").strip()
    if len(text) <= max_chars:
        return [text]
    lines = [ln for ln in text.split("\n") if ln.strip()]
    chunks: list[str] = []
    buf: list[str] = []
    buf_len = 0

    def _flush():
        nonlocal buf, buf_len
        if buf:
            chunks.append("\n".join(buf).strip()); buf, buf_len = [], 0

    for ln in lines:
        if len(ln) > max_chars:
            _flush()
            for sent in re.split(r"(?<=[.।!?])\s+", ln):
                if not sent:
                    continue
                if len(sent) > max_chars:
                    for i in range(0, len(sent), max_chars):
                        chunks.append(sent[i:i + max_chars].strip())
                else:
                    if buf_len + len(sent) + 1 > max_chars and buf:
                        _flush()
                    buf.append(sent); buf_len += len(sent) + 1
            _flush()
            continue
        if buf_len + len(ln) + 1 > max_chars and buf:
            _flush()
        buf.append(ln); buf_len += len(ln) + 1
    _flush()
    return [c for c in chunks if c]


def _normalise_blocks(text: str) -> str:
    if not text:
        return ""
    cleaned = text.strip()
    cleaned = _PREAMBLE_RX.sub("", cleaned, count=1).strip()
    cleaned = re.sub(r"^```[a-zA-Z]*\s*\n?", "", cleaned).strip()
    cleaned = re.sub(r"\n?```\s*$", "", cleaned).strip()

    raw_blocks = re.split(r"\n[ \t]*\n+", cleaned)
    blocks: list[str] = []
    for blk in raw_blocks:
        block_lines = [ln.rstrip() for ln in blk.splitlines() if ln.strip()]
        if len(block_lines) < 2:
            continue
        block_lines[0] = re.sub(
            r"^(?:[-*•]\s*)?(?:stock\s*[:\-]\s*)?", "", block_lines[0], flags=re.IGNORECASE
        ).strip().strip("*_`")
        block_lines[1] = re.sub(
            r"^(?:analysis\s*[:\-]\s*)", "", block_lines[1], flags=re.IGNORECASE
        ).strip()
        if not block_lines[0] or not block_lines[1]:
            continue
        blocks.append("\n".join(block_lines).strip())
    return "\n\n".join(blocks).strip()


def extract(text: str, overrides: dict | None = None) -> dict:
    text = text or ""
    if not text.strip():
        return {"success": False, "arranged_text": "", "error": "Transcript is empty"}

    cfg = get_effective_config(overrides)
    provider, model = ai_router.resolve_model(TASK, cfg.get("model"))
    temperature = float(cfg.get("temperature", 0.0))
    max_tokens = int(cfg.get("max_output_tokens", 8192))
    chunk_chars = int(cfg.get("chunk_chars", 40000))
    overlap_lines = int(cfg.get("overlap_lines", 6))
    sleep_secs = int(cfg.get("inter_chunk_sleep_secs", 1))
    target = (cfg.get("target_analyst_name") or "").strip()
    aliases = parse_aliases(cfg.get("aliases", ""))
    base_prompt = cfg.get("system_prompt") or ""

    # Same identity block Step 3 used to label speakers, so extraction filters on
    # exactly the same notion of "who is the target".
    system_prompt = identity_block(target, aliases) + "\n" + base_prompt

    chunks = _split_into_chunks(text, chunk_chars)
    print(f"📈 [step04_extract_analysis] {provider}/{model} — {len(chunks)} chunk(s), target={target or '—'}")
    all_items: list[dict] = []

    for i, chunk in enumerate(chunks, start=1):
        if i > 1 and overlap_lines > 0:
            prev_tail = "\n".join(chunks[i - 2].splitlines()[-overlap_lines:])
            feed = (
                "=== CONTEXT FROM PREVIOUS CHUNK (read-only — do NOT emit these lines, only "
                "use them to resolve stock names for answers that begin in the NEW CHUNK) ===\n"
                f"{prev_tail}\n"
                "=== NEW CHUNK (extract the target analyst's stocks from here) ===\n"
                f"{chunk}"
            )
        else:
            feed = chunk
        try:
            out = ai_router.chat(provider, model, system_prompt, feed, max_tokens, temperature)
        except Exception as exc:
            return {"success": False, "arranged_text": "", "items": [], "error": str(exc)}
        if not out:
            continue
        # Prefer JSON; fall back to text-block parsing so we never hard-fail.
        items = parse_items(out)
        if items is None:
            items = text_to_items(out)
        all_items.extend(items)
        if i < len(chunks) and sleep_secs > 0:
            time.sleep(sleep_secs)

    if not all_items:
        return {"success": False, "arranged_text": "", "items": [],
                "error": f"No {target or 'analyst'} calls found in any chunk."}

    arranged = items_to_text(all_items)
    return {"success": True, "arranged_text": arranged, "items": all_items, "error": None}


def run(text: str, overrides: dict | None = None) -> dict:
    return extract(text, overrides=overrides)
