"use client";

import { useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";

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
}: {
  text: string;
  onClickCitationTag?: (tag: string) => void;
  showCopy?: boolean;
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

    // Markdown table block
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
          className="my-2 overflow-x-auto rounded border border-[#22324a] bg-[#0b111b]"
        >
          <table className="w-full text-left text-[11px]">
            <thead>
              <tr className="border-b border-[#22324a] bg-[#111a28] text-[#f1f5f9]">
                {headers.map((h, hi) => (
                  <th key={hi} className="px-2.5 py-1.5 font-semibold">
                    {renderInlineRagTokens(h, onClickCitationTag)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-[#22324a]">
              {bodyRows.map((row, ri) => (
                <tr key={ri}>
                  {headers.map((_, ci) => (
                    <td key={ci} className="px-2.5 py-1.5 text-[#cbd5e1]">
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
        <h4 key={`h-${i}`} className="pt-1.5 text-xs font-semibold text-[#f1f5f9]">
          {renderInlineRagTokens(headingMatch[2].trim(), onClickCitationTag)}
        </h4>
      );
      i += 1;
      continue;
    }

    if (line.startsWith("* ") || line.startsWith("- ")) {
      blocks.push(
        <div key={`b-${i}`} className="flex items-start gap-2 pl-1">
          <span className="mt-0.5 text-[#38bdf8]" aria-hidden="true">
            •
          </span>
          <span>{renderInlineRagTokens(line.slice(2).trim(), onClickCitationTag)}</span>
        </div>
      );
      i += 1;
      continue;
    }

    const numMatch = /^(\d+\.)\s+(.*)$/.exec(line);
    if (numMatch) {
      blocks.push(
        <div key={`n-${i}`} className="flex items-start gap-2 pl-1">
          <span className="font-mono text-[11px] font-semibold text-[#38bdf8]">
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
    <div className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-[#cbd5e1]">
      {showCopy && text.trim() && (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void handleCopy();
            }}
            className="inline-flex items-center gap-1 rounded border border-[#22324a] bg-[#0b111b] px-2 py-0.5 text-[10px] text-[#94a3b8] hover:text-[#f1f5f9]"
          >
            {copied ? (
              <Check className="h-3 w-3 text-[#34d399]" aria-hidden="true" />
            ) : (
              <Copy className="h-3 w-3" aria-hidden="true" />
            )}
            {copied ? "Copied" : "Copy checklist"}
          </button>
        </div>
      )}
      {blocks}
    </div>
  );
}
