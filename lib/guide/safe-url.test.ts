import { test } from "node:test";
import assert from "node:assert/strict";
import { safeUrl } from "./safe-url";

test("safeUrl keeps http and https addresses", () => {
  assert.equal(safeUrl("https://api.slack.com/apps"), "https://api.slack.com/apps");
  assert.equal(safeUrl("http://example.com/a?b=c"), "http://example.com/a?b=c");
  assert.equal(safeUrl("  https://example.com  "), "https://example.com");
});

test("safeUrl drops every other kind of address", () => {
  for (const bad of ["javascript:alert(1)", " JavaScript:alert(1)", "data:text/html,<script>alert(1)</script>", "vbscript:x", "file:///etc/passwd", "/guides/x", "//evil.com", "https://", "", null, undefined])
    assert.equal(safeUrl(bad), null, String(bad));
});
