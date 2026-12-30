import { apiJson, apiOptionsResponse } from '../_lib/doc-compiler.js';

export async function onRequestOptions() {
  return apiOptionsResponse();
}

export async function onRequestGet({ request }) {
  const origin = new URL(request.url).origin;
  return apiJson({
    apiVersion: '1.1',
    name: 'MaStudio AI Document API (3-Mode + Studio)',
    description: 'Semantic IR API for AI agents to create, inspect, and incrementally edit MaStudio Notebook/Presentation, Calculator (CAS), Sketchpad (Canvas), and unified Studio rooms.',
    modes: ['notebook', 'calc', 'canvas', 'studio'],
    llmsTxt: `${origin}/llms.txt`,
    auth: {
      optionalApiKeyHeader: ['Authorization: Bearer <MASTUDIO_API_KEY>', 'X-API-Key: <MASTUDIO_API_KEY>'],
      collabHeaders: ['X-Client-Id', 'X-Client-Code', 'X-Client-Name'],
      note: 'If MASTUDIO_API_KEY is configured, API key auth is required. Otherwise rate limiting and Collab Code permissions apply.'
    },
    endpoints: {
      createDoc: { method: 'POST', path: '/api/v1/docs', summary: 'Create a notebook, calc, canvas, or studio room (supports dryRun: true and inviteCode delivery).' },
      getDoc: { method: 'GET', path: '/api/v1/docs/:roomId', summary: 'Fetch clean semantic content and version for any room mode.' },
      patchDoc: { method: 'PATCH', path: '/api/v1/docs/:roomId', summary: 'Apply incremental mode-aware operations with optional baseVersion / If-Match optimistic lock.' },
      schema: { method: 'GET', path: '/api/v1/schema', summary: 'This machine-readable specification.' }
    },
    notebookSchema: {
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
      patchOperations: ['append', 'replace_all', 'insert_after', 'replace_block', 'delete_block', 'set_meta']
    },
    calcSchema: {
      fields: {
        cells: 'Array<string | { type: "code"|"table", expr?, headers?, rows?, collapsed?, pinned? }>',
        expressions: 'string[] (shorthand for code cells)',
        sliders: 'Record<varName, number | { val, min, max, step }>',
        angleMode: '"rad" | "deg"'
      },
      patchOperations: ['append_cells', 'replace_cells', 'delete_cell', 'set_sliders', 'set_angle_mode']
    },
    canvasSchema: {
      themes: ['auto', 'paper', 'blueprint', 'chalkboard', 'minimal'],
      bgPatterns: ['dot', 'grid', 'ruled', 'blank'],
      autoLayout: {
        layouts: ['flow-lr', 'flow-tb', 'grid'],
        nodes: 'Array<{ id, kind?: "rect"|"ellipse"|"diamond"|"sticky"|"text"|"calc", text?, expr?, subText?, color?, bg?, w?, h?, x?, y? }>',
        edges: 'Array<{ from, to, label?, color?, style?: "arrow"|"line" }>'
      },
      elements: {
        cards: ['sticky', 'text', 'calc', 'table'],
        shapes: ['rect', 'ellipse', 'diamond', 'line', 'arrow', 'label (geo_label)', 'vector (geo_vector)', 'polygon (geo_polygon)', 'point (geo_point)', 'axes (geo_axes)', 'cube (geo3d_cube)', 'sphere (geo3d_sphere)', 'cylinder (geo3d_cylinder)', 'cone (geo3d_cone)', 'pyramid (geo3d_pyramid)', 'prism (geo3d_prism)'],
        stroke: '{ type: "stroke", points: [{x, y}], color?, width?, opacity? }'
      },
      patchOperations: ['add_elements', 'replace_elements', 'delete_element', 'add_graph', 'set_canvas_meta']
    },
    studioSchema: {
      fields: {
        activeMode: '"calc" | "notebook" | "canvas"',
        notebook: 'NotebookPayloadInput (optional)',
        calc: 'CalcPayloadInput (optional)',
        canvas: 'CanvasPayloadInput (optional)'
      },
      patch: 'Pass { activeMode?, notebook?, calc?, canvas? } to update any subset while preserving the other modes.'
    },
    casCheatsheet: [
      'diff(exp(-0.2*t)*cos(2*t), t)',
      'integrate(x^2 * sin(x), x)',
      'taylor(exp(-x^2), x, 0, 6)',
      'limit(sin(x)/x, x, 0)',
      'rref([[1,2,3],[4,5,6]])',
      'eigenvals([[2,1],[1,2]])',
      'kinematics("v0=0, a=9.8, t=3")',
      'rlc(100, 0.1, 10e-6, 159)',
      'dampedSHM(1, 0.8, 16, 1, 0)',
      'balance("KMnO4 + HCl -> KCl + MnCl2 + H2O + Cl2")',
      'pH(0.1, 1.8e-5)',
      'gibbs(-92.2, -198.7, 298.15)',
      'equilibrium(100 - 2*Q, 20 + 2*Q, 10)',
      'islm(200, 0.8, 300, 20, 250, 200, 1000, 0.5, 50)',
      'nashEq([[3,0],[5,1]], [[3,5],[0,1]])',
      'pv(0.05/12, 60, -2000)',
      'npv(0.08, [-1000, 350, 450, 500])',
      'irr([-1000, 400, 450, 500])',
      'dupont(120, 1000, 800, 400)',
      'wacc(600, 400, 0.12, 0.06, 0.25)',
      'blackScholes(100, 100, 1, 0.05, 0.2)'
    ],
    layoutGuidelines: [
      'Use `$...$` for inline LaTeX and `$$...$$` for display equations (\\(...\\) and \\[...\\] are auto-normalized).',
      'Add a space between digits and CJK text (e.g., `5 分钟`, `3 个步骤`).',
      'For Notebook Presentation Mode (`演示模式`), keep each slide page under 6 blocks or ~1400 chars and separate slides with `pagebreak`.',
      'For Canvas diagrams, prefer `nodes` + `edges` with `layout: "flow-lr" | "flow-tb" | "grid"` so coordinates never overlap.'
    ],
    examples: [
      {
        name: 'Notebook / Presentation Deck',
        payload: {
          mode: 'notebook',
          title: 'Taylor Series Slides',
          markdown: '# Taylor Series\n\n$$f(x)=\\sum_{n=0}^\\infty \\frac{f^{(n)}(a)}{n!}(x-a)^n$$\n\n```calc\ntaylor(exp(-x^2), x, 0, 6)\n```\n\n---\n\n## Convergence Note\n\n> [!key] Error Bound\n> Alternating series remainder is bounded by the first omitted term.'
        }
      },
      {
        name: 'Calculator Workbench (CAS)',
        payload: {
          mode: 'calc',
          title: 'Damped Oscillator Lab',
          angleMode: 'rad',
          sliders: { a: { val: 0.2, min: 0, max: 2, step: 0.05 } },
          cells: [
            'f(t) = exp(-a*t)*cos(2*t)',
            'diff(exp(-0.2*t)*cos(2*t), t)',
            { type: 'table', headers: ['t', 'f(t)'], rows: [['0', '1'], ['1', '-0.34']] }
          ]
        }
      },
      {
        name: 'Canvas Auto-Layout Diagram',
        payload: {
          mode: 'canvas',
          title: 'RLC Resonance Flow',
          theme: 'blueprint',
          bgPattern: 'grid',
          layout: 'flow-lr',
          nodes: [
            { id: 'in', kind: 'rect', text: 'AC Source V(t)', color: '#38bdf8' },
            { id: 'rlc', kind: 'diamond', text: 'Z = R + j(ωL - 1/ωC)', color: '#f59e0b' },
            { id: 'eq', kind: 'calc', expr: 'sqrt(1/(L*C))' }
          ],
          edges: [
            { from: 'in', to: 'rlc', label: 'Drive' },
            { from: 'rlc', to: 'eq', label: 'Resonance' }
          ]
        }
      },
      {
        name: 'Unified 3-Mode Studio',
        payload: {
          mode: 'studio',
          title: 'Complete Physics Study Pack',
          activeMode: 'notebook',
          notebook: { markdown: '# Harmonic Motion\n\n$$x(t)=A\\cos(\\omega t)$$' },
          calc: { expressions: ['diff(cos(2*t), t)', 'integrate(cos(2*t), t, 0, pi/2)'] },
          canvas: { theme: 'paper', layout: 'flow-lr', nodes: [{ id: 'x', text: 'Position x(t)' }, { id: 'v', text: 'Velocity v(t)' }], edges: [{ from: 'x', to: 'v', label: 'd/dt' }] }
        }
      }
    ]
  }, 200);
}
