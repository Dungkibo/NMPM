import { enc } from './activities.js';

const paidSources = ['ollama-cloud', 'openai', 'openrouter'];
const localSources = ['portable', 'ollama'];

export function setupAiPanel(dialog, api, onSaved) {
  dialog.innerHTML = `<form class="dialog-form" id="ai-form">
    <div class="section-head"><h2>Cài đặt AI</h2><button type="button" data-ai-close>Đóng</button></div>
    <fieldset class="ai-settings-fields">
      <label>Nguồn AI<select name="provider">
        <option value="portable">llama.cpp portable · AI local</option><option value="ollama">Ollama đã cài riêng</option>
        <option value="ollama-cloud">Ollama Cloud · API trả phí</option>
        <option value="openai">OpenAI · API trả phí</option>
        <option value="openrouter">OpenRouter · API trả phí</option><option value="server">Cấu hình máy chủ có sẵn</option>
      </select></label>
      <section data-ai-local hidden>
        <p class="muted" data-ai-hardware></p><p class="muted" data-ai-local-status></p>
        <label>Model đã cài<select name="localModel"></select></label>
        <button type="button" data-ai-refresh>Tải lại danh sách</button>
        <label>Model đề xuất<select name="recommended"></select></label>
        <button type="button" data-ai-pull>Tải và dùng model</button>
      </section>
      <section data-ai-paid hidden>
        <label>Tên model<input name="paidModel" maxlength="160" spellcheck="false"></label>
        <label>API key<input name="key" type="password" maxlength="512" autocomplete="off" spellcheck="false"></label>
        <p class="muted">API key chỉ dùng trong lần chạy máy chủ này. Yêu cầu AI gửi nội dung được chọn tới nhà cung cấp và có thể tính phí.</p>
      </section>
      <div class="actions"><button type="submit" class="primary">Lưu lựa chọn</button>
        <button type="button" data-ai-test>Thử cấu hình đã lưu</button></div>
    </fieldset>
    <p role="status" class="ai-status"></p>
  </form>`;
  const form = dialog.querySelector('form');
  const input = form.elements;
  const fields = dialog.querySelector('fieldset');
  const local = dialog.querySelector('[data-ai-local]');
  const paid = dialog.querySelector('[data-ai-paid]');
  const status = dialog.querySelector('[role="status"]');
  const pull = dialog.querySelector('[data-ai-pull]');
  let saved;
  let busy = false;
  const localRoute = () => input.provider.value === 'portable' ? '/ai/llama/' : '/ai/ollama/';

  function message(text, error = false) {
    status.textContent = text;
    status.classList.toggle('error', error);
  }

  function run(action, pending) {
    if (busy) return;
    busy = true;
    fields.disabled = true;
    message(pending);
    return Promise.resolve().then(action).catch((error) => message(error.message, true)).finally(() => {
      busy = false;
      fields.disabled = false;
    });
  }

  async function refresh(preferred = input.localModel.value) {
    const result = await api(localRoute() + 'models');
    const { hardware } = result;
    dialog.querySelector('[data-ai-hardware]').textContent =
      `Máy chủ có ${hardware.ram} GiB RAM, còn trống khoảng ${hardware.freeRam} GiB và ${hardware.threads} luồng CPU.`;
    dialog.querySelector('[data-ai-local-status]').textContent = result.message ?? 'Ollama đã kết nối.';
    input.localModel.innerHTML = '<option value="">Chọn model đã cài</option>' + result.installed.map(({ name, size }) =>
      `<option value="${enc(name)}">${enc(name)} · ${(size / 1e9).toFixed(1)} GB</option>`).join('');
    input.localModel.value = result.installed.some(({ name }) => name === preferred) ? preferred : '';
    input.recommended.innerHTML = result.recommended.map(({ model, size, preferred: recommended }) =>
      `<option value="${enc(model)}" ${recommended ? 'selected' : ''}>${enc(model)} · ${enc(size)}${recommended ? ' · Nên thử trước' : ''}</option>`).join('');
    pull.disabled = !result.connected;
    const updatePullLabel = () => {
      pull.textContent = result.installed.some(({ name }) => name === input.recommended.value) ? 'Dùng model này' : 'Tải và dùng model';
    };
    input.recommended.onchange = updatePullLabel;
    updatePullLabel();
    return result;
  }

  function updateSource() {
    local.hidden = !localSources.includes(input.provider.value);
    paid.hidden = !paidSources.includes(input.provider.value);
    input.paidModel.required = !paid.hidden;
    input.key.placeholder = saved?.provider === input.provider.value && saved?.keySet ? 'Đang dùng key của lần chạy này' : '';
  }

  async function open() {
    if (!dialog.open) dialog.showModal();
    return run(async () => {
      saved = await api('/ai/settings');
      const localAvailable = saved.localAvailable !== false;
      for (const option of input.provider.options) {
        if (localSources.includes(option.value)) {
          option.hidden = !localAvailable;
          option.disabled = !localAvailable;
        }
      }
      if (!localAvailable && localSources.includes(saved.provider)) {
        input.provider.value = saved.serverShared ? 'server' : 'openai';
      } else if (saved.provider === 'server' && !saved.configured) {
        input.provider.value = localAvailable ? 'portable' : (saved.serverShared ? 'server' : 'openai');
      } else {
        input.provider.value = saved.provider;
      }
      input.paidModel.value = paidSources.includes(saved.provider) ? saved.model : '';
      input.key.value = '';
      updateSource();
      if (!local.hidden && localAvailable) await refresh(localSources.includes(saved.provider) ? saved.model : '');
      message(saved.configured ? 'Đang dùng ' + saved.model + '.' : 'Chọn nguồn AI rồi lưu để bắt đầu.');
    }, 'Đang đọc cài đặt AI…');
  }

  input.provider.onchange = () => {
    input.key.value = '';
    input.paidModel.value = saved?.provider === input.provider.value ? saved.model : '';
    updateSource();
    if (!local.hidden) run(async () => { await refresh(saved?.model); message('Chọn model đã có hoặc tải model đề xuất.'); }, 'Đang đọc danh sách model…');
    else message('Lưu lựa chọn để sử dụng nguồn AI này.');
  };
  dialog.querySelector('[data-ai-refresh]').onclick = () =>
    run(async () => { await refresh(); message('Đã cập nhật danh sách.'); }, 'Đang đọc danh sách model…');
  pull.onclick = () => {
    const model = input.recommended.value;
    const provider = input.provider.value;
    run(async () => {
      await api(localRoute() + 'pull', { method: 'POST', data: { model } });
      await refresh(model);
      saved = await api('/ai/settings', { method: 'PUT', data: { provider, model } });
      onSaved(saved);
      message('Đã chọn ' + model + '. Có thể thử hoặc dùng trong trình soạn bài.');
    }, 'Đang chuẩn bị ' + model + '. Lần tải đầu có thể mất vài phút.');
  };
  dialog.querySelector('[data-ai-test]').onclick = () =>
    run(async () => {
      const result = await api('/ai/test', { method: 'POST' });
      message('Model ' + result.model + ' đã trả về JSON đúng định dạng.');
    }, 'Đang gửi một yêu cầu ngắn tới model đã lưu…');
  dialog.querySelector('[data-ai-close]').onclick = () => dialog.close();
  dialog.addEventListener('close', () => { input.key.value = ''; });
  form.onsubmit = (event) => {
    event.preventDefault();
    const provider = input.provider.value;
    const model = localSources.includes(provider) ? input.localModel.value : input.paidModel.value;
    const key = paid.hidden ? undefined : input.key.value;
    run(async () => {
      saved = await api('/ai/settings', { method: 'PUT', data: { provider, model, key } });
      input.key.value = '';
      updateSource();
      onSaved(saved);
      message(saved.configured ? 'Đã lưu. Model đang dùng là ' + saved.model + '.' : 'Cấu hình máy chủ đang thiếu thông tin AI.');
    }, 'Đang lưu lựa chọn…');
  };
  return { open };
}
