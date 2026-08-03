"""Shared TARGET-ANALYST identity block for the AI targeting steps (3 & 4).

The whole reason a specific analyst gets over- / under-captured is identity: on a
multi-analyst show the target almost never says their own name — they are known
only by how OTHERS address them ("Mr Halder, your view?" → the person who answers
IS Halder). So both the speaker-labelling step (3) and the extraction step (4)
must be handed *every* way that person may be referred to, and told to match with
or without honorifics and across phonetic spelling variants.

`identity_block()` renders one consistent, model-facing block used verbatim by
both steps so their notions of "who is the target" can never drift apart.
"""
from __future__ import annotations

import re

# Address words the host uses around a name — stripped so we key on the name.
_HONORIFICS = {
    "mr", "mrs", "ms", "dr", "shri", "sri", "smt", "sir", "madam", "mem", "maam",
    "ji", "jee", "sahab", "saheb", "sahib", "saab", "bhai", "bhaiya", "bhaiyya",
    "garu", "guru", "prof", "professor", "the", "shree", "shrimati", "kumar",
}


def parse_aliases(raw) -> list[str]:
    """Split the analyst's admin-configured aliases into a clean list."""
    if not raw:
        return []
    items = list(raw) if isinstance(raw, (list, tuple)) else str(raw).split(",")
    return [a.strip() for a in items if a and a.strip()]


def _clean_token(tok: str) -> str:
    return re.sub(r"[^\w]", "", tok, flags=re.UNICODE).strip()


def name_parts(target: str, aliases: list[str] | None = None) -> list[str]:
    """Individual identifying tokens (first name, surname, alias words) with
    honorifics removed — the anchors the host actually uses when handing over.

    A multi-analyst target ("Pradip Halder; Anil Singhvi") contributes every
    name's parts, so each targeted person is independently recognisable.
    """
    parts: list[str] = []
    seen: set[str] = set()
    sources = list(re.split(r"[;,/]", target or "")) + list(aliases or [])
    for src in sources:
        for tok in (src or "").split():
            t = _clean_token(tok)
            if len(t) < 2 or t.lower() in _HONORIFICS:
                continue
            key = t.lower()
            if key not in seen:
                seen.add(key)
                parts.append(t)
    return parts


def identity_block(target: str, aliases: list[str] | None = None) -> str:
    """A ready-to-prepend block describing exactly who the target analyst is and
    how to recognise them by name. Shared by steps 3 and 4."""
    target = (target or "").strip()
    aliases = aliases or []
    alias_line = ", ".join(a for a in aliases if a) or "(none configured)"
    parts = name_parts(target, aliases)
    parts_line = ", ".join(parts) or "(derive from the full name above)"
    return (
        "TARGET ANALYST — the ONE person (or people) whose stock calls matter. On "
        "a multi-analyst show the target rarely says their own name, so identify "
        "them by how OTHERS (usually the host) address them:\n"
        f"  • Full name(s): {target or '(unspecified — treat the firm analyst as target)'}\n"
        f"  • Aliases     : {alias_line}\n"
        f"  • Name parts  : {parts_line}\n"
        "  A speaker IS the target when a spoken name matches the full name, any "
        "alias, or ANY single name-part above — with or without honorifics "
        "(Mr, Shri, Sri, Dr, ji, sahab, sir, bhai, garu, madam, …) and allowing "
        "for transcription / phonetic spelling variants (e.g. Haldar≈Halder, "
        "Pradeep≈Pradip, Singhania≈Singhvi).\n"
    )
