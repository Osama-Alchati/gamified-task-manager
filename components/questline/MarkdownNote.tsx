'use client';

import { Fragment, type ReactNode } from 'react';
import {
  parseMarkdownBlocks,
  sanitizeMarkdownUrl,
  type InlineToken,
  type MarkdownBlock,
} from '@/lib/markdown';

interface MarkdownNoteProps {
  note: string;
  onToggleChecklist?: (lineIndex: number) => void;
}

function renderInline(tokens: InlineToken[]): ReactNode[] {
  return tokens.map((token, idx) => {
    switch (token.type) {
      case 'text':
        return <Fragment key={idx}>{token.text}</Fragment>;
      case 'bold':
        return <strong key={idx}>{token.text}</strong>;
      case 'italic':
        return <em key={idx}>{token.text}</em>;
      case 'code':
        return (
          <code key={idx} className="ql-md-code">
            {token.text}
          </code>
        );
      case 'link': {
        const safeUrl = sanitizeMarkdownUrl(token.url);
        if (!safeUrl) {
          return <Fragment key={idx}>{`[${token.label}](${token.url})`}</Fragment>;
        }
        return (
          <a
            key={idx}
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="ql-md-link"
          >
            {token.label}
          </a>
        );
      }
      default:
        return null;
    }
  });
}

function renderHeading(
  level: 1 | 2 | 3 | 4 | 5 | 6,
  tokens: InlineToken[],
  key: string,
): ReactNode {
  const content = renderInline(tokens);
  const cls = `ql-md-h ql-md-h${level}`;
  switch (level) {
    case 1:
      return (
        <h3 key={key} className={cls}>
          {content}
        </h3>
      );
    case 2:
      return (
        <h4 key={key} className={cls}>
          {content}
        </h4>
      );
    case 3:
      return (
        <h5 key={key} className={cls}>
          {content}
        </h5>
      );
    default:
      return (
        <h6 key={key} className={cls}>
          {content}
        </h6>
      );
  }
}

export default function MarkdownNote({ note, onToggleChecklist }: MarkdownNoteProps) {
  const blocks = parseMarkdownBlocks(note);

  if (blocks.length === 0) {
    return <p className="ql-md-empty">No notes yet. Switch to Edit to add Markdown or - [ ] checklists.</p>;
  }

  const elements: ReactNode[] = [];
  let i = 0;

  while (i < blocks.length) {
    const block: MarkdownBlock = blocks[i];

    if (block.type === 'bullet') {
      const items: Extract<MarkdownBlock, { type: 'bullet' }>[] = [];
      while (i < blocks.length && blocks[i].type === 'bullet') {
        items.push(blocks[i] as Extract<MarkdownBlock, { type: 'bullet' }>);
        i++;
      }
      elements.push(
        <ul key={`ul-${i}`} className="ql-md-ul">
          {items.map((item, idx) => (
            <li key={idx}>{renderInline(item.tokens)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    if (block.type === 'checklist') {
      const items: Extract<MarkdownBlock, { type: 'checklist' }>[] = [];
      while (i < blocks.length && blocks[i].type === 'checklist') {
        items.push(blocks[i] as Extract<MarkdownBlock, { type: 'checklist' }>);
        i++;
      }
      elements.push(
        <div key={`chk-${i}`} className="ql-md-checklist">
          {items.map((item) => (
            <label
              key={item.lineIndex}
              className={`ql-md-check${item.checked ? ' done' : ''}`}
            >
              <input
                type="checkbox"
                checked={item.checked}
                onChange={() => onToggleChecklist?.(item.lineIndex)}
              />
              <span>{renderInline(item.tokens)}</span>
            </label>
          ))}
        </div>,
      );
      continue;
    }

    switch (block.type) {
      case 'heading':
        elements.push(renderHeading(block.level, block.tokens, `h-${i}`));
        break;
      case 'codeblock':
        elements.push(
          <pre key={`pre-${i}`} className="ql-md-pre">
            {block.lang && <span className="ql-md-lang">{block.lang}</span>}
            <code>{block.code}</code>
          </pre>,
        );
        break;
      case 'paragraph':
        elements.push(
          <p key={`p-${i}`} className="ql-md-p">
            {renderInline(block.tokens)}
          </p>,
        );
        break;
    }
    i++;
  }

  return <div className="ql-md">{elements}</div>;
}
