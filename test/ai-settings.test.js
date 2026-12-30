import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { createAiSettings } from '../src/ai-settings.js';
import { createApp } from '../src/server.js';

test('AI Ollama đi qua API NMPM, chỉ cho giảng viên đổi cấu hình và giữ quiz ở trạng thái nháp', async (context) => {
  const model = 'qwen2.5:3b-instruct';
  const cloudModel = 'example:cloud';
  let downloaded;
  const app = await createApp({
    teacherPassword: 'fixture-password',
    ai: { fetcher: async (url, init) => {
      assert.equal(new URL(url).hostname, '127.0.0.1');
      if (url.endsWith('/api/tags')) {
        return Response.json({ models: [
          { name: model, size: 1_900_000_000 }, { name: cloudModel, size: 1024 }
        ] });
      }
      const body = JSON.parse(init.body);
      assert.equal(body.model, model);
      assert.equal(body.stream, false);
      if (url.endsWith('/api/pull')) {
        downloaded = body.model;
        return Response.json({ status: 'success' });
      }
      assert.equal(url, 'http://127.0.0.1:11434/api/chat');
      assert.equal(init.headers.Authorization, undefined);
      assert.equal(body.format.type, 'object');
      const draft = body.format.properties.question ?
        { question: 'Giữ ghế lúc nào?', options: ['Khi xác nhận', 'Khi nhìn thấy'], correctIndex: 0, explanation: 'Cần xác nhận.', sourceIds: ['s1'] } :
        { ok: true };
      return Response.json({ message: { content: JSON.stringify(draft) } });
    } }
  });
  app.server.listen(0, '127.0.0.1');
  context.after(app.close);
  await once(app.server, 'listening');
  const origin = 'http://127.0.0.1:' + app.server.address().port;
  const login = await fetch(origin + '/api/auth', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'fixture-password' })
  });
  const cookie = login.headers.get('set-cookie').split(';')[0];
  async function call(path, { method = 'GET', data, authenticated = true, status = 200 } = {}) {
    const response = await fetch(origin + '/api/ai/' + path, {
      method, headers: { ...(authenticated ? { Cookie: cookie } : {}), ...(data ? { 'Content-Type': 'application/json' } : {}) },
      body: data ? JSON.stringify(data) : undefined
    });
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  }
  await call('ollama/models', { authenticated: false, status: 401 });
  const state = await call('ollama/models');
  assert.equal(state.connected, true);
  assert.deepEqual(state.installed.map(({ name }) => name), [model]);
  await call('settings', { method: 'PUT', data: { provider: 'ollama', model: cloudModel }, status: 400 });
  await call('ollama/pull', { method: 'POST', data: { model: cloudModel }, status: 400 });
  await call('ollama/pull', { method: 'POST', data: { model } });
  assert.equal(downloaded, model);
  assert.equal((await call('settings', { method: 'PUT', data: { provider: 'ollama', model } })).configured, true);
  assert.equal((await call('test', { method: 'POST' })).model, model);
  const quiz = await call('quiz', { method: 'POST', data: { slides: [{ id: 's1', title: 'Giữ ghế' }] } });
  assert.equal(quiz.approved, false);
  assert.deepEqual(quiz.sourceIds, ['s1']);
});

test('API key trả phí chỉ giữ trong lần chạy, Ollama Cloud và OpenRouter nhận đúng định dạng', async () => {
  let saved;
  const requests = [];
  const initial = { fetcher: async (url, init) => {
    const body = JSON.parse(init.body);
    requests.push({ url, credential: init.headers.Authorization, body });
    if (url.startsWith('https://ollama.com/')) {
      return Response.json({ message: { content: '```json\n{"ok":true}\n```' } });
    }
    return Response.json({ choices: [{ message: { content: '```JSON\n{"ok":true}\n```' } }] });
  } };
  const settings = createAiSettings({ initial, save: (value) => { saved = value; } });
  const cloud = await settings.select({ provider: 'ollama-cloud', model: 'example', key: 'fixture-secret' });
  assert.equal(cloud.keySet, true);
  assert.equal(JSON.stringify(cloud).includes('fixture-secret'), false);
  assert.deepEqual(saved, { provider: 'ollama-cloud', model: 'example' });
  assert.equal(createAiSettings({ initial, previous: saved }).view().configured, false);
  await settings.test();
  assert.equal(requests[0].url, 'https://ollama.com/api/chat');
  assert.equal(requests[0].credential, 'Bearer fixture-secret');
  assert.equal(requests[0].body.format, undefined);
  assert.equal(requests[0].body.think, false);
  await assert.rejects(settings.select({ provider: 'openrouter', model: 'example' }), { status: 400 });
  await settings.select({ provider: 'openrouter', model: 'provider/example', key: 'router-key' });
  await settings.test();
  assert.equal(requests[1].url, 'https://openrouter.ai/api/v1/chat/completions');
  assert.equal(requests[1].credential, 'Bearer router-key');
  assert.equal(requests[1].body.response_format.type, 'json_object');
  assert.match(requests[1].body.messages[0].content, /JSON schema: .*"ok"/);
});

test('llama.cpp portable được ưu tiên khi đã có model và chỉ mở khi dùng AI', async () => {
  const selected = 'qwen-portable';
  let launches = 0;
  let outbound;
  const portable = {
    list: () => ({ installed: [{ name: selected }] }),
    isConfigured: (model) => model === selected,
    withModel: async (model, use) => {
      assert.equal(model, selected);
      launches++;
      return use({
        provider: 'llama.cpp', model: 'local-alias', baseUrl: 'http://127.0.0.1:8251/v1',
        fetcher: async (url, init) => {
          outbound = { url, body: JSON.parse(init.body), headers: init.headers };
          return Response.json({ choices: [{ message: { content: '{"ok":true}' } }] });
        }
      });
    }
  };
  const settings = createAiSettings({ portable, save: () => {} });
  assert.deepEqual(settings.view(), { provider: 'portable', model: selected, keySet: false, configured: true });
  assert.equal(launches, 0);
  await assert.rejects(settings.select({ provider: 'portable', model: 'missing' }), { status: 400 });
  await settings.test();
  assert.equal(launches, 1);
  assert.equal(outbound.url, 'http://127.0.0.1:8251/v1/chat/completions');
  assert.equal(outbound.headers.Authorization, undefined);
  assert.equal(outbound.body.response_format.schema.properties.ok.type, 'boolean');
});
