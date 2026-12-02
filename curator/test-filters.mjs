import assert from "node:assert/strict";
import fs from "node:fs";
import ts from "typescript";
const js = ts.transpileModule(
  fs.readFileSync(new URL("./src/filters.ts", import.meta.url), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.ESNext } },
).outputText;
const { filterPosts, initialFilters } = await import(
  `data:text/javascript;base64,${Buffer.from(js).toString("base64")}`
);
const posts = [
  {
    ts: "1787192532.329119",
    name: "Alice",
    user: "A",
    text: "first post",
    day: "2026-08-19",
    omegaluls: 14,
    charlies: 0,
    total_reactions: 14,
    reactions: { omegalul: 14 },
    media: ["image"],
  },
  {
    ts: "1787235732.329119",
    name: "Bob",
    user: "B",
    text: "second post",
    day: "2026-08-20",
    omegaluls: 2,
    charlies: 5,
    total_reactions: 7,
    reactions: { zodiac_charlie: 5 },
    media: [],
  },
];
const run = (filters, pool = posts) =>
  filterPosts(pool, { ...initialFilters, ...filters }, "America/New_York");
assert.deepEqual(
  run({
    search: "FIRST",
    user: "A",
    omega: "14",
    charlie: "0",
    start: "2026-08-19",
    end: "2026-08-19",
    reaction: "omegalul",
    media: "yes",
  }),
  [posts[0]],
);
assert.deepEqual(run({ timeStart: "22:00", timeEnd: "06:00" }), [posts[0]]);
assert.deepEqual(run({ charlie: "1", media: "no" }), [posts[1]]);
assert.deepEqual(run({ sort: "manual" }, [posts[1], posts[0]]), [
  posts[1],
  posts[0],
]);
assert.deepEqual(run({ sort: "charlie" }), [posts[1], posts[0]]);
assert.deepEqual(run({ search: "missing" }), []);
console.log("Filter tests passed");
const event = {
  ...posts[0],
  ts: "1787192533.329119",
  text: "Alice has left the channel",
  event_type: "channel_leave",
  media: [],
};
assert.deepEqual(run({ sort: "oldest" }, [event, posts[0]]), [posts[0], event]);
assert.deepEqual(run({ sort: "newest" }, [posts[0], event]), [event, posts[0]]);
const groups = [{ id: "g", name: "Favorites", posts: [posts[0].ts] }];
assert.deepEqual(
  filterPosts(
    [posts[0], event, posts[1]],
    { ...initialFilters, tags: "untagged" },
    "UTC",
    groups,
  ),
  [posts[1]],
);
assert.deepEqual(
  filterPosts(
    posts,
    { ...initialFilters, tags: "untagged", search: "first" },
    "UTC",
    groups,
  ),
  [],
);
assert.deepEqual(
  filterPosts(posts, { ...initialFilters, tags: "untagged" }, "UTC", []),
  posts,
);
assert.deepEqual(
  run(
    {
      search: "left",
      user: "A",
      start: "2026-08-19",
      end: "2026-08-19",
      timeStart: "22:00",
      timeEnd: "23:59",
    },
    [posts[0], event],
  ),
  [event],
);
