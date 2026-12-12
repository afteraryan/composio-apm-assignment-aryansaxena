import { Fragment, type ReactNode } from "react";
import { Ref } from "./Refs";

/**
 * A small, safe Markdown renderer for agent-written sections: paragraphs, "-" lists, "###" headings, **bold**,
 * `code`, ==figures== (durations, prices and counts, highlighted), [[3]] (proof numbers), [links](https://...),
 * **Name** (https://...) as a link on the name, and bare https addresses. It never renders raw HTML, and only http(s)
 * links become links.
 */
function inline(text: string, keyBase: string): ReactNode[] {
  const out: ReactNode[] = [];
  // Order matters: a bold name followed by its address in brackets, "**Miro MCP server** (https://mcp.miro.com)", is
  // one link on the name (writers often cite a product that way); then markdown links; then bare addresses.
  const re =
    /\*\*(?<bn>[^*]+)\*\*\s*\((?<bu>https?:\/\/[^\s)]+)\)|\[(?<lt>[^\]]+)\]\((?<lu>https?:\/\/[^)\s]+)\)|\*\*(?<b>[^*]+)\*\*|`(?<c>[^`]+)`|==(?<f>[^=\n]{1,60})==|\[\[(?<r>\d+)\]\]|(?<u>https?:\/\/[^\s<>"'`]*[^\s<>"'`.,;:!?)\]])/g;
  let last = 0;
  let k = 0;
  for (const m of text.matchAll(re)) {
    const g = m.groups ?? {};
    const at = m.index ?? 0;
    if (at > last) out.push(text.slice(last, at));
    const key = `${keyBase}-${k++}`;
    if (g.bn && g.bu)
      out.push(
        <a key={key} href={g.bu} target="_blank" rel="noreferrer">
          <strong>{g.bn}</strong>
        </a>,
      );
    else if (g.lt && g.lu)
      out.push(
        <a key={key} href={g.lu} target="_blank" rel="noreferrer">
          {inline(g.lt, `${key}-t`)}
        </a>,
      );
    else if (g.b) out.push(<strong key={key}>{g.b}</strong>);
    else if (g.c) out.push(<code key={key}>{g.c}</code>);
    else if (g.f) out.push(<mark key={key} className="fig">{g.f}</mark>);
    else if (g.r) out.push(<Ref key={key} n={Number(g.r)} />);
    else if (g.u)
      out.push(
        <a key={key} href={g.u} target="_blank" rel="noreferrer">
          {g.u.replace(/^https?:\/\/(www\.)?/, "")}
        </a>,
      );
    last = at + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Split a block into runs of list lines and runs of text lines, so "Intro:\n- a\n- b" becomes a paragraph and a list. */
function runs(lines: string[]): { list: boolean; lines: string[] }[] {
  const out: { list: boolean; lines: string[] }[] = [];
  for (const l of lines) {
    const list = /^\s*[-*] /.test(l);
    const last = out[out.length - 1];
    if (last && last.list === list) last.lines.push(l);
    else out.push({ list, lines: [l] });
  }
  return out;
}

export default function Markdown({ text }: { text: string }) {
  // Agents sometimes write the two characters "\n" instead of a line break: treat them as one.
  const blocks = text.replace(/\r/g, "").replace(/\\n/g, "\n").split(/\n{2,}/);
  return (
    <div className="md">
      {blocks.flatMap((b, i) =>
        runs(b.split("\n").filter((l) => l.trim())).map((r, k) => {
          const key = `${i}-${k}`;
          if (r.list)
            return (
              <ul key={key}>
                {r.lines.map((l, j) => (
                  <li key={j}>{inline(l.replace(/^\s*[-*] /, ""), `${key}-${j}`)}</li>
                ))}
              </ul>
            );
          const h = r.lines[0].match(/^#{1,4}\s+(.*)$/);
          if (h && r.lines.length === 1) return <h3 key={key}>{inline(h[1], key)}</h3>;
          return (
            <p key={key}>
              {r.lines.map((l, j) => (
                <Fragment key={j}>
                  {j > 0 && <br />}
                  {inline(l.replace(/^#{1,4}\s+/, ""), `${key}-${j}`)}
                </Fragment>
              ))}
            </p>
          );
        }),
      )}
    </div>
  );
}
