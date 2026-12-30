/* MaStudio Semantic Document Compiler, Linter & Reverse Extractor (Zero External Deps) */

import { jsonResponse } from './auth.js';

export const API_CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-API-Key, X-Client-Id, X-Client-Code, X-Client-Name, If-Match',
  'Access-Control-Max-Age': '86400'
};

export function apiJson(data, status = 200, extraHeaders = {}) {
  return jsonResponse(data, status, { ...API_CORS_HEADERS, ...extraHeaders });
}

export function apiOptionsResponse() {
  return new Response(null, { status: 204, headers: API_CORS_HEADERS });
}

function timingSafeEqualStr(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  const len = Math.max(sa.length, sb.length);
  let diff = sa.length ^ sb.length;
  for (let i = 0; i < len; i++) {
    diff |= (sa.charCodeAt(i) || 0) ^ (sb.charCodeAt(i) || 0);
  }
  return diff === 0;
}

/**
 * Optional API key guard.
 * When env.MASTUDIO_API_KEY is configured, callers must supply a matching
 * Authorization: Bearer <key> or X-API-Key: <key> header.
 */
export function checkApiAuth(request, env) {
  const expected = env && env.MASTUDIO_API_KEY ? String(env.MASTUDIO_API_KEY).trim() : '';
  if (!expected) return { ok: true, mode: 'open' };
  const auth = request.headers.get('Authorization') || '';
  const bearer = /^bearer\s+/i.test(auth) ? auth.replace(/^bearer\s+/i, '').trim() : '';
  const xKey = (request.headers.get('X-API-Key') || '').trim();
  const supplied = bearer || xKey;
  if (supplied && timingSafeEqualStr(supplied, expected)) {
    return { ok: true, mode: 'api_key' };
  }
  return { ok: false, error: 'Invalid or missing API key (provide Authorization: Bearer <key> or X-API-Key)' };
}

export function escapeHtml(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function decodeEntities(s) {
  return String(s ?? '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/**
 * Normalizes \(...\) -> $...$ and \[...\] -> $$...$$ outside code spans/fences.
 */
export function normalizeLatexDelimiters(src, warnings = []) {
  const input = String(src ?? '');
  if (!input.includes('\\(') && !input.includes('\\[')) return input;
  const saved = [];
  let work = input.replace(/```[\s\S]*?```|`[^`\n]+`/g, (m) => {
    saved.push(m);
    return `\uE000C${saved.length - 1}\uE001`;
  });
  let changed = false;
  work = work.replace(/\\\[([\s\S]*?)\\\]/g, (_, inner) => {
    changed = true;
    return `$$${inner.trim()}$$`;
  });
  work = work.replace(/\\\(([\s\S]*?)\\\)/g, (_, inner) => {
    changed = true;
    return `$${inner.trim()}$`;
  });
  if (changed && !warnings.some(w => w.code === 'latex_normalized')) {
    warnings.push({
      code: 'latex_normalized',
      message: 'Normalized \\(...\\) / \\[...\\] delimiters to $...$ / $$...$$ for MaStudio.'
    });
  }
  return work.replace(/\uE000C(\d+)\uE001/g, (_, i) => saved[Number(i)] || '');
}

function sanitizeHttpUrl(raw) {
  const s = String(raw || '').trim();
  if (/^https?:\/\//i.test(s)) return s;
  return '';
}

/**
 * Renders inline Markdown safely (all HTML escaped first) while preserving $...$, $$...$$,
 * bare \begin{env}...\end{env} math, escaped \$ currency, and inline code intact.
 */
const DOC_MATH_ENV_RE = /^\\begin\{(align\*?|aligned|equation\*?|gather\*?|multline\*?|cases|dcases|pmatrix|bmatrix|Bmatrix|vmatrix|Vmatrix|matrix|array|split)\}/;
function looksLikeCurrencySpan(inner, nextCh) {
  if (!inner || !inner.trim()) return true;
  if (/^\d/.test(inner) && /\d/.test(nextCh)) return true;
  const hasMathSyntax = /\\|[\^_{}=<>+\-*/()[\]|~∈≤≥≠→∞∑∫∏√±×÷∂∇α-ωΑ-Ω]/.test(inner);
  if (hasMathSyntax) return false;
  if (/^\s+\d/.test(inner)) return true;
  if (/^\d[\d.,]*\s+[A-Za-z\u4e00-\u9fff]/.test(inner.trim())) return true;
  const words = inner.trim().split(/\s+/);
  if (words.length >= 3 && words.every(w => /^[A-Za-z\u4e00-\u9fff,.;:!?'"]+$/.test(w))) return true;
  return false;
}

function renderInlineSafe(rawText) {
  const src = String(rawText ?? '');
  const savedMath = [];
  const savedCode = [];
  let work = '';
  for (let i = 0; i < src.length; ) {
    const ch = src[i];
    // Inline code span (protects $ and markdown inside code)
    if (ch === '`') {
      let j = i + 1;
      while (j < src.length && src[j] !== '`' && src[j] !== '\n') j++;
      if (j < src.length && src[j] === '`' && j > i + 1) {
        savedCode.push(src.slice(i + 1, j));
        work += `\uE000K${savedCode.length - 1}\uE001`;
        i = j + 1;
        continue;
      }
      work += ch; i++; continue;
    }
    // Escaped \$ (accounting/economics currency)
    if (ch === '\\' && src[i + 1] === '$') {
      savedCode.push('$'); // preserve as literal escaped dollar (not re-parsed by KaTeX)
      work += `\uE000D${savedCode.length - 1}\uE001`;
      i += 2;
      continue;
    }
    // Bare LaTeX display environments \begin{align*}...\end{align*}
    if (ch === '\\' && src.startsWith('\\begin{', i)) {
      const envM = src.slice(i, i + 32).match(DOC_MATH_ENV_RE);
      if (envM) {
        const endTag = `\\end{${envM[1]}}`;
        const endIdx = src.indexOf(endTag, i + envM[0].length);
        if (endIdx !== -1) {
          savedMath.push(src.slice(i, endIdx + endTag.length));
          work += `\uE000M${savedMath.length - 1}\uE001`;
          i = endIdx + endTag.length;
          continue;
        }
      }
    }
    // Bare mhchem chemistry/unit macros \ce{...} and \pu{...}
    if (ch === '\\' && (src.startsWith('\\ce{', i) || src.startsWith('\\pu{', i))) {
      let depth = 0;
      let endPos = -1;
      for (let k = i + 3; k < src.length; k++) {
        if (src[k] === '\\' && k + 1 < src.length) { k++; continue; }
        if (src[k] === '{') depth++;
        else if (src[k] === '}') {
          depth--;
          if (depth === 0) { endPos = k + 1; break; }
        }
      }
      if (endPos !== -1) {
        savedMath.push(`$${src.slice(i, endPos)}$`);
        work += `\uE000M${savedMath.length - 1}\uE001`;
        i = endPos;
        continue;
      }
    }
    // Display math $$...$$
    if (ch === '$' && src[i + 1] === '$') {
      let j = i + 2;
      let found = -1;
      while (j < src.length - 1) {
        if (src[j] === '\\' && src[j + 1] === '$') { j += 2; continue; }
        if (src[j] === '$' && src[j + 1] === '$') { found = j; break; }
        j++;
      }
      if (found !== -1 && src.slice(i + 2, found).trim()) {
        savedMath.push(src.slice(i, found + 2));
        work += `\uE000M${savedMath.length - 1}\uE001`;
        i = found + 2;
        continue;
      }
      work += '$$'; i += 2; continue;
    }
    // Inline math $...$
    if (ch === '$') {
      let j = i + 1;
      let found = -1;
      while (j < src.length && src[j] !== '\n') {
        if (src[j] === '\\' && j + 1 < src.length && src[j + 1] === '$') { j += 2; continue; }
        if (src[j] === '$') { found = j; break; }
        j++;
      }
      if (found > i + 1) {
        const inner = src.slice(i + 1, found);
        const nextCh = src[found + 1] || '';
        if (!looksLikeCurrencySpan(inner, nextCh) && inner.trim()) {
          savedMath.push(`$${inner.trim()}$`);
          work += `\uE000M${savedMath.length - 1}\uE001`;
          i = found + 1;
          continue;
        }
      }
      work += '$'; i++; continue;
    }
    work += ch; i++;
  }

  let out = escapeHtml(work);
  out = out.replace(/!\[([^\]]*?)\]\(([^)\s]+)\)/g, (_, alt, url) => {
    const safeUrl = sanitizeHttpUrl(decodeEntities(url));
    if (!safeUrl) return alt;
    return `<img src="${escapeHtml(safeUrl)}" alt="${alt}" style="max-width:100%;height:auto;border-radius:6px;" />`;
  });
  out = out.replace(/\[([^\]]+?)\]\(([^)\s]+)\)/g, (_, label, url) => {
    const safeUrl = sanitizeHttpUrl(decodeEntities(url));
    if (!safeUrl) return `${label}`;
    return `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });
  out = out.replace(/&lt;(https?:\/\/[^\s<>]+)&gt;/g, (_, url) => {
    const safeUrl = sanitizeHttpUrl(decodeEntities(url));
    if (!safeUrl) return `&lt;${url}&gt;`;
    return `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(safeUrl)}</a>`;
  });
  out = out
    .replace(/\*\*\*([^*]+?)\*\*\*/g, '<strong><em>$1</em></strong>')
    .replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/__([^_\n]+?)__/g, '<strong>$1</strong>')
    .replace(/\*([^*]+?)\*/g, '<em>$1</em>')
    .replace(/(?<![A-Za-z0-9])_([^_\s][^_\n]*?)_(?![A-Za-z0-9])/g, '<em>$1</em>')
    .replace(/~~([^~]+?)~~/g, '<del>$1</del>')
    .replace(/==([^=\n]+?)==/g, '<mark>$1</mark>');

  out = out.replace(/\uE000K(\d+)\uE001/g, (_, idx) => `<code>${escapeHtml(savedCode[Number(idx)] || '')}</code>`);
  out = out.replace(/\uE000D(\d+)\uE001/g, () => '<span>$</span>');
  out = out.replace(/\uE000M(\d+)\uE001/g, (_, idx) => escapeHtml(savedMath[Number(idx)] || ''));
  return out;
}

function renderListBlock(listLines) {
  const root = { children: [] };
  const stack = [{ indent: -1, node: root }];
  for (const raw of listLines) {
    const m = raw.match(/^(\s*)([-*+]|\d+\.)\s+(.*)$/);
    if (!m) continue;
    const indent = m[1].replace(/\t/g, '  ').length;
    const ordered = /^\d+\.$/.test(m[2]);
    let content = m[3];
    let taskAttr = '';
    const tm = content.match(/^\[([ xX])\]\s+(.*)$/);
    if (tm && !ordered) {
      const checked = tm[1].toLowerCase() === 'x';
      taskAttr = ` class="nb-task-item"`;
      content = `<input type="checkbox"${checked ? ' checked' : ''} disabled /> ${renderInlineSafe(tm[2])}`;
    } else {
      content = renderInlineSafe(content);
    }
    while (stack.length > 1 && stack[stack.length - 1].indent >= indent) stack.pop();
    const parent = stack[stack.length - 1].node;
    const item = { ordered, taskAttr, content, children: [] };
    parent.children.push(item);
    stack.push({ indent, node: item });
  }
  const serialize = (items) => {
    if (!items.length) return '';
    let out = '';
    let i = 0;
    while (i < items.length) {
      const tag = items[i].ordered ? 'ol' : 'ul';
      const group = [];
      while (i < items.length && items[i].ordered === (tag === 'ol')) {
        const it = items[i];
        group.push(`<li${it.taskAttr}>${it.content}${serialize(it.children)}</li>`);
        i++;
      }
      out += `<${tag}>${group.join('')}</${tag}>`;
    }
    return out;
  };
  return serialize(root.children);
}

/**
 * XSS-safe block Markdown -> HTML renderer tailored for MaStudio's text/callout blocks.
 * Leaves $...$ and $$...$$ math intact for MaStudio's native renderInlineMath().
 */
export function markdownToSafeHtml(md, warnings = []) {
  const normalized = normalizeLatexDelimiters(String(md ?? '').replace(/\r\n/g, '\n'), warnings);
  const lines = normalized.split('\n');
  const html = [];
  let i = 0;

  while (i < lines.length) {
    const raw = lines[i];
    const trimmed = raw.trim();
    if (!trimmed) { i++; continue; }

    // Fenced code block
    if (trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim().replace(/[^a-zA-Z0-9_-]/g, '');
      const codeLines = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      const cls = lang ? ` class="language-${escapeHtml(lang)}"` : '';
      html.push(`<pre><code${cls}>${escapeHtml(codeLines.join('\n'))}</code></pre>`);
      continue;
    }

    // Horizontal rule inside callout/markdown blocks
    if (/^(?:\*{3,}|_{3,}|-{3,})$/.test(trimmed)) {
      html.push('<hr>');
      i++;
      continue;
    }

    // Standalone display math block $$ ... $$
    if (trimmed.startsWith('$$')) {
      if (trimmed.endsWith('$$') && trimmed.length > 4) {
        html.push(escapeHtml(trimmed));
        i++;
        continue;
      }
      const mathLines = [trimmed];
      i++;
      while (i < lines.length) {
        mathLines.push(lines[i]);
        if (lines[i].trim().endsWith('$$')) { i++; break; }
        i++;
      }
      html.push(escapeHtml(mathLines.join('\n')));
      continue;
    }

    // Standalone bare LaTeX environment \begin{align*}...\end{align*}
    const envStart = trimmed.match(DOC_MATH_ENV_RE);
    if (envStart) {
      const endTag = `\\end{${envStart[1]}}`;
      if (trimmed.includes(endTag)) {
        html.push(escapeHtml(trimmed));
        i++;
        continue;
      }
      const mathLines = [raw];
      i++;
      while (i < lines.length) {
        mathLines.push(lines[i]);
        if (lines[i].includes(endTag)) { i++; break; }
        i++;
      }
      html.push(escapeHtml(mathLines.join('\n')));
      continue;
    }

    // Headings H1-H6
    const hm = trimmed.match(/^(#{1,6})\s+(.+)$/);
    if (hm) {
      const lvl = hm[1].length;
      html.push(`<h${lvl}>${renderInlineSafe(hm[2])}</h${lvl}>`);
      i++;
      continue;
    }

    // Blockquote (recursive for nested lists / display math / headings)
    if (/^>\s?/.test(trimmed)) {
      const qLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      html.push(`<blockquote>${markdownToSafeHtml(qLines.join('\n'), warnings)}</blockquote>`);
      continue;
    }

    // Nested ordered/unordered/task lists
    if (/^(\s*)([-*+]|\d+\.)\s+/.test(raw)) {
      const listLines = [];
      while (i < lines.length && /^(\s*)([-*+]|\d+\.)\s+/.test(lines[i])) {
        listLines.push(lines[i]);
        i++;
      }
      html.push(renderListBlock(listLines));
      continue;
    }

    // Paragraph (gather until blank line or block boundary)
    const pLines = [];
    while (i < lines.length) {
      const lr = lines[i];
      const t = lr.trim();
      if (!t || t.startsWith('```') || t.startsWith('$$') || DOC_MATH_ENV_RE.test(t) || /^(?:\*{3,}|_{3,}|-{3,})$/.test(t) || /^#{1,6}\s+/.test(t) || /^>\s?/.test(t) || /^(\s*)([-*+]|\d+\.)\s+/.test(lr)) {
        break;
      }
      pLines.push(t);
      i++;
    }
    if (pLines.length) {
      html.push(`<p>${renderInlineSafe(pLines.join('\n')).replace(/\n/g, '<br>')}</p>`);
    }
  }

  return html.length ? html.join('') : '<p><br></p>';
}

function splitTableRow(line) {
  let s = line.trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1);
  const cells = [];
  let cur = '';
  let inCode = false;
  let mathMode = null; // null | '$' | '$$' | '\\(' | '\\['
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === '\\' && i + 1 < s.length) {
      const nxt = s[i + 1];
      if (nxt === '|' && !mathMode && !inCode) { cur += '|'; i++; continue; }
      if (!inCode && mathMode === null && nxt === '(') { mathMode = '\\('; cur += '\\('; i++; continue; }
      if (!inCode && mathMode === null && nxt === '[') { mathMode = '\\['; cur += '\\['; i++; continue; }
      if (mathMode === '\\(' && nxt === ')') { mathMode = null; cur += '\\)'; i++; continue; }
      if (mathMode === '\\[' && nxt === ']') { mathMode = null; cur += '\\]'; i++; continue; }
      cur += ch + nxt; i++; continue;
    }
    if (ch === '`' && !mathMode) { inCode = !inCode; cur += ch; continue; }
    if (!inCode) {
      if (ch === '$' && s[i + 1] === '$') {
        if (mathMode === '$$') mathMode = null;
        else if (mathMode === null) mathMode = '$$';
        cur += '$$'; i++; continue;
      }
      if (ch === '$') {
        if (mathMode === '$') mathMode = null;
        else if (mathMode === null) mathMode = '$';
        cur += '$'; continue;
      }
    }
    if (ch === '|' && !inCode && !mathMode) {
      cells.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  cells.push(cur.trim());
  return cells;
}

function isTableSeparator(line) {
  const s = line.trim();
  if (!s.includes('|') || !s.includes('-')) return false;
  const cells = splitTableRow(s);
  return cells.length > 0 && cells.every(c => /^:?-{2,}:?$/.test(c));
}

const VALID_CALLOUTS = new Set(['theorem', 'proof', 'note', 'key']);
const DEFAULT_CALLOUT_TITLES_ZH = {
  theorem: '定理',
  proof: '证明',
  note: '注释',
  key: '要点'
};
const DEFAULT_CALLOUT_TITLES_EN = {
  theorem: 'Theorem',
  proof: 'Proof',
  note: 'Note',
  key: 'Key Idea'
};
function defaultCalloutTitle(variant, lang) {
  const map = lang === 'en' ? DEFAULT_CALLOUT_TITLES_EN : DEFAULT_CALLOUT_TITLES_ZH;
  return map[variant] || map.note;
}

/**
 * Parses rich MaStudio Markdown into semantic blocks suitable for compileSemanticBlocks().
 */
export function parseMarkdownToSemanticBlocks(markdown, warnings = [], lang = 'zh') {
  const normalized = normalizeLatexDelimiters(String(markdown ?? '').replace(/\r\n/g, '\n'), warnings);
  const lines = normalized.split('\n');
  const blocks = [];
  let buf = [];

  const flushText = () => {
    const joined = buf.join('\n').trim();
    buf = [];
    if (joined) blocks.push({ type: 'markdown', content: joined });
  };

  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Explicit pagebreak comment: <!-- pagebreak: Label -->
    const pbMatch = trimmed.match(/^<!--\s*pagebreak(?:\s*:\s*(.*?))?\s*-->$/i);
    if (pbMatch) {
      flushText();
      blocks.push({ type: 'pagebreak', label: (pbMatch[1] || '').trim() });
      i++;
      continue;
    }

    // Standalone --- => pagebreak
    if (/^-{3,}$/.test(trimmed)) {
      flushText();
      blocks.push({ type: 'pagebreak', label: '' });
      i++;
      continue;
    }

    // Standalone *** => divider
    if (/^\*{3,}$/.test(trimmed)) {
      flushText();
      blocks.push({ type: 'divider' });
      i++;
      continue;
    }

    // Fenced ```calc / ```math-eval => live compute block(s)
    const calcFence = trimmed.match(/^```(calc|math-eval)\s*$/i);
    if (calcFence) {
      flushText();
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        const expr = lines[i].trim();
        if (expr && !expr.startsWith('#') && !expr.startsWith('//')) {
          blocks.push({ type: 'calc', expr });
        }
        i++;
      }
      if (i < lines.length) i++;
      continue;
    }

    // Other fenced code block (keep intact inside markdown text buffer)
    if (trimmed.startsWith('```')) {
      buf.push(line);
      i++;
      while (i < lines.length) {
        buf.push(lines[i]);
        if (lines[i].trim().startsWith('```')) { i++; break; }
        i++;
      }
      continue;
    }

    // Callout blockquote: > [!theorem|proof|note|key] Optional Title
    const calloutMatch = trimmed.match(/^>\s*\[!(theorem|proof|note|key)\]\s*(.*)$/i);
    if (calloutMatch) {
      flushText();
      const variant = calloutMatch[1].toLowerCase();
      const title = calloutMatch[2].trim() || defaultCalloutTitle(variant, lang);
      const bodyLines = [];
      i++;
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        bodyLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      blocks.push({ type: 'callout', variant, title, content: bodyLines.join('\n') });
      continue;
    }

    // GFM pipe table
    if (trimmed.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
      flushText();
      const headers = splitTableRow(trimmed);
      i += 2;
      const rows = [];
      while (i < lines.length && lines[i].trim().includes('|') && lines[i].trim() !== '') {
        rows.push(splitTableRow(lines[i]));
        i++;
      }
      blocks.push({ type: 'table', kind: 'rich', headers, rows });
      continue;
    }

    // Split text blocks on headings so outline navigation & slide density stay clean
    if (/^#{1,3}\s+/.test(trimmed) && buf.some(l => l.trim() !== '')) {
      flushText();
    }
    buf.push(line);
    i++;
  }
  flushText();
  return blocks;
}

function makeBlockId(prefix, idx) {
  return `${prefix}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Compiles semantic blocks into exact MaStudio native notebook block objects.
 */
export function compileSemanticBlocks(blocks, opts = {}) {
  const warnings = Array.isArray(opts.warnings) ? opts.warnings : [];
  const idPrefix = opts.idPrefix || `nb_ai_${Date.now()}`;
  if (!Array.isArray(blocks)) return { blocks: [], warnings, stats: computeStats([]) };

  const out = [];
  for (let idx = 0; idx < blocks.length; idx++) {
    const raw = blocks[idx];
    if (!raw || typeof raw !== 'object') {
      warnings.push({ code: 'skipped_block', index: idx, message: 'Skipped non-object block entry.' });
      continue;
    }
    const id = typeof raw.id === 'string' && /^[a-zA-Z0-9_-]{3,48}$/.test(raw.id)
      ? raw.id
      : makeBlockId(idPrefix, out.length);
    const type = String(raw.type || '').toLowerCase();

    if (type === 'heading') {
      const level = Math.max(1, Math.min(6, Number(raw.level) || 2));
      const text = String(raw.text ?? raw.content ?? '').trim();
      if (!text) continue;
      const norm = normalizeLatexDelimiters(text, warnings);
      out.push({ id, type: 'text', html: `<h${level}>${renderInlineSafe(norm)}</h${level}>` });
    } else if (type === 'text' || type === 'markdown') {
      const src = raw.content ?? raw.markdown ?? raw.text ?? '';
      out.push({ id, type: 'text', html: markdownToSafeHtml(String(src), warnings) });
    } else if (type === 'math') {
      const tex = String(raw.tex ?? raw.content ?? '').trim().replace(/^\$\$|\$\$$|^\$|\$$/g, '').trim();
      if (!tex) continue;
      const display = raw.display !== false;
      out.push({ id, type: 'text', html: display ? escapeHtml(`$$${tex}$$`) : `<p>${escapeHtml(`$${tex}$`)}</p>` });
    } else if (type === 'calc' || type === 'compute') {
      const expr = String(raw.expr ?? raw.expression ?? raw.content ?? '').trim();
      if (!expr) {
        warnings.push({ code: 'empty_calc', index: idx, message: 'Skipped empty calc block.' });
        continue;
      }
      out.push({
        id,
        type: 'calc',
        expr,
        tex: typeof raw.tex === 'string' ? raw.tex : '',
        raw: typeof raw.raw === 'string' ? raw.raw : '',
        error: ''
      });
    } else if (type === 'callout') {
      const v = String(raw.variant || 'note').toLowerCase();
      const variant = VALID_CALLOUTS.has(v) ? v : 'note';
      const title = String(raw.title || defaultCalloutTitle(variant, opts.lang)).trim().slice(0, 80);
      const src = raw.content ?? raw.markdown ?? raw.text ?? '';
      out.push({
        id,
        type: 'callout',
        variant,
        title,
        html: markdownToSafeHtml(String(src), warnings)
      });
    } else if (type === 'table') {
      const kind = raw.kind === 'calc' ? 'calc' : 'rich';
      const headers = Array.isArray(raw.headers) ? raw.headers.map(h => String(h ?? '')) : ['Col 1', 'Col 2'];
      const rows = Array.isArray(raw.rows)
        ? raw.rows.map(r => Array.isArray(r) ? r.map(c => String(c ?? '')) : [String(r ?? '')])
        : [];
      out.push({ id, type: 'table', kind, headers, rows, styles: {} });
    } else if (type === 'pagebreak') {
      out.push({ id, type: 'pagebreak', label: String(raw.label ?? '').trim().slice(0, 60) });
    } else if (type === 'divider') {
      out.push({ id, type: 'divider' });
    } else {
      warnings.push({ code: 'unknown_block_type', index: idx, message: `Unsupported block type "${type}" skipped.` });
    }
  }

  // Pagination hygiene: only run for full documents (never strip leading --- on patch fragments!)
  if (!opts.isFragment) {
    const dedup = [];
    for (const b of out) {
      if (b.type === 'pagebreak' && (!dedup.length || dedup[dedup.length - 1].type === 'pagebreak')) continue;
      dedup.push(b);
    }
    while (dedup.length && dedup[dedup.length - 1].type === 'pagebreak') dedup.pop();
    const totalCharsAll = dedup.reduce((s, b) => s + stripHtml(b.html || b.expr || '').length, 0);
    const hasAnyBreak = dedup.some(b => b.type === 'pagebreak');
    const isH2Block = (b) => b && b.type === 'text' && /^\s*<h2\b/i.test(String(b.html || ''));
    const normalized = [];
    if (!hasAnyBreak && (dedup.length > 10 || totalCharsAll > 2400)) {
      let sb = 0, sc = 0;
      for (const b of dedup) {
        if (isH2Block(b) && (sb >= 3 || sc >= 550)) {
          normalized.push({ id: `nb_pb_${normalized.length}`, type: 'pagebreak', label: '' });
          sb = 0; sc = 0;
        }
        normalized.push(b);
        sb++; sc += stripHtml(b.html || b.expr || '').length;
      }
    } else {
      normalized.push(...dedup);
    }
    out.length = 0;
    out.push(...normalized);
  }

  // Presentation density linter: warn if any slide page exceeds 6 blocks or 1400 chars
  let pageBlocks = 0;
  let pageChars = 0;
  let pageNum = 1;
  const checkDensity = () => {
    if (pageBlocks > 6 || pageChars > 1400) {
      warnings.push({
        code: 'dense_slide',
        page: pageNum,
        message: `Slide page ${pageNum} has ${pageBlocks} blocks / ${pageChars} chars; consider inserting a pagebreak for clean presentation pagination.`
      });
    }
  };
  for (const b of out) {
    if (b.type === 'pagebreak') {
      checkDensity();
      pageNum++;
      pageBlocks = 0;
      pageChars = 0;
      continue;
    }
    pageBlocks++;
    pageChars += stripHtml(b.html || b.expr || '').length;
  }
  checkDensity();

  return { blocks: out, warnings, stats: computeStats(out) };
}

function stripHtml(html) {
  return String(html || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

export function computeStats(blocks) {
  const arr = Array.isArray(blocks) ? blocks : [];
  let pagebreaks = 0;
  let calcBlocks = 0;
  let callouts = 0;
  let tables = 0;
  for (const b of arr) {
    if (!b) continue;
    if (b.type === 'pagebreak') pagebreaks++;
    else if (b.type === 'calc') calcBlocks++;
    else if (b.type === 'callout') callouts++;
    else if (b.type === 'table') tables++;
  }
  return {
    blockCount: arr.length,
    slidePages: pagebreaks + 1,
    calcBlocks,
    callouts,
    tables
  };
}

/**
 * Builds a complete defaultNotebookState()-compatible MaStudio payload from either
 * structured `blocks` or rich `markdown`.
 */
export function inferTitleFromMarkdown(md) {
  const s = String(md || '');
  const m = s.match(/^\s{0,3}#\s+(.+)$/m);
  if (m && m[1]) {
    return m[1].replace(/[*_`~$]+/g, '').trim().slice(0, 80);
  }
  return '';
}

export function buildNotebookPayload(input = {}) {
  const warnings = [];
  const lang = input.lang === 'en' ? 'en' : 'zh';
  const fallbackTitle = lang === 'en' ? 'Untitled AI Notebook' : 'AI 笔记本';
  const inferred = !input.title && typeof input.markdown === 'string' ? inferTitleFromMarkdown(input.markdown) : '';
  const title = String(input.title || inferred || fallbackTitle).trim().slice(0, 80) || fallbackTitle;
  const columns = Number(input.columns) === 2 ? 2 : 1;

  let semanticBlocks = [];
  if (Array.isArray(input.blocks) && input.blocks.length > 0) {
    semanticBlocks = input.blocks;
  } else if (typeof input.markdown === 'string' && input.markdown.trim()) {
    semanticBlocks = parseMarkdownToSemanticBlocks(input.markdown, warnings, lang);
  } else {
    semanticBlocks = [{ type: 'markdown', content: '' }];
  }

  const compiled = compileSemanticBlocks(semanticBlocks, { warnings, lang });
  const finalBlocks = compiled.blocks.length ? compiled.blocks : [{ id: makeBlockId('nb_ai', 0), type: 'text', html: '<p><br></p>' }];

  const payload = {
    id: 'default_notebook',
    title,
    columns,
    isDemo: false,
    print: {
      size: input.printSize === 'Letter' ? 'Letter' : 'A4',
      orientation: input.orientation === 'landscape' ? 'landscape' : 'portrait',
      margin: '15mm'
    },
    style: {
      pageWidth: 980,
      fontFamily: typeof input.fontFamily === 'string' && input.fontFamily.trim()
        ? input.fontFamily.trim().slice(0, 120)
        : 'system-ui, -apple-system, sans-serif',
      fontSize: Math.max(12, Math.min(22, Number(input.fontSize) || 14)),
      lineHeight: Math.max(1.2, Math.min(2.4, Number(input.lineHeight) || 1.62)),
      letterSpacing: 0,
      textIndent: 0,
      textAlign: 'left'
    },
    blocks: finalBlocks
  };

  return { payload, warnings: compiled.warnings, stats: compiled.stats };
}

function htmlToCleanMarkdown(html) {
  let s = String(html ?? '');
  // Convert rendered KaTeX nodes back to clean TeX using data-tex attribute
  s = s.replace(/<div[^>]*class="[^"]*nb-math-display[^"]*"[^>]*data-tex="([^"]*)"[^>]*>[\s\S]*?<\/div>/gi,
    (_, tex) => `\n$$${decodeEntities(tex)}$$\n`);
  s = s.replace(/<span[^>]*class="[^"]*nb-math-inline[^"]*"[^>]*data-tex="([^"]*)"[^>]*>[\s\S]*?<\/span>/gi,
    (_, tex) => `$${decodeEntities(tex)}$`);
  s = s
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, '\n# $1\n')
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, '\n## $1\n')
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, '\n### $1\n')
    .replace(/<strong[^>]*>([\s\S]*?)<\/strong>/gi, '**$1**')
    .replace(/<b[^>]*>([\s\S]*?)<\/b>/gi, '**$1**')
    .replace(/<em[^>]*>([\s\S]*?)<\/em>/gi, '*$1*')
    .replace(/<i[^>]*>([\s\S]*?)<\/i>/gi, '*$1*')
    .replace(/<del[^>]*>([\s\S]*?)<\/del>/gi, '~~$1~~')
    .replace(/<pre[^>]*><code[^>]*>([\s\S]*?)<\/code><\/pre>/gi, '\n```\n$1\n```\n')
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, '`$1`')
    .replace(/<a[^>]*href="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi, '[$2]($1)')
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, '- $1\n')
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, b) => `\n> ${b.trim()}\n`)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n\n')
    .replace(/<[^>]+>/g, '');
  return decodeEntities(s).replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Extracts clean semantic blocks and Markdown from a stored notebook (or studio) payload.
 */
export function decompileNotebookToSemantic(payload) {
  const nb = payload && payload.studioVersion === 1 && payload.notebook
    ? payload.notebook
    : (payload && Array.isArray(payload.blocks) ? payload : { title: '', blocks: [] });

  const blocks = [];
  const mdParts = [];
  for (const b of nb.blocks || []) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'text') {
      const content = htmlToCleanMarkdown(b.html);
      blocks.push({ id: b.id, type: 'markdown', content });
      if (content) mdParts.push(content);
    } else if (b.type === 'calc') {
      blocks.push({ id: b.id, type: 'calc', expr: b.expr || '', raw: b.raw || '', tex: b.tex || '' });
      mdParts.push(`\`\`\`calc\n${b.expr || ''}\n\`\`\``);
    } else if (b.type === 'callout') {
      const content = htmlToCleanMarkdown(b.html);
      blocks.push({ id: b.id, type: 'callout', variant: b.variant || 'note', title: b.title || '', content });
      const lines = content.split('\n').map(l => `> ${l}`).join('\n');
      mdParts.push(`> [!${b.variant || 'note'}] ${b.title || ''}\n${lines}`);
    } else if (b.type === 'table') {
      const headers = Array.isArray(b.headers) ? b.headers : [];
      const rows = Array.isArray(b.rows) ? b.rows : [];
      blocks.push({ id: b.id, type: 'table', kind: b.kind || 'rich', headers, rows });
      if (headers.length) {
        const sep = headers.map(() => '---').join(' | ');
        const rStr = rows.map(r => `| ${r.join(' | ')} |`).join('\n');
        mdParts.push(`| ${headers.join(' | ')} |\n| ${sep} |${rStr ? '\n' + rStr : ''}`);
      }
    } else if (b.type === 'pagebreak') {
      blocks.push({ id: b.id, type: 'pagebreak', label: b.label || '' });
      mdParts.push(b.label ? `<!-- pagebreak: ${b.label} -->` : '---');
    } else if (b.type === 'divider') {
      blocks.push({ id: b.id, type: 'divider' });
      mdParts.push('***');
    } else if (b.type === 'image') {
      blocks.push({ id: b.id, type: 'image', imgId: b.imgId || '', caption: b.caption || '' });
    }
  }

  return {
    title: nb.title || '',
    columns: Number(nb.columns) === 2 ? 2 : 1,
    blocks,
    markdown: mdParts.join('\n\n'),
    stats: computeStats(nb.blocks || [])
  };
}

/**
 * Applies incremental patch operations to a notebook or studio payload.
 * Studio payloads preserve calc, canvas, and activeMode intact.
 */
export function applyPatchOperations(existingPayload, roomMode, body = {}) {
  const isStudio = roomMode === 'studio' || (existingPayload && existingPayload.studioVersion === 1);
  if (!isStudio && roomMode !== 'notebook' && !(existingPayload && Array.isArray(existingPayload.blocks))) {
    return { error: `Room mode "${roomMode}" does not contain a notebook document.`, status: 400 };
  }

  const root = existingPayload && typeof existingPayload === 'object'
    ? JSON.parse(JSON.stringify(existingPayload))
    : {};
  const nb = isStudio
    ? (root.notebook && Array.isArray(root.notebook.blocks) ? root.notebook : buildNotebookPayload({}).payload)
    : (Array.isArray(root.blocks) ? root : buildNotebookPayload({}).payload);

  const warnings = [];
  const ops = [];
  if (Array.isArray(body.operations)) ops.push(...body.operations);

  // Shorthand top-level fields
  if (body.title !== undefined || body.columns !== undefined) {
    ops.push({ op: 'set_meta', title: body.title, columns: body.columns });
  }
  if (typeof body.markdown === 'string') {
    ops.push({ op: 'replace_all', blocks: parseMarkdownToSemanticBlocks(body.markdown, warnings) });
  } else if (Array.isArray(body.blocks)) {
    ops.push({ op: 'replace_all', blocks: body.blocks });
  }
  if (Array.isArray(body.appendBlocks) && body.appendBlocks.length) {
    ops.push({ op: 'append', blocks: body.appendBlocks });
  }
  if (typeof body.appendMarkdown === 'string' && body.appendMarkdown.trim()) {
    ops.push({ op: 'append', blocks: parseMarkdownToSemanticBlocks(body.appendMarkdown, warnings) });
  }

  if (ops.length === 0) {
    return { error: 'No patch operations supplied (use operations, appendBlocks, appendMarkdown, blocks, markdown, title, or columns).', status: 400 };
  }

  for (const step of ops) {
    if (!step || typeof step !== 'object') continue;
    const op = String(step.op || '').toLowerCase();

    if (op === 'set_meta') {
      if (step.title !== undefined) nb.title = String(step.title).trim().slice(0, 80);
      if (Number(step.columns) === 1 || Number(step.columns) === 2) nb.columns = Number(step.columns);
    } else if (op === 'replace_all') {
      const src = Array.isArray(step.blocks)
        ? step.blocks
        : (typeof step.markdown === 'string' ? parseMarkdownToSemanticBlocks(step.markdown, warnings) : []);
      const comp = compileSemanticBlocks(src, { warnings, isFragment: true });
      nb.blocks = comp.blocks.length ? comp.blocks : [{ id: makeBlockId('nb_ai', 0), type: 'text', html: '<p><br></p>' }];
    } else if (op === 'append') {
      const src = Array.isArray(step.blocks)
        ? step.blocks
        : (typeof step.markdown === 'string' ? parseMarkdownToSemanticBlocks(step.markdown, warnings) : []);
      const comp = compileSemanticBlocks(src, { warnings, isFragment: true });
      nb.blocks.push(...comp.blocks);
    } else if (op === 'insert_after') {
      const src = Array.isArray(step.blocks)
        ? step.blocks
        : (step.block ? [step.block] : (typeof step.markdown === 'string' ? parseMarkdownToSemanticBlocks(step.markdown, warnings) : []));
      const comp = compileSemanticBlocks(src, { warnings, isFragment: true });
      const idx = nb.blocks.findIndex(b => b && b.id === step.afterId);
      if (idx >= 0) nb.blocks.splice(idx + 1, 0, ...comp.blocks);
      else nb.blocks.push(...comp.blocks);
    } else if (op === 'replace_block') {
      const idx = nb.blocks.findIndex(b => b && b.id === step.blockId);
      if (idx < 0) {
        return { error: `Block "${step.blockId}" not found.`, status: 404 };
      }
      const comp = compileSemanticBlocks([step.block], { warnings, isFragment: true });
      if (comp.blocks.length) {
        comp.blocks[0].id = step.blockId;
        nb.blocks[idx] = comp.blocks[0];
      }
    } else if (op === 'delete_block') {
      const idx = nb.blocks.findIndex(b => b && b.id === step.blockId);
      if (idx < 0) {
        return { error: `Block "${step.blockId}" not found.`, status: 404 };
      }
      nb.blocks.splice(idx, 1);
      if (nb.blocks.length === 0) nb.blocks.push({ id: makeBlockId('nb_ai', 0), type: 'text', html: '<p><br></p>' });
    } else {
      return { error: `Unsupported patch operation "${op}".`, status: 400 };
    }
  }

  nb.isDemo = false;
  const nextPayload = isStudio ? { ...root, studioVersion: 1, notebook: nb } : nb;
  return {
    payload: nextPayload,
    title: nb.title || '',
    stats: computeStats(nb.blocks),
    warnings
  };
}

/* ============================================================================
 * Calc Mode Compiler, Decompiler & Patcher (MaStudioCalcBridge v2 snapshot)
 * ========================================================================== */

function normalizeSliders(rawSliders) {
  const out = {};
  if (!rawSliders || typeof rawSliders !== 'object' || Array.isArray(rawSliders)) return out;
  for (const [name, cfg] of Object.entries(rawSliders)) {
    const key = String(name || '').trim();
    if (!/^[a-zA-Z_][a-zA-Z0-9_]{0,15}$/.test(key)) continue;
    if (typeof cfg === 'number' && Number.isFinite(cfg)) {
      out[key] = { val: cfg, min: cfg - 5, max: cfg + 5, step: 0.1 };
    } else if (cfg && typeof cfg === 'object') {
      const val = Number.isFinite(Number(cfg.val ?? cfg.value)) ? Number(cfg.val ?? cfg.value) : 1;
      const min = Number.isFinite(Number(cfg.min)) ? Number(cfg.min) : -5;
      const max = Number.isFinite(Number(cfg.max)) ? Number(cfg.max) : 5;
      const stepRaw = Number(cfg.step);
      const step = Number.isFinite(stepRaw) && stepRaw > 0 ? stepRaw : 0.1;
      out[key] = { val, min: Math.min(min, max), max: Math.max(min, max), step };
    }
  }
  return out;
}

function compileCalcCells(rawCells, warnings = []) {
  const out = [];
  if (!Array.isArray(rawCells)) return out;
  for (let i = 0; i < rawCells.length; i++) {
    const item = rawCells[i];
    if (typeof item === 'string') {
      const expr = item.trim();
      if (expr) out.push({ type: 'code', expr, collapsed: false, pinned: false });
      continue;
    }
    if (!item || typeof item !== 'object') {
      warnings.push({ code: 'skipped_cell', index: i, message: 'Skipped invalid calc cell.' });
      continue;
    }
    const t = String(item.type || 'code').toLowerCase();
    if (t === 'table') {
      const headers = Array.isArray(item.headers) ? item.headers.map(h => String(h ?? '')) : ['X', 'Y'];
      const rows = Array.isArray(item.rows)
        ? item.rows.map(r => Array.isArray(r) ? r.map(c => String(c ?? '')) : [String(r ?? '')])
        : [];
      out.push({ type: 'table', headers, rows, pinned: Boolean(item.pinned) });
    } else {
      const expr = String(item.expr ?? item.expression ?? item.content ?? '').trim();
      if (!expr) {
        warnings.push({ code: 'empty_cell', index: i, message: 'Skipped empty calc cell expression.' });
        continue;
      }
      out.push({
        type: 'code',
        expr,
        collapsed: Boolean(item.collapsed),
        pinned: Boolean(item.pinned)
      });
    }
  }
  return out;
}

function extractExpressionsFromMarkdown(md) {
  const src = String(md ?? '').replace(/\r\n/g, '\n');
  const fenced = [];
  const re = /```(?:calc|math-eval)?\s*\n([\s\S]*?)```/gi;
  let m;
  while ((m = re.exec(src)) !== null) {
    for (const line of m[1].split('\n')) {
      const t = line.trim();
      if (t && !t.startsWith('#') && !t.startsWith('//')) fenced.push(t);
    }
  }
  if (fenced.length > 0) return fenced;
  return src
    .split('\n')
    .map(l => l.trim())
    .filter(l => l && !l.startsWith('#') && !l.startsWith('//') && !l.startsWith('>'));
}

export function computeCalcStats(payload) {
  const cells = payload && Array.isArray(payload.cells) ? payload.cells : [];
  let codeCells = 0;
  let tableCells = 0;
  for (const c of cells) {
    if (!c) continue;
    if (c.type === 'table') tableCells++;
    else codeCells++;
  }
  const sliderCount = payload && payload.sliders && typeof payload.sliders === 'object'
    ? Object.keys(payload.sliders).length
    : 0;
  return { cellCount: cells.length, codeCells, tableCells, sliderCount };
}

export function buildCalcPayload(input = {}) {
  const warnings = [];
  let cells = [];
  if (Array.isArray(input.cells) && input.cells.length > 0) {
    cells = compileCalcCells(input.cells, warnings);
  } else if (Array.isArray(input.expressions) && input.expressions.length > 0) {
    cells = compileCalcCells(input.expressions, warnings);
  } else if (typeof input.markdown === 'string' && input.markdown.trim()) {
    cells = compileCalcCells(extractExpressionsFromMarkdown(input.markdown), warnings);
  }
  if (cells.length === 0) {
    cells = [{ type: 'code', expr: '', collapsed: false, pinned: false }];
  }
  const angleMode = String(input.angleMode || '').toLowerCase() === 'deg' ? 'deg' : 'rad';
  const sliders = normalizeSliders(input.sliders);
  const payload = {
    v: 2,
    cells,
    sliders,
    angleMode,
    isDemo: false
  };
  return { payload, warnings, stats: computeCalcStats(payload) };
}

export function decompileCalcToSemantic(payload) {
  const p = payload && typeof payload === 'object' ? payload : {};
  const cells = Array.isArray(p.cells)
    ? p.cells.map(c => c && c.type === 'table'
      ? { type: 'table', headers: Array.isArray(c.headers) ? c.headers : [], rows: Array.isArray(c.rows) ? c.rows : [], pinned: Boolean(c.pinned) }
      : { type: 'code', expr: String((c && c.expr) || ''), collapsed: Boolean(c && c.collapsed), pinned: Boolean(c && c.pinned) })
    : [];
  const sliders = normalizeSliders(p.sliders);
  const angleMode = p.angleMode === 'deg' ? 'deg' : 'rad';
  return { cells, sliders, angleMode, stats: computeCalcStats({ cells, sliders }) };
}

export function applyCalcPatch(existingPayload, body = {}) {
  const root = existingPayload && typeof existingPayload === 'object'
    ? JSON.parse(JSON.stringify(existingPayload))
    : buildCalcPayload({}).payload;
  if (!Array.isArray(root.cells)) root.cells = [];
  if (!root.sliders || typeof root.sliders !== 'object') root.sliders = {};
  if (root.angleMode !== 'deg' && root.angleMode !== 'rad') root.angleMode = 'rad';

  const warnings = [];
  const ops = [];
  if (Array.isArray(body.operations)) ops.push(...body.operations);
  if (body.angleMode !== undefined) ops.push({ op: 'set_angle_mode', angleMode: body.angleMode });
  if (body.sliders && typeof body.sliders === 'object') ops.push({ op: 'set_sliders', sliders: body.sliders });
  if (Array.isArray(body.cells)) ops.push({ op: 'replace_cells', cells: body.cells });
  else if (Array.isArray(body.expressions)) ops.push({ op: 'replace_cells', cells: body.expressions });
  if (Array.isArray(body.appendCells) && body.appendCells.length) ops.push({ op: 'append_cells', cells: body.appendCells });

  if (ops.length === 0) {
    if (body.title !== undefined) {
      root.v = 2;
      root.isDemo = false;
      return { payload: root, stats: computeCalcStats(root), warnings };
    }
    return { error: 'No calc patch operations supplied (use operations, appendCells, cells, expressions, sliders, angleMode, or title).', status: 400 };
  }

  for (const step of ops) {
    if (!step || typeof step !== 'object') continue;
    const op = String(step.op || '').toLowerCase();
    if (op === 'append_cells' || op === 'append') {
      root.cells.push(...compileCalcCells(step.cells || step.expressions || [], warnings));
    } else if (op === 'replace_cells' || op === 'replace_all') {
      const next = compileCalcCells(step.cells || step.expressions || [], warnings);
      root.cells = next.length ? next : [{ type: 'code', expr: '', collapsed: false, pinned: false }];
    } else if (op === 'delete_cell') {
      const idx = Number(step.index);
      if (!Number.isInteger(idx) || idx < 0 || idx >= root.cells.length) {
        return { error: `Calc cell index "${step.index}" out of range.`, status: 404 };
      }
      root.cells.splice(idx, 1);
      if (root.cells.length === 0) root.cells.push({ type: 'code', expr: '', collapsed: false, pinned: false });
    } else if (op === 'set_sliders') {
      Object.assign(root.sliders, normalizeSliders(step.sliders));
    } else if (op === 'set_angle_mode') {
      const am = String(step.angleMode || '').toLowerCase();
      if (am !== 'deg' && am !== 'rad') return { error: 'angleMode must be "deg" or "rad".', status: 400 };
      root.angleMode = am;
    } else {
      return { error: `Unsupported calc patch operation "${op}".`, status: 400 };
    }
  }

  root.v = 2;
  root.isDemo = false;
  return { payload: root, stats: computeCalcStats(root), warnings };
}

/* ============================================================================
 * Canvas Mode Compiler, Decompiler & Patcher (MaStudioCanvas archive)
 * ========================================================================== */

const VALID_CANVAS_THEMES = new Set(['auto', 'paper', 'blueprint', 'chalkboard', 'minimal']);
const VALID_CANVAS_BG = new Set(['dot', 'grid', 'ruled', 'blank']);

const SHAPE_SHORTHANDS = {
  rect: 'rect',
  ellipse: 'ellipse',
  circle: 'ellipse',
  diamond: 'diamond',
  line: 'line',
  arrow: 'arrow',
  label: 'geo_label',
  vector: 'geo_vector',
  polygon: 'geo_polygon',
  point: 'geo_point',
  segment: 'geo_segment',
  ray: 'geo_ray',
  perp_bisector: 'geo_perp_bisector',
  angle_bisector: 'geo_angle_bisector',
  perp_line: 'geo_perp_line',
  parallel_line: 'geo_parallel_line',
  tri: 'geo_tri',
  parabola: 'geo_parabola',
  hyperbola: 'geo_hyperbola',
  polygon_dyn: 'geo_polygon_dyn',
  angle: 'geo_angle',
  measure: 'geo_measure',
  locus: 'geo_locus',
  axes: 'geo_axes',
  cube: 'geo3d_cube',
  pyramid: 'geo3d_pyramid',
  prism: 'geo3d_prism',
  cylinder: 'geo3d_cylinder',
  cone: 'geo3d_cone',
  sphere: 'geo3d_sphere',
  axes3d: 'geo3d_axes'
};

const VALID_SHAPES = new Set([
  'rect', 'ellipse', 'diamond', 'line', 'arrow',
  'geo_vector', 'geo_polygon', 'geo_polygon_dyn', 'geo_angle', 'geo_measure', 'geo_locus',
  'geo_point', 'geo_segment', 'geo_line', 'geo_ray',
  'geo_perp_bisector', 'geo_angle_bisector', 'geo_perp_line', 'geo_parallel_line',
  'geo_circle', 'geo_tri', 'geo_ellipse', 'geo_hyperbola', 'geo_parabola',
  'geo_tangent_normal', 'geo_pole_polar', 'geo_radical_axis', 'geo_inversion',
  'geo_conic_gen', 'geo_axes', 'geo_label',
  'geo3d_cube', 'geo3d_pyramid', 'geo3d_prism', 'geo3d_cylinder',
  'geo3d_cone', 'geo3d_sphere', 'geo3d_axes'
]);

const DEFAULT_SHAPE_FIELDS = [
  'color', 'width', 'opacity', 'fillColor', 'fillOpacity',
  'text', 'subText', 'fontSize', 'fontWeight', 'sides',
  'x1', 'y1', 'x2', 'y2', 'gp', 'p1', 'p2', 'pa', 'pb', 'pc', 'r',
  'po', 'pr', 'pp', 'pole', 'c1', 'c2', 'r1', 'r2', 'rInv', 'coeff',
  'name', 'deps', 'isDerived', 'style', 'label', 'labelMode', 'labelOffset',
  'pts', 'locusPoints', 'mx', 'my', 'reflex', 'hidden',
  'funcs', 'xMin', 'xMax', 'yMin', 'yMax', 'showGrid', 'yaw', 'pitch'
];

function numOr(v, fallback) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function makeCanvasId(prefix, idx) {
  return `${prefix}_${idx}_${Math.random().toString(36).slice(2, 6)}`;
}

function compileCanvasElements(rawElements, warnings = [], startIdx = 0) {
  const out = [];
  if (!Array.isArray(rawElements)) return out;
  const idPrefix = `cv_ai_${Date.now()}`;

  for (let i = 0; i < rawElements.length; i++) {
    const raw = rawElements[i];
    if (!raw || typeof raw !== 'object') {
      warnings.push({ code: 'skipped_element', index: i, message: 'Skipped non-object canvas element.' });
      continue;
    }
    const slot = startIdx + out.length;
    const autoX = 80 + (slot % 3) * 320;
    const autoY = 100 + Math.floor(slot / 3) * 220;
    const id = typeof raw.id === 'string' && /^[a-zA-Z0-9_-]{3,48}$/.test(raw.id)
      ? raw.id
      : makeCanvasId(idPrefix, slot);
    const t = String(raw.type || '').toLowerCase();

    if (t === 'sticky') {
      out.push({
        id,
        type: 'sticky',
        x: numOr(raw.x, autoX),
        y: numOr(raw.y, autoY),
        w: Math.max(120, numOr(raw.w, 240)),
        text: String(raw.text ?? raw.content ?? ''),
        bg: typeof raw.bg === 'string' && raw.bg.trim() ? raw.bg.trim() : '#fef08a'
      });
    } else if (t === 'text') {
      out.push({
        id,
        type: 'text',
        x: numOr(raw.x, autoX),
        y: numOr(raw.y, autoY),
        w: Math.max(120, numOr(raw.w, 240)),
        text: String(raw.text ?? raw.content ?? '')
      });
    } else if (t === 'calc' || t === 'compute') {
      out.push({
        id,
        type: 'calc',
        x: numOr(raw.x, autoX),
        y: numOr(raw.y, autoY),
        w: Math.max(180, numOr(raw.w, 280)),
        expr: String(raw.expr ?? raw.expression ?? raw.content ?? '').trim(),
        tex: typeof raw.tex === 'string' ? raw.tex : '',
        raw: typeof raw.raw === 'string' ? raw.raw : ''
      });
    } else if (t === 'table') {
      const kind = raw.kind === 'calc' ? 'calc' : 'rich';
      const headers = Array.isArray(raw.headers) ? raw.headers.map(h => String(h ?? '')) : ['Col 1', 'Col 2'];
      const rows = Array.isArray(raw.rows)
        ? raw.rows.map(r => Array.isArray(r) ? r.map(c => String(c ?? '')) : [String(r ?? '')])
        : [];
      out.push({
        id,
        type: 'table',
        kind,
        x: numOr(raw.x, autoX),
        y: numOr(raw.y, autoY),
        w: Math.max(220, numOr(raw.w, 420)),
        headers,
        rows,
        styles: {}
      });
    } else if (t === 'stroke') {
      const pts = Array.isArray(raw.points)
        ? raw.points.filter(p => p && Number.isFinite(Number(p.x)) && Number.isFinite(Number(p.y)))
          .map(p => ({ x: Number(p.x), y: Number(p.y) }))
        : [];
      if (pts.length < 2) {
        warnings.push({ code: 'empty_stroke', index: i, message: 'Skipped stroke with fewer than 2 points.' });
        continue;
      }
      out.push({
        id,
        type: 'stroke',
        points: pts,
        color: typeof raw.color === 'string' ? raw.color : '#38bdf8',
        width: numOr(raw.width, 2.5),
        opacity: numOr(raw.opacity, 1)
      });
    } else if (t === 'shape' || SHAPE_SHORTHANDS[t] || VALID_SHAPES.has(t)) {
      const rawShape = t === 'shape' ? String(raw.shape || 'rect').toLowerCase() : (SHAPE_SHORTHANDS[t] || t);
      const shape = VALID_SHAPES.has(rawShape) ? rawShape : 'rect';
      const el = {
        id,
        type: 'shape',
        shape,
        x: numOr(raw.x, autoX),
        y: numOr(raw.y, autoY),
        w: numOr(raw.w, shape === 'geo_label' ? 180 : 180),
        h: numOr(raw.h, shape === 'geo_label' ? 40 : 110)
      };
      for (const f of DEFAULT_SHAPE_FIELDS) {
        if (raw[f] !== undefined) el[f] = raw[f];
      }
      if (!el.color) el.color = shape === 'geo_label' ? '#e2e8f0' : '#38bdf8';
      if (!el.width) el.width = 2.2;
      if (shape === 'line' || shape === 'arrow' || shape === 'geo_vector') {
        if (el.x1 === undefined) el.x1 = el.x;
        if (el.y1 === undefined) el.y1 = el.y;
        if (el.x2 === undefined) el.x2 = el.x + el.w;
        if (el.y2 === undefined) el.y2 = el.y + el.h;
      }
      out.push(el);
    } else {
      warnings.push({ code: 'unknown_element_type', index: i, message: `Unsupported canvas element type "${t}" skipped.` });
    }
  }
  return out;
}

const CANVAS_TEX_MAP = {
  '\\Delta': 'Δ', '\\alpha': 'α', '\\beta': 'β', '\\gamma': 'γ', '\\delta': 'δ',
  '\\epsilon': 'ε', '\\varepsilon': 'ε', '\\zeta': 'ζ', '\\eta': 'η', '\\theta': 'θ',
  '\\lambda': 'λ', '\\mu': 'μ', '\\nu': 'ν', '\\pi': 'π', '\\rho': 'ρ',
  '\\sigma': 'σ', '\\tau': 'τ', '\\phi': 'φ', '\\omega': 'ω', '\\Omega': 'Ω',
  '\\Sigma': 'Σ', '\\Pi': 'Π', '\\Phi': 'Φ', '\\Lambda': 'Λ',
  '\\le': '≤', '\\leq': '≤', '\\ge': '≥', '\\geq': '≥', '\\neq': '≠', '\\ne': '≠',
  '\\approx': '≈', '\\equiv': '≡', '\\pm': '±', '\\times': '×', '\\cdot': '·',
  '\\div': '÷', '\\to': '→', '\\rightarrow': '→', '\\Rightarrow': '⇒',
  '\\leftarrow': '←', '\\leftrightarrow': '↔', '\\infty': '∞', '\\partial': '∂',
  '\\nabla': '∇', '\\sum': 'Σ', '\\int': '∫', '\\sqrt': '√', '\\in': '∈', '\\forall': '∀',
  '\\degree': '°', '\\circ': '°'
};

const SUB_MAP = { '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄', '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉', 'n': 'ₙ', 'i': 'ᵢ', 't': 'ₜ' };
const SUP_MAP = { '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴', '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹', '+': '⁺', '-': '⁻', 'n': 'ⁿ' };

function prettifyCanvasLabel(raw) {
  let s = String(raw ?? '').trim();
  if (!s) return '';
  s = s.replace(/\$\$([\s\S]*?)\$\$/g, '$1').replace(/\$([^$]+)\$/g, '$1').replace(/\\\(([^)]+)\\\)/g, '$1');
  s = s.replace(/\\ce\{([^}]+)\}/g, '$1').replace(/\\pu\{([^}]+)\}/g, '$1');
  s = s.replace(/\\(?:text|mathrm|mathbf|mathit)\{([^}]+)\}/g, '$1');
  s = s.replace(/\\frac\{([^}]+)\}\{([^}]+)\}/g, '$1/$2');
  s = s.replace(/\\[a-zA-Z]+/g, (cmd) => CANVAS_TEX_MAP[cmd] ?? cmd.slice(1));
  s = s.replace(/_\{?([0-9nit])\}?/g, (_, c) => SUB_MAP[c] || `_${c}`);
  s = s.replace(/\^\{?([0-9+\-n])\}?/g, (_, c) => SUP_MAP[c] || `^${c}`);
  return s.replace(/[{}]/g, '').replace(/\s+/g, ' ').trim();
}

function estimateVisualWidth(str, fontSize = 15) {
  let w = 0;
  for (const ch of String(str || '')) {
    w += /[\u2e80-\u9fff\uff00-\uffef]/.test(ch) ? fontSize * 1.02 : fontSize * 0.56;
  }
  return w;
}

const FLOW_KIND_COLORS = {
  rect: '#60a5fa',
  diamond: '#f59e0b',
  ellipse: '#34d399'
};

/**
 * Auto-layouts high-level `nodes` + `edges` into crisp, centerline-aligned MaStudio canvas
 * elements using topological DAG layering so AI callers never guess pixel coordinates.
 */
function compileCanvasGraph(nodes, edges = [], layout = 'flow-lr', warnings = []) {
  const out = [];
  if (!Array.isArray(nodes) || nodes.length === 0) return out;
  const idPrefix = `cv_g_${Date.now()}`;
  const mode = ['flow-lr', 'flow-tb', 'grid'].includes(String(layout)) ? String(layout) : 'flow-lr';
  const safeEdges = Array.isArray(edges) ? edges.filter(e => e && typeof e === 'object') : [];

  const nodeInfos = nodes
    .filter(n => n && typeof n === 'object')
    .map((n, i) => {
      const nodeId = String(n.id || `n${i + 1}`);
      const kind = String(n.kind || 'rect').toLowerCase();
      const text = prettifyCanvasLabel(n.text ?? n.title ?? '');
      const subText = n.subText ? prettifyCanvasLabel(n.subText) : '';
      const estW = Math.max(estimateVisualWidth(text, 15), subText ? estimateVisualWidth(subText, 12) : 0);
      const rawLines = text ? text.split('\n').length : 1;
      const wrappedLines = Math.max(rawLines, Math.ceil(estW / 180));
      let defW, defH;
      if (kind === 'calc') { defW = 270; defH = 112; }
      else if (kind === 'table') { defW = 340; defH = 160; }
      else if (kind === 'diamond') { defW = Math.max(200, Math.min(300, Math.round(estW * 1.65 + 56))); defH = Math.max(108, wrappedLines * 24 + 54); }
      else if (kind === 'ellipse') { defW = Math.max(176, Math.min(280, Math.round(estW + 64))); defH = Math.max(72, wrappedLines * 22 + 32); }
      else if (kind === 'sticky' || kind === 'text') { defW = 230; defH = 110; }
      else { defW = Math.max(180, Math.min(300, Math.round(estW + 52))); defH = Math.max(76, wrappedLines * 22 + 34 + (subText ? 18 : 0)); }
      return {
        raw: n,
        nodeId,
        kind,
        text,
        subText,
        w: Math.max(120, numOr(n.w, defW)),
        h: Math.max(60, numOr(n.h, defH)),
        idx: i,
        layer: 0
      };
    });

  const infoMap = new Map(nodeInfos.map(ni => [ni.nodeId, ni]));

  // Compute topological DAG layers for flow-lr / flow-tb
  if ((mode === 'flow-lr' || mode === 'flow-tb') && safeEdges.length > 0) {
    const incoming = new Map(nodeInfos.map(ni => [ni.nodeId, []]));
    const outgoing = new Map(nodeInfos.map(ni => [ni.nodeId, []]));
    for (const e of safeEdges) {
      const f = String(e.from), t = String(e.to);
      if (infoMap.has(f) && infoMap.has(t) && f !== t) {
        outgoing.get(f).push(t);
        incoming.get(t).push(f);
      }
    }
    const memo = new Map();
    const getLayer = (id, stack = new Set()) => {
      if (memo.has(id)) return memo.get(id);
      if (stack.has(id)) return 0;
      stack.add(id);
      const parents = incoming.get(id) || [];
      let best = 0;
      for (const p of parents) {
        best = Math.max(best, getLayer(p, stack) + 1);
      }
      stack.delete(id);
      memo.set(id, best);
      return best;
    };
    for (const ni of nodeInfos) ni.layer = getLayer(ni.nodeId);
  } else if (mode === 'flow-lr' || mode === 'flow-tb') {
    for (const ni of nodeInfos) ni.layer = ni.idx;
  }

  const boxMap = new Map();
  if (mode === 'grid') {
    const cols = 3, colGap = 64, rowGap = 56, startX = 80, startY = 100;
    const colWidths = [];
    const rowHeights = [];
    nodeInfos.forEach((ni, i) => {
      const c = i % cols, r = Math.floor(i / cols);
      colWidths[c] = Math.max(colWidths[c] || 0, ni.w);
      rowHeights[r] = Math.max(rowHeights[r] || 0, ni.h);
    });
    nodeInfos.forEach((ni, i) => {
      const c = i % cols, r = Math.floor(i / cols);
      let gx = startX;
      for (let cc = 0; cc < c; cc++) gx += colWidths[cc] + colGap;
      let gy = startY;
      for (let rr = 0; rr < r; rr++) gy += rowHeights[rr] + rowGap;
      const x = numOr(ni.raw.x, gx + (colWidths[c] - ni.w) / 2);
      const y = numOr(ni.raw.y, gy + (rowHeights[r] - ni.h) / 2);
      boxMap.set(ni.nodeId, { x, y, w: ni.w, h: ni.h, kind: ni.kind });
    });
  } else {
    const layers = new Map();
    for (const ni of nodeInfos) {
      if (!layers.has(ni.layer)) layers.set(ni.layer, []);
      layers.get(ni.layer).push(ni);
    }
    const sortedLayerKeys = [...layers.keys()].sort((a, b) => a - b);
    if (mode === 'flow-lr') {
      const colGap = 96, rowGap = 48, centerY = 260;
      let curX = 80;
      for (const lk of sortedLayerKeys) {
        const group = layers.get(lk);
        const maxW = Math.max(...group.map(g => g.w));
        const totalH = group.reduce((s, g) => s + g.h, 0) + rowGap * Math.max(0, group.length - 1);
        let curY = Math.round(centerY - totalH / 2);
        for (const ni of group) {
          const x = numOr(ni.raw.x, Math.round(curX + (maxW - ni.w) / 2));
          const y = numOr(ni.raw.y, curY);
          boxMap.set(ni.nodeId, { x, y, w: ni.w, h: ni.h, kind: ni.kind });
          curY += ni.h + rowGap;
        }
        curX += maxW + colGap;
      }
    } else {
      const colGap = 64, rowGap = 86, centerX = 460;
      let curY = 80;
      for (const lk of sortedLayerKeys) {
        const group = layers.get(lk);
        const maxH = Math.max(...group.map(g => g.h));
        const totalW = group.reduce((s, g) => s + g.w, 0) + colGap * Math.max(0, group.length - 1);
        let curX = Math.round(centerX - totalW / 2);
        for (const ni of group) {
          const x = numOr(ni.raw.x, curX);
          const y = numOr(ni.raw.y, Math.round(curY + (maxH - ni.h) / 2));
          boxMap.set(ni.nodeId, { x, y, w: ni.w, h: ni.h, kind: ni.kind });
          curX += ni.w + colGap;
        }
        curY += maxH + rowGap;
      }
    }
  }

  for (const ni of nodeInfos) {
    const n = ni.raw;
    const box = boxMap.get(ni.nodeId);
    const { x, y, w, h } = box;
    const kind = ni.kind;
    const color = typeof n.color === 'string' && n.color.trim()
      ? n.color.trim()
      : (FLOW_KIND_COLORS[kind] || '#60a5fa');

    if (kind === 'sticky') {
      out.push({
        id: makeCanvasId(idPrefix, out.length),
        type: 'sticky',
        x, y, w, text: ni.text,
        bg: typeof n.bg === 'string' && n.bg.trim() ? n.bg.trim() : '#fef08a'
      });
    } else if (kind === 'text') {
      out.push({ id: makeCanvasId(idPrefix, out.length), type: 'text', x, y, w, text: ni.text });
    } else if (kind === 'calc') {
      out.push({
        id: makeCanvasId(idPrefix, out.length),
        type: 'calc',
        x, y, w,
        expr: String(n.expr ?? n.text ?? '').trim(),
        tex: '',
        raw: ''
      });
    } else if (kind === 'table') {
      const headers = Array.isArray(n.headers) ? n.headers.map(h => String(h ?? '')) : ['Col A', 'Col B'];
      const rows = Array.isArray(n.rows) ? n.rows.map(r => (Array.isArray(r) ? r.map(c => String(c ?? '')) : [String(r ?? '')])) : [];
      out.push({
        id: makeCanvasId(idPrefix, out.length),
        type: 'table',
        kind: n.tableKind === 'calc' ? 'calc' : 'rich',
        x, y, w,
        headers,
        rows
      });
    } else {
      const shape = ['rect', 'ellipse', 'diamond'].includes(kind) ? kind : 'rect';
      const el = {
        id: makeCanvasId(idPrefix, out.length),
        type: 'shape',
        shape,
        flowNode: true,
        radius: shape === 'diamond' ? 10 : 14,
        x, y, w, h,
        color,
        width: 2,
        fillColor: n.fillColor || color,
        fillOpacity: numOr(n.fillOpacity, 0.14),
        text: ni.text,
        fontSize: 15,
        fontWeight: 600
      };
      if (ni.subText) el.subText = ni.subText;
      if (typeof n.textColor === 'string' && n.textColor.trim()) el.textColor = n.textColor.trim();
      out.push(el);
    }
  }

  const gap = 6;
  for (const e of safeEdges) {
    const a = boxMap.get(String(e.from));
    const b = boxMap.get(String(e.to));
    if (!a || !b) {
      warnings.push({ code: 'dangling_edge', message: `Edge ${e.from} -> ${e.to} skipped (unknown node id).` });
      continue;
    }
    const acx = a.x + a.w / 2, acy = a.y + a.h / 2;
    const bcx = b.x + b.w / 2, bcy = b.y + b.h / 2;
    const dx = bcx - acx, dy = bcy - acy;
    let x1, y1, x2, y2;
    if (mode === 'flow-tb' || (mode !== 'flow-lr' && Math.abs(dy) > Math.abs(dx))) {
      if (dy >= 0) { x1 = acx; y1 = a.y + a.h + gap; x2 = bcx; y2 = b.y - gap; }
      else { x1 = acx; y1 = a.y - gap; x2 = bcx; y2 = b.y + b.h + gap; }
    } else {
      if (dx >= 0) { x1 = a.x + a.w + gap; y1 = acy; x2 = b.x - gap; y2 = bcy; }
      else { x1 = a.x - gap; y1 = acy; x2 = b.x + b.w + gap; y2 = bcy; }
    }
    const shape = e.style === 'line' ? 'line' : 'arrow';
    const curved = Math.abs(x2 - x1) > 12 && Math.abs(y2 - y1) > 12;
    const edgeEl = {
      id: makeCanvasId(idPrefix, out.length),
      type: 'shape',
      shape,
      curved,
      x: Math.min(x1, x2),
      y: Math.min(y1, y2),
      w: Math.max(4, Math.abs(x2 - x1)),
      h: Math.max(4, Math.abs(y2 - y1)),
      x1: Math.round(x1),
      y1: Math.round(y1),
      x2: Math.round(x2),
      y2: Math.round(y2),
      color: typeof e.color === 'string' && e.color.trim() ? e.color.trim() : '#94a3b8',
      width: 2
    };
    if (e.label) edgeEl.label = prettifyCanvasLabel(e.label);
    out.push(edgeEl);
  }
  return out;
}

export function computeCanvasStats(payload) {
  const cv = payload && payload.canvas ? payload.canvas : payload;
  const elements = cv && Array.isArray(cv.elements) ? cv.elements : [];
  let cards = 0, shapes = 0, strokes = 0;
  for (const el of elements) {
    if (!el) continue;
    if (el.type === 'shape') shapes++;
    else if (el.type === 'stroke') strokes++;
    else if (el.type === 'sticky' || el.type === 'text' || el.type === 'calc' || el.type === 'table') cards++;
  }
  return { elementCount: elements.length, cards, shapes, strokes };
}

export function buildCanvasPayload(input = {}) {
  const warnings = [];
  const hasTheme = VALID_CANVAS_THEMES.has(input.theme);
  const hasBg = VALID_CANVAS_BG.has(input.bgPattern);

  const elements = [];
  if (Array.isArray(input.nodes) && input.nodes.length > 0) {
    elements.push(...compileCanvasGraph(input.nodes, input.edges, input.layout || 'flow-lr', warnings));
  }
  if (Array.isArray(input.elements) && input.elements.length > 0) {
    elements.push(...compileCanvasElements(input.elements, warnings, elements.length));
  }

  const canvasObj = {
    id: 'default_canvas',
    tx: 0,
    ty: 0,
    scale: 1,
    isDemo: false,
    elements
  };
  if (hasTheme) canvasObj.theme = input.theme;
  if (hasBg) canvasObj.bgPattern = input.bgPattern;
  if (!hasTheme || !hasBg) canvasObj.preserveAppearance = true;

  const payload = {
    mode: 'canvas',
    canvas: canvasObj,
    images: {}
  };
  return { payload, warnings, stats: computeCanvasStats(payload) };
}

export function decompileCanvasToSemantic(payload) {
  const cv = payload && payload.canvas ? payload.canvas : (payload || {});
  const elements = Array.isArray(cv.elements) ? cv.elements : [];
  return {
    theme: VALID_CANVAS_THEMES.has(cv.theme) ? cv.theme : 'auto',
    bgPattern: VALID_CANVAS_BG.has(cv.bgPattern) ? cv.bgPattern : 'dot',
    elements,
    stats: computeCanvasStats(payload)
  };
}

export function applyCanvasPatch(existingPayload, body = {}) {
  const root = existingPayload && typeof existingPayload === 'object'
    ? JSON.parse(JSON.stringify(existingPayload))
    : buildCanvasPayload({}).payload;
  if (!root.canvas || typeof root.canvas !== 'object') {
    root.canvas = buildCanvasPayload({}).payload.canvas;
  }
  root.mode = 'canvas';
  if (!root.images || typeof root.images !== 'object') root.images = {};
  if (!Array.isArray(root.canvas.elements)) root.canvas.elements = [];

  const warnings = [];
  const ops = [];
  if (Array.isArray(body.operations)) ops.push(...body.operations);
  if (body.theme !== undefined || body.bgPattern !== undefined) {
    ops.push({ op: 'set_canvas_meta', theme: body.theme, bgPattern: body.bgPattern });
  }
  if (Array.isArray(body.elements)) ops.push({ op: 'replace_elements', elements: body.elements });
  if (Array.isArray(body.appendElements) && body.appendElements.length) {
    ops.push({ op: 'add_elements', elements: body.appendElements });
  }
  if (Array.isArray(body.nodes) && body.nodes.length) {
    ops.push({ op: 'add_graph', nodes: body.nodes, edges: body.edges, layout: body.layout });
  }

  if (ops.length === 0) {
    if (body.title !== undefined) {
      root.canvas.isDemo = false;
      return { payload: root, stats: computeCanvasStats(root), warnings };
    }
    return { error: 'No canvas patch operations supplied (use operations, appendElements, elements, nodes/edges, theme, bgPattern, or title).', status: 400 };
  }

  for (const step of ops) {
    if (!step || typeof step !== 'object') continue;
    const op = String(step.op || '').toLowerCase();
    if (op === 'set_canvas_meta') {
      if (step.theme !== undefined && VALID_CANVAS_THEMES.has(step.theme)) root.canvas.theme = step.theme;
      if (step.bgPattern !== undefined && VALID_CANVAS_BG.has(step.bgPattern)) root.canvas.bgPattern = step.bgPattern;
    } else if (op === 'add_elements' || op === 'append') {
      root.canvas.elements.push(...compileCanvasElements(step.elements || [], warnings, root.canvas.elements.length));
    } else if (op === 'replace_elements' || op === 'replace_all') {
      root.canvas.elements = compileCanvasElements(step.elements || [], warnings, 0);
    } else if (op === 'add_graph') {
      root.canvas.elements.push(...compileCanvasGraph(step.nodes || [], step.edges || [], step.layout || 'flow-lr', warnings));
    } else if (op === 'delete_element') {
      const idx = root.canvas.elements.findIndex(e => e && e.id === step.elementId);
      if (idx < 0) return { error: `Canvas element "${step.elementId}" not found.`, status: 404 };
      root.canvas.elements.splice(idx, 1);
    } else {
      return { error: `Unsupported canvas patch operation "${op}".`, status: 400 };
    }
  }

  root.canvas.isDemo = false;
  return { payload: root, stats: computeCanvasStats(root), warnings };
}

/* ============================================================================
 * Unified 3-Mode + Studio Entry Points
 * ========================================================================== */

export const VALID_DOC_MODES = new Set(['notebook', 'calc', 'canvas', 'studio']);

/**
 * Markdown-first autoStudio compiler: extracts fenced ```calc, ```sliders, and ```canvas blocks
 * from a single raw Markdown document so AI agents never have to double-escape JSON courseware.
 */
export function compileMarkdownAutoStudio(markdown, opts = {}) {
  const src = String(markdown || '');
  const lang = opts.lang === 'en' ? 'en' : (/[\u4e00-\u9fff]/.test(src) ? 'zh' : (opts.lang || 'en'));
  const calcLines = [];
  let sliders = {};
  let canvasSpec = null;

  // Extract ```sliders JSON/lines
  src.replace(/```sliders[^\n]*\n([\s\S]*?)```/gi, (_, body) => {
    try {
      const parsed = JSON.parse(body.trim());
      if (parsed && typeof parsed === 'object') Object.assign(sliders, parsed);
    } catch (_) {
      for (const ln of body.split('\n')) {
        const m = ln.trim().match(/^([a-zA-Z_]\w*)\s*=\s*([+-]?\d+(?:\.\d+)?)$/);
        if (m) sliders[m[1]] = Number(m[2]);
      }
    }
    return '';
  });

  // Extract ```calc expressions
  src.replace(/```calc[^\n]*\n([\s\S]*?)```/gi, (_, body) => {
    for (const ln of body.split('\n')) {
      const t = ln.trim();
      if (t && !t.startsWith('//') && !t.startsWith('#')) calcLines.push(t);
    }
    return '';
  });

  // Extract first ```canvas JSON block and strip raw canvas JSON fences from notebook prose
  const cleanMd = src.replace(/```canvas[^\n]*\n([\s\S]*?)```/gi, (_, body) => {
    if (!canvasSpec) {
      try {
        const parsed = JSON.parse(body.trim());
        if (parsed && typeof parsed === 'object') canvasSpec = parsed;
      } catch (_) {}
    }
    return '';
  }).replace(/```sliders[^\n]*\n[\s\S]*?```/gi, '').trim();

  const title = opts.title || inferTitleFromMarkdown(src) || (lang === 'en' ? 'MaStudio Courseware' : 'MaStudio 课件');
  return {
    mode: 'studio',
    title,
    lang,
    activeMode: opts.activeMode || 'notebook',
    notebook: { markdown: cleanMd, title, lang },
    calc: { expressions: calcLines, sliders },
    canvas: canvasSpec || { nodes: [], edges: [] }
  };
}

export function buildDocumentPayload(input = {}) {
  const mode = VALID_DOC_MODES.has(input.mode) ? input.mode : 'notebook';
  const lang = input.lang === 'en' ? 'en' : 'zh';
  if (mode === 'calc') {
    const res = buildCalcPayload(input);
    const fb = lang === 'en' ? 'AI Calc Workbench' : 'AI 计算台';
    return { mode, title: String(input.title || fb).trim().slice(0, 80), ...res };
  }
  if (mode === 'canvas') {
    const res = buildCanvasPayload(input);
    const fb = lang === 'en' ? 'AI Canvas Diagram' : 'AI 演草板';
    return { mode, title: String(input.title || fb).trim().slice(0, 80), ...res };
  }
  if (mode === 'studio') {
    let eff = input;
    if ((input.autoStudio || (typeof input.markdown === 'string' && input.markdown.trim())) && !input.notebook) {
      const hoisted = compileMarkdownAutoStudio(input.markdown || '', { title: input.title, lang, activeMode: input.activeMode });
      eff = {
        ...input,
        title: input.title || hoisted.title,
        notebook: hoisted.notebook,
        calc: input.calc && typeof input.calc === 'object' ? input.calc : hoisted.calc,
        canvas: input.canvas && typeof input.canvas === 'object' ? input.canvas : hoisted.canvas
      };
    }
    const warnings = [];
    const fb = lang === 'en' ? 'AI MaStudio Workspace' : 'AI 工作区';
    const inferredT = !eff.title && typeof eff.notebook === 'string' ? inferTitleFromMarkdown(eff.notebook) : (!eff.title && eff.notebook && typeof eff.notebook.markdown === 'string' ? inferTitleFromMarkdown(eff.notebook.markdown) : '');
    const title = String(eff.title || inferredT || fb).trim().slice(0, 80);
    const nbInput = typeof eff.notebook === 'string'
      ? { lang, title, markdown: eff.notebook }
      : (eff.notebook && typeof eff.notebook === 'object' ? { lang, title, ...eff.notebook } : { lang, title });
    const nbRes = buildNotebookPayload(nbInput);
    const calcRes = buildCalcPayload(eff.calc && typeof eff.calc === 'object' ? eff.calc : {});
    const cvRes = buildCanvasPayload(eff.canvas && typeof eff.canvas === 'object' ? eff.canvas : {});
    warnings.push(...nbRes.warnings, ...calcRes.warnings, ...cvRes.warnings);

    const allowedActive = new Set(['calc', 'notebook', 'canvas']);
    let activeMode = allowedActive.has(eff.activeMode) ? eff.activeMode : '';
    if (!activeMode) {
      if (eff.calc) activeMode = 'calc';
      else if (eff.notebook) activeMode = 'notebook';
      else if (eff.canvas) activeMode = 'canvas';
      else activeMode = 'calc';
    }
    const payload = {
      studioVersion: 1,
      activeMode,
      calc: calcRes.payload,
      notebook: nbRes.payload,
      canvas: cvRes.payload
    };
    return {
      mode: 'studio',
      title,
      payload,
      warnings,
      stats: {
        activeMode,
        notebook: nbRes.stats,
        calc: calcRes.stats,
        canvas: cvRes.stats
      }
    };
  }
  const res = buildNotebookPayload({ ...input, lang });
  return { mode: 'notebook', title: res.payload.title, ...res };
}

export function decompileDocumentToSemantic(payload, roomMode = 'notebook') {
  if (roomMode === 'calc') {
    return { mode: 'calc', ...decompileCalcToSemantic(payload) };
  }
  if (roomMode === 'canvas') {
    return { mode: 'canvas', ...decompileCanvasToSemantic(payload) };
  }
  if (roomMode === 'studio' || (payload && payload.studioVersion === 1)) {
    const p = payload && typeof payload === 'object' ? payload : {};
    const nb = decompileNotebookToSemantic(p.notebook || {});
    const calc = decompileCalcToSemantic(p.calc || {});
    const canvas = decompileCanvasToSemantic(p.canvas || {});
    return {
      mode: 'studio',
      activeMode: p.activeMode || 'notebook',
      title: nb.title,
      notebook: nb,
      calc,
      canvas,
      stats: {
        activeMode: p.activeMode || 'notebook',
        notebook: nb.stats,
        calc: calc.stats,
        canvas: canvas.stats
      }
    };
  }
  return { mode: 'notebook', ...decompileNotebookToSemantic(payload) };
}

export function applyDocumentPatch(existingPayload, roomMode = 'notebook', body = {}) {
  if (roomMode === 'calc') return applyCalcPatch(existingPayload, body);
  if (roomMode === 'canvas') return applyCanvasPatch(existingPayload, body);
  if (roomMode === 'studio' || (existingPayload && existingPayload.studioVersion === 1)) {
    const hasSubPatch = body.notebook || body.calc || body.canvas || body.activeMode !== undefined;
    if (!hasSubPatch) {
      return applyPatchOperations(existingPayload, 'studio', body);
    }
    const root = existingPayload && typeof existingPayload === 'object'
      ? JSON.parse(JSON.stringify(existingPayload))
      : buildDocumentPayload({ mode: 'studio' }).payload;
    root.studioVersion = 1;
    const warnings = [];
    let title = (root.notebook && root.notebook.title) || '';

    if (body.activeMode !== undefined) {
      if (!['calc', 'notebook', 'canvas'].includes(body.activeMode)) {
        return { error: 'activeMode must be "calc", "notebook", or "canvas".', status: 400 };
      }
      root.activeMode = body.activeMode;
    }
    if (body.notebook && typeof body.notebook === 'object') {
      const r = applyPatchOperations(root.notebook, 'notebook', body.notebook);
      if (r.error) return r;
      root.notebook = r.payload;
      if (r.title) title = r.title;
      warnings.push(...r.warnings);
    }
    if (body.calc && typeof body.calc === 'object') {
      const r = applyCalcPatch(root.calc, body.calc);
      if (r.error) return r;
      root.calc = r.payload;
      warnings.push(...r.warnings);
    }
    if (body.canvas && typeof body.canvas === 'object') {
      const r = applyCanvasPatch(root.canvas, body.canvas);
      if (r.error) return r;
      root.canvas = r.payload;
      warnings.push(...r.warnings);
    }
    if (body.title !== undefined) {
      title = String(body.title).trim().slice(0, 80);
      if (root.notebook) root.notebook.title = title;
    }
    return {
      payload: root,
      title,
      stats: {
        activeMode: root.activeMode || 'notebook',
        notebook: computeStats((root.notebook && root.notebook.blocks) || []),
        calc: computeCalcStats(root.calc || {}),
        canvas: computeCanvasStats(root.canvas || {})
      },
      warnings
    };
  }
  return applyPatchOperations(existingPayload, roomMode, body);
}
