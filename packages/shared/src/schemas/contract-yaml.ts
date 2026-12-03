// Test support: a parser for the YAML subset `docs/api/openapi.yaml` uses, so unit tests can compare the shared
// schemas with the contract structurally (T4-08). No YAML library is a dependency of @tenzen/shared. Supported:
// block mappings and sequences, `key:` followed by a same-indent sequence, flow sequences of scalars, `{}` and `[]`,
// double- and single-quoted scalars, plain scalars (null, booleans, numbers, strings), `|` / `>` block scalars and
// full-line comments. Anything else throws, so an unsupported construct fails the test loudly instead of mis-parsing.
// Not used by shipped code.

type Line = { indent: number; text: string; no: number };

export function parseContractYaml(source: string): unknown {
  const raw = source.split("\n");
  const lines: Line[] = [];
  raw.forEach((l, i) => {
    const t = l.trimEnd();
    if (!t.trim() || t.trim().startsWith("#")) return;
    lines.push({ indent: t.length - t.trimStart().length, text: t.trimStart(), no: i });
  });
  let pos = 0;

  function fail(msg: string, line?: Line): never {
    throw new Error(
      `contract-yaml: ${msg}${line ? ` (line ${line.no + 1}: ${line.text.slice(0, 60)})` : ""}`,
    );
  }

  function scalar(s: string, line: Line): unknown {
    const v = s.trim();
    if (v.startsWith('"')) {
      if (!v.endsWith('"') || v.length < 2) fail("unterminated double-quoted scalar", line);
      return JSON.parse(v.replace(/\\\//g, "/"));
    }
    if (v.startsWith("'")) {
      if (!v.endsWith("'") || v.length < 2) fail("unterminated single-quoted scalar", line);
      return v.slice(1, -1).replace(/''/g, "'");
    }
    if (v === "{}") return {};
    if (v === "[]") return [];
    if (v.startsWith("[")) {
      if (!v.endsWith("]")) fail("multi-line flow sequence", line);
      return splitFlow(v.slice(1, -1), line).map((x) => scalar(x, line));
    }
    if (v.startsWith("{")) fail("flow mapping", line);
    if (v === "null" || v === "~") return null;
    if (v === "true") return true;
    if (v === "false") return false;
    if (/^-?\d+$/.test(v)) return Number(v);
    if (/^-?\d+\.\d+([eE][-+]?\d+)?$/.test(v)) return Number(v);
    return v.replace(/\s+#.*$/, "");
  }

  function splitFlow(s: string, line: Line): string[] {
    const out: string[] = [];
    let cur = "";
    let quote: string | null = null;
    for (let i = 0; i < s.length; i++) {
      const c = s[i]!;
      if (quote) {
        cur += c;
        if (c === "\\" && quote === '"') cur += s[++i] ?? "";
        else if (c === quote) quote = null;
      } else if (c === '"' || c === "'") {
        quote = c;
        cur += c;
      } else if (c === ",") {
        out.push(cur);
        cur = "";
      } else if (c === "[" || c === "{") fail("nested flow collection", line);
      else cur += c;
    }
    if (cur.trim()) out.push(cur);
    return out.map((x) => x.trim()).filter((x) => x.length > 0);
  }

  /** Splits `key: rest` (key plain or quoted); null when the text is not a mapping entry. */
  function keyValue(text: string): [string, string] | null {
    let key: string;
    let rest: string;
    if (text.startsWith('"') || text.startsWith("'")) {
      const q = text[0]!;
      let i = 1;
      while (i < text.length && text[i] !== q) i += text[i] === "\\" ? 2 : 1;
      if (text[i + 1] !== ":") return null;
      key = q === '"' ? JSON.parse(text.slice(0, i + 1)) : text.slice(1, i);
      rest = text.slice(i + 2);
    } else {
      const m = /^([^\s"'#][^:]*?):(?: (.*))?$/.exec(text);
      if (!m) return null;
      key = m[1]!;
      rest = m[2] === undefined ? "" : ` ${m[2]}`;
    }
    if (rest !== "" && !rest.startsWith(" ")) return null;
    return [key, rest.trim()];
  }

  function blockScalar(indicator: string, parentIndent: number): string {
    // Raw lines (blank lines kept) more indented than the parent.
    const startNo = lines[pos - 1]!.no + 1;
    const body: string[] = [];
    let no = startNo;
    while (no < raw.length) {
      const l = raw[no]!;
      if (l.trim() && l.length - l.trimStart().length <= parentIndent) break;
      body.push(l);
      no++;
    }
    while (pos < lines.length && lines[pos]!.no < no) pos++;
    while (body.length && !body[body.length - 1]!.trim()) body.pop();
    const ind = Math.min(
      ...body.filter((l) => l.trim()).map((l) => l.length - l.trimStart().length),
    );
    const text = body.map((l) => l.slice(ind));
    const folded = indicator.startsWith(">");
    let out = folded
      ? text.reduce(
          (acc, l, i) => (i === 0 ? l : acc + (l === "" || text[i - 1] === "" ? "\n" : " ") + l),
          "",
        )
      : text.join("\n");
    if (folded) out = out.replace(/\n\n/g, "\n");
    return indicator.endsWith("-") ? out : `${out}\n`;
  }

  function value(rest: string, line: Line, indent: number): unknown {
    if (rest === "") {
      const next = lines[pos];
      if (!next) return null;
      if (next.indent > indent) return node(next.indent);
      if (next.indent === indent && next.text.startsWith("- ")) return seq(indent);
      if (next.indent === indent && next.text === "-") return seq(indent);
      return null;
    }
    if (/^[|>][-+]?$/.test(rest)) return blockScalar(rest, indent);
    return scalar(rest, line);
  }

  function map(indent: number, first?: [string, string, Line]): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    if (first) out[first[0]] = value(first[1], first[2], indent);
    while (
      pos < lines.length &&
      lines[pos]!.indent === indent &&
      !lines[pos]!.text.startsWith("- ")
    ) {
      const line = lines[pos]!;
      const kv = keyValue(line.text);
      if (!kv) fail("expected a mapping entry", line);
      pos++;
      if (kv[0] in out) fail(`duplicate key ${kv[0]}`, line);
      out[kv[0]] = value(kv[1], line, indent);
    }
    if (pos < lines.length && lines[pos]!.indent > indent)
      fail("unexpected indentation", lines[pos]);
    return out;
  }

  function seq(indent: number): unknown[] {
    const out: unknown[] = [];
    while (
      pos < lines.length &&
      lines[pos]!.indent === indent &&
      (lines[pos]!.text.startsWith("- ") || lines[pos]!.text === "-")
    ) {
      const line = lines[pos]!;
      pos++;
      const rest = line.text === "-" ? "" : line.text.slice(2);
      if (rest === "") {
        out.push(
          pos < lines.length && lines[pos]!.indent > indent ? node(lines[pos]!.indent) : null,
        );
        continue;
      }
      const kv = rest.startsWith("[") || rest.startsWith("{") ? null : keyValue(rest);
      if (kv) {
        // `- key: value` opens a mapping whose entries sit at the column of `key`.
        out.push(map(indent + 2, [kv[0], kv[1], line]));
      } else out.push(scalar(rest, line));
    }
    return out;
  }

  function node(indent: number): unknown {
    const line = lines[pos]!;
    if (line.text.startsWith("- ") || line.text === "-") return seq(indent);
    return map(indent);
  }

  const doc = node(0);
  if (pos < lines.length) fail("trailing content", lines[pos]);
  return doc;
}
