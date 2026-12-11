"""A deliberately tiny YAML subset reader.

Supports what this repo and the source metadata use:
  - top-level `key: value` lines (quoted or bare values, trailing `# comments`)
  - indented lines and `- item` lines under a key are ignored by `parse_flat`
  - `parse_records` reads a top-level list of maps with scalar values and
    inline `[a, b, c]` lists, plus `- ` items under a nested key.
It is not a general YAML parser and refuses nothing silently that matters:
unknown shapes are skipped, never guessed.
"""
import re

_KEY = re.compile(r"^([A-Za-z_][\w-]*)\s*:\s*(.*)$")


def strip_comment(value):
    """Remove a trailing ` # comment`, ignoring # inside quotes."""
    out = []
    quote = None
    prev = " "
    for ch in value:
        if quote:
            out.append(ch)
            if ch == quote:
                quote = None
        else:
            if ch in "\"'":
                quote = ch
                out.append(ch)
            elif ch == "#" and prev in " \t":
                break
            else:
                out.append(ch)
        prev = ch
    return "".join(out).strip()


def unquote(value):
    value = value.strip()
    if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
        inner = value[1:-1]
        if value[0] == '"':
            inner = inner.replace('\\"', '"').replace("\\\\", "\\")
        return inner
    return value


def parse_scalar(raw):
    raw = strip_comment(raw)
    if raw.startswith("[") and raw.endswith("]"):
        return [unquote(p) for p in _split_inline(raw[1:-1]) if p.strip()]
    return unquote(raw)


def _split_inline(body):
    parts, cur, quote = [], [], None
    for ch in body:
        if quote:
            cur.append(ch)
            if ch == quote:
                quote = None
        elif ch in "\"'":
            quote = ch
            cur.append(ch)
        elif ch == ",":
            parts.append("".join(cur).strip())
            cur = []
        else:
            cur.append(ch)
    parts.append("".join(cur).strip())
    return parts


def parse_flat(text):
    """Top-level scalar keys only. Block scalars (`>`, `|`) yield ''."""
    result = {}
    for line in text.splitlines():
        if not line or line[0] in " \t-#":
            continue
        m = _KEY.match(line)
        if m:
            result[m.group(1)] = parse_scalar(m.group(2))
    return result


def parse_records(text):
    """A top-level list of maps:

        - id: baptism
          name: Baptism
          cues: [baptism, baptize]
    """
    records, cur = [], None
    for line in text.splitlines():
        if not line.strip() or line.lstrip().startswith("#"):
            continue
        if line.startswith("- "):
            cur = {}
            records.append(cur)
            line = "  " + line[2:]
        if cur is None:
            continue
        m = _KEY.match(line.strip())
        if m and line.startswith("  "):
            cur[m.group(1)] = parse_scalar(m.group(2))
    return records
