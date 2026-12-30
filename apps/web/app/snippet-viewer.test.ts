import { describe, expect, it } from "vitest";
import { highlightedLines } from "./snippet-viewer";

describe("highlightedLines", () => {
  // Wrap shows each line beside its own number, so the coloured HTML is cut at line breaks. A comment or string that
  // runs over several lines must keep its colour on every line, and no line may leave a span open into the next.
  it("closes a colour at a line's end and opens it again on the next", () => {
    const html = 'a <span class="hljs-comment">/* one\ntwo */</span> b\nc';
    expect(highlightedLines(html)).toEqual(['a <span class="hljs-comment">/* one</span>', '<span class="hljs-comment">two */</span> b', "c"]);
  });

  it("keeps nested colours and a plain text's lines as they are", () => {
    expect(highlightedLines('<span class="x"><span class="y">1\n2</span>3</span>')).toEqual(['<span class="x"><span class="y">1</span></span>', '<span class="x"><span class="y">2</span>3</span>']);
    expect(highlightedLines("one\n\ntwo")).toEqual(["one", "", "two"]);
  });
});
