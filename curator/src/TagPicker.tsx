import { useEffect, useId, useRef, useState } from "react";
import type { Group } from "./types";

interface Props {
  groups: Group[];
  postId: string;
  busy: boolean;
  onToggle: (id: string, ts: string) => void;
  onCreate: (name: string, ts: string) => Promise<boolean>;
}

export function TagPicker({ groups, postId, busy, onToggle, onCreate }: Props) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const container = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const name = query.trim();
  const matching = groups.filter((group) =>
    group.name.toLocaleLowerCase().includes(name.toLocaleLowerCase()),
  );
  const exact = groups.find(
    (group) => group.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
  );
  const count = groups.filter((group) => group.posts.includes(postId)).length;

  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    function outside(event: PointerEvent) {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  async function create() {
    if (!name || exact || busy) return;
    if (await onCreate(name, postId)) {
      setQuery("");
      input.current?.focus();
    }
  }

  return (
    <div
      className="tag-picker"
      ref={container}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          setOpen(false);
          container.current?.querySelector("button")?.focus();
        }
      }}
    >
      <button
        type="button"
        className="tag-trigger"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setOpen(!open);
          setQuery("");
        }}
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.7"
          aria-hidden="true"
        >
          <path d="M3 3h8l10 10-8 8L3 11Z" />
          <circle cx="7.5" cy="7.5" r="1" />
        </svg>
        Tags{count > 0 ? ` · ${count}` : ""}
      </button>
      {open && (
        <section id={id} className="tag-popover" aria-label="Post tags">
          <label htmlFor={`${id}-search`}>Find or create a tag</label>
          <input
            id={`${id}-search`}
            ref={input}
            type="text"
            autoComplete="off"
            maxLength={200}
            placeholder="Type a tag name…"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing)
                return;
              event.preventDefault();
              if (busy) return;
              if (exact) {
                if (!exact.posts.includes(postId)) onToggle(exact.id, postId);
                setQuery("");
              } else if (name) void create();
            }}
          />
          <div className="tag-options" role="group" aria-label="Matching tags">
            {matching.map((group) => (
              <label key={group.id} className="tag-option">
                <input
                  type="checkbox"
                  disabled={busy}
                  checked={group.posts.includes(postId)}
                  onChange={() => onToggle(group.id, postId)}
                />
                <span>{group.name}</span>
              </label>
            ))}
            {!matching.length && (
              <p className="tag-empty">
                {name
                  ? "No matching tags."
                  : "No tags yet. Type a name to create one."}
              </p>
            )}
          </div>
          {name && !exact && (
            <button
              type="button"
              className="create-tag"
              disabled={busy}
              onClick={() => void create()}
            >
              + Create “{name}” and tag post
            </button>
          )}
          <small>
            Tags use your existing groups. Select multiple to organize this
            post.
          </small>
        </section>
      )}
    </div>
  );
}
