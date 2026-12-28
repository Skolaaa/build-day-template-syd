// The pure parts of the import: reading a zip, the Day One and Markdown
// dialects, and the round trip through our own export format. The runner
// talks to server functions and is driven in a browser instead.
import { describe, expect, test } from "bun:test";
import { mediaPath, pageMarkdown, pagePath } from "../export/format";
import { crc32, memorySink, ZipWriter } from "../export/zip-write";
import { parseFrontMatter, serializeFrontMatter } from "../frontmatter";
import { localDateAndHour, unescapeDayOne } from "./dayone";
import { planImport } from "./detect";
import { dateOf, resolveRelative } from "./markdown";
import { fitPage, sortPages, splitLeadingHeading } from "./plan";
import {
  type ImportFile,
  type ImportSource,
  openSource,
  stripCommonRoot,
} from "./source";
import { readZip } from "./zip-read";

function fileOf(
  path: string,
  content: string | Uint8Array,
  type = ""
): ImportFile {
  const blob = new Blob([content as BlobPart], { type });
  return {
    blob: () => Promise.resolve(blob),
    path,
    size: blob.size,
    text: () => blob.text(),
  };
}

function sourceOf(
  files: ImportFile[],
  kind: ImportSource["kind"] = "folder"
): ImportSource {
  return { files, kind, name: "test" };
}

const PNG = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3,
]);

describe("zip", () => {
  test("crc32 matches the reference value for 'hello'", () => {
    expect(crc32(new TextEncoder().encode("hello"))).toBe(0x36_10_a6_86);
  });

  test("a streamed zip reads back entry for entry", async () => {
    const sink = memorySink();
    const zip = new ZipWriter(sink.stream);
    await zip.add("pages/2024/2024-03-01.md", "# A day\n\nRain.\n");
    await zip.add("media/2024-03-01/a.png", PNG);
    await zip.add("empty.txt", "");
    await zip.close();
    const entries = await readZip(sink.blob());
    expect(entries.map((e) => [e.path, e.size])).toEqual([
      ["pages/2024/2024-03-01.md", 15],
      ["media/2024-03-01/a.png", PNG.length],
      ["empty.txt", 0],
    ]);
    expect(await (await entries[0]?.blob())?.text()).toBe("# A day\n\nRain.\n");
    expect(
      new Uint8Array(
        (await (await entries[1]?.blob())?.arrayBuffer()) ?? new ArrayBuffer(0)
      )
    ).toEqual(PNG);
  });

  test("a deflated zip made elsewhere inflates", async () => {
    // Built with Python's zipfile (ZIP_DEFLATED): one file, hello.txt = "hello hello hello hello\n".
    const zipHex =
      "504b0304140000000800e69e9c5d0088590b0b000000180000000900000068656c6c6f2e747874cb48cdc9c957c84027b900504b01021403140000000800e69e9c5d0088590b0b0000001800000009000000000000000000000080010000000068656c6c6f2e747874504b0506000000000100010037000000320000000000";
    const bytes = Uint8Array.from(zipHex.match(/../g) ?? [], (h) =>
      Number.parseInt(h, 16)
    );
    const [entry] = await readZip(new Blob([bytes]));
    expect(entry?.path).toBe("hello.txt");
    expect(await (await entry?.blob())?.text()).toBe(
      "hello hello hello hello\n"
    );
  });

  test("a source made from one zip strips the shared top folder", async () => {
    const sink = memorySink();
    const zip = new ZipWriter(sink.stream);
    await zip.add("Export/Journal.json", "{}");
    await zip.add("Export/photos/a.jpeg", PNG);
    await zip.close();
    const file = new File([sink.blob()], "export.zip", {
      type: "application/zip",
    });
    const source = await openSource([{ file, path: file.name }]);
    expect(source.kind).toBe("zip");
    expect(source.files.map((f) => f.path)).toEqual([
      "Journal.json",
      "photos/a.jpeg",
    ]);
    expect(stripCommonRoot(["a.md", "b.md"])("a.md")).toBe("a.md");
  });
});

describe("front matter", () => {
  test("round-trips scalars, quoted strings and lists", () => {
    const text = serializeFrontMatter({
      created: "2024-03-01T21:04:00.000Z",
      date: "2024-03-01",
      mood: 4,
      tags: ["walks", "the dog", 'say "hi"'],
      title: "Rain: on the skylight",
    });
    const { body, data } = parseFrontMatter(`${text}Body here.\n`);
    expect(body).toBe("Body here.\n");
    expect(data).toEqual({
      created: "2024-03-01T21:04:00.000Z",
      date: "2024-03-01",
      mood: "4",
      tags: ["walks", "the dog", 'say "hi"'],
      title: "Rain: on the skylight",
    });
  });

  test("reads flow lists and an Obsidian style block", () => {
    const { data, body } = parseFrontMatter(
      "---\ntags: [a, b]\naliases:\n  - one\n  - 'two'\ndate: 2024-01-02\n---\n\nText"
    );
    expect(data.tags).toEqual(["a", "b"]);
    expect(data.aliases).toEqual(["one", "two"]);
    expect(data.date).toBe("2024-01-02");
    expect(body).toBe("\nText");
    expect(parseFrontMatter("no matter").data).toEqual({});
  });
});

describe("Day One", () => {
  test("escapes come out of prose but stay where they mark structure", () => {
    expect(
      unescapeDayOne("Walked the dog\\. It was fine \\(mostly\\)\\!")
    ).toBe("Walked the dog. It was fine (mostly)!");
    expect(unescapeDayOne("\\- not a list\nmid\\-line dash")).toBe(
      "\\- not a list\nmid-line dash"
    );
    expect(unescapeDayOne("\\# not a heading")).toBe("\\# not a heading");
  });

  test("the local date follows the entry's own time zone", () => {
    expect(
      localDateAndHour("2024-03-01T23:30:00Z", "Australia/Sydney")
    ).toEqual({
      date: "2024-03-02",
      hour: 10,
    });
    expect(localDateAndHour("2024-03-01T23:30:00Z", "Nowhere/Invalid")).toEqual(
      {
        date: "2024-03-01",
        hour: 23,
      }
    );
    expect(localDateAndHour("not a date", "UTC")).toBeNull();
  });

  test("plans pages, titles, tags and media from a journal", async () => {
    const journal = {
      entries: [
        {
          creationDate: "2024-03-01T09:15:00Z",
          photos: [{ identifier: "P1", md5: "ABCDEF", type: "jpeg" }],
          starred: true,
          tags: ["Walks"],
          text: "# The river path\n\nHawthorn out\\. Water high\\.\n\n![](dayone-moment://P1)\n",
          timeZone: "Europe/London",
          uuid: "U1",
        },
        {
          audios: [{ identifier: "A1", md5: "aaaa", type: "m4a" }],
          creationDate: "2024-03-01T20:00:00Z",
          text: "Later that day\\.",
          timeZone: "Europe/London",
          uuid: "U2",
          videos: [{ identifier: "V1", md5: "ffff", type: "mp4" }],
        },
        { text: "No date", uuid: "U3" },
      ],
      metadata: { version: "1.0" },
    };
    const source = sourceOf(
      [
        fileOf("Journal.json", JSON.stringify(journal)),
        fileOf("photos/abcdef.jpeg", PNG),
        fileOf("audios/aaaa.m4a", PNG),
      ],
      "zip"
    );
    const plan = await planImport(source);
    expect(plan.dialect).toBe("dayone");
    const [first, second] = plan.pages;
    expect(first).toMatchObject({
      body: "Hawthorn out. Water high.",
      date: "2024-03-01",
      source: "dayone:U1",
      tags: ["Walks", "starred"],
      title: "The river path",
      writtenHour: 9,
    });
    expect(
      first?.media.map((m) => [m.source, m.contentType, m.file.path])
    ).toEqual([["dayone:abcdef", "image/jpeg", "photos/abcdef.jpeg"]]);
    expect(second?.body).toBe("Later that day.");
    expect(second?.media).toEqual([]);
    expect(plan.skipped.map((s) => s.path)).toEqual(["ffff.mp4", "U2", "U3"]);
  });
});

describe("Markdown folder", () => {
  test("dates come from the file name, then the front matter", () => {
    expect(dateOf("daily/2024-03-01 Friday.md", {})).toBe("2024-03-01");
    expect(dateOf("notes/20240301.md", {})).toBe("2024-03-01");
    expect(dateOf("notes/rain.md", { date: "2024-03-01T21:00:00Z" })).toBe(
      "2024-03-01"
    );
    expect(dateOf("notes/2024-02-30.md", {})).toBeNull();
    expect(
      resolveRelative("pages/2024/x.md", "../../media/2024-03-01/a%20b.png")
    ).toBe("media/2024-03-01/a b.png");
  });

  test("a vault of daily notes becomes pages with their images attached", async () => {
    const source = sourceOf([
      fileOf(
        "Daily/2024-03-01.md",
        "---\ntags: [walks, dog]\nmood: 4\n---\n# A slow morning\n\nRain on the skylight.\n\n![[sky.png|The skylight]]\n\nMore after.\n"
      ),
      fileOf(
        "Daily/2024-03-02.md",
        "Plain note, no front matter.\n\n![photo](../attachments/missing.png)\n"
      ),
      fileOf("Daily/Untitled.md", "No date here."),
      fileOf("attachments/sky.png", PNG),
      fileOf("attachments/doc.pdf", PNG),
    ]);
    const plan = await planImport(source);
    expect(plan.dialect).toBe("markdown");
    expect(plan.pages).toHaveLength(2);
    const [first, second] = plan.pages;
    expect(first).toMatchObject({
      body: "Rain on the skylight.\n\nMore after.",
      date: "2024-03-01",
      mood: 4,
      source: "md:Daily/2024-03-01.md",
      tags: ["walks", "dog"],
      title: "A slow morning",
    });
    expect(first?.media[0]).toMatchObject({
      caption: "The skylight",
      contentType: "image/png",
      source: "md:attachments/sky.png",
    });
    expect(second?.body).toBe(
      "Plain note, no front matter.\n\n![photo](../attachments/missing.png)"
    );
    expect(plan.skipped.map((s) => s.path)).toEqual(["Daily/Untitled.md"]);
  });

  test("an export from the shelf comes back with its volumes and settings", async () => {
    const entry = {
      body: "Written here.\n\nSecond paragraph.",
      createdAt: "2024-03-01T21:04:00.000Z",
      date: "2024-03-01",
      id: "0123456789abcdef01234567",
      media: [
        {
          bytes: 11,
          caption: "A still",
          contentType: "image/png" as const,
          createdAt: "2024-03-01T21:05:00.000Z",
          id: "m1",
          key: "users/u/0123456789abcdef01234567/aaaa.png",
          kind: "image" as const,
        },
      ],
      mood: 3 as const,
      tags: ["walks"],
      title: "The river path",
      updatedAt: "2024-03-02T08:00:00.000Z",
      words: 5,
    };
    const markdown = pageMarkdown(entry);
    expect(markdown).toBe(
      [
        "---",
        'created: "2024-03-01T21:04:00.000Z"',
        "date: 2024-03-01",
        "mood: 3",
        "tags:",
        "  - walks",
        "title: The river path",
        'updated: "2024-03-02T08:00:00.000Z"',
        "---",
        "Written here.",
        "",
        "Second paragraph.",
        "",
        "![A still](../../media/2024-03-01/aaaa.png)",
        "",
      ].join("\n")
    );
    const source = sourceOf(
      [
        fileOf(pagePath(entry.date), markdown),
        fileOf(mediaPath(entry.date, entry.media[0] as never), PNG),
        fileOf(
          "volumes.json",
          JSON.stringify([
            {
              color: "#3f5b52",
              periodKey: "2024",
              subtitle: null,
              title: "The Move",
            },
          ])
        ),
        fileOf(
          "settings.json",
          JSON.stringify({ shelfOrder: "oldest", volumePeriod: "year" })
        ),
        fileOf(
          "manifest.json",
          JSON.stringify({ app: "life-on-a-shelf", version: 1 })
        ),
      ],
      "zip"
    );
    const plan = await planImport(source);
    expect(plan.dialect).toBe("shelf");
    expect(plan.pages[0]).toMatchObject({
      body: entry.body,
      date: "2024-03-01",
      mood: 3,
      tags: ["walks"],
      title: "The river path",
      writtenHour: 21,
    });
    expect(plan.pages[0]?.media[0]).toMatchObject({
      caption: "A still",
      contentType: "image/png",
    });
    expect(plan.volumes).toEqual([
      {
        color: "#3f5b52",
        periodKey: "2024",
        subtitle: null,
        title: "The Move",
      },
    ]);
    expect(plan.settings).toEqual({
      shelfOrder: "oldest",
      volumePeriod: "year",
    });
  });

  test("nothing recognisable is said plainly", async () => {
    await expect(
      planImport(sourceOf([fileOf("photo.jpg", PNG)]))
    ).rejects.toThrow("looked like a journal");
  });
});

describe("plan helpers", () => {
  test("a leading heading is the title", () => {
    expect(splitLeadingHeading("\n# Title here\n\nBody.")).toEqual({
      body: "Body.",
      title: "Title here",
    });
    expect(splitLeadingHeading("**Bold title**\nBody.")).toEqual({
      body: "Body.",
      title: "Bold title",
    });
    expect(splitLeadingHeading("Just body.")).toEqual({
      body: "Just body.",
      title: "",
    });
  });

  test("pages are fitted to the shelf's limits and sorted by day and hour", () => {
    const warnings: string[] = [];
    const page = fitPage(
      {
        body: "x".repeat(100_010),
        date: "2024-03-01",
        media: [],
        mood: null,
        source: "s",
        tags: Array.from({ length: 25 }, (_, i) => ` Tag${i} `),
        title: "t".repeat(205),
        writtenHour: null,
      },
      (what) => warnings.push(what)
    );
    expect(page.body.length).toBe(100_000);
    expect(page.title.length).toBe(200);
    expect(page.tags).toHaveLength(20);
    expect(page.tags[0]).toBe("tag0");
    expect(warnings).toHaveLength(3);
    const sorted = sortPages([
      { ...page, date: "2024-03-02", writtenHour: 8 },
      { ...page, date: "2024-03-01", writtenHour: 20 },
      { ...page, date: "2024-03-01", writtenHour: 7 },
    ]);
    expect(sorted.map((p) => [p.date, p.writtenHour])).toEqual([
      ["2024-03-01", 7],
      ["2024-03-01", 20],
      ["2024-03-02", 8],
    ]);
  });
});
