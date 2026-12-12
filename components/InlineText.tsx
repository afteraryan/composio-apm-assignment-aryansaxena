import { Fragment } from "react";
import { parseInline } from "@/lib/guide/inline";
import { Ref } from "./Refs";

/** Step text in the inline markup of lib/guide/inline.ts: bold UI names, grey example labels, links that open a new tab. */
export default function InlineText({ text }: { text: string }) {
  return (
    <>
      {parseInline(text).map((p, i) =>
        p.kind === "bold" ? (
          <b key={i}>{p.text}</b>
        ) : p.kind === "example" ? (
          <span key={i} className="ic">
            {p.text}
          </span>
        ) : p.kind === "ref" ? (
          <Ref key={i} n={p.n} />
        ) : p.kind === "link" ? (
          <a key={i} className="url" href={p.url} target="_blank" rel="noreferrer">
            {p.text}
          </a>
        ) : (
          <Fragment key={i}>{p.text}</Fragment>
        ),
      )}
    </>
  );
}
