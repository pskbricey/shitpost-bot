import { ChannelEventCard } from "./ChannelEventCard";
import { ThemeToggle } from "./ThemeToggle";
import { GroupEditor } from "./GroupEditor";
import { FilterPanel } from "./FilterPanel";
import { useEffect, useMemo, useState } from "react";
import type {
  Archive,
  ChannelEvent,
  Post,
  Filters,
  Group,
  GroupState,
} from "./types";
import { request, saveGroups } from "./api";
import { filterPosts, initialFilters } from "./filters";
import { PostCard } from "./PostCard";
import { CopyButton } from "./CopyButton";
export default function App() {
  const [archive, setArchive] = useState<Archive>();
  const [state, setState] = useState<GroupState>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState("");
  const [showEvents, setShowEvents] = useState(false);
  const [selected, setSelected] = useState("all");
  const [filters, setFilters] = useState(initialFilters);
  const [limit, setLimit] = useState(40);
  const [groupName, setGroupName] = useState("");
  const [editingId, setEditingId] = useState<string>();
  const [deleteOnOpen, setDeleteOnOpen] = useState(false);
  useEffect(() => {
    let active = true;
    Promise.all([
      request<Archive>("/api/archive"),
      request<GroupState>("/api/groups"),
    ])
      .then(([a, s]) => {
        if (active) {
          setArchive(a);
          setState(s);
        }
      })
      .catch((e) => {
        if (active) setError(e.message);
      });
    return () => {
      active = false;
    };
  }, []);
  const group = state?.groups.find((g) => g.id === selected);
  const editingGroup = state?.groups.find((g) => g.id === editingId);
  const posts = useMemo(() => {
    if (!archive) return [];
    const pool = group
      ? group.posts.flatMap((ts) => {
          const post = archive.posts.find((p) => p.ts === ts);
          return post ? [post] : [];
        })
      : archive.posts.filter(
          (p) =>
            selected !== "ungrouped" ||
            !state?.groups.some((g) => g.posts.includes(p.ts)),
        );
    const items: (Post | ChannelEvent)[] =
      selected === "all" && showEvents
        ? [...pool, ...(archive.events || [])]
        : pool;
    return filterPosts(items, filters, archive.timezone, state?.groups);
  }, [archive, group, selected, state, filters, showEvents]);
  const matchingIds = posts
    .filter((p) => !("event_type" in p))
    .map((p) => p.ts);
  const topIds = matchingIds.slice(0, 3);
  const customAward = topIds.length
    ? [
        "[[awards]]",
        `name = ${JSON.stringify(group?.name || "Custom award")}`,
        'description = "Curator picks"',
        'scope = "message"',
        'metric = "manual"',
        `post_ids = ${JSON.stringify(topIds)}`,
        "",
      ].join("\n")
    : "";
  async function commit(groups: Group[]) {
    if (!state || busy) return false;
    setBusy(true);
    setError("");
    try {
      setState(await saveGroups({ ...state, groups }));
      setSaved(`Saved ${new Date().toLocaleTimeString()}`);
      return true;
    } catch (e) {
      setError((e as Error).message);
      return false;
    } finally {
      setBusy(false);
    }
  }
  function toggle(id: string, ts: string) {
    if (state)
      void commit(
        state.groups.map((g) =>
          g.id === id
            ? {
                ...g,
                posts: g.posts.includes(ts)
                  ? g.posts.filter((p) => p !== ts)
                  : [...g.posts, ts],
              }
            : g,
        ),
      );
  }
  async function createTag(name: string, ts: string) {
    if (!state || busy) return false;
    const trimmed = name.trim();
    if (!trimmed) return false;
    const existing = state.groups.find(
      (g) => g.name.toLocaleLowerCase() === trimmed.toLocaleLowerCase(),
    );
    if (existing) {
      if (existing.posts.includes(ts)) return true;
      return commit(
        state.groups.map((g) =>
          g.id === existing.id ? { ...g, posts: [...g.posts, ts] } : g,
        ),
      );
    }
    return commit([
      ...state.groups,
      { id: crypto.randomUUID(), name: trimmed, posts: [ts] },
    ]);
  }
  function move(ts: string, delta: number) {
    if (!group || !state) return;
    const ordered = [...group.posts];
    const i = ordered.indexOf(ts);
    if (i + delta < 0 || i + delta >= ordered.length) return;
    [ordered[i], ordered[i + delta]] = [ordered[i + delta], ordered[i]];
    void commit(
      state.groups.map((g) =>
        g.id === group.id ? { ...g, posts: ordered } : g,
      ),
    );
  }
  function update(key: keyof Filters, value: string) {
    setFilters((f) => ({ ...f, [key]: value }));
    setLimit(40);
  }
  function choose(id: string) {
    setSelected(id);
    setLimit(40);
    setFilters((f) => ({
      ...f,
      sort: id === "all" || id === "ungrouped" ? "oldest" : "manual",
    }));
  }
  function exportGroups() {
    if (!state) return;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(state, null, 2)], { type: "application/json" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "curator-groups.json";
    link.click();
    URL.revokeObjectURL(url);
  }
  if (!archive || !state)
    return (
      <main className="loading">
        {error ? (
          <>
            <h1>Couldn’t load curator</h1>
            <p role="alert">{error}</p>
            <button onClick={() => location.reload()}>Reload</button>
          </>
        ) : (
          <p>Opening the semester archive…</p>
        )}
      </main>
    );
  return (
    <div className="app">
      {editingGroup && (
        <GroupEditor
          key={editingGroup.id}
          group={editingGroup}
          busy={busy}
          error={error}
          initialDeleting={deleteOnOpen}
          onDismiss={() => setEditingId(undefined)}
          onSave={(name) =>
            commit(
              state.groups.map((g) =>
                g.id === editingGroup.id ? { ...g, name } : g,
              ),
            )
          }
          onDelete={async () => {
            const success = await commit(
              state.groups.filter((g) => g.id !== editingGroup.id),
            );
            if (success && selected === editingGroup.id) choose("all");
            return success;
          }}
        />
      )}
      <aside>
        <div className="brand">
          <span>#</span>
          <div>
            <strong>shitpost</strong>
            <small>CURATOR WORKSPACE</small>
          </div>
        </div>
        <p className="semester">{archive.period.join(" — ")}</p>
        <nav aria-label="Feeds">
          <button
            className={selected === "all" ? "active" : ""}
            onClick={() => choose("all")}
          >
            All shitposts <b>{archive.posts.length}</b>
          </button>
          <button
            className={selected === "ungrouped" ? "active" : ""}
            onClick={() => choose("ungrouped")}
          >
            Ungrouped{" "}
            <b>
              {
                archive.posts.filter(
                  (p) => !state.groups.some((g) => g.posts.includes(p.ts)),
                ).length
              }
            </b>
          </button>
        </nav>
        <div className="section-label">YOUR GROUPS</div>
        <nav aria-label="Groups">
          {state.groups.map((g) => (
            <div className="group-row" key={g.id}>
              <button
                className={`group-select ${selected === g.id ? "active" : ""}`}
                onClick={() => choose(g.id)}
              >
                <span>{g.name}</span>
                <b>{g.posts.length}</b>
              </button>
              <button
                className="group-action"
                aria-label={`Edit group ${g.name}`}
                title="Edit group"
                disabled={busy}
                onClick={() => {
                  setEditingId(g.id);
                  setDeleteOnOpen(false);
                }}
              >
                Edit
              </button>
              <button
                className="group-action"
                aria-label={`Delete group ${g.name}`}
                title="Delete group"
                disabled={busy}
                onClick={() => {
                  setEditingId(g.id);
                  setDeleteOnOpen(true);
                }}
              >
                ×
              </button>
            </div>
          ))}
        </nav>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (groupName.trim()) {
              void commit([
                ...state.groups,
                { id: crypto.randomUUID(), name: groupName.trim(), posts: [] },
              ]);
              setGroupName("");
            }
          }}
        >
          <label htmlFor="new-group">Create a group</label>
          <div className="inline">
            <input
              id="new-group"
              maxLength={200}
              value={groupName}
              placeholder="e.g. Hall of shame"
              onChange={(e) => setGroupName(e.target.value)}
            />
            <button disabled={busy || !groupName.trim()}>Add</button>
          </div>
        </form>
        <div className="sidebar-bottom">
          <ThemeToggle />
          <button onClick={exportGroups}>Export groups</button>
          <label className="import">
            Import groups
            <input
              type="file"
              accept="application/json"
              disabled={busy}
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  const incoming = JSON.parse(await file.text());
                  if (!Array.isArray(incoming.groups))
                    throw new Error("Invalid groups file");
                  if (
                    window.confirm(
                      "Replace current groups with the imported groups?",
                    )
                  )
                    await commit(incoming.groups);
                } catch (e) {
                  setError((e as Error).message);
                } finally {
                  e.target.value = "";
                }
              }}
            />
          </label>
          <small>
            Groups saved in SQLite.
            <br />
            Posts remain in the archive.
          </small>
        </div>
      </aside>
      <main>
        <header className="page-header">
          <div>
            <div className="eyebrow">THE CUTTING ROOM</div>
            <h1>
              {group?.name ||
                (selected === "ungrouped"
                  ? "Ungrouped posts"
                  : "The semester feed")}
            </h1>
            <p>Find the moments. Build the categories.</p>
          </div>
          <span className="save-status" role="status">
            {busy ? "Saving…" : saved || "SQLite connected"}
          </span>
        </header>
        {error && (
          <div className="error" role="alert">
            {error} <button onClick={() => location.reload()}>Reload</button>
          </div>
        )}
        {group && (
          <div className="group-tools">
            <button
              disabled={busy}
              onClick={() => {
                setEditingId(group.id);
                setDeleteOnOpen(false);
              }}
            >
              Edit group
            </button>
            <button
              disabled={busy || state.groups[0].id === group.id}
              onClick={() => {
                const groups = [...state.groups];
                const i = groups.findIndex((g) => g.id === group.id);
                [groups[i - 1], groups[i]] = [groups[i], groups[i - 1]];
                void commit(groups);
              }}
            >
              Group earlier
            </button>
            <button
              disabled={busy || state.groups.at(-1)?.id === group.id}
              onClick={() => {
                const groups = [...state.groups];
                const i = groups.findIndex((g) => g.id === group.id);
                [groups[i + 1], groups[i]] = [groups[i], groups[i + 1]];
                void commit(groups);
              }}
            >
              Group later
            </button>
            <button
              disabled={busy}
              onClick={() => {
                setEditingId(group.id);
                setDeleteOnOpen(true);
              }}
            >
              Delete group
            </button>
          </div>
        )}
        <FilterPanel
          archive={archive}
          filters={filters}
          group={!!group}
          update={update}
          onClear={() => {
            setFilters({
              ...initialFilters,
              sort: group ? "manual" : "oldest",
            });
            setLimit(40);
          }}
        />
        <div className="feed-heading">
          <strong># shitpost</strong>
          <span>
            {posts.filter((p) => !("event_type" in p)).length} matching posts
            {selected === "all" &&
              showEvents &&
              ` · ${posts.filter((p) => "event_type" in p).length} channel events`}
            {group ? ` · ${group.posts.length} in group` : ""}
          </span>
        </div>
        <div className="group-tools">
          <CopyButton
            text={matchingIds.length ? JSON.stringify(matchingIds) : ""}
          >
            Copy matching IDs
          </CopyButton>
          <CopyButton text={customAward}>Copy top 3 as award</CopyButton>
          <small>
            Uses all matching posts in the current sort order, winner first.
            Paste the award into your awards TOML.
          </small>
        </div>
        {selected === "all" && (
          <div className="channel-event-controls">
            <label>
              <input
                type="checkbox"
                checked={showEvents}
                onChange={(e) => {
                  setShowEvents(e.target.checked);
                  setLimit(40);
                }}
              />
              Show channel events
            </label>
            {showEvents && (
              <small>
                Includes archived joins, leaves and other notices. A “left”
                notice does not establish whether someone was removed.
                Date/time, author and other feed filters also apply.
              </small>
            )}
          </div>
        )}
        {group && filters.sort !== "manual" && (
          <p className="hint">
            Move controls change curated order. Choose “Curated order” to see
            that sequence.
          </p>
        )}
        <section className="feed" aria-label="Posts">
          {posts
            .slice(0, limit)
            .map((post) =>
              "event_type" in post ? (
                <ChannelEventCard
                  key={post.ts}
                  event={post}
                  archive={archive}
                />
              ) : (
                <PostCard
                  key={post.ts}
                  post={post}
                  archive={archive}
                  groups={state.groups}
                  busy={busy}
                  onToggle={toggle}
                  onCreate={createTag}
                  onMove={move}
                  selectedGroup={group}
                />
              ),
            )}
          {!posts.length && (
            <div className="empty">
              <h2>No posts here yet</h2>
              <p>
                {group
                  ? "Add posts using “Tags” in the main feed, or adjust your filters."
                  : "Try clearing or changing the filters."}
              </p>
            </div>
          )}
        </section>
        {posts.length > limit && (
          <button className="load-more" onClick={() => setLimit((n) => n + 40)}>
            Load 40 more · {posts.length - limit} remaining
          </button>
        )}
      </main>
    </div>
  );
}
