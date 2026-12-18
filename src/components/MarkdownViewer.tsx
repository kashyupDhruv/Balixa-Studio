import React from 'react';

function renderInlineText(text: string): React.ReactNode[] {
  const parts = text.split(/(`[^`]+`|\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return (
        <code
          key={idx}
          className="px-1.5 py-0.5 rounded bg-neutral-900 border border-white/10 font-mono text-[0.88em] text-neutral-100"
        >
          {part.slice(1, -1)}
        </code>
      );
    }
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-white">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

export const MarkdownViewer: React.FC<{ content: string; className?: string }> = ({
  content,
  className = '',
}) => {
  const lines = (content || '').replace(/\r\n/g, '\n').split('\n');
  const elements: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block
    if (line.trim().startsWith('```')) {
      const lang = line.trim().slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      i++;
      elements.push(
        <div key={`code-${i}`} className="my-4 rounded-lg border border-white/10 bg-[#0A0A0A] overflow-hidden">
          {lang && (
            <div className="px-3.5 py-1.5 border-b border-white/10 text-[11px] font-mono text-neutral-400">
              {lang}
            </div>
          )}
          <pre className="p-4 overflow-x-auto text-xs font-mono text-neutral-200 leading-relaxed">
            <code>{codeLines.join('\n')}</code>
          </pre>
        </div>
      );
      continue;
    }

    // Markdown table
    if (line.trim().startsWith('|')) {
      const rows: string[][] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        const raw = lines[i].trim();
        if (!/^\|[\s\-:|]+\|$/.test(raw)) {
          const cells = raw
            .slice(1, raw.endsWith('|') ? -1 : undefined)
            .split('|')
            .map((c) => c.trim());
          rows.push(cells);
        }
        i++;
      }
      if (rows.length > 0) {
        const [header, ...body] = rows;
        elements.push(
          <div key={`tbl-${i}`} className="my-4 overflow-x-auto rounded-lg border border-white/10">
            <table className="w-full text-left text-sm border-collapse">
              <thead>
                <tr className="bg-neutral-900 border-b border-white/10">
                  {header.map((cell, ci) => (
                    <th key={ci} className="px-4 py-2.5 text-xs font-semibold text-white">
                      {renderInlineText(cell)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {body.map((r, ri) => (
                  <tr key={ri} className="border-b border-white/5 last:border-b-0 bg-[#0B0B0B]">
                    {r.map((cell, ci) => (
                      <td key={ci} className="px-4 py-2.5 text-neutral-300 text-xs leading-relaxed">
                        {renderInlineText(cell)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      }
      continue;
    }

    // Headings
    if (line.startsWith('### ')) {
      elements.push(
        <h4 key={`h3-${i}`} className="mt-5 mb-2 font-display text-base font-semibold text-white">
          {renderInlineText(line.slice(4).trim())}
        </h4>
      );
      i++;
      continue;
    }
    if (line.startsWith('## ')) {
      elements.push(
        <h3 key={`h2-${i}`} className="mt-6 mb-2.5 font-display text-lg font-semibold text-white">
          {renderInlineText(line.slice(3).trim())}
        </h3>
      );
      i++;
      continue;
    }
    if (line.startsWith('# ')) {
      elements.push(
        <h2 key={`h1-${i}`} className="mt-4 mb-3 font-display text-xl font-semibold text-white">
          {renderInlineText(line.slice(2).trim())}
        </h2>
      );
      i++;
      continue;
    }

    // Bullet lists
    if (line.trim().startsWith('- ') || line.trim().startsWith('* ')) {
      const items: string[] = [];
      while (i < lines.length && (lines[i].trim().startsWith('- ') || lines[i].trim().startsWith('* '))) {
        items.push(lines[i].trim().slice(2).trim());
        i++;
      }
      elements.push(
        <ul key={`ul-${i}`} className="my-3 space-y-2 pl-5 list-disc marker:text-neutral-500">
          {items.map((item, idx) => (
            <li key={idx} className="text-sm text-neutral-300 leading-relaxed">
              {renderInlineText(item)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    if (!line.trim()) {
      i++;
      continue;
    }

    elements.push(
      <p key={`p-${i}`} className="my-2.5 text-sm text-neutral-300 leading-relaxed">
        {renderInlineText(line)}
      </p>
    );
    i++;
  }

  return <div className={className}>{elements}</div>;
};
