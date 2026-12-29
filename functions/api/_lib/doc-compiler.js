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
