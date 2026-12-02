import { useEffect, useId, useRef, useState } from "react";
import type { Group } from "./types";

interface Props {
  group: Group;
  initialDeleting: boolean;
  busy: boolean;
  error: string;
  onSave: (name: string) => Promise<boolean>;
  onDelete: () => Promise<boolean>;
  onDismiss: () => void;
}

export function GroupEditor({
  group,
  busy,
  error,
  initialDeleting,
  onSave,
  onDelete,
  onDismiss,
}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [name, setName] = useState(group.name);
  const [deleting, setDeleting] = useState(initialDeleting);
  const id = useId();
  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);

  return (
    <dialog
      ref={dialog}
      className="group-editor"
      aria-labelledby={id}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onDismiss();
      }}
    >
      <h2 id={id}>{deleting ? "Delete group?" : "Edit group"}</h2>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {deleting ? (
        <>
          <p>
            Delete “{group.name}” and its {group.posts.length} post memberships?
            The posts and their other tags will remain.
          </p>
          <div className="editor-actions">
            <button disabled={busy} onClick={() => setDeleting(false)}>
              Back
            </button>
            <button
              className="danger"
              disabled={busy}
              onClick={async () => {
                if (await onDelete()) onDismiss();
              }}
            >
              Delete group
            </button>
          </div>
        </>
      ) : (
        <form
          onSubmit={async (event) => {
            event.preventDefault();
            if (name.trim() && (await onSave(name.trim()))) onDismiss();
          }}
        >
          <label htmlFor={`${id}-name`}>Group name</label>
          <input
            id={`${id}-name`}
            autoFocus
            maxLength={200}
            required
            value={name}
            onChange={(event) => setName(event.target.value)}
            disabled={busy}
          />
          <p className="hint">
            Renaming updates the tag everywhere it is used.
          </p>
          <div className="editor-actions">
            <button
              type="button"
              className="danger-text"
              disabled={busy}
              onClick={() => setDeleting(true)}
            >
              Delete group…
            </button>
            <button type="button" disabled={busy} onClick={onDismiss}>
              Cancel
            </button>
            <button className="primary" disabled={busy || !name.trim()}>
              {busy ? "Saving…" : "Save changes"}
            </button>
          </div>
        </form>
      )}
    </dialog>
  );
}
