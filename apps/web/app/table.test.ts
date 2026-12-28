import { describe, expect, it } from "vitest";
import { MAX_TABLE_ROWS, layTable, parseTable, readTable, separatorOf } from "./table";

// The table viewer must show what a spreadsheet would: a cell is only split where the file means it, or rows go wrong.
describe("parseTable", () => {
  it("keeps the separator, a doubled quote and a line break inside a quoted cell", () => {
    const t = parseTable('name,note\n"Smith, J","said ""hi""\nthen left"\n', ",");
    expect(t.head).toEqual(["name", "note"]);
    expect(t.rows).toEqual([["Smith, J", 'said "hi"\nthen left']]);
  });

  it("reads Windows line endings as one break, not an empty row between", () => {
    expect(parseTable("a,b\r\n1,2\r\n3,4\r\n", ",").rows).toEqual([["1", "2"], ["3", "4"]]);
  });

  it("splits a .tsv on tabs, leaving commas in its cells", () => {
    expect(separatorOf("Data.TSV")).toBe("\t");
    expect(parseTable("a\tb\n1,5\t2\n", "\t").rows).toEqual([["1,5", "2"]]);
  });

  it("keeps ragged rows as they are and drops blank ones", () => {
    const t = parseTable("a,b,c\n1\n\n , \n1,2,3,4", ",");
    expect(t.rows).toEqual([["1"], ["1", "2", "3", "4"]]);
    expect(layTable(t).columns).toBe(4);
  });

  it("shows the first 5,000 rows and says there are more", () => {
    const many = "h\n" + Array.from({ length: MAX_TABLE_ROWS + 3 }, (_, i) => i).join("\n");
    const t = parseTable(many, ",");
    expect(t.rows.length).toBe(MAX_TABLE_ROWS);
    expect(t.more).toBe(true);
    const exact = parseTable("h\n" + Array.from({ length: MAX_TABLE_ROWS }, (_, i) => i).join("\n"), ",");
    expect(exact.more).toBe(false);
  });
});

describe("readTable", () => {
  it("drops a byte-order mark, so the first heading isn't hidden behind one", () => {
    const bytes = new TextEncoder().encode('﻿"id",name\n1,a');
    expect(readTable(bytes, ",", false).head).toEqual(["id", "name"]);
  });

  it("leaves out the partial last line of a file cut short", () => {
    const t = readTable(new TextEncoder().encode("a,b\n1,2\n3,"), ",", true);
    expect(t.rows).toEqual([["1", "2"]]);
    expect(t.cut).toBe(true);
  });
});

describe("layTable", () => {
  it("lines up a column of mostly numbers on the right, as a spreadsheet does", () => {
    const t = layTable(parseTable("name,price\na,1\nb,\"1,200.50\"\nc,-3e2\nd,n/a\ne,7", ","));
    expect(t.numeric).toEqual([false, true]);
  });

  it("sizes columns to their longest cell, within limits", () => {
    const t = layTable(parseTable(`a,b,c\nx,${"y".repeat(20)},${"z".repeat(100)}`, ","));
    expect(t.widths).toEqual([72, 188, 260]);
  });
});
