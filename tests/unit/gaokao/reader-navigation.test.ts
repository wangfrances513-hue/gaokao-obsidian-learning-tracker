import { navigationRows, selectRows } from "src/ui/reader-navigation";
import type { Link } from "src/ui/structure";

const available = (ref: Link) => ref.path.startsWith("notes/");
const outline = [
    "## Intro",
    "第一章 Vectors：",
    "|1|[[book/a.pdf#page=5]] [[notes/a]] [[book/a.pdf#page=6]]|",
    "|10|[[book/b.pdf#page=10]]|",
    "## Next",
    "[[ambiguous]]",
    "[[notes/a]]",
].join("\n");

test("a table row can retain a note and two distinct page targets", () => {
    const rows = navigationRows(outline, true);
    expect(rows).toHaveLength(4);
    expect(rows[0].other?.path).toBe("notes/a.md");
    expect(rows[0].ref.mark).toBe("page=5");
    expect(rows[0].additional?.map((x) => x.mark)).toEqual(["page=6"]);
    expect(rows[2].group).toBe("Next");
    expect(rows[2].ref.path).toBe("");
});

test("exact lecture number excludes lecture ten, including when a PDF is unavailable", () => {
    const rows = navigationRows(outline, true);
    expect(selectRows(rows, true, "1", [], available)).toEqual([rows[0]]);
    expect(selectRows(rows, true, "Vectors", [], available)).toEqual(rows.slice(0, 2));
    expect(selectRows(rows, true, "", [], available)).toEqual(rows);
});

test("a directory preserves repeated and unresolved references and restores search order", () => {
    const rows = navigationRows("[[missing]] [[notes/a]] [[notes/a]]", false);
    expect(selectRows(rows, false, "", rows.slice(1), available)).toEqual([
        rows[1],
        rows[2],
        rows[0],
    ]);
    expect(selectRows(rows, false, "missing", [], available)).toEqual(rows);
    expect(selectRows(rows, false, "absent", [], available)).toEqual([]);
});

test("a usable alternate note keeps a row out of the unresolved suffix", () => {
    const rows = navigationRows(outline, true).slice(0, 1);
    expect(selectRows(rows, false, "", rows, available)).toHaveLength(1);
});

test("a matching alphabetic code wins over text and missing numbers stay empty", () => {
    const rows = navigationRows("|ABC|[[notes/one]]|\n|10|ABC [[notes/two]]|", true);
    expect(selectRows(rows, true, "ABC", [], available)).toEqual([rows[0]]);
    expect(selectRows(rows, true, "1", [], available)).toEqual([]);
});
