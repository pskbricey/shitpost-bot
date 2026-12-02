import { emojiText } from "../../src/slack_archiver/emoji.js";
import { TagPicker } from "./TagPicker";
import { CopyButton } from "./CopyButton";
import { useState, type ReactNode } from "react";
import type { Archive, Group, Message, Post } from "./types";
function Emoji({ name, archive }: { name: string; archive: Archive }) {
  const asset = archive.assets[`emoji/${name}`];
  return asset ? (
    <img className="emoji" src={asset.url} alt={`:${name}:`} title={name} />
  ) : (
    <span title={name}>{emojiText(name)}</span>
  );
}
function Text({ text, archive }: { text: string; archive: Archive }) {
  const people = new Map(
    [...archive.posts, ...(archive.events || [])].map((p) => [p.user, p.name]),
  );
  const parts: ReactNode[] = [];
  let end = 0;
  const pattern =
    /<(https?:\/\/[^<>|]+)(?:\|([^<>]+))?>|<@([A-Z0-9]+)(?:\|([^<>]+))?>|:([a-z0-9_+\-]+):|(```[\s\S]*?```|`[^`]+`|\*[^*\n]+\*|_[^_\n]+_|~[^~\n]+~)|&(amp|lt|gt);/gi;
  for (const match of text.matchAll(pattern)) {
    parts.push(text.slice(end, match.index));
    const [, url, label, user, userLabel, id, formatted, entity] = match;
    parts.push(
      url ? (
        <a
          key={match.index}
          href={url.replaceAll("&amp;", "&")}
          target="_blank"
          rel="noreferrer"
        >
          {label || url}
        </a>
      ) : user ? (
        <span key={match.index} className="mention">
          @{people.get(user) || userLabel || user}
        </span>
      ) : id ? (
        <Emoji key={match.index} name={id} archive={archive} />
      ) : formatted ? (
        formatted.startsWith("```") ? (
          <pre key={match.index}>{formatted.slice(3, -3)}</pre>
        ) : formatted[0] === "`" ? (
          <code key={match.index}>{formatted.slice(1, -1)}</code>
        ) : formatted[0] === "*" ? (
          <strong key={match.index}>{formatted.slice(1, -1)}</strong>
        ) : formatted[0] === "_" ? (
          <em key={match.index}>{formatted.slice(1, -1)}</em>
        ) : (
          <s key={match.index}>{formatted.slice(1, -1)}</s>
        )
      ) : (
        { amp: "&", lt: "<", gt: ">" }[entity] || match[0]
      ),
    );
    end = match.index! + match[0].length;
  }
  parts.push(text.slice(end));
  return <div className="message-text">{parts}</div>;
}
export function MessageView({
  message,
  archive,
}: {
  message: Message;
  archive: Archive;
}) {
  const avatar = archive.assets[message.avatar];
  return (
    <div className="message">
      <div className="avatar">
        {avatar ? (
          <img src={avatar.url} alt="" loading="lazy" />
        ) : (
          message.name?.slice(0, 2)
        )}
      </div>
      <div className="message-body">
        <header>
          <strong>{message.name || message.user}</strong>
          <time>
            {new Intl.DateTimeFormat("en-US", {
              timeZone: archive.timezone,
              dateStyle: "medium",
              timeStyle: "short",
            }).format(new Date(Number(message.ts) * 1000))}
          </time>
          {message.permalink && (
            <a href={message.permalink} target="_blank" rel="noreferrer">
              Slack ↗
            </a>
          )}
        </header>
        {message.shared_to_channel && <small>Also sent to channel</small>}
        <Text text={message.text || ""} archive={archive} />
        <div className="media">
          {message.media.map((key) => {
            const asset = archive.assets[key];
            return asset.mime.startsWith("image/") ? (
              <a key={key} href={asset.url} target="_blank" rel="noreferrer">
                <img loading="lazy" src={asset.url} alt={asset.name} />
              </a>
            ) : asset.mime.startsWith("video/") ? (
              <video key={key} src={asset.url} controls preload="none" />
            ) : (
              <a key={key} href={asset.url}>
                {asset.name}
              </a>
            );
          })}
        </div>
        <div className="reactions">
          {Object.entries(message.reactions || {}).map(([name, count]) => (
            <span className="reaction" key={name}>
              <Emoji name={name} archive={archive} />
              {count}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
export function PostCard({
  post,
  archive,
  groups,
  busy,
  onToggle,
  onCreate,
  onMove,
  selectedGroup,
}: {
  post: Post;
  archive: Archive;
  groups: Group[];
  busy: boolean;
  onToggle: (id: string, ts: string) => void;
  onCreate: (name: string, ts: string) => Promise<boolean>;
  onMove: (ts: string, delta: number) => void;
  selectedGroup?: Group;
}) {
  const [thread, setThread] = useState(false);
  return (
    <article>
      <MessageView message={post} archive={archive} />
      <footer>
        <CopyButton text={JSON.stringify(post.ts)}>Copy ID</CopyButton>
        <TagPicker
          groups={groups}
          postId={post.ts}
          busy={busy}
          onToggle={onToggle}
          onCreate={onCreate}
        />
        {groups
          .filter((g) => g.posts.includes(post.ts))
          .map((g) => (
            <span className="tag" key={g.id}>
              {g.name}
            </span>
          ))}
        {selectedGroup && (
          <>
            <button
              disabled={busy || selectedGroup.posts[0] === post.ts}
              onClick={() => onMove(post.ts, -1)}
            >
              Move earlier
            </button>
            <button
              disabled={busy || selectedGroup.posts.at(-1) === post.ts}
              onClick={() => onMove(post.ts, 1)}
            >
              Move later
            </button>
            <button
              disabled={busy}
              onClick={() => onToggle(selectedGroup.id, post.ts)}
            >
              Remove
            </button>
          </>
        )}
        {post.replies.length > 0 && (
          <button
            className="thread-button"
            onClick={() => setThread(!thread)}
            aria-expanded={thread}
          >
            {thread ? "Hide" : `View ${post.replies.length}`} replies
          </button>
        )}
      </footer>
      {thread && (
        <section className="thread" aria-label="Thread replies">
          {post.replies.map((reply) => (
            <MessageView key={reply.ts} message={reply} archive={archive} />
          ))}
        </section>
      )}
    </article>
  );
}
