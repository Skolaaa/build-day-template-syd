// The small slice of YAML a Markdown page's front matter needs: scalars,
// quoted strings and flat lists. Written and read by the export and the
// import, and lenient enough for what Obsidian and other journals write.

const FENCE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const KEY_VALUE = /^([A-Za-z_][\w-]*):\s*(.*)$/;
const LIST_ITEM = /^\s*-\s+(.*)$/;
const FLOW_LIST = /^\[(.*)\]$/;
const QUOTED = /^(["'])(.*)\1$/;
const LINE_BREAK = /\r?\n/;
const PLAIN_SCALAR = /^[A-Za-z0-9][A-Za-z0-9 ._/-]*$/;
const RESERVED_WORD = /^(true|false|null|yes|no)$/i;
const BACKSLASH = /\\/g;
const DOUBLE_QUOTE = /"/g;

export type FrontMatterValue = string | string[];

export interface FrontMatter {
  /** The page without the front matter block. */
  body: string;
  data: Record<string, FrontMatterValue>;
}

/** Splits a Markdown document into its front matter and body. */
export function parseFrontMatter(text: string): FrontMatter {
  const match = FENCE.exec(text);
  if (!match) {
    return { body: text, data: {} };
  }
  const data: Record<string, FrontMatterValue> = {};
  let listKey: string | null = null;
  for (const rawLine of (match[1] ?? "").split(LINE_BREAK)) {
    const item = LIST_ITEM.exec(rawLine);
    if (item && listKey) {
      const list = data[listKey];
      if (Array.isArray(list)) {
        list.push(unquote(item[1] ?? ""));
      }
      continue;
    }
    const pair = KEY_VALUE.exec(rawLine);
    if (!pair) {
      continue;
    }
    const key = pair[1] as string;
    const value = (pair[2] ?? "").trim();
    if (value.length === 0) {
      data[key] = [];
      listKey = key;
      continue;
    }
    listKey = null;
    const flow = FLOW_LIST.exec(value);
    data[key] = flow ? splitFlow(flow[1] ?? "").map(unquote) : unquote(value);
  }
  return { body: text.slice(match[0].length), data };
}

function splitFlow(inner: string): string[] {
  if (inner.trim().length === 0) {
    return [];
  }
  return inner.split(",").map((part) => part.trim());
}

function unquote(value: string): string {
  const quoted = QUOTED.exec(value);
  if (!quoted) {
    return value;
  }
  const inner = quoted[2] ?? "";
  return quoted[1] === '"'
    ? inner.replace(/\\"/g, '"').replace(/\\\\/g, "\\")
    : inner.replace(/''/g, "'");
}

/** Quotes a string the way YAML needs it, only when it needs it. */
function quote(value: string): string {
  const plain = PLAIN_SCALAR.test(value) && !RESERVED_WORD.test(value);
  return plain
    ? value
    : `"${value.replace(BACKSLASH, "\\\\").replace(DOUBLE_QUOTE, '\\"')}"`;
}

/** The front matter block for `data`, lists written one item per line. */
export function serializeFrontMatter(
  data: Record<string, FrontMatterValue | number | null | undefined>
): string {
  const lines = ["---"];
  for (const [key, value] of Object.entries(data)) {
    if (value === null || value === undefined) {
      continue;
    }
    if (Array.isArray(value)) {
      if (value.length === 0) {
        lines.push(`${key}: []`);
        continue;
      }
      lines.push(`${key}:`);
      for (const item of value) {
        lines.push(`  - ${quote(item)}`);
      }
      continue;
    }
    lines.push(
      `${key}: ${typeof value === "number" ? String(value) : quote(value)}`
    );
  }
  lines.push("---");
  return `${lines.join("\n")}\n`;
}
