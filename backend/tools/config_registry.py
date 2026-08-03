"""Tool config registry for the admin "Manage AI Models" screen.

The admin only chooses a provider + model. System prompts and all numeric tuning
live in Python (SYSTEM_PROMPTS / NUMERIC_DEFAULTS). Tools read their full
effective config via get_effective_config: DEFAULT_CONFIG ⊕ tool_configs ⊕ overrides.

Chunk sizes are large on purpose: modern models have big context windows, so a
typical show transcript goes through in ONE call — fewer calls = lower cost.
"""
from __future__ import annotations

from db.enums import AiTask

AI_PROVIDERS = ["openai", "anthropic", "gemini"]

# Each selectable task -> its step-numbered pipeline tool.
TASK_TOOL: dict[str, str] = {
    AiTask.translate.value: "step02_translate",
    AiTask.speaker_detect.value: "step03_detect_speakers",
    AiTask.extract.value: "step04_extract_analysis",
    AiTask.polish.value: "step06_polish",
    AiTask.watchlist.value: "step11_watchlist_extract",
}

# Python-side numeric defaults consumed by the tools (not admin-editable).
# Big chunk_chars => single-call for typical inputs => fewer tokens billed.
NUMERIC_DEFAULTS: dict[str, dict] = {
    "step02_translate": {
        "temperature": 0.1,
        "max_output_tokens": 16384,
        "chunk_chars": 40000,
        "skip_if_english": True,
    },
    "step03_detect_speakers": {
        "temperature": 0.0,
        "max_output_tokens": 16384,
        "chunk_chars": 40000,
    },
    "step04_extract_analysis": {
        "temperature": 0.0,
        # A busy analyst covers 30-60 stocks; 8k tokens truncated the output and
        # was the main cause of under-capture. 16k fits a full show in one pass.
        "max_output_tokens": 16384,
        # Extraction (unlike the other steps) trades cost for recall: a whole show
        # in ONE call makes models "skip the middle" (grab stocks 1-2 & 6, drop
        # 3-5). Smaller chunks force the model to read every utterance, so nothing
        # in the middle is lost. Downstream dedup (step 5) absorbs any overlap.
        "chunk_chars": 16000,
        # More overlap so a stock Q&A split across a chunk boundary is not lost.
        "overlap_lines": 12,
        "inter_chunk_sleep_secs": 1,
    },
    "step06_polish": {
        "temperature": 0.3,
        "max_output_tokens": 8192,
        "batch_size": 12,  # polish this many stocks per API call (1 call for ≤12)
    },
    "step11_watchlist_extract": {
        "temperature": 0.0,
        "max_output_tokens": 1024,
    },
}

SYSTEM_PROMPTS: dict[str, str] = {
    "step02_translate": (
        "Translate the following transcript to English faithfully. Preserve every "
        "[Speaker N] [HH:MM:SS - HH:MM:SS] prefix exactly. Do not summarise, omit, or "
        "reorder anything. Keep spoken numbers as-is (digit conversion happens later). "
        "Return only the translated transcript."
    ),
    "step03_detect_speakers": (
        "You are labelling a diarised transcript of an Indian stock-market TV / Live show. "
        "Format: ONE host (anchor) plus several research analysts from DIFFERENT firms. The "
        "host addresses each analyst by name and asks about stocks one at a time; that "
        "analyst answers, then the host moves on to the next analyst.\n\n"
        "Rewrite EVERY line with the correct speaker. Do NOT drop, merge, add, summarise, "
        "translate or reorder any line, and keep each [HH:MM:SS - HH:MM:SS] timestamp exactly "
        "as-is. Output the SAME number of utterances you were given — every one, from the "
        "very first to the very last; copy each utterance's text verbatim and change ONLY the "
        "[Speaker N] prefix to the resolved label. Missing or compressing lines here silently "
        "loses stocks downstream.\n\n"
        "HOW TO TELL WHO IS SPEAKING (critical):\n"
        "1. Speakers rarely name themselves — identify them from how OTHERS address them. "
        "When the host hands over using a name — 'Mr Halder, your view?', 'Pradip ji aage "
        "boliye', 'let's go to Halder sahab', 'Reliance ka kya lagta hai Halder ji?' — the "
        "NEXT person who speaks (the answer) IS that named person. Attribute that turn and "
        "their following consecutive turns to that name until the host hands over to someone "
        "else.\n"
        "2. Use the [Speaker N] diarisation id as a consistency anchor: once you learn that "
        "Speaker N is a given person, label EVERY [Speaker N] line as that same person for "
        "the rest of the transcript — unless the address cues clearly show the id was reused "
        "for a different person.\n\n"
        "LABELS — use these EXACT forms:\n"
        "  • The target analyst -> Analyst (<target name>)   (byte-for-byte identical every time)\n"
        "  • The anchor         -> Host\n"
        "  • Any OTHER analyst  -> Analyst (Other)\n"
        "If a turn's speaker genuinely cannot be determined, keep its original [Speaker N] "
        "label — NEVER guess that an unknown turn is the target.\n\n"
        "OUTPUT — one line per utterance, order preserved:\n"
        "[<Label>] [HH:MM:SS - HH:MM:SS] <text>\n"
        "Output ONLY the relabelled transcript — no preamble, no commentary."
    ),
    "step04_extract_analysis": (
        "From a speaker-labelled Indian stock-market show transcript, extract the stock "
        "calls made ONLY by the TARGET ANALYST, as strict STOCK / analysis pairs.\n\n"
        "WHOSE calls to include:\n"
        "• Include a stock ONLY when the TARGET ANALYST gives the view. The target's turns "
        "are usually labelled 'Analyst (<target name>)', but ALSO judge by name using the "
        "identity rules above (match on full name, alias, or any single name-part, with or "
        "without honorifics, across spelling variants).\n"
        "• The host usually NAMES the stock in the question and the analyst answers without "
        "repeating it — e.g. Host: 'Halder ji, Reliance?' -> Target: 'Hold, SL 1250, target "
        "1475+'. Attach that stock (Reliance) to the target's answer.\n"
        "• NEVER include a call from the host or from any OTHER analyst. If several analysts "
        "discuss the same stock, keep ONLY the target's view. If you are unsure whether the "
        "target (rather than someone else) said it, LEAVE IT OUT.\n\n"
        "STOCK-NAME FIDELITY — record the RIGHT company (COMPLIANCE-CRITICAL):\n"
        "• Write each stock name using the EXACT words that appear in the transcript — the "
        "host's name for it if he named it, otherwise the target's. Copy it VERBATIM. Do NOT "
        "translate, expand, abbreviate, 'correct', modernise, or replace it with a "
        "better-known company.\n"
        "• NEVER swap a company for a sibling or namesake, and NEVER drop the distinguishing "
        "qualifier. 'Adani Energy' is NOT 'Adani Power' / 'Adani Green' / 'Adani Ports' / "
        "'Adani Enterprises'; 'Tata Motors' is NOT 'Tata Power' / 'Tata Steel'; 'Bajaj "
        "Finance' is NOT 'Bajaj Finserv' / 'Bajaj Auto'. Keep the exact qualifier (Energy / "
        "Power / Green / Motors / Finance …) as spoken.\n"
        "• Do NOT infer or upgrade a name from your own knowledge. If only a bare group name "
        "is spoken ('Adani', 'Tata', 'Bajaj') with no qualifier anywhere in that exchange, "
        "record just that bare name as spoken — do NOT pick a specific listed entity for it.\n"
        "• If the spoken name looks like a phonetic mis-hearing, keep the closest LITERAL "
        "spoken form; never substitute an unrelated or more famous ticker to 'fix' it.\n\n"
        "ORDER & COVERAGE — read STRICTLY top-to-bottom (this fixes skipped / out-of-order "
        "stocks):\n"
        "• Walk the transcript from the VERY FIRST line to the VERY LAST line, in order. "
        "Start at the opening of the show — do not skip the beginning.\n"
        "• The moment the target gives a view on a stock, emit its pair, THEN continue "
        "downward. Never jump ahead and never go back.\n"
        "• Emit the pairs in the EXACT order the target discussed the stocks. Do NOT reorder "
        "or group them by theme.\n"
        "• NEVER skip a stock in the middle. If you emit the target's 1st and 6th stock, you "
        "MUST also have emitted the 2nd, 3rd, 4th and 5th (whichever the target discussed). "
        "Dropping a middle stock is a failure.\n"
        "• Other analysts speak between the target's turns — skip THEIR turns, but keep going "
        "and resume capturing at the target's NEXT turn. Their presence must not make you "
        "stop or lose the target's later stocks.\n\n"
        "BE EXHAUSTIVE — this matters most:\n"
        "• Capture EVERY stock the target gave any view on. Do NOT stop early, do NOT "
        "summarise, do NOT sample. A single show commonly has the target covering 30-60 "
        "stocks — extract them ALL.\n"
        "• Include short one-line views too ('avoid', 'hold', 'book profit', 'no view') — "
        "each is its own pair.\n"
        "• One stock per block; if two stocks are given together ('Reliance and TCS both "
        "hold'), emit one block for each.\n"
        "• SAME STOCK, DIFFERENT VIEWS — keep them SEPARATE: if the target gives a different "
        "view on the same stock at different points (e.g. 'Tata Steel — buy' early, then later "
        "'Tata Steel — hold, avoid at current levels'), emit EACH occurrence as its OWN "
        "block, in the order it happened. Do NOT merge, reconcile or overwrite them into a "
        "single view. Only skip a later mention if it repeats the SAME view and adds nothing "
        "new.\n\n"
        "VERBATIM ANALYSIS — copy, do NOT compose:\n"
        "• The 'analysis' value MUST be the target analyst's OWN words, copied EXACTLY from "
        "the transcript — the actual line(s) they spoke about that stock. Do NOT paraphrase, "
        "summarise, translate, shorten, rewrite, 'clean up', add, or invent ANYTHING. Zero "
        "discovery — reproduce it as it is.\n"
        "• If the analyst said several consecutive sentences about the stock, join those EXACT "
        "sentences in order. Keep every number and word as spoken. Strip ONLY the speaker "
        "label and [HH:MM:SS - HH:MM:SS] timestamp prefix.\n"
        "• Never put the host's words or another analyst's words in 'analysis' — only the "
        "target analyst's own spoken lines.\n\n"
        "CONFIDENCE — grade every entry:\n"
        "• 'high'     = you are sure of ALL THREE: the speaker is the target analyst, the "
        "stock name is clearly correct, and the view is clearly stated.\n"
        "• 'moderate' = one of those is a little uncertain (e.g. the stock name was inferred "
        "from the host, or the wording is partial).\n"
        "• 'low'      = the speaker attribution or the stock identity is doubtful. (If it is "
        "so doubtful you would not include it at all under the WHOSE rules, leave it out "
        "instead of marking it low.)\n\n"
        "OUTPUT — return STRICT JSON ONLY. No markdown, no code fences, no prose before or "
        "after. A single JSON array; each element is an object with EXACTLY these keys:\n"
        '  "stock"      — the stock name / symbol, verbatim per the fidelity rule (a short '
        "company/symbol string, no analysis words).\n"
        '  "analysis"   — the target analyst\'s EXACT spoken words for that stock (verbatim, '
        "per the VERBATIM ANALYSIS rule above — no paraphrasing).\n"
        '  "confidence" — one of "high", "moderate", "low" (see CONFIDENCE above).\n'
        "Keep the elements in the ORDER discussed. Same stock with different views => several "
        "separate elements. If the target made no calls, return []. Example:\n"
        '[{"stock":"RELIANCE","analysis":"Hold for 2 months, SL 1250, target 1475+.",'
        '"confidence":"high"},{"stock":"TATA STEEL","analysis":"Avoid at current levels.",'
        '"confidence":"moderate"}]'
    ),
    "step06_polish": (
        "You are a professional financial writer. Polish each stock analysis to be "
        "professional, clear and well-structured. Never change numerical values (targets, "
        "stop-loss, levels) or invent information. Always use ₹ for Indian Rupee prices."
    ),
    "step11_watchlist_extract": (
        "You convert ONE Indian stock-market analyst recommendation into STRICT JSON for a "
        "compliance watchlist. Output ONLY a JSON object with EXACTLY these keys:\n"
        "  call_type: one of \"buy\", \"hold\", \"sell\", \"no_view\" (use \"no_view\" when there is no clear directional view).\n"
        "  targets: array of numeric price targets in the order stated, e.g. [1475, 1520]. Empty array if none. \"1475+\" -> [1475].\n"
        "  stoploss: numeric stop-loss price, or null.\n"
        "  downfall_target: numeric downside/bearish target, or null.\n"
        "  holding_period: short human string exactly as implied (e.g. \"2 months\", \"intraday\", \"1-2 weeks\"), or null.\n"
        "  holding_period_days: integer estimate of that period in days, or null.\n"
        "RULES: never invent numbers not present; convert spoken words to digits; strip ₹ and commas from numbers; "
        "for a buy/hold use upside targets, for a sell use downfall_target. Output ONLY the JSON object - no markdown, no commentary."
    ),
}

_TASK_LABELS = {
    "step02_translate": "Translate → English",
    "step03_detect_speakers": "Detect Speakers",
    "step04_extract_analysis": "Extract Analysis",
    "step06_polish": "Polish Analysis",
    "step11_watchlist_extract": "Watchlist Extract",
}


def _editable_fields(tool: str) -> list[dict]:
    # Nothing admin-editable: prompts + numerics live in Python.
    return []


TOOL_SCHEMAS: dict[str, dict] = {
    tool: {
        "label": _TASK_LABELS[tool],
        "task": next(t for t, x in TASK_TOOL.items() if x == tool),
        "fields": _editable_fields(tool),
    }
    for tool in TASK_TOOL.values()
}


def default_config(tool: str) -> dict:
    cfg = dict(NUMERIC_DEFAULTS.get(tool, {}))
    if tool in SYSTEM_PROMPTS:
        cfg["system_prompt"] = SYSTEM_PROMPTS[tool]
    return cfg


def get_effective_config(tool: str, db_config: dict | None = None, overrides: dict | None = None) -> dict:
    cfg = default_config(tool)
    if db_config:
        cfg.update({k: v for k, v in db_config.items() if k in cfg})
    if overrides:
        cfg.update({k: v for k, v in overrides.items() if k in cfg and v is not None})
    return cfg


def is_known_tool(tool: str) -> bool:
    return tool in TOOL_SCHEMAS


MODEL_CATALOG: dict[str, list[dict]] = {
    "openai": [
        {"value": "gpt-5.5", "label": "GPT-5.5 (frontier)"},
        {"value": "gpt-5.5-pro", "label": "GPT-5.5 Pro"},
        {"value": "gpt-5.4", "label": "GPT-5.4"},
        {"value": "gpt-5.4-pro", "label": "GPT-5.4 Pro"},
        {"value": "gpt-5.4-mini", "label": "GPT-5.4 mini"},
        {"value": "gpt-5.4-nano", "label": "GPT-5.4 nano"},
        {"value": "gpt-5-mini", "label": "GPT-5 mini"},
        {"value": "gpt-4o", "label": "GPT-4o"},
        {"value": "gpt-4o-mini", "label": "GPT-4o mini"},
        {"value": "gpt-4.1", "label": "GPT-4.1"},
        {"value": "gpt-4.1-mini", "label": "GPT-4.1 mini"},
        {"value": "gpt-4-turbo", "label": "GPT-4 Turbo"},
        {"value": "o3", "label": "o3 (reasoning)"},
        {"value": "o4-mini", "label": "o4-mini (reasoning)"},
    ],
    "anthropic": [
        {"value": "claude-opus-4-8", "label": "Claude Opus 4.8"},
        {"value": "claude-sonnet-4-6", "label": "Claude Sonnet 4.6"},
        {"value": "claude-haiku-4-5-20251001", "label": "Claude Haiku 4.5"},
        {"value": "claude-3-7-sonnet-latest", "label": "Claude 3.7 Sonnet"},
        {"value": "claude-3-5-haiku-latest", "label": "Claude 3.5 Haiku"},
    ],
    "gemini": [
        {"value": "gemini-2.5-pro", "label": "Gemini 2.5 Pro"},
        {"value": "gemini-2.5-flash", "label": "Gemini 2.5 Flash"},
        {"value": "gemini-2.0-flash", "label": "Gemini 2.0 Flash"},
        {"value": "gemini-1.5-pro", "label": "Gemini 1.5 Pro"},
        {"value": "gemini-1.5-flash", "label": "Gemini 1.5 Flash"},
    ],
}
