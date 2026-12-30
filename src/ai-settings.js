import { availableParallelism, freemem, totalmem } from 'node:os';
import { createAuthoring } from './authoring.js';
import { createJsonAiClient, defaultOllamaUrl } from './ai-client.js';
import { AppError, fields } from './decks.js';

const paidProviders = {
  'ollama-cloud': 'https://ollama.com',
  openai: 'https://api.openai.com/v1',
  openrouter: 'https://openrouter.ai/api/v1'
};
const recommendations = [
  { model: 'qwen2.5:1.5b-instruct', size: '1 GB', availableRam: 3 },
  { model: 'qwen2.5:3b-instruct', size: '1,9 GB', availableRam: 5 },
  { model: 'qwen2.5:7b-instruct', size: '4,7 GB', availableRam: 10 }
];
const gib = 1024 ** 3;

export function createAiSettings({ initial = {}, ollamaBaseUrl = defaultOllamaUrl, previous, save, portable }) {
  const url = new URL(ollamaBaseUrl);
  if (!['http:', 'https:'].includes(url.protocol) || !['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) ||
      url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new Error('OLLAMA_BASE_URL must be the origin of an Ollama server on localhost.');
  }
  const fetcher = initial.fetcher ?? fetch;
  const preset = initial.provider === 'ollama' ? { ...initial, baseUrl: url.origin } : initial;
  const cached = portable?.list().installed.at(-1)?.name;
  const defaultChoice = cached && portable.isConfigured(cached) && !createJsonAiClient(preset).configured
    ? { provider: 'portable', model: cached } : { provider: 'server', model: '' };
  let choice = previous ?? defaultChoice;
  let sessionKey = '';
  let downloading = false;

  function activeOptions() {
    const { provider, model } = choice;
    if (provider === 'ollama') return { provider, model, baseUrl: url.origin, fetcher };
    if (Object.hasOwn(paidProviders, provider)) {
      return { provider: provider === 'ollama-cloud' ? provider : 'openai-compatible', model,
        key: sessionKey, baseUrl: paidProviders[provider], fetcher };
    }
    return preset;
  }

  function view() {
    const options = activeOptions();
    const local = choice.provider === 'portable';
    return {
      provider: choice.provider,
      model: local ? choice.model : options.model ?? '',
      keySet: !local && Boolean(options.key),
      configured: local ? Boolean(portable?.isConfigured(choice.model)) : createJsonAiClient(options).configured
    };
  }

  function isLocal() {
    if (choice.provider === 'portable' || choice.provider === 'ollama') return true;
    if (choice.provider !== 'server') return false;
    if (['ollama', 'llama.cpp'].includes(preset.provider)) return true;
    try {
      return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(preset.baseUrl).hostname);
    } catch {
      return false;
    }
  }

  async function withConnection(use) {
    if (choice.provider === 'portable') {
      if (!portable) throw new AppError(503, 'Chưa có llama.cpp portable.');
      return portable.withModel(choice.model, use);
    }
    return use(activeOptions());
  }

  async function ollama(path, options = {}) {
    try {
      const response = await fetcher(url.origin + '/api/' + path, { redirect: 'error', ...options });
      if (!response.ok) throw new AppError(502, 'Ollama từ chối yêu cầu. Kiểm tra model và dung lượng trống trên máy chủ.');
      return await response.json();
    } catch (error) {
      if (error instanceof AppError) throw error;
      if (error?.name === 'TimeoutError') throw new AppError(504, 'Ollama chưa phản hồi kịp. Hãy thử lại.');
      throw new AppError(503, 'Chưa kết nối được Ollama. Mở Ollama trên máy đang chạy NMPM rồi tải lại danh sách.');
    }
  }

  async function models() {
    const freeRam = freemem() / gib;
    // Conservative CPU-side estimates. Available VRAM varies with other applications.
    const suggested = freeRam >= recommendations[1].availableRam ? recommendations[1] : recommendations[0];
    const hardware = { ram: Math.round(totalmem() / gib), freeRam: Math.floor(freeRam), threads: availableParallelism() };
    const advised = recommendations.map(({ model, size }) => ({ model, size, preferred: model === suggested.model }));
    try {
      const result = await ollama('tags', { signal: AbortSignal.timeout(2500) });
      if (!Array.isArray(result?.models)) throw new AppError(502, 'Dịch vụ localhost không trả về danh sách model Ollama.');
      const installed = result.models
        .filter((entry) => typeof entry?.name === 'string' && entry.size > 0 && !entry.remote_host && !entry.remote_model &&
          !/(?:^|[/:_-])cloud(?:$|[/:_-])/i.test(entry.name))
        .map(({ name, size }) => ({ name, size }));
      return { connected: true, installed, hardware, recommended: advised };
    } catch (error) {
      return { connected: false, installed: [], hardware, recommended: advised, message: error.message };
    }
  }

  async function select(data) {
    const provider = data.provider;
    if (!['server', 'portable', 'ollama', ...Object.keys(paidProviders)].includes(provider)) throw new AppError(400, 'Chọn nguồn AI hợp lệ.');
    const model = provider === 'server' ? '' : fields(data.model, 160, 'tên model');
    let key = '';
    if (provider === 'portable') {
      if (!portable?.isConfigured(model)) throw new AppError(400, 'Tải một model GGUF trước khi chọn.');
    } else if (provider === 'ollama') {
      const state = await models();
      if (!state.connected) throw new AppError(503, state.message);
      if (!state.installed.some(({ name }) => name === model)) throw new AppError(400, 'Chọn một model local đã cài trong Ollama.');
    } else if (Object.hasOwn(paidProviders, provider)) {
      if (data.key !== undefined && typeof data.key !== 'string') throw new AppError(400, 'API key không hợp lệ.');
      key = data.key?.trim() || (choice.provider === provider ? sessionKey : '');
      if (!key || key.length > 512 || !/^[\x21-\x7e]+$/.test(key)) throw new AppError(400, 'Nhập API key hợp lệ cho nhà cung cấp đã chọn.');
    }
    const next = { provider, model };
    const wasPortable = choice.provider === 'portable' && (provider !== 'portable' || model !== choice.model);
    save(next);
    choice = next;
    sessionKey = key;
    if (wasPortable) portable?.stop();
    return view();
  }

  async function pull(data) {
    if (!recommendations.some(({ model }) => model === data.model)) throw new AppError(400, 'Chọn một model trong danh sách gợi ý.');
    if (downloading) throw new AppError(409, 'Ollama đang tải một model cho NMPM.');
    downloading = true;
    try {
      const result = await ollama('pull', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: data.model, stream: false }),
        signal: AbortSignal.timeout(30 * 60_000)
      });
      if (result?.status !== 'success') throw new AppError(502, 'Ollama chưa xác nhận đã tải xong model.');
      return { model: data.model };
    } finally {
      downloading = false;
    }
  }

  async function test() {
    const result = await withConnection((options) => createJsonAiClient(options).complete('Trả về đúng JSON {"ok":true}.', { check: true },
      { type: 'object', required: ['ok'], properties: { ok: { type: 'boolean', enum: [true] } }, additionalProperties: false }));
    if (result.ok !== true) throw new AppError(502, 'Model có trả lời nhưng không đạt kiểm tra định dạng JSON.');
    return view();
  }

  function authoring(use) {
    return withConnection((options) => use(createAuthoring(options)));
  }

  return { view, isLocal, select, models, pull, test, authoring, withOptions: withConnection };
}
