export type InlineToken =
  | { type: 'text'; text: string }
  | { type: 'bold'; text: string }
  | { type: 'italic'; text: string }
  | { type: 'code'; text: string }
  | { type: 'link'; label: string; url: string };

export type MarkdownBlock =
  | { type: 'heading'; level: 1 | 2 | 3 | 4 | 5 | 6; tokens: InlineToken[] }
  | { type: 'checklist'; lineIndex: number; checked: boolean; text: string; tokens: InlineToken[] }
  | { type: 'bullet'; tokens: InlineToken[] }
  | { type: 'codeblock'; lang: string; code: string }
  | { type: 'paragraph'; tokens: InlineToken[] };

export function sanitizeMarkdownUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;

  // Reject any ASCII control characters (including tabs/newlines inside schemes)
  for (let i = 0; i < trimmed.length; i++) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return null;
    }
  }

  // Allow fragment links
  if (trimmed.startsWith('#')) {
    return trimmed;
  }

  // Allow single-leading-slash relative paths, rejecting protocol-relative //evil.com and /\evil.com
  if (/^\/(?![/\\])/.test(trimmed)) {
    return trimmed;
  }

  // Strict scheme allowlist: http://, https://, mailto:
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('https://') || lower.startsWith('http://') || lower.startsWith('mailto:')) {
    return trimmed;
  }

  return null;
}

export function parseInlineTokens(input: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  let buf = '';
  let i = 0;

  const flushText = () => {
    if (buf.length > 0) {
      tokens.push({ type: 'text', text: buf });
      buf = '';
    }
  };

  while (i < input.length) {
    const ch = input[i];

    // Inline code: `...`
    if (ch === '`') {
      const close = input.indexOf('`', i + 1);
      if (close > i + 1) {
        flushText();
        tokens.push({ type: 'code', text: input.slice(i + 1, close) });
        i = close + 1;
        continue;
      }
    }

    // Markdown link: [label](url)
    if (ch === '[') {
      const closeBracket = input.indexOf(']', i + 1);
      if (closeBracket !== -1 && input[closeBracket + 1] === '(') {
        const closeParen = input.indexOf(')', closeBracket + 2);
        if (closeParen !== -1) {
          const label = input.slice(i + 1, closeBracket);
          const rawUrl = input.slice(closeBracket + 2, closeParen);
          const safeUrl = sanitizeMarkdownUrl(rawUrl);
          if (safeUrl) {
            flushText();
            tokens.push({ type: 'link', label, url: safeUrl });
            i = closeParen + 1;
            continue;
          }
          // Unsafe URL: keep strictly as plain text
          buf += input.slice(i, closeParen + 1);
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Bold: **...**
    if (ch === '*' && input[i + 1] === '*') {
      const close = input.indexOf('**', i + 2);
      if (close > i + 2) {
        flushText();
        tokens.push({ type: 'bold', text: input.slice(i + 2, close) });
        i = close + 2;
        continue;
      }
    }

    // Italic: *...*
    if (ch === '*') {
      const close = input.indexOf('*', i + 1);
      if (close > i + 1) {
        flushText();
        tokens.push({ type: 'italic', text: input.slice(i + 1, close) });
        i = close + 1;
        continue;
      }
    }

    // Italic: _..._ (word-boundary guarded so snake_case stays literal)
    if (ch === '_' && (i === 0 || /[\s([{"']/.test(input[i - 1]))) {
      const close = input.indexOf('_', i + 1);
      if (
        close > i + 1 &&
        input[i + 1] !== ' ' &&
        input[close - 1] !== ' ' &&
        (close + 1 === input.length || /[\s.,!?;:)\]}"']/.test(input[close + 1]))
      ) {
        flushText();
        tokens.push({ type: 'italic', text: input.slice(i + 1, close) });
        i = close + 1;
        continue;
      }
    }

    buf += ch;
    i++;
  }

  flushText();
  return tokens;
}

interface ParsedChecklistLine {
  checked: boolean;
  bracketValueIndex: number;
  text: string;
}

function parseChecklistLine(line: string): ParsedChecklistLine | null {
  let pos = 0;
  while (pos < line.length && (line[pos] === ' ' || line[pos] === '\t')) {
    pos++;
  }
  if (pos >= line.length || (line[pos] !== '-' && line[pos] !== '*')) {
    return null;
  }
  pos++;
  if (pos >= line.length || (line[pos] !== ' ' && line[pos] !== '\t')) {
    return null;
  }
  while (pos < line.length && (line[pos] === ' ' || line[pos] === '\t')) {
    pos++;
  }
  if (pos + 2 >= line.length || line[pos] !== '[' || line[pos + 2] !== ']') {
    return null;
  }
  const stateChar = line[pos + 1];
  if (stateChar !== ' ' && stateChar !== 'x' && stateChar !== 'X') {
    return null;
  }
  const after = pos + 3;
  if (after < line.length && line[after] !== ' ' && line[after] !== '\t') {
    return null;
  }
  return {
    checked: stateChar === 'x' || stateChar === 'X',
    bracketValueIndex: pos + 1,
    text: line.slice(after).trimStart(),
  };
}

function parseBulletLine(line: string): string | null {
  let pos = 0;
  while (pos < line.length && (line[pos] === ' ' || line[pos] === '\t')) {
    pos++;
  }
  if (pos >= line.length || (line[pos] !== '-' && line[pos] !== '*')) {
    return null;
  }
  pos++;
  if (pos >= line.length || (line[pos] !== ' ' && line[pos] !== '\t')) {
    return null;
  }
  return line.slice(pos).trimStart();
}

function parseHeadingLine(line: string): { level: 1 | 2 | 3 | 4 | 5 | 6; text: string } | null {
  let pos = 0;
  while (pos < line.length && line[pos] === ' ' && pos < 3) {
    pos++;
  }
  let hashes = 0;
  while (pos + hashes < line.length && line[pos + hashes] === '#' && hashes < 7) {
    hashes++;
  }
  if (hashes < 1 || hashes > 6) {
    return null;
  }
  const after = pos + hashes;
  if (after >= line.length || (line[after] !== ' ' && line[after] !== '\t')) {
    return null;
  }
  return {
    level: hashes as 1 | 2 | 3 | 4 | 5 | 6,
    text: line.slice(after).trim(),
  };
}

function isCodeFenceLine(line: string): { lang: string } | null {
  let pos = 0;
  while (pos < line.length && line[pos] === ' ' && pos < 3) {
    pos++;
  }
  if (line.startsWith('```', pos)) {
    return { lang: line.slice(pos + 3).trim() };
  }
  return null;
}

export function parseMarkdownBlocks(input: string): MarkdownBlock[] {
  if (!input) return [];

  const lines = input.split(/\r?\n/);
  const blocks: MarkdownBlock[] = [];
  let paragraphLines: string[] = [];

  const flushParagraph = () => {
    if (paragraphLines.length > 0) {
      blocks.push({
        type: 'paragraph',
        tokens: parseInlineTokens(paragraphLines.join(' ')),
      });
      paragraphLines = [];
    }
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    const fence = isCodeFenceLine(line);
    if (fence) {
      flushParagraph();
      const codeLines: string[] = [];
      let j = i + 1;
      while (j < lines.length && !isCodeFenceLine(lines[j])) {
        codeLines.push(lines[j]);
        j++;
      }
      blocks.push({
        type: 'codeblock',
        lang: fence.lang,
        code: codeLines.join('\n'),
      });
      i = j;
      continue;
    }

    if (line.trim().length === 0) {
      flushParagraph();
      continue;
    }

    const heading = parseHeadingLine(line);
    if (heading) {
      flushParagraph();
      blocks.push({
        type: 'heading',
        level: heading.level,
        tokens: parseInlineTokens(heading.text),
      });
      continue;
    }

    const checklist = parseChecklistLine(line);
    if (checklist) {
      flushParagraph();
      blocks.push({
        type: 'checklist',
        lineIndex: i,
        checked: checklist.checked,
        text: checklist.text,
        tokens: parseInlineTokens(checklist.text),
      });
      continue;
    }

    const bullet = parseBulletLine(line);
    if (bullet !== null) {
      flushParagraph();
      blocks.push({
        type: 'bullet',
        tokens: parseInlineTokens(bullet),
      });
      continue;
    }

    paragraphLines.push(line.trim());
  }

  flushParagraph();
  return blocks;
}

export function checklistStats(input: string): { total: number; done: number } {
  if (!input) return { total: 0, done: 0 };
  const blocks = parseMarkdownBlocks(input);
  let total = 0;
  let done = 0;
  for (const block of blocks) {
    if (block.type === 'checklist') {
      total++;
      if (block.checked) done++;
    }
  }
  return { total, done };
}

export function toggleChecklistLine(input: string, lineIndex: number): string {
  if (!input || !Number.isInteger(lineIndex) || lineIndex < 0) {
    return input;
  }

  const parts = input.split(/(\r?\n)/);
  const partIdx = lineIndex * 2;
  if (partIdx >= parts.length) {
    return input;
  }

  const line = parts[partIdx];
  const parsed = parseChecklistLine(line);
  if (!parsed) {
    return input;
  }

  const nextChar = parsed.checked ? ' ' : 'x';
  parts[partIdx] =
    line.slice(0, parsed.bracketValueIndex) + nextChar + line.slice(parsed.bracketValueIndex + 1);
  return parts.join('');
}
