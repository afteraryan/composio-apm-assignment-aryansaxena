import { test } from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import Markdown from "./Markdown";
import RichText from "./RichText";

const html = (text: string) => renderToStaticMarkup(<Markdown text={text} />);

test("==text== renders as a key figure", () => {
  assert.equal(html("Review takes ==2 to 3 weeks== here."), '<div class="md"><p>Review takes <mark class="fig">2 to 3 weeks</mark> here.</p></div>');
});

test("text without == markers renders as before", () => {
  assert.equal(html("A **bold** `code` [link](https://example.com) a == b"), '<div class="md"><p>A <strong>bold</strong> <code>code</code> <a href="https://example.com" target="_blank" rel="noreferrer">link</a> a == b</p></div>');
});

test("== markers inside a list item", () => {
  assert.equal(html("- Fee: ==$540== a year"), '<div class="md"><ul><li>Fee: <mark class="fig">$540</mark> a year</li></ul></div>');
});

test("a screen name in bold marks in plain guide text shows as bold, not with asterisks", () => {
  assert.equal(renderToStaticMarkup(<RichText text="Not the **Allow** screen; check client_id." />), "Not the <strong>Allow</strong> screen; check <code>client_id</code>.");
});

test("a bold name followed by its address in brackets is one link on the name", () => {
  assert.equal(
    html("**Miro MCP server** (https://mcp.miro.com). It gives an AI tool access."),
    '<div class="md"><p><a href="https://mcp.miro.com" target="_blank" rel="noreferrer"><strong>Miro MCP server</strong></a>. It gives an AI tool access.</p></div>',
  );
});

test("a bare address becomes a link, without a trailing full stop", () => {
  assert.equal(html("See https://developers.miro.com/docs/miro-mcp."), '<div class="md"><p>See <a href="https://developers.miro.com/docs/miro-mcp" target="_blank" rel="noreferrer">developers.miro.com/docs/miro-mcp</a>.</p></div>');
});
