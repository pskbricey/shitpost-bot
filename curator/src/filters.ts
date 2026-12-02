import type { Filters, Group, Post } from "./types";
export const initialFilters: Filters = {
  search: "",
  user: "",
  start: "",
  end: "",
  timeStart: "",
  timeEnd: "",
  omega: "",
  charlie: "",
  reaction: "",
  media: "",
  tags: "",
  sort: "oldest",
};
export function filterPosts<T extends Post>(
  posts: T[],
  filters: Filters,
  timezone: string,
  groups: Group[] = [],
) {
  const taggedIds = new Set(groups.flatMap((group) => group.posts));
  const clock = new Intl.DateTimeFormat("en-GB", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  });
  return posts
    .filter((p) => {
      const time = clock.format(new Date(Number(p.ts) * 1000));
      const inTime =
        filters.timeStart &&
        filters.timeEnd &&
        filters.timeStart > filters.timeEnd
          ? time >= filters.timeStart || time <= filters.timeEnd
          : (!filters.timeStart || time >= filters.timeStart) &&
            (!filters.timeEnd || time <= filters.timeEnd);
      return (
        (!filters.tags || (!("event_type" in p) && !taggedIds.has(p.ts))) &&
        (!filters.search ||
          `${p.text} ${p.name}`
            .toLowerCase()
            .includes(filters.search.toLowerCase())) &&
        (!filters.user || p.user === filters.user) &&
        (!filters.start || p.day >= filters.start) &&
        (!filters.end || p.day <= filters.end) &&
        inTime &&
        (filters.omega === "" || p.omegaluls >= Number(filters.omega)) &&
        (filters.charlie === "" || p.charlies >= Number(filters.charlie)) &&
        (!filters.reaction || (p.reactions[filters.reaction] || 0) > 0) &&
        (!filters.media ||
          (filters.media === "yes" ? p.media.length > 0 : p.media.length === 0))
      );
    })
    .sort((a, b) =>
      filters.sort === "newest"
        ? Number(b.ts) - Number(a.ts)
        : filters.sort === "omega"
          ? b.omegaluls - a.omegaluls
          : filters.sort === "charlie"
            ? b.charlies - a.charlies
            : filters.sort === "reactions"
              ? b.total_reactions - a.total_reactions
              : filters.sort === "oldest"
                ? Number(a.ts) - Number(b.ts)
                : 0,
    );
}
