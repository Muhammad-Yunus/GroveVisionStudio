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
      /(const\s+char\*\s+(?:AP_PASS|STA_PASS|WIFI_PASS|AUTH_HEADER|WEBHOOK_AUTH)\s*=\s*")([^"]*)(")/g,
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
