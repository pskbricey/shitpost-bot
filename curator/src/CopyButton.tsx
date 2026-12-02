import { useState } from "react";

export function CopyButton({
  text,
  children,
}: {
  text: string;
  children: string;
}) {
  const [copied, setCopied] = useState("");
  const [fallback, setFallback] = useState(false);
  return (
    <span className="copy-control">
      <button
        disabled={!text}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setCopied(text);
            setFallback(false);
          } catch {
            setFallback(true);
          }
        }}
      >
        {children}
      </button>
      {copied === text && text && <small role="status"> Copied</small>}
      {fallback && (
        <label>
          Copy this text manually:
          <textarea
            readOnly
            value={text}
            onFocus={(e) => e.currentTarget.select()}
          />
        </label>
      )}
    </span>
  );
}
