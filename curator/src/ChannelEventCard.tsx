import type { Archive, ChannelEvent } from "./types";
import { MessageView } from "./PostCard";

export function ChannelEventCard({
  event,
  archive,
}: {
  event: ChannelEvent;
  archive: Archive;
}) {
  return (
    <article className="channel-event" aria-label="Channel event">
      <div className="event-label">
        Channel event · {event.event_type.replaceAll("_", " ")}
      </div>
      <MessageView message={event} archive={archive} />
    </article>
  );
}
