import { AppError } from './decks.js';

const defaultBaseUrl = 'https://api.openai.com/v1';
const loopbackHosts = new Set(['localhost', '127.0.0.1', '[::1]']);
export const defaultOllamaUrl = 'http://127.0.0.1:11434';

export function createJsonAiClient({ provider = 'openai-compatible', key, model, baseUrl, fetcher = fetch } = {}) {
  const llamaCpp = provider === 'llama.cpp';
  const ollama = provider === 'ollama';
  const cloud = provider === 'ollama-cloud';
  const nativeOllama = ollama || cloud;
  const supported = nativeOllama || llamaCpp || provider === 'openai-compatible';
  let endpoint;
  let local = false;
  try {
    const base = new URL(baseUrl || (ollama ? defaultOllamaUrl : cloud ? 'https://ollama.com' : llamaCpp ? '' : defaultBaseUrl));
    if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
      throw new Error('Invalid AI base URL');
    }
    local = loopbackHosts.has(base.hostname);
    if (cloud && base.origin !== 'https://ollama.com') throw new Error('Invalid Ollama Cloud origin');
    base.pathname = base.pathname.replace(/\/+$/, '') + (nativeOllama ? '/api/chat' : '/chat/completions');
    endpoint = base.href;
  } catch {
    // Keep manual authoring available until the operator fixes the AI settings.
  }
  const configured = Boolean(supported && endpoint && model && (ollama ? local : key || (llamaCpp && local)));

  async function complete(system, input, schema) {
    if (!configured) {
      throw new AppError(503, 'Kiểm tra AI_PROVIDER, AI_BASE_URL, AI_MODEL và API key (nếu nhà cung cấp yêu cầu).');
    }
    const headers = { Accept: 'application/json', 'Content-Type': 'application/json' };
    if (key && !ollama) headers.Authorization = 'Bearer ' + key;
    const content = JSON.stringify(input);
    const request = {
      model,
      stream: false,
      messages: [
        { role: 'system', content: !llamaCpp && schema ? system + '\nJSON schema: ' + JSON.stringify(schema) : system },
        { role: 'user', content }
      ]
    };
    if (ollama) {
      request.format = schema ?? 'json';
      request.think = false;
      request.options = { temperature: 0, num_ctx: content.length > 9000 ? 16384 : 8192 };
    } else if (cloud) {
      request.think = false;
    } else {
      request.response_format = { type: 'json_object' };
    }
    if (llamaCpp) {
      // Adapted from the Math Local Hub AI requests for structured answers.
      request.temperature = 0.1;
      request.chat_template_kwargs = { enable_thinking: false };
      if (schema) request.response_format.schema = schema;
    }
    try {
      const response = await fetcher(endpoint, {
        method: 'POST',
        redirect: 'error',
        headers,
        body: JSON.stringify(request),
        signal: AbortSignal.timeout(ollama || llamaCpp ? 240_000 : 60_000)
      });
      if (!response.ok) {
        if (ollama && response.status === 404) throw new AppError(502, 'Ollama chưa có model đã chọn. Kiểm tra danh sách trong Cài đặt AI.');
        if ([401, 403].includes(response.status)) throw new AppError(502, 'Nhà cung cấp AI từ chối API key hoặc quyền truy cập model.');
        if (response.status === 429) throw new AppError(502, 'Nhà cung cấp AI đang giới hạn yêu cầu. Kiểm tra hạn mức hoặc thử lại.');
        throw new Error('AI HTTP ' + response.status);
      }
      const payload = await response.json();
      const reply = nativeOllama ? payload?.message?.content : payload?.choices?.[0]?.message?.content ?? (llamaCpp ? payload?.content : undefined);
      const text = typeof reply === 'string' ? reply.trim() : '';
      const fenced = text.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
      const result = text ? JSON.parse(fenced?.[1] ?? text) : null;
      if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error('Expected JSON object');
      return result;
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error?.name === 'TimeoutError') throw new AppError(504, 'AI chưa trả lời kịp. Thử lại với nội dung ngắn hơn.');
      if (ollama && error instanceof TypeError) throw new AppError(502, 'Không kết nối được Ollama trên máy chủ. Mở Ollama rồi thử lại.');
      throw new AppError(502, 'Không nhận được bản nháp từ AI. Kiểm tra cấu hình, model và kết nối rồi thử lại.');
    }
  }
  return { configured, complete };
}
