import { apiJson, apiOptionsResponse } from '../_lib/doc-compiler.js';

export async function onRequestOptions() {
  return apiOptionsResponse();
}

export async function onRequestGet({ request }) {
  const origin = new URL(request.url).origin;
  return apiJson({
    apiVersion: '1.0',
    name: 'MaStudio AI Document API',
    description: 'Semantic intermediate-representation (IR) API for AI agents to create, inspect, and incrementally edit MaStudio computable notebooks and book-style presentation decks.',
    llmsTxt: `${origin}/llms.txt`,
    auth: {
      optionalApiKeyHeader: ['Authorization: Bearer <MASTUDIO_API_KEY>', 'X-API-Key: <MASTUDIO_API_KEY>'],
      collabHeaders: ['X-Client-Id', 'X-Client-Code', 'X-Client-Name'],
      note: 'If the deployment defines MASTUDIO_API_KEY, API key auth is required on write routes. Otherwise existing rate limiting and Collab Code permissions apply.'
    },
    endpoints: {
      createDoc: { method: 'POST', path: '/api/v1/docs', summary: 'Compile Markdown or semantic blocks into a live MaStudio notebook room (supports dryRun: true and inviteCode delivery).' },
      getDoc: { method: 'GET', path: '/api/v1/docs/:roomId', summary: 'Fetch clean semantic blocks, Markdown, and version for an existing room.' },
      patchDoc: { method: 'PATCH', path: '/api/v1/docs/:roomId', summary: 'Apply incremental operations (with optional baseVersion / If-Match optimistic lock). Preserves calc/canvas in studio rooms.' },
      schema: { method: 'GET', path: '/api/v1/schema', summary: 'This machine-readable specification.' }
    },
    blockTypes: {
      heading: { level: '1 | 2 | 3', text: 'string (supports $...$ inline LaTeX)' },
      markdown: { content: 'string (headings, lists, tables, bold/italic/code, $...$ / $$...$$ LaTeX)' },
      math: { tex: 'string (raw LaTeX without delimiters)', display: 'boolean (default true)' },
      calc: { expr: 'string (live MaStudio CAS/finance expression)' },
      callout: { variant: 'theorem | proof | note | key', title: 'string', content: 'string (Markdown + LaTeX)' },
      table: { kind: 'rich | calc', headers: 'string[]', rows: 'string[][]' },
      pagebreak: { label: 'string (optional slide title for Presentation Mode)' },
      divider: {}
    },
    patchOperations: [
      { op: 'append', blocks: 'SemanticBlock[]', markdown: 'string (alt)' },
      { op: 'replace_all', blocks: 'SemanticBlock[]', markdown: 'string (alt)' },
      { op: 'insert_after', afterId: 'string', blocks: 'SemanticBlock[]' },
      { op: 'replace_block', blockId: 'string', block: 'SemanticBlock' },
      { op: 'delete_block', blockId: 'string' },
      { op: 'set_meta', title: 'string', columns: '1 | 2' }
    ],
    casCheatsheet: [
      'diff(exp(-0.2*t)*cos(2*t), t)',
      'integrate(x^2 * sin(x), x)',
      'integrate(exp(-x^2), x, -1, 1)',
      'taylor(exp(-x^2), x, 0, 6)',
      'limit(sin(x)/x, x, 0)',
      'rref([[1,2,3],[4,5,6]])',
      'eigenvals([[2,1],[1,2]])',
      'pv(0.05/12, 60, -2000)',
      'npv(0.08, [-1000, 350, 450, 500])'
    ],
    markdownExtensions: {
      pagebreak: 'Standalone `---` or `<!-- pagebreak: Title -->`',
      divider: 'Standalone `***`',
      calcFence: 'Fenced ```calc block (one expression per line)',
      callout: '`> [!theorem|proof|note|key] Optional Title`'
    },
    layoutGuidelines: [
      'Use `$...$` for inline LaTeX and `$$...$$` for display equations (\\(...\\) and \\[...\\] are auto-normalized).',
      'Add a space between digits and CJK text (e.g., `5 分钟`, `3 个步骤`).',
      'For Presentation Mode (`演示模式`), keep each slide page under 6 blocks or ~1400 characters and separate slides with `pagebreak`.'
    ],
    examples: [
      {
        name: 'Calculus Handout',
        payload: {
          title: 'Integration by Parts',
          markdown: '# Integration by Parts\n\nFor differentiable $u(x), v(x)$:\n$$\\int u\\,dv = uv - \\int v\\,du$$\n\n> [!key] LIATE Heuristic\n> Choose $u$ in order: Logarithmic, Inverse trig, Algebraic, Trig, Exponential.\n\n```calc\nintegrate(x * exp(x), x)\n```'
        }
      },
      {
        name: 'Physics Lab Report',
        payload: {
          title: 'Damped Harmonic Oscillator',
          blocks: [
            { type: 'heading', level: 2, text: 'Equation of Motion' },
            { type: 'math', tex: 'm\\ddot{x} + c\\dot{x} + kx = 0', display: true },
            { type: 'table', kind: 'rich', headers: ['Run', 'm (kg)', 'k (N/m)'], rows: [['1', '0.50', '20'], ['2', '1.00', '20']] },
            { type: 'calc', expr: 'diff(exp(-0.2*t)*cos(2*t), t)' }
          ]
        }
      },
      {
        name: 'Presentation Deck',
        payload: {
          title: 'Taylor Series Slides',
          blocks: [
            { type: 'heading', level: 1, text: 'Taylor Approximation' },
            { type: 'callout', variant: 'theorem', title: 'Taylor Formula', content: '$$f(x) = \\sum_{n=0}^{\\infty} \\frac{f^{(n)}(a)}{n!}(x-a)^n$$' },
            { type: 'pagebreak', label: 'Gaussian Example' },
            { type: 'heading', level: 2, text: 'Gaussian Maclaurin Series' },
            { type: 'calc', expr: 'taylor(exp(-x^2), x, 0, 6)' }
          ]
        }
      }
    ]
  }, 200);
}
