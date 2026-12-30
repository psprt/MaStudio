/**
 * Shared zero-dependency MCP JSON-RPC 2.0 core for MaStudio.
 * Used by the remote Streamable HTTP endpoint (/api/v1/mcp) so any AI agent
 * can connect via a single URL without cloning or running local Node scripts.
 */

export const SUPPORTED_PROTOCOL_VERSIONS = ['2025-03-26', '2024-11-05'];

export function extractRoomId(input) {
  const s = String(input || '').trim();
  if (!s) return '';
  if (/^[a-zA-Z0-9_-]{6,32}$/.test(s)) return s;
  const m = s.match(/[?&](?:room|share)=([a-zA-Z0-9_-]{6,32})/i) || s.match(/\/docs\/([a-zA-Z0-9_-]{6,32})/i);
  return m ? m[1] : s;
}

export const MCP_PROMPTS = [
  {
    name: 'courseware_lecture',
    description: 'Generate a complete closed-loop 8-12 slide interactive courseware deck for MaStudio.',
    arguments: [
      { name: 'topic', description: 'Lesson topic', required: true },
      { name: 'subject', description: 'math | physics | chem | econ | accounting | auto', required: false },
      { name: 'depth', description: 'standard | courseware | masterclass', required: false },
      { name: 'lang', description: 'zh | en', required: false }
    ]
  },
  {
    name: 'socratic_lesson',
    description: 'Create a Socratic inquiry lesson with guiding questions, derivations, and misconception checks.',
    arguments: [
      { name: 'topic', description: 'Lesson topic', required: true },
      { name: 'lang', description: 'zh | en', required: false }
    ]
  },
  {
    name: 'exam_clinic',
    description: 'Build a focused exam prep & mistake clinic with graded problems and verified CAS solutions.',
    arguments: [
      { name: 'topic', description: 'Exam topic', required: true },
      { name: 'lang', description: 'zh | en', required: false }
    ]
  },
  {
    name: 'interactive_calc_lab',
    description: 'Generate a parameterized Calc workbench with sliders, linked Out[n] pipelines, and formulas.',
    arguments: [
      { name: 'topic', description: 'Lab topic', required: true },
      { name: 'lang', description: 'zh | en', required: false }
    ]
  },
  {
    name: 'concept_canvas_board',
    description: 'Design a visual Canvas board with DAG concept maps, tables, sticky notes, and live calc cards.',
    arguments: [
      { name: 'topic', description: 'Diagram topic', required: true },
      { name: 'lang', description: 'zh | en', required: false }
    ]
  },
  {
    name: 'full_studio_courseware',
    description: 'Publish a 3-mode Markdown-first MaStudio Studio pack (Notebook + Calc + Canvas in one doc).',
    arguments: [
      { name: 'topic', description: 'Courseware topic', required: true },
      { name: 'subject', description: 'math | physics | chem | econ | accounting | auto', required: false },
      { name: 'lang', description: 'zh | en', required: false }
    ]
  }
];

export function renderMcpPrompt(name, args = {}) {
  const topic = String(args.topic || 'Core Topic').trim();
  const lang = args.lang === 'en' ? 'en' : 'zh';
  const depth = args.depth || 'courseware';
  const subject = args.subject || 'auto';
  const slideSpec = depth === 'masterclass' ? (lang === 'en' ? '12-18 slides, 3500-5500 words' : '12–18 页，5000–8000 字')
    : (depth === 'standard' ? (lang === 'en' ? '5-7 slides, 1000-1800 words' : '5–7 页，1500–2500 字')
      : (lang === 'en' ? '8-12 slides, 2000-3500 words' : '8–12 页，3000–5000 字'));

  const baseDesc = MCP_PROMPTS.find(p => p.name === name)?.description || name;
  const text = lang === 'en'
    ? `Create a complete MaStudio ${name} for "${topic}" (subject: ${subject}, target scope: ${slideSpec}).\n\n` +
      `Rules:\n` +
      `- Follow a closed-loop instructional arc: motivation -> formal definitions/theorems (> [!theorem]) -> derivations (> [!proof]) -> parameterized \`\`\`calc cells with sliders -> >=3 worked examples -> common pitfalls (> [!note]) -> >=4 graded self-check exercises with verified solutions -> summary table.\n` +
      `- Use ISO 80000-2 TeX: \\mathrm{e}, \\mathrm{i}, \\,\\mathrm{d}x, \\ce{}, \\pu{}, escape currency as \\$100.\n` +
      `- Separate slides with \`---\` (4-6 substantive blocks per slide).\n` +
      (name === 'full_studio_courseware'
        ? `- Include \`\`\`sliders JSON and \`\`\`canvas JSON (nodes/edges with kind: rect|ellipse|diamond|sticky|text|calc|table, do NOT set theme/bgPattern).\n`
        : '') +
      `- Publish directly via mastudio_publish({ markdown, mode: "auto", autoStudio: true }).`
    : `请为主题《${topic}》撰写一份完整闭环的 MaStudio ${name}（学科：${subject}，规格要求：${slideSpec}）。\n\n` +
      `规格要求：\n` +
      `- 完整教学闭环：问题引入 → 严格定义与定理（> [!theorem]）→ 完整推导（> [!proof]）→ 可执行 \`\`\`calc 单元与滑块参数 → ≥3 道完整例题 → 易错点警示（> [!note]）→ ≥4 道分层自测题与解析 → 知识汇总对比表。\n` +
      `- 遵循 ISO 80000-2 排版规范：自然常数用 \\mathrm{e}，虚数单位用 \\mathrm{i}，微分用 \\,\\mathrm{d}x，化学式用 \\ce{}，货币用 \\$100。\n` +
      `- 使用 \`---\` 分页（每页 4–6 个实质性内容块，拒绝空洞提纲）。\n` +
      (name === 'full_studio_courseware'
        ? `- 附带 \`\`\`sliders 参数块与 \`\`\`canvas 图谱块（支持 rect|ellipse|diamond|sticky|text|calc|table，勿强制覆盖 theme/bgPattern）。\n`
        : '') +
      `- 生成后直接调用 mastudio_publish({ markdown, mode: "auto", autoStudio: true }) 一键发布。`;

  return {
    description: baseDesc,
    messages: [{ role: 'user', content: { type: 'text', text } }]
  };
}

export const MCP_TOOLS = [
  {
    name: 'mastudio_publish',
    description: 'One-shot unified publisher! Pass raw Markdown (auto-infers title, mode, lang, and hoists ```calc / ```sliders / ```canvas blocks into a full 3-mode Studio pack) OR structured calc/canvas/notebook fields.',
    inputSchema: {
      type: 'object',
      properties: {
        markdown: { type: 'string', description: 'Raw Markdown + LaTeX (+ optional ```calc, ```sliders, ```canvas blocks)' },
        content: { type: 'string', description: 'Alias for markdown' },
        title: { type: 'string', description: 'Optional; auto-inferred from first # Heading' },
        mode: { type: 'string', enum: ['auto', 'notebook', 'calc', 'canvas', 'studio'], default: 'auto' },
        autoStudio: { type: 'boolean', description: 'Hoist ```calc / ```sliders / ```canvas into a 3-mode Studio room' },
        lang: { type: 'string', enum: ['zh', 'en'] },
        calc: { type: 'object', description: 'Optional { expressions, cells, sliders, angleMode }' },
        canvas: { type: 'object', description: 'Optional { nodes, edges, elements, layout }' },
        sliders: { type: 'object' },
        accessMode: { type: 'string', enum: ['edit', 'view', 'invite_only'] },
        inviteCode: { type: 'string', description: 'Optional MaStudio Collab Code (XXXX-XXXX)' },
        dryRun: { type: 'boolean' },
        includePreview: { type: 'boolean', description: 'Include full previewPayload on dryRun' }
      }
    }
  },
  {
    name: 'mastudio_append',
    description: 'One-call append to an existing MaStudio room (accepts roomId or full ?room= URL). Automatically fetches current version on conflict.',
    inputSchema: {
      type: 'object',
      required: ['roomId'],
      properties: {
        roomId: { type: 'string', description: 'Room ID or full MaStudio URL' },
        code: { type: 'string', description: 'Optional invite code for invite_only rooms' },
        markdown: { type: 'string', description: 'Markdown to append to notebook' },
        cells: { type: 'array', description: 'Cells/expressions to append to calc' },
        expressions: { type: 'array', description: 'Alias for cells' },
        nodes: { type: 'array', description: 'Canvas nodes to add' },
        edges: { type: 'array', description: 'Canvas edges to add' },
        elements: { type: 'array', description: 'Raw canvas elements to append' },
        layout: { type: 'string', enum: ['flow-lr', 'flow-tb', 'grid'] }
      }
    }
  },
  {
    name: 'mastudio_get_guide',
    description: 'Return MaStudio API v1.1 schema and quick usage guide.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'mastudio_create_notebook',
    description: 'Create a MaStudio Notebook room from Markdown + LaTeX or structured blocks.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Optional; auto-inferred from # Heading' },
        markdown: { type: 'string' },
        blocks: { type: 'array', items: { type: 'object' } },
        columns: { type: 'number', enum: [1, 2] },
        lang: { type: 'string', enum: ['zh', 'en'] },
        accessMode: { type: 'string', enum: ['edit', 'view', 'invite_only'] },
        inviteCode: { type: 'string' },
        dryRun: { type: 'boolean' }
      }
    }
  },
  {
    name: 'mastudio_create_calc',
    description: 'Create a MaStudio Calc workbench room.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        cells: { type: 'array' },
        expressions: { type: 'array', items: { type: 'string' } },
        sliders: { type: 'object' },
        angleMode: { type: 'string', enum: ['rad', 'deg'] },
        accessMode: { type: 'string', enum: ['edit', 'view', 'invite_only'] },
        inviteCode: { type: 'string' },
        dryRun: { type: 'boolean' }
      }
    }
  },
  {
    name: 'mastudio_create_canvas',
    description: 'Create a MaStudio Canvas/Sketchpad diagram room (do not force theme/bgPattern unless explicitly requested).',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        theme: { type: 'string', enum: ['auto', 'paper', 'blueprint', 'chalkboard', 'minimal'] },
        bgPattern: { type: 'string', enum: ['dot', 'grid', 'ruled', 'blank'] },
        layout: { type: 'string', enum: ['flow-lr', 'flow-tb', 'grid'] },
        nodes: { type: 'array', items: { type: 'object', properties: { id: { type: 'string' }, kind: { type: 'string', enum: ['rect', 'ellipse', 'diamond', 'sticky', 'text', 'calc', 'table'] }, text: { type: 'string' }, expr: { type: 'string' }, headers: { type: 'array' }, rows: { type: 'array' } } } },
        edges: { type: 'array', items: { type: 'object' } },
        elements: { type: 'array', items: { type: 'object' } },
        accessMode: { type: 'string', enum: ['edit', 'view', 'invite_only'] },
        inviteCode: { type: 'string' },
        dryRun: { type: 'boolean' }
      }
    }
  },
  {
    name: 'mastudio_create_studio',
    description: 'Create a unified 3-mode MaStudio Studio room (Notebook + Calc + Canvas). Supports Markdown autoStudio shorthand!',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        markdown: { type: 'string', description: 'Optional raw Markdown with ```calc / ```sliders / ```canvas blocks' },
        autoStudio: { type: 'boolean' },
        activeMode: { type: 'string', enum: ['calc', 'notebook', 'canvas'] },
        notebook: { type: 'object' },
        calc: { type: 'object' },
        canvas: { type: 'object' },
        lang: { type: 'string', enum: ['zh', 'en'] },
        accessMode: { type: 'string', enum: ['edit', 'view', 'invite_only'] },
        inviteCode: { type: 'string' },
        dryRun: { type: 'boolean' }
      }
    }
  },
  {
    name: 'mastudio_read_doc',
    description: 'Read a MaStudio room by ID or full URL and return semantic content + version.',
    inputSchema: {
      type: 'object',
      required: ['roomId'],
      properties: {
        roomId: { type: 'string', description: 'Room ID or full MaStudio URL' },
        code: { type: 'string' }
      }
    }
  },
  {
    name: 'mastudio_patch_doc',
    description: 'Incrementally patch a MaStudio room by ID or URL.',
    inputSchema: {
      type: 'object',
      required: ['roomId'],
      properties: {
        roomId: { type: 'string' },
        baseVersion: { type: 'number' },
        code: { type: 'string' },
        title: { type: 'string' },
        activeMode: { type: 'string', enum: ['calc', 'notebook', 'canvas'] },
        operations: { type: 'array', items: { type: 'object' } },
        markdown: { type: 'string' },
        appendMarkdown: { type: 'string' },
        blocks: { type: 'array' },
        appendBlocks: { type: 'array' },
        cells: { type: 'array' },
        expressions: { type: 'array' },
        appendCells: { type: 'array' },
        sliders: { type: 'object' },
        angleMode: { type: 'string', enum: ['rad', 'deg'] },
        nodes: { type: 'array' },
        edges: { type: 'array' },
        layout: { type: 'string', enum: ['flow-lr', 'flow-tb', 'grid'] },
        elements: { type: 'array' },
        appendElements: { type: 'array' },
        notebook: { type: 'object' },
        calc: { type: 'object' },
        canvas: { type: 'object' }
      }
    }
  }
];
