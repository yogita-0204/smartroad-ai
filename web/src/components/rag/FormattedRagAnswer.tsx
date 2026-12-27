"use client";

import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";

function renderInlineRagTokens(
  text: string,
  onClickTag?: (tag: string) => void
) {
  const parts = text.split(/(\*\*[^*]+\*\*|\*[^*\n]+\*|\[E\d+(?:\s*,\s*E\d+)*\])/g);
  return parts.map((part, idx) => {
    if (part.startsWith("**") && part.endsWith("**") && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#f8fafc]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    if (
      part.startsWith("*") &&
      part.endsWith("*") &&
      !part.startsWith("**") &&
      part.length > 2
    ) {
      return (
        <em key={idx} className="italic text-[#94a3b8]">
          {part.slice(1, -1)}
        </em>
      );
    }
    if (/^\[E\d+(?:\s*,\s*E\d+)*\]$/.test(part)) {
      const tags = part.slice(1, -1).split(/\s*,\s*/);
      return (
        <span key={idx} className="mx-0.5 inline-flex flex-wrap items-center gap-1">
          {tags.map((tag) =>
            onClickTag ? (
              <button
                key={tag}
                type="button"
                title={`View manual source ${tag}`}
                onClick={(e) => {
                  e.stopPropagation();
                  onClickTag(tag);
                }}
                className="inline-flex items-center rounded bg-[#38bdf8]/12 px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#38bdf8] transition-colors hover:bg-[#38bdf8]/25 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#38bdf8]"
              >
                [{tag}]
              </button>
            ) : (
              <span
                key={tag}
                className="inline-flex items-center rounded bg-[#38bdf8]/12 px-1.5 py-0.5 font-mono text-[11px] font-medium text-[#38bdf8]"
              >
                [{tag}]
              </span>
            )
          )}
        </span>
      );
    }
    return <span key={idx}>{part}</span>;
  });
}

function parseTableCells(line: string): string[] {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

function isTableSeparator(line: string): boolean {
  const cells = parseTableCells(line);
  return cells.length >= 2 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

export function FormattedRagAnswer({
  text,
  onClickCitationTag,
  showCopy = false,
  compact = false,
}: {
  text: string;
  onClickCitationTag?: (tag: string) => void;
  showCopy?: boolean;
  compact?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const rawLines = text.split(/\r?\n/);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard restrictions
    }
  }

  const blocks: ReactNode[] = [];
  let i = 0;
  while (i < rawLines.length) {
    const line = rawLines[i].trim();
    if (!line) {
      i += 1;
      continue;
    }

    if (/^([-*_]){3,}$/.test(line)) {
      blocks.push(<hr key={`hr-${i}`} className="my-3 border-[#1e2d44]" />);
      i += 1;
      continue;
    }

    if (line.includes("|") && i + 1 < rawLines.length && isTableSeparator(rawLines[i + 1])) {
      const headers = parseTableCells(line);
      const bodyRows: string[][] = [];
      i += 2;
      while (i < rawLines.length && rawLines[i].trim().includes("|")) {
        bodyRows.push(parseTableCells(rawLines[i]));
        i += 1;
      }
      blocks.push(
        <div
          key={`tbl-${i}`}
          className="my-3 overflow-x-auto rounded-lg border border-[#1e2d44] bg-[#080d16]"
        >
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-[#1e2d44] bg-[#0f1724] text-[#f8fafc]">
                {headers.map((h, hi) => (
                  <th key={hi} className="px-3 py-2 font-semibold">
                    {renderInlineRagTokens(h, onClickCitationTag)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1e2d44]/70">
              {bodyRows.map((row, ri) => (
                <tr key={ri}>
                  {headers.map((_, ci) => (
                    <td key={ci} className="px-3 py-2 text-[#cbd5e1]">
                      {renderInlineRagTokens(row[ci] ?? "", onClickCitationTag)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line);
    if (headingMatch) {
      blocks.push(
        <h4
          key={`h-${i}`}
          className={
            compact
              ? "pt-1.5 text-xs font-semibold text-[#f8fafc]"
              : "pt-3 text-sm font-semibold text-[#f8fafc]"
          }
        >
          {renderInlineRagTokens(headingMatch[2].trim(), onClickCitationTag)}
        </h4>
      );
      i += 1;
      continue;
    }

    if (line.startsWith("* ") || line.startsWith("- ")) {
      blocks.push(
        <div key={`b-${i}`} className="flex items-start gap-2.5 pl-1">
          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#38bdf8]" aria-hidden="true" />
          <span>{renderInlineRagTokens(line.slice(2).trim(), onClickCitationTag)}</span>
        </div>
      );
      i += 1;
      continue;
    }

    const numMatch = /^(\d+\.)\s+(.*)$/.exec(line);
    if (numMatch) {
      blocks.push(
        <div key={`n-${i}`} className="flex items-start gap-2.5 pl-1">
          <span className="mt-0.5 font-mono text-xs font-semibold text-[#38bdf8]">
            {numMatch[1]}
          </span>
          <span>{renderInlineRagTokens(numMatch[2].trim(), onClickCitationTag)}</span>
        </div>
      );
      i += 1;
      continue;
    }

    blocks.push(<p key={`p-${i}`}>{renderInlineRagTokens(line, onClickCitationTag)}</p>);
    i += 1;
  }

  return (
    <div
      className={
        compact
          ? "mt-2.5 space-y-1.5 text-xs leading-relaxed text-[#cbd5e1]"
          : "mt-3 space-y-2.5 text-[14px] leading-7 text-[#cbd5e1]"
      }
    >
      {blocks}
      {showCopy && text.trim() && (
        <div className="pt-2">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void handleCopy();
            }}
            className="inline-flex items-center gap-1.5 rounded-md border border-[#1e2d44] bg-[#080d16] px-2.5 py-1 text-xs text-[#94a3b8] transition-colors hover:border-[#324869] hover:text-[#f8fafc]"
          >
            {copied ? (
              <Check className="h-3.5 w-3.5 text-[#34d399]" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {copied ? "Copied answer" : "Copy answer"}
          </button>
        </div>
      )}
    </div>
  );
}
