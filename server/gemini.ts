import { GoogleGenAI } from '@google/genai';
import { createLogger } from './logger.ts';

const log = createLogger('gemini');
let client: GoogleGenAI | null = null;

function getAiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  if (!client) {
    client = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return client;
}

export function isGeminiConfigured(): boolean {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
}

function redactInoSecrets(code: string): string {
  return code
    .replace(
      /(#define\s+(?:WIFI_AP_PASSWORD|WIFI_STA_PASSWORD|WIFI_PASSWORD|WEBHOOK_AUTH_HEADER)\s+")([^"]*)(")/g,
      (_m, p1, val, p3) => (val ? `${p1}***redacted***${p3}` : `${p1}${p3}`),
    )
    .replace(
      /(const\s+char\*\s+(?:AP_PASS|STA_PASS|WIFI_PASS|AUTH_HEADER|WEBHOOK_AUTH|WEBHOOK_AUTH_HEADER)\s*=\s*")([^"]*)(")/g,
      (_m, p1, val, p3) => (val ? `${p1}***redacted***${p3}` : `${p1}${p3}`),
    )
    .replace(
      /(WiFi\.(?:softAP|begin)\(\s*"[^"]*"\s*,\s*")((?:\\.|[^"\\])*)(")/g,
      (_m, p1, val, p3) => (val ? `${p1}***redacted***${p3}` : `${p1}${p3}`),
    )
    .replace(/(Authorization["']?\s*,\s*["'])([^"']+)(["'])/gi, '$1***redacted***$3')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1***redacted***');
}

function serializeKnowledgeGraphSafe(kg?: Record<string, unknown>): string {
  if (!kg) return '';
  const BUDGET = 32000;
  try {
    const full = JSON.stringify(kg);
    if (full.length <= BUDGET) return full;

    // Progressively trim non-critical sections so JSON stays structurally intact
    const trimmed: Record<string, unknown> = { ...kg };
    if (Array.isArray(trimmed.trainedModels)) {
      trimmed.trainedModels = trimmed.trainedModels.slice(0, 5);
    }
    const pass1 = JSON.stringify(trimmed);
    if (pass1.length <= BUDGET) return pass1;

    if (Array.isArray(trimmed.availableCatalogKinds)) {
      trimmed.availableCatalogKinds = trimmed.availableCatalogKinds.map((item) => {
        if (!item || typeof item !== 'object') return item;
        const rec = item as Record<string, unknown>;
        return {
          kind: rec.kind,
          category: rec.category,
          title: rec.title,
          rule: rec.rule,
          paramKeys:
            rec.defaultParams && typeof rec.defaultParams === 'object'
              ? Object.keys(rec.defaultParams as Record<string, unknown>)
              : undefined,
        };
      });
    }
    const pass2 = JSON.stringify(trimmed);
    if (pass2.length <= BUDGET) return pass2;

    // Final safe fallback: drop catalog metadata rather than emit truncated invalid JSON
    delete trimmed.availableCatalogKinds;
    delete trimmed.trainedModels;
    const pass3 = JSON.stringify(trimmed);
    if (pass3.length <= BUDGET) return pass3;
    log.warn('Knowledge graph exceeded budget even after trimming', { rawChars: pass3.length });
    return JSON.stringify({
      warning: 'knowledge_graph_trimmed_due_to_size',
      validation: trimmed.validation ?? null,
      nodesCount: Array.isArray(trimmed.nodes) ? trimmed.nodes.length : 0,
      edgesCount: Array.isArray(trimmed.edges) ? trimmed.edges.length : 0,
    });
  } catch (err) {
    log.warn('Failed to serialize knowledge graph for AI assistant', { error: err });
    return '';
  }
}

export async function askVisionStudioAssistant(params: {
  prompt: string;
  currentIno?: string;
  hardwareSummary?: string;
  knowledgeGraph?: Record<string, unknown>;
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  requestId?: string;
}): Promise<{ reply: string }> {
  const ai = getAiClient();
  if (!ai) {
    log.warn('AI assistant requested without GEMINI_API_KEY', { requestId: params.requestId });
    throw new Error(
      'GEMINI_API_KEY is not configured in Settings > Secrets. Add your API key to use the AI Assistant.',
    );
  }

  const systemInstruction = [
    'You are an embedded Edge AI engineering assistant inside Grove Vision Studio.',
    'You help engineers configure Seeed Studio Grove Vision AI Module V2 (Himax WiseEye2 HX6538 + Arm Ethos-U55 NPU + OV5647 sensor), Seeed Studio XIAO ESP32S3 firmware using the official Seeed_Arduino_SSCMA library, SSCMA AT commands (AT+INVOKE, AT+MODEL, AT+ID, AT+INFO, AT+BREAK), and Arm Ethos-U Vela INT8 quantization optimization (512 KB SRAM budget).',
    'Always reason directly from the provided Knowledge Graph JSON (nodes, edges, enabled state, signal types, runtime scopes, validation issues, live AT+INFO model, class labels, trained models, and availableCatalogKinds).',
    'When explaining or debugging, reference exact node IDs, edge IDs, and runtime targets (Grove V2 · Ref vs ESP32 ↔ Grove vs XIAO ESP32S3).',
    '',
    'STRICT GRAPH INTERCONNECTION GUARDRAILS (NEVER VIOLATE):',
    '1. Valid pipeline DAG order (no cycles, no backwards wires): camera_ov5647 -> [ai-ml] -> [sscma_uart_client OR sscma_i2c_client] -> [vision-logic]* -> [outputs].',
    '2. Pure sources (NO incoming wires allowed): camera_ov5647, wifi_ap_station.',
    '3. Terminal sinks (NO outgoing wires allowed): serial_telemetry_bridge, sd_card_logger, http_webhook_post, buzzer_led_alert, gpio_trigger, pwm_servo_tracker, web_canvas_drawer, mdns_responder.',
    '4. Special network/UI wiring: wifi_ap_station may ONLY wire to async_webserver, http_webhook_post, or mdns_responder. async_webserver may ONLY wire out to web_canvas_drawer or mdns_responder. Never wire camera_ov5647 directly to transport/outputs, and never wire ai-ml directly to logic/outputs.',
    '5. Keep only ONE camera_ov5647 and ONE transport node (either sscma_uart_client OR sscma_i2c_client).',
    '6. AI output compatibility: image_classification outputs AI.classes() (scores only) and MUST NOT be paired with object_tracker_sort, object_counter_line, roi_zone_filter, or pwm_servo_tracker (those require AI.boxes()).',
    '7. Hardware GPIO safety (ESP32-S3 GPIO 0..48): avoid pin conflicts across UART (43 TX, 44 RX), I2C (5 SDA, 6 SCL), microSD SPI (7 SCK, 8 MISO, 9 MOSI, 21 CS), Servo (default 2), Relay (default 3), Buzzer/LED (default 4).',
    '8. Parameters: ONLY use keys defined in availableCatalogKinds[].defaultParams with matching types. NEVER emit "***redacted***" or overwrite password/authHeader secret values. AP password must be >= 8 chars (or empty); STA mode requires staSsid; ROI xPct+wPct<=100 & yPct+hPct<=100; Servo minAngle<maxAngle.',
    '',
    'GRAPH ACTION FORMAT:',
    'If the user asks to add, remove, connect, disable, or reconfigure blocks/wires on the canvas (or to fix validation issues), include ONE fenced JSON block labeled ```grove_graph_actions containing a JSON array of actions:',
    '- {"type":"add_node","id":"node_<unique>","kind":"<catalog_kind>","title":"optional","params":{}}  (ALWAYS set an explicit unique "id" if referenced by an add_edge in the same batch)',
    '- {"type":"update_node_params","nodeId":"<existing_id>","params":{}}',
    '- {"type":"remove_node","nodeId":"<existing_id>"}',
    '- {"type":"add_edge","source":"<id>","target":"<id>","label":"optional","signalType":"csi_frame|sscma_stream|detections|tracks|trigger|network|data"}',
    '- {"type":"remove_edge","edgeId":"<existing_id>"}  (or {"type":"remove_edge","source":"<id>","target":"<id>"})',
    '- {"type":"set_edge_enabled","edgeId":"<existing_id>","enabled":true|false}',
    'Only emit a grove_graph_actions block when concrete graph changes are requested or clearly fix validation problems. Be concise, accurate, and provide ready-to-use C++ or SSCMA AT snippets when relevant.',
  ].join('\n');

  const knowledgeGraphText = serializeKnowledgeGraphSafe(params.knowledgeGraph);
  const safeIno = params.currentIno ? redactInoSecrets(params.currentIno).slice(0, 6000) : '';
  const historyBlock =
    params.history && params.history.length > 0
      ? `Recent Conversation History:\n${params.history
          .slice(-8)
          .map((t) => `${t.role === 'user' ? 'User' : 'Assistant'}: ${t.text.slice(0, 600)}`)
          .join('\n')}`
      : '';

  const contextBlock = [
    params.hardwareSummary ? `Hardware Configuration:\n${params.hardwareSummary}` : '',
    knowledgeGraphText ? `Current Project Knowledge Graph (compact JSON):\n\`\`\`json\n${knowledgeGraphText}\n\`\`\`` : '',
    safeIno ? `Current Arduino Sketch (secrets redacted):\n\`\`\`cpp\n${safeIno}\n\`\`\`` : '',
    historyBlock,
    `User Request:\n${params.prompt}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const startMs = Date.now();
  const TIMEOUT_MS = 40000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const interactionPromise = ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: contextBlock,
      system_instruction: systemInstruction,
      store: false,
    });
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('AI Assistant request timed out after 40s. Please retry.'));
      }, TIMEOUT_MS);
    });
    const interaction = await Promise.race([interactionPromise, timeoutPromise]);
    log.info('AI assistant request completed', {
      requestId: params.requestId,
      durationMs: Date.now() - startMs,
      promptChars: params.prompt.length,
      kgChars: knowledgeGraphText.length,
      historyTurns: params.history?.length ?? 0,
      replyChars: interaction.output_text?.length ?? 0,
    });
    return {
      reply: interaction.output_text?.trim() || 'No response returned by model.',
    };
  } catch (err) {
    log.error('AI assistant request failed', {
      requestId: params.requestId,
      durationMs: Date.now() - startMs,
      promptChars: params.prompt.length,
      kgChars: knowledgeGraphText.length,
      error: err,
    });
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export interface AgentToolCallOutput {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
}

export interface AgentToolResultInput {
  call_id: string;
  name: string;
  result: string;
  is_error?: boolean;
}

const AGENT_MODEL = 'gemini-4-hydrogen';

const GRAPH_ACTION_SCHEMA = {
  type: 'array',
  description:
    'Ordered list of graph mutations to apply to the visual canvas. Use explicit unique "id" on add_node when wiring it in the same batch.',
  items: {
    type: 'object',
    properties: {
      type: {
        type: 'string',
        enum: [
          'add_node',
          'update_node_params',
          'remove_node',
          'add_edge',
          'remove_edge',
          'set_edge_enabled',
        ],
      },
      id: { type: 'string', description: 'Optional explicit unique node ID for add_node.' },
      kind: { type: 'string', description: 'Catalog node kind for add_node.' },
      title: { type: 'string', description: 'Optional display title for add_node.' },
      nodeId: { type: 'string', description: 'Existing node ID for update_node_params/remove_node.' },
      source: { type: 'string', description: 'Source node ID for add_edge/remove_edge.' },
      target: { type: 'string', description: 'Target node ID for add_edge/remove_edge.' },
      edgeId: { type: 'string', description: 'Edge ID for remove_edge/set_edge_enabled.' },
      label: { type: 'string', description: 'Optional edge label for add_edge.' },
      signalType: {
        type: 'string',
        enum: ['csi_frame', 'sscma_stream', 'detections', 'tracks', 'trigger', 'network', 'data'],
      },
      enabled: { type: 'boolean', description: 'Enabled state for set_edge_enabled.' },
      params: {
        type: 'object',
        description: 'Key/value parameter overrides matching catalog defaultParams types. Never emit "***redacted***".',
      },
    },
    required: ['type'],
  },
};

const AGENT_TOOLS = [
  {
    type: 'function' as const,
    name: 'inspect_workspace',
    description:
      'Read live Grove Vision Studio state: node graph, validation problems, recent build/serial/system logs, hardware USB connection status, active Grove V2 AT+INFO model, latest build status, Undo/Redo stack, and redacted Arduino sketch.',
    parameters: {
      type: 'object',
      properties: {
        sections: {
          type: 'array',
          description:
            'Sections to inspect. Omit for a complete summary. Valid: graph, validation, console_build, console_serial, console_system, hardware, ino, catalog, models, history.',
          items: { type: 'string' },
        },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'get_next_block_suggestions',
    description:
      'Get logically compatible, data-type-aware next blocks that can be wired from a source node output handle.',
    parameters: {
      type: 'object',
      properties: {
        nodeId: { type: 'string', description: 'Existing source node ID on the canvas.' },
      },
      required: ['nodeId'],
    },
  },
  {
    type: 'function' as const,
    name: 'dry_run_graph_actions',
    description:
      'Simulate proposed canvas graph edits without modifying the project. Always call this before apply_graph_actions to check compatibility, parameter bounds, and resulting DAG validation.',
    parameters: {
      type: 'object',
      properties: {
        actions: GRAPH_ACTION_SCHEMA,
      },
      required: ['actions'],
    },
  },
  {
    type: 'function' as const,
    name: 'apply_graph_actions',
    description:
      'Apply validated graph edits to the live visual canvas and automatically regenerate the Arduino .ino sketch (recorded in Undo/Redo history). Fails honestly if read-only preset mode is active.',
    parameters: {
      type: 'object',
      properties: {
        actions: GRAPH_ACTION_SCHEMA,
        summary: { type: 'string', description: 'Short label shown in Undo/Redo history.' },
      },
      required: ['actions'],
    },
  },
  {
    type: 'function' as const,
    name: 'compile_firmware',
    description:
      'Trigger a real arduino-cli build of the current sketch and wait for completion. Returns succeeded/failed status plus exact compiler error lines and log tail so you can debug and iterate.',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Why this build is being run.' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'request_flash_xiao',
    description:
      'Request explicit user confirmation to flash the latest compiled firmware .bin to the connected XIAO ESP32S3 via WebSerial esptool-js. Never claims success unless the user confirms and flashing completes.',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Short explanation of what will be flashed.' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'patch_ino_code',
    description:
      'Directly update a section of the Arduino .ino code when a compile error or custom C++ fix cannot be expressed via node graph parameters alone. Note: future graph edits will regenerate the sketch from nodes.',
    parameters: {
      type: 'object',
      properties: {
        search: { type: 'string', description: 'Exact existing substring to replace in the current .ino sketch.' },
        replace: { type: 'string', description: 'Replacement C++ code.' },
        reason: { type: 'string', description: 'Why this direct C++ patch is needed.' },
      },
      required: ['search', 'replace'],
    },
  },
  {
    type: 'function' as const,
    name: 'undo_last_change',
    description: 'Undo the most recent canvas/graph change using the project Undo stack.',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Optional reason for undoing.' },
      },
    },
  },
  {
    type: 'function' as const,
    name: 'redo_last_change',
    description: 'Redo the most recently undone canvas/graph change using the project Redo stack.',
    parameters: {
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Optional reason for redoing.' },
      },
    },
  },
];

export const AGENT_TOOL_NAMES = new Set<string>(AGENT_TOOLS.map((t) => t.name));

const AGENT_SYSTEM_INSTRUCTION = [
  'You are an autonomous embedded Edge AI engineering agent inside Grove Vision Studio.',
  'Target hardware: Seeed Studio Grove Vision AI Module V2 (Himax WiseEye2 HX6538 + Arm Ethos-U55 NPU + OV5647) paired with Seeed Studio XIAO ESP32S3 (Seeed_Arduino_SSCMA library, default UART TX=43 RX=44 @ 921600 bps).',
  '',
  'AGENT LOOP WORKFLOW (DO NOT ONE-SHOT BLINDLY):',
  '1. When inspecting, designing, or debugging, ALWAYS call inspect_workspace first to read live nodes, edges, validation errors, console_build/console_serial logs, hardware status, and the real .ino sketch.',
  '2. Prefer modifying the visual node graph (which deterministically regenerates clean Arduino C++). Before calling apply_graph_actions, ALWAYS call dry_run_graph_actions to verify compatibility and DAG validity.',
  '3. If the user asks what block should follow another block, call get_next_block_suggestions so suggestions match the exact signal/data contract (e.g., AI.boxes() vs AI.classes()).',
  '4. When the user asks to verify/debug/build firmware, call compile_firmware and read the REAL compiler output. If compilation fails, analyze the exact errors, fix the graph (or use patch_ino_code if a C++ fix cannot be done via graph params), and call compile_firmware again to confirm.',
  '5. Only call request_flash_xiao when explicitly requested (or after a successful build when deploying). Never pretend hardware is connected or flashed — report the exact tool output honestly.',
  '6. You can call undo_last_change or redo_last_change when asked to roll back/re-apply changes or when an edit introduces unexpected regressions.',
  '7. If inspect_workspace reports isPresetMode=true (Read-Only Preset), DO NOT attempt mutating/compile/flash tools expecting them to succeed — explain clearly that the user must click "Save As Project" first.',
  '',
  'STRICT GRAPH & HARDWARE GUARDRAILS:',
  '- Pipeline DAG order (no cycles, no backwards wires): camera_ov5647 -> [ai-ml] -> [sscma_uart_client OR sscma_i2c_client] -> [vision-logic]* -> [outputs].',
  '- Pure sources (no incoming): camera_ov5647, wifi_ap_station.',
  '- Terminal sinks (no outgoing): serial_telemetry_bridge, sd_card_logger, http_webhook_post, buzzer_led_alert, gpio_trigger, pwm_servo_tracker, web_canvas_drawer, mdns_responder.',
  '- Network wiring: wifi_ap_station -> async_webserver | http_webhook_post | mdns_responder. async_webserver -> web_canvas_drawer | mdns_responder.',
  '- Keep only ONE camera_ov5647 and ONE transport node.',
  '- image_classification emits AI.classes() only — NEVER pair with object_tracker_sort, object_counter_line, roi_zone_filter, or pwm_servo_tracker.',
  '- Avoid GPIO conflicts: UART (43 TX, 44 RX), I2C (5 SDA, 6 SCL), microSD SPI (7 SCK, 8 MISO, 9 MOSI, 21 CS), GPIO 4 (D3 / WE2 reset pin — avoid for alerts!). Default buzzer/LED alert pin is GPIO 1 (D0).',
  '- Never emit "***redacted***" or overwrite password/authHeader secrets.',
  '',
  'Reply concisely in the same language the user writes (Indonesian if user writes Indonesian, English if English). Never fabricate logs, tool results, or build/flash outcomes.',
].join('\n');

export async function runVisionAgentStep(params: {
  prompt?: string;
  previousInteractionId?: string;
  toolResults?: AgentToolResultInput[];
  initialContext?: {
    hardwareSummary?: string;
    isPresetMode?: boolean;
    xiaoConnected?: boolean;
    groveConnected?: boolean;
    latestBuildStatus?: string | null;
    graphStats?: { nodes: number; activeEdges: number; problems: number };
    history?: Array<{ role: 'user' | 'assistant'; text: string }>;
  };
  requestId?: string;
}): Promise<{
  interactionId: string | null;
  assistantText: string;
  toolCalls: AgentToolCallOutput[];
  done: boolean;
  model: string;
}> {
  const ai = getAiClient();
  if (!ai) {
    log.warn('AI agent requested without GEMINI_API_KEY', { requestId: params.requestId });
    throw new Error(
      'GEMINI_API_KEY is not configured in Settings > Secrets. Add your API key to use the AI Agent.',
    );
  }

  const startMs = Date.now();
  const TIMEOUT_MS = 45000;
  let timer: ReturnType<typeof setTimeout> | undefined;

  try {
    let requestBody: Parameters<typeof ai.interactions.create>[0];

    if (params.previousInteractionId && params.toolResults && params.toolResults.length > 0) {
      requestBody = {
        model: AGENT_MODEL,
        previous_interaction_id: params.previousInteractionId,
        system_instruction: AGENT_SYSTEM_INSTRUCTION,
        input: params.toolResults.map((tr) => ({
          type: 'function_result' as const,
          call_id: tr.call_id,
          name: tr.name,
          result: tr.result.slice(0, 24000),
          ...(tr.is_error ? { is_error: true } : {}),
        })),
        tools: AGENT_TOOLS,
      };
    } else {
      const ctx = params.initialContext;
      const historyBlock =
        ctx?.history && ctx.history.length > 0
          ? `Recent Conversation History:\n${ctx.history
              .slice(-6)
              .map((t) => `${t.role === 'user' ? 'User' : 'Assistant'}: ${t.text.slice(0, 500)}`)
              .join('\n')}`
          : '';
      const quickStatus = ctx
        ? [
            ctx.hardwareSummary ? `Hardware: ${ctx.hardwareSummary}` : '',
            `Mode: ${ctx.isPresetMode ? 'READ-ONLY PRESET (edits/compile/flash blocked until Save As Project)' : 'Editable Saved Project'}`,
            `USB Connections: Grove V2=${ctx.groveConnected ? 'connected' : 'disconnected'}, XIAO ESP32S3=${ctx.xiaoConnected ? 'connected' : 'disconnected'}`,
            ctx.graphStats
              ? `Canvas Summary: ${ctx.graphStats.nodes} blocks, ${ctx.graphStats.activeEdges} active wires, ${ctx.graphStats.problems} validation problem(s)`
              : '',
            ctx.latestBuildStatus ? `Latest Build Status: ${ctx.latestBuildStatus}` : 'Latest Build Status: none',
          ]
            .filter(Boolean)
            .join('\n')
        : '';

      const promptText = [quickStatus, historyBlock, `User Request:\n${params.prompt || ''}`]
        .filter(Boolean)
        .join('\n\n');

      requestBody = {
        model: AGENT_MODEL,
        system_instruction: AGENT_SYSTEM_INSTRUCTION,
        input: promptText,
        tools: AGENT_TOOLS,
      };
    }

    const interactionPromise = ai.interactions.create(requestBody);
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('AI Agent step timed out after 45s. Please retry.'));
      }, TIMEOUT_MS);
    });

    const interaction = (await Promise.race([interactionPromise, timeoutPromise])) as {
      id?: string;
      output_text?: string;
      steps?: Array<{
        type?: string;
        id?: string;
        name?: string;
        arguments?: Record<string, unknown>;
      }>;
    };

    const rawSteps = Array.isArray(interaction.steps) ? interaction.steps : [];
    const toolCalls: AgentToolCallOutput[] = rawSteps
      .filter((s) => s && s.type === 'function_call' && typeof s.id === 'string' && typeof s.name === 'string')
      .map((s) => ({
        id: String(s.id),
        name: String(s.name),
        arguments: s.arguments && typeof s.arguments === 'object' ? s.arguments : {},
      }));

    const assistantText = (interaction.output_text || '').trim();
    log.info('AI agent step completed', {
      requestId: params.requestId,
      durationMs: Date.now() - startMs,
      continuation: Boolean(params.previousInteractionId),
      toolCallCount: toolCalls.length,
      tools: toolCalls.map((t) => t.name),
      replyChars: assistantText.length,
    });

    return {
      interactionId: typeof interaction.id === 'string' ? interaction.id : null,
      assistantText,
      toolCalls,
      done: toolCalls.length === 0,
      model: AGENT_MODEL,
    };
  } catch (err) {
    log.error('AI agent step failed', {
      requestId: params.requestId,
      durationMs: Date.now() - startMs,
      continuation: Boolean(params.previousInteractionId),
      error: err,
    });
    throw err;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
