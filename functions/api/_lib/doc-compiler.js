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
 * Renders inline Markdown safely (all HTML escaped first) while preserving $...$ and $$...$$ intact.
 */
function renderInlineSafe(rawText) {
  const savedMath = [];
  const savedCode = [];
  let work = '';
  const codeRe = /`([^`\n]+?)`/g;
  let last = 0;
  let m;
  const protectMath = (chunk) => {
    let out = '';
    const mathRe = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
    let ml = 0;
    let mm;
    while ((mm = mathRe.exec(chunk)) !== null) {
      out += chunk.slice(ml, mm.index);
      savedMath.push(mm[0]);
      out += `\uE000M${savedMath.length - 1}\uE001`;
      ml = mathRe.lastIndex;
    }
    out += chunk.slice(ml);
    return out;
  };
  while ((m = codeRe.exec(rawText)) !== null) {
    if (m.index > last) work += protectMath(rawText.slice(last, m.index));
    savedCode.push(m[1]);
    work += `\uE000K${savedCode.length - 1}\uE001`;
    last = codeRe.lastIndex;
  }
  if (last < rawText.length) work += protectMath(rawText.slice(last));

  let out = escapeHtml(work);
  out = out.replace(/\[([^\]]+?)\]\(([^)\s]+)\)/g, (_, label, url) => {
    const safeUrl = sanitizeHttpUrl(decodeEntities(url));
    if (!safeUrl) return `${label}`;
    return `<a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${label}</a>`;
  });
  out = out
    .replace(/\*\*([^*]+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+?)\*/g, '<em>$1</em>')
    .replace(/~~([^~]+?)~~/g, '<del>$1</del>');

  out = out.replace(/\uE000K(\d+)\uE001/g, (_, i) => `<code>${escapeHtml(savedCode[Number(i)] || '')}</code>`);
  out = out.replace(/\uE000M(\d+)\uE001/g, (_, i) => escapeHtml(savedMath[Number(i)] || ''));
  return out;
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

    // Headings
    const hm = trimmed.match(/^(#{1,3})\s+(.+)$/);
    if (hm) {
      const lvl = hm[1].length;
      html.push(`<h${lvl}>${renderInlineSafe(hm[2])}</h${lvl}>`);
      i++;
      continue;
    }

    // Blockquote
    if (/^>\s?/.test(trimmed)) {
      const qLines = [];
      while (i < lines.length && /^>\s?/.test(lines[i].trim())) {
        qLines.push(lines[i].trim().replace(/^>\s?/, ''));
        i++;
      }
      html.push(`<blockquote>${renderInlineSafe(qLines.join('\n')).replace(/\n/g, '<br>')}</blockquote>`);
      continue;
    }

    // Unordered list
    if (/^[-*]\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(`<li>${renderInlineSafe(lines[i].trim().replace(/^[-*]\s+/, ''))}</li>`);
        i++;
      }
      html.push(`<ul>${items.join('')}</ul>`);
      continue;
    }

    // Ordered list
    if (/^\d+\.\s+/.test(trimmed)) {
      const items = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(`<li>${renderInlineSafe(lines[i].trim().replace(/^\d+\.\s+/, ''))}</li>`);
        i++;
      }
      html.push(`<ol>${items.join('')}</ol>`);
      continue;
    }

    // Paragraph (gather until blank line or block boundary)
    const pLines = [];
    while (i < lines.length) {
      const t = lines[i].trim();
      if (!t || t.startsWith('```') || t.startsWith('$$') || /^#{1,3}\s+/.test(t) || /^>\s?/.test(t) || /^[-*]\s+/.test(t) || /^\d+\.\s+/.test(t)) {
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
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map(c => c.trim());
}

function isTableSeparator(line) {
  const s = line.trim();
  if (!s.includes('|') || !s.includes('-')) return false;
  const cells = splitTableRow(s);
  return cells.length > 0 && cells.every(c => /^:?-{2,}:?$/.test(c));
}

const VALID_CALLOUTS = new Set(['theorem', 'proof', 'note', 'key']);
const DEFAULT_CALLOUT_TITLES = {
  theorem: '定理 Theorem',
  proof: '证明 Proof',
  note: '注释 Note',
  key: '要点 Key Idea'
};

/**
 * Parses rich MaStudio Markdown into semantic blocks suitable for compileSemanticBlocks().
 */
export function parseMarkdownToSemanticBlocks(markdown, warnings = []) {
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
      const title = calloutMatch[2].trim() || DEFAULT_CALLOUT_TITLES[variant];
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
      const level = Math.max(1, Math.min(3, Number(raw.level) || 2));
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
      const title = String(raw.title || DEFAULT_CALLOUT_TITLES[variant]).trim().slice(0, 80);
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
export function buildNotebookPayload(input = {}) {
  const warnings = [];
  const title = String(input.title || 'Untitled AI Notebook').trim().slice(0, 80) || 'Untitled AI Notebook';
  const columns = Number(input.columns) === 2 ? 2 : 1;

  let semanticBlocks = [];
  if (Array.isArray(input.blocks) && input.blocks.length > 0) {
    semanticBlocks = input.blocks;
  } else if (typeof input.markdown === 'string' && input.markdown.trim()) {
    semanticBlocks = parseMarkdownToSemanticBlocks(input.markdown, warnings);
  } else {
    semanticBlocks = [{ type: 'markdown', content: '' }];
  }

  const compiled = compileSemanticBlocks(semanticBlocks, { warnings });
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
      fontSize: Math.max(12, Math.min(24, Number(input.fontSize) || 16)),
      lineHeight: Math.max(1.2, Math.min(2.4, Number(input.lineHeight) || 1.75)),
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
      const comp = compileSemanticBlocks(src, { warnings });
      nb.blocks = comp.blocks.length ? comp.blocks : [{ id: makeBlockId('nb_ai', 0), type: 'text', html: '<p><br></p>' }];
    } else if (op === 'append') {
      const src = Array.isArray(step.blocks)
        ? step.blocks
        : (typeof step.markdown === 'string' ? parseMarkdownToSemanticBlocks(step.markdown, warnings) : []);
      const comp = compileSemanticBlocks(src, { warnings });
      nb.blocks.push(...comp.blocks);
    } else if (op === 'insert_after') {
      const src = Array.isArray(step.blocks)
        ? step.blocks
        : (step.block ? [step.block] : (typeof step.markdown === 'string' ? parseMarkdownToSemanticBlocks(step.markdown, warnings) : []));
      const comp = compileSemanticBlocks(src, { warnings });
      const idx = nb.blocks.findIndex(b => b && b.id === step.afterId);
      if (idx >= 0) nb.blocks.splice(idx + 1, 0, ...comp.blocks);
      else nb.blocks.push(...comp.blocks);
    } else if (op === 'replace_block') {
      const idx = nb.blocks.findIndex(b => b && b.id === step.blockId);
      if (idx < 0) {
        return { error: `Block "${step.blockId}" not found.`, status: 404 };
      }
      const comp = compileSemanticBlocks([step.block], { warnings });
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
    return { error: 'No calc patch operations supplied (use operations, appendCells, cells, expressions, sliders, or angleMode).', status: 400 };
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
  'geo_vector', 'geo_polygon', 'geo_point', 'geo_segment', 'geo_line', 'geo_ray',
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
  'x1', 'y1', 'x2', 'y2', 'gp', 'p1', 'p2', 'pa', 'pb', 'pc', 'r'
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

/**
 * Auto-layouts high-level `nodes` + `edges` into native MaStudio canvas elements
 * so AI callers do not need to guess pixel coordinates.
 */
function compileCanvasGraph(nodes, edges = [], layout = 'flow-lr', warnings = []) {
  const out = [];
  if (!Array.isArray(nodes) || nodes.length === 0) return out;
  const idPrefix = `cv_g_${Date.now()}`;
  const boxMap = new Map();
  const mode = ['flow-lr', 'flow-tb', 'grid'].includes(String(layout)) ? String(layout) : 'flow-lr';

  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (!n || typeof n !== 'object') continue;
    const nodeId = String(n.id || `n${i + 1}`);
    const kind = String(n.kind || 'rect').toLowerCase();
    const w = Math.max(120, numOr(n.w, kind === 'calc' ? 260 : 210));
    const h = Math.max(60, numOr(n.h, kind === 'diamond' ? 110 : 96));

    let defX = 80;
    let defY = 120;
    if (mode === 'flow-lr') {
      defX = 80 + (i % 4) * 320;
      defY = 120 + Math.floor(i / 4) * 220;
    } else if (mode === 'flow-tb') {
      defX = 180 + Math.floor(i / 5) * 340;
      defY = 80 + (i % 5) * 185;
    } else {
      defX = 80 + (i % 3) * 320;
      defY = 100 + Math.floor(i / 3) * 210;
    }
    const x = numOr(n.x, defX);
    const y = numOr(n.y, defY);
    const text = String(n.text ?? n.title ?? '');
    const color = typeof n.color === 'string' && n.color.trim() ? n.color.trim() : '#38bdf8';

    boxMap.set(nodeId, { x, y, w, h });

    if (kind === 'sticky') {
      out.push({
        id: makeCanvasId(idPrefix, out.length),
        type: 'sticky',
        x, y, w, text,
        bg: typeof n.bg === 'string' && n.bg.trim() ? n.bg.trim() : '#fef08a'
      });
    } else if (kind === 'text') {
      out.push({ id: makeCanvasId(idPrefix, out.length), type: 'text', x, y, w, text });
    } else if (kind === 'calc') {
      out.push({
        id: makeCanvasId(idPrefix, out.length),
        type: 'calc',
        x, y, w,
        expr: String(n.expr ?? text).trim(),
        tex: '',
        raw: ''
      });
    } else {
      const shape = ['rect', 'ellipse', 'diamond'].includes(kind) ? kind : 'rect';
      out.push({
        id: makeCanvasId(idPrefix, out.length),
        type: 'shape',
        shape,
        x, y, w, h,
        color,
        width: 2.2,
        fillColor: n.fillColor || color,
        fillOpacity: numOr(n.fillOpacity, 0.08)
      });
      if (text) {
        out.push({
          id: makeCanvasId(idPrefix, out.length),
          type: 'shape',
          shape: 'geo_label',
          x: x + 16,
          y: y + Math.round(h / 2) - 12,
          w: w - 32,
          h: 28,
          text,
          subText: n.subText ? String(n.subText) : undefined,
          color: n.textColor || '#e2e8f0',
          fontSize: 15,
          fontWeight: 600
        });
      }
    }
  }

  for (const e of Array.isArray(edges) ? edges : []) {
    if (!e || typeof e !== 'object') continue;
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
    if (Math.abs(dx) >= Math.abs(dy)) {
      if (dx >= 0) { x1 = a.x + a.w; y1 = acy; x2 = b.x; y2 = bcy; }
      else { x1 = a.x; y1 = acy; x2 = b.x + b.w; y2 = bcy; }
    } else {
      if (dy >= 0) { x1 = acx; y1 = a.y + a.h; x2 = bcx; y2 = b.y; }
      else { x1 = acx; y1 = a.y; x2 = bcx; y2 = b.y + b.h; }
    }
    const shape = e.style === 'line' ? 'line' : 'arrow';
    out.push({
      id: makeCanvasId(idPrefix, out.length),
      type: 'shape',
      shape,
      x: Math.min(x1, x2),
      y: Math.min(y1, y2),
      w: Math.max(4, Math.abs(x2 - x1)),
      h: Math.max(4, Math.abs(y2 - y1)),
      x1, y1, x2, y2,
      color: typeof e.color === 'string' && e.color.trim() ? e.color.trim() : '#94a3b8',
      width: 2.2
    });
    if (e.label) {
      out.push({
        id: makeCanvasId(idPrefix, out.length),
        type: 'shape',
        shape: 'geo_label',
        x: Math.round((x1 + x2) / 2) - 24,
        y: Math.round((y1 + y2) / 2) - 22,
        w: 120,
        h: 22,
        text: String(e.label),
        color: e.color || '#cbd5e1',
        fontSize: 12,
        fontWeight: 500
      });
    }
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
  const theme = VALID_CANVAS_THEMES.has(input.theme) ? input.theme : 'auto';
  const bgPattern = VALID_CANVAS_BG.has(input.bgPattern) ? input.bgPattern : 'dot';

  const elements = [];
  if (Array.isArray(input.nodes) && input.nodes.length > 0) {
    elements.push(...compileCanvasGraph(input.nodes, input.edges, input.layout || 'flow-lr', warnings));
  }
  if (Array.isArray(input.elements) && input.elements.length > 0) {
    elements.push(...compileCanvasElements(input.elements, warnings, elements.length));
  }

  const payload = {
    mode: 'canvas',
    canvas: {
      id: 'default_canvas',
      theme,
      bgPattern,
      tx: 0,
      ty: 0,
      scale: 1,
      isDemo: false,
      elements
    },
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
    return { error: 'No canvas patch operations supplied (use operations, appendElements, elements, nodes/edges, theme, or bgPattern).', status: 400 };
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

export function buildDocumentPayload(input = {}) {
  const mode = VALID_DOC_MODES.has(input.mode) ? input.mode : 'notebook';
  if (mode === 'calc') {
    const res = buildCalcPayload(input);
    return { mode, title: String(input.title || 'AI Calc Workbench').trim().slice(0, 80), ...res };
  }
  if (mode === 'canvas') {
    const res = buildCanvasPayload(input);
    return { mode, title: String(input.title || 'AI Canvas Diagram').trim().slice(0, 80), ...res };
  }
  if (mode === 'studio') {
    const warnings = [];
    const title = String(input.title || 'AI MaStudio Workspace').trim().slice(0, 80);
    const nbRes = buildNotebookPayload(input.notebook && typeof input.notebook === 'object' ? { title, ...input.notebook } : { title });
    const calcRes = buildCalcPayload(input.calc && typeof input.calc === 'object' ? input.calc : {});
    const cvRes = buildCanvasPayload(input.canvas && typeof input.canvas === 'object' ? input.canvas : {});
    warnings.push(...nbRes.warnings, ...calcRes.warnings, ...cvRes.warnings);

    const allowedActive = new Set(['calc', 'notebook', 'canvas']);
    let activeMode = allowedActive.has(input.activeMode) ? input.activeMode : '';
    if (!activeMode) {
      if (input.notebook) activeMode = 'notebook';
      else if (input.calc) activeMode = 'calc';
      else if (input.canvas) activeMode = 'canvas';
      else activeMode = 'notebook';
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
  const res = buildNotebookPayload(input);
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
