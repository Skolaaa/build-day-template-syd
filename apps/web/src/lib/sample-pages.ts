// The door's sample shelf has no journal behind it. These are the pages a
// visitor finds when they open one of its books: a handful of plausible
// days, laid into whichever month they chose, so the book works the way
// their own will.

import {
  type Leaf,
  type Mood,
  periodRange,
  type Volume,
  type VolumeLeaves,
} from "@repo/mongo/shared";

interface SampleDay {
  mood: Mood | null;
  paragraphs: string[];
  tags: string[];
  title: string;
}

const DAYS: SampleDay[] = [
  {
    mood: 4,
    paragraphs: [
      "Walked to the end of the pier before the shops opened. The sea was flat and grey and I had the whole of it to myself.",
      "Bought bread on the way back and ate the heel of it standing up in the kitchen, which is the best way.",
    ],
    tags: ["walks", "kitchen"],
    title: "Bread, and the long way home",
  },
  {
    mood: 3,
    paragraphs: [
      "Rain all morning, so the whole day happened at the table: letters, the crossword, a pot of tea that went cold twice.",
      "Finished the book I have been pretending to read since March.",
    ],
    tags: ["books"],
    title: "A slow Sunday",
  },
  {
    mood: null,
    paragraphs: [
      "Three hours by the window with nothing to do but look. Fields, a canal, a town I will never visit, one heron.",
      "Arrived rested, which never happens by car.",
    ],
    tags: ["trains"],
    title: "Trains",
  },
  {
    mood: 5,
    paragraphs: [
      "Swam before work, the first time since the summer. Cold enough to shout about.",
      "Everything afterwards felt easy.",
    ],
    tags: ["swimming"],
    title: "In the water again",
  },
  {
    mood: 2,
    paragraphs: ["Nothing much, and that was fine."],
    tags: [],
    title: "",
  },
  {
    mood: 4,
    paragraphs: [
      "Twelve of us at the table and not enough chairs, so the children ate on the stairs and were happier for it.",
      "Dishes until midnight. Worth it.",
    ],
    tags: ["family", "kitchen"],
    title: "A long table",
  },
  {
    mood: 3,
    paragraphs: [
      "Scraped the car for the first time this year. The garden has given up, all but the kale, which seems to enjoy it.",
      "Soup from whatever was left in the drawer.",
    ],
    tags: ["garden"],
    title: "First frost",
  },
  {
    mood: 4,
    paragraphs: [
      "A new notebook, a sharpened pencil, the same resolutions. This time the only promise is a page a day.",
    ],
    tags: ["beginnings"],
    title: "Started again",
  },
];

const WORDS = /\S+/g;

function countWords(day: SampleDay): number {
  const text = `${day.title} ${day.paragraphs.join(" ")}`;
  return text.match(WORDS)?.length ?? 0;
}

function dayOfMonth(iso: string): number {
  return Number(iso.slice(8, 10));
}

/** `count` dates spread evenly through the volume's period, in order. */
export function sampleDates(volume: Volume, count: number): string[] {
  const { end, start } = periodRange(volume.periodKey);
  const first = dayOfMonth(start);
  const last = dayOfMonth(end);
  const span = last - first + 1;
  const dates: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const day =
      first + Math.min(span - 1, Math.floor(((i + 0.5) * span) / count));
    const iso = `${start.slice(0, 8)}${String(day).padStart(2, "0")}`;
    if (dates.at(-1) !== iso) {
      dates.push(iso);
    }
  }
  return dates;
}

/** The leaves of a sample volume: its days, in its month, from the pages above. */
export function sampleLeavesFor(volume: Volume): VolumeLeaves {
  // Start each volume at a different page, so neighbours do not read alike.
  const offset = Number(volume.periodKey.slice(-2)) % DAYS.length;
  const dates = sampleDates(volume, volume.entries);
  const calendar: Record<string, number> = {};
  const leaves: Leaf[] = dates.map((date, i) => {
    const day = DAYS[(offset + i) % DAYS.length] ?? DAYS[0];
    const words = day ? countWords(day) : 0;
    calendar[date] = words;
    return {
      date,
      mediaCount: 0,
      mood: day?.mood ?? null,
      paragraphs: day?.paragraphs ?? [],
      print: null,
      tags: day?.tags ?? [],
      title: day?.title ?? "",
      words,
    };
  });
  return { calendar, leaves, volume };
}
