import type { Archive, Filters } from "./types";
interface Props {
  archive: Archive;
  filters: Filters;
  group: boolean;
  update: (key: keyof Filters, value: string) => void;
  onClear: () => void;
}
export function FilterPanel({
  archive,
  filters,
  group,
  update,
  onClear,
}: Props) {
  const users = [
    ...new Map(
      [...archive.posts, ...(archive.events || [])].map((p) => [
        p.user,
        p.name || p.user,
      ]),
    ).entries(),
  ].sort((a, b) => a[1].localeCompare(b[1]));
  const reactions = [
    ...new Set(archive.posts.flatMap((p) => Object.keys(p.reactions || {}))),
  ].sort();
  return (
    <section className="filters" aria-label="Feed filters">
      <div className="filter-top">
        <label className="search">
          Search posts
          <input
            type="search"
            placeholder="Search text or author…"
            value={filters.search}
            onChange={(e) => update("search", e.target.value)}
          />
        </label>
        <label>
          Author
          <select
            value={filters.user}
            onChange={(e) => update("user", e.target.value)}
          >
            <option value="">Everyone</option>
            {users.map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Tags
          <select
            value={filters.tags}
            onChange={(e) => update("tags", e.target.value)}
          >
            <option value="">All posts</option>
            <option value="untagged">Untagged only</option>
          </select>
        </label>
        <label>
          Sort by
          <select
            value={filters.sort}
            onChange={(e) => update("sort", e.target.value)}
          >
            {group && <option value="manual">Curated order</option>}
            <option value="oldest">Oldest first</option>
            <option value="newest">Newest first</option>
            <option value="omega">Most Omegaluls</option>
            <option value="charlie">Most Charlies</option>
            <option value="reactions">Most reactions</option>
          </select>
        </label>
      </div>
      <details>
        <summary>More filters · dates, time, reactions & media</summary>
        <div className="filter-grid">
          {(
            [
              "start",
              "end",
              "timeStart",
              "timeEnd",
              "omega",
              "charlie",
            ] as const
          ).map((key) => (
            <label key={key}>
              {
                {
                  start: "From date",
                  end: "Through date",
                  timeStart: "From time",
                  timeEnd: "Through time",
                  omega: "Min Omegaluls",
                  charlie: "Min Charlies",
                }[key]
              }
              <input
                type={
                  key === "start" || key === "end"
                    ? "date"
                    : key.startsWith("time")
                      ? "time"
                      : "number"
                }
                min={0}
                value={filters[key]}
                onChange={(e) => update(key, e.target.value)}
              />
            </label>
          ))}
          <label>
            Has reaction
            <select
              value={filters.reaction}
              onChange={(e) => update("reaction", e.target.value)}
            >
              <option value="">Any reaction</option>
              {reactions.map((r) => (
                <option key={r}>{r}</option>
              ))}
            </select>
          </label>
          <label>
            Attachments
            <select
              value={filters.media}
              onChange={(e) => update("media", e.target.value)}
            >
              <option value="">Any post</option>
              <option value="yes">With media</option>
              <option value="no">Without media</option>
            </select>
          </label>
        </div>
      </details>
      <div className="filter-info">
        <span>
          Dates and times in {archive.timezone}. Overnight time ranges
          supported.
        </span>
        <button
          onClick={() => {
            onClear();
          }}
        >
          Clear filters
        </button>
      </div>
    </section>
  );
}
