"use client";

function renderInlineRagTokens(
  text: string,
  onClickTag?: (tag: string) => void
) {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*|\[E\d+\])/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#f1f5f9]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (part.startsWith("*") && part.endsWith("*") && !part.startsWith("**") && part.length > 2) {
      return (
        <em key={idx} className="italic text-[#94a3b8]">
          {part.slice(1, -1)}
        </em>
      );
    }
    const tagMatch = /^\[(E\d+)\]$/.exec(part);
    if (tagMatch) {
      const tag = tagMatch[1];
      if (onClickTag) {
        return (
          <button
            key={idx}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onClickTag(tag);
            }}
            className="mx-0.5 inline-block rounded bg-[#38bdf8]/15 px-1.5 py-0.2 font-mono text-[11px] font-medium text-[#38bdf8] hover:bg-[#38bdf8]/30 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
          >
            {part}
          </button>
        );
      }
      return (
        <span
          key={idx}
          className="mx-0.5 inline-block rounded bg-[#38bdf8]/15 px-1 py-0.2 font-mono text-[11px] font-medium text-[#38bdf8]"
        >
          {part}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

export function FormattedRagAnswer({
  text,
  onClickCitationTag,
}: {
  text: string;
  onClickCitationTag?: (tag: string) => void;
}) {
  const lines = text.split(/\r?\n/);
  return (
    <div className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-[#cbd5e1]">
      {lines.map((rawLine, idx) => {
        const line = rawLine.trim();
        if (!line) return null;
        const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line);
        if (headingMatch) {
          return (
            <h4 key={idx} className="pt-1.5 text-xs font-semibold text-[#f1f5f9]">
              {renderInlineRagTokens(headingMatch[2].trim(), onClickCitationTag)}
            </h4>
          );
        }
        if (line.startsWith("* ") || line.startsWith("- ")) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="mt-0.5 text-[#38bdf8]" aria-hidden="true">
                •
              </span>
              <span>
                {renderInlineRagTokens(line.slice(2).trim(), onClickCitationTag)}
              </span>
            </div>
          );
        }
        const numMatch = /^(\d+\.)\s+(.*)$/.exec(line);
        if (numMatch) {
          return (
            <div key={idx} className="flex items-start gap-2 pl-1">
              <span className="font-mono text-[11px] font-semibold text-[#38bdf8]">
                {numMatch[1]}
              </span>
              <span>
                {renderInlineRagTokens(numMatch[2].trim(), onClickCitationTag)}
              </span>
            </div>
          );
        }
        return <p key={idx}>{renderInlineRagTokens(line, onClickCitationTag)}</p>;
      })}
    </div>
  );
}
