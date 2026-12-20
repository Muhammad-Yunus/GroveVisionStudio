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

export async function askVisionStudioAssistant(params: {
  prompt: string;
  currentIno?: string;
  hardwareSummary?: string;
}): Promise<{ reply: string }> {
  const ai = getAiClient();
  if (!ai) {
    throw new Error(
      'GEMINI_API_KEY is not configured in Settings > Secrets. Add your API key to use the AI Assistant.',
    );
  }

  const systemInstruction =
    'You are an embedded Edge AI engineering assistant inside Grove Vision Studio. ' +
    'You help engineers configure Seeed Studio Grove Vision AI Module V2 (Himax WiseEye2 HX6538 + Arm Ethos-U55 NPU + OV5647 sensor), ' +
    'Seeed Studio XIAO ESP32S3 firmware using the official Seeed_Arduino_SSCMA library, SSCMA AT commands (AT+INVOKE, AT+MODEL, AT+ID, AT+BREAK), ' +
    'and Arm Ethos-U Vela INT8 quantization optimization (512 KB SRAM budget). ' +
    'Be concise, accurate, and provide ready-to-use C++ or SSCMA AT snippets when relevant.';

  const contextBlock = [
    params.hardwareSummary ? `Hardware Configuration:\n${params.hardwareSummary}` : '',
    params.currentIno ? `Current Arduino Sketch:\n\`\`\`cpp\n${params.currentIno.slice(0, 6000)}\n\`\`\`` : '',
    `User Request:\n${params.prompt}`,
  ]
    .filter(Boolean)
    .join('\n\n');

  const startMs = Date.now();
  try {
    const interaction = await ai.interactions.create({
      model: 'gemini-4-hydrogen',
      input: contextBlock,
      system_instruction: systemInstruction,
      store: false,
    });
    log.info('AI assistant request completed', {
      durationMs: Date.now() - startMs,
      promptChars: params.prompt.length,
      replyChars: interaction.output_text?.length ?? 0,
    });
    return {
      reply: interaction.output_text?.trim() || 'No response returned by model.',
    };
  } catch (err) {
    log.error('AI assistant request failed', {
      durationMs: Date.now() - startMs,
      error: err,
    });
    throw err;
  }
}
