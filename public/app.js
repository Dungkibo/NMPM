import { enc, icon, questionQueue, sharedQuestions, handQueue, waitingQueue, quizBank, quizHistory, groupPanel,
  tickGroupClocks, liveSlide, drawInk, reportMarkup } from './activities.js';
import { setupAiPanel } from './ai-panel.js';
import { renderPdfSlides } from './pdf-import.js';
import { renderMathIn } from './math-render.js';
import { attendancePanel, livePollPanel, coursesPage, courseDetailPage, adminPage, billingPage, billingPayPage } from './stage1-views.js';

if ('serviceWorker' in navigator && (location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname))) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}

const app = document.querySelector('#app');
const toast = document.querySelector('#toast');
const brand = `<a class="brand" href="/studio"><span class="brand-icon" aria-hidden="true">${icon('brand', 'ico-lg')}</span><span>Lớp Học <em>Live</em></span><span class="brand-sub">Edu</span></a>`;
const layouts = { title: 'Tiêu đề', content: 'Nội dung', quiz: 'Quiz' };
const region = new WeakMap();
let toastTimer;
let dirty = false;

window.addEventListener('beforeunload', (event) => {
  if (dirty) event.preventDefault();
});

function show(message, error = false) {
  toast.textContent = message;
  toast.classList.toggle('error', error);
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toast.hidden = true; }, 4500);
}

async function api(path, { method = 'GET', data, file, signal } = {}) {
  const headers = {};
  if (file) headers['Content-Type'] = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  else if (data !== undefined) headers['Content-Type'] = 'application/json';
  let response;
  const body = file ?? JSON.stringify(data);
  try {
    response = await fetch('/api' + path, { method, headers, body, signal });
  } catch {
    throw new Error('Mất kết nối với máy chủ. Hãy thử lại.');
  }
  let payload;
  try {
    payload = await response.json();
  } catch {
    if (response.ok) throw new Error('Máy chủ trả về dữ liệu không hợp lệ.');
  }
  if (!response.ok) throw Object.assign(new Error(payload?.error ?? 'Yêu cầu chưa hoàn tất.'), { status: response.status });
  return payload;
}

function update(selector, html) {
  const node = document.querySelector(selector);
  if (!node || region.get(node) === html) return;
  region.set(node, html);
  node.innerHTML = html;
}

function setBusy(button, action) {
  if (!button || button.disabled) return;
  const markup = button.innerHTML;
  button.disabled = true;
  button.setAttribute('aria-busy', 'true');
  button.textContent = 'Đang xử lý…';
  return Promise.resolve().then(action).catch((error) => show(error.message, true)).finally(() => {
    button.disabled = false;
    button.removeAttribute('aria-busy');
    button.innerHTML = markup;
  });
}

const chartNumber = new Intl.NumberFormat('vi-VN', { maximumFractionDigits: 4 });

function slideChart(chart) {
  const maximum = Math.max(1, ...chart.series.flatMap(series => series.values.map(value => Math.abs(value ?? 0))));
  return `<figure class="slide-chart"><figcaption>${enc(chart.title)}</figcaption>
    <div class="chart-scroll" tabindex="0" aria-label="Bảng dữ liệu ${enc(chart.title)}"><table>
      <thead><tr><th scope="col">Hạng mục</th>${chart.series.map(series => `<th scope="col">${enc(series.name)}</th>`).join('')}</tr></thead>
      <tbody>${chart.categories.map((label, index) => `<tr><th scope="row">${enc(label)}</th>
        ${chart.series.map(series => {
          const value = series.values[index];
          return value === null ? '<td>—</td>' : `<td>${chartNumber.format(value)}<meter min="0" max="${maximum}"
            value="${Math.abs(value)}" aria-hidden="true"></meter></td>`;
        }).join('')}</tr>`).join('')}</tbody></table></div></figure>`;
}

function slideFace(slide, index, count, imageBase = '/api/media') {
  if (!slide) return '<div class="empty center">Đã đến cuối bài giảng</div>';
  const visuals = (slide.images?.length ?? 0) + (slide.charts?.length ?? 0);
  const editable = `<article class="slide-face ${slide.layout === 'title' ? 'cover' : ''}${visuals ? ' with-visuals' : ''}">
    <div class="slide-top"><span>${enc(layouts[slide.layout])}</span><span>${index + 1} / ${count}</span></div>
    <div class="slide-copy"><h2 data-math>${enc(slide.title || 'Slide chưa có tiêu đề')}</h2>
      ${slide.body ? `<p data-math>${enc(slide.body)}</p>` : ''}
    </div>
    ${visuals ? `<div class="slide-visuals">
      ${(slide.images ?? []).map(({ id, alt }) => `<img src="${imageBase}/${enc(id)}" alt="${enc(alt)}" decoding="async">`).join('')}
      ${(slide.charts ?? []).map(slideChart).join('')}</div>` : ''}
  </article>`;
  if (!slide.powerPoint?.show) return editable;
  const { id, width, height } = slide.powerPoint;
  return `<div class="powerpoint-frame">
    <img class="powerpoint-slide" src="${imageBase}/${enc(id)}" width="${width}" height="${height}"
      alt="${enc(slide.title || 'Slide ' + (index + 1))}" decoding="async">
    <template class="powerpoint-fallback">${editable}</template>
  </div>`;
}

app.addEventListener('error', event => {
  if (event.target.classList?.contains('powerpoint-slide')) {
    const frame = event.target.closest('.powerpoint-frame');
    const fallback = frame?.querySelector('.powerpoint-fallback')?.content.firstElementChild?.cloneNode(true);
    if (fallback) frame.replaceWith(fallback);
  }
}, true);

function shell(content, aside = '') {
  app.innerHTML = `<header class="topbar">${brand}<nav aria-label="Điều hướng">${aside}</nav></header>${content}`;
}

function renderTeacherAccess({ register = false, name = '', notice = '', canRestore = false, inviteRequired = false, sso = null, target = teacherDestination() } = {}) {
  const title = register ? 'Đăng ký giảng viên' : 'Đăng nhập giảng viên';
  shell(`<div class="gateway-wrap"><main class="gateway">
    <section class="gateway-intro"><div class="eyebrow">${icon('brand')}Nền tảng trình chiếu giảng dạy</div>
      <h1>Không gian giảng dạy tương tác</h1>
      <p>Soạn bài giảng, trình chiếu đồng bộ lên máy chiếu và điện thoại sinh viên, tổ chức quiz trực tiếp và tổng hợp báo cáo cần ôn ngay sau buổi học.</p>
      <ul class="gateway-highlights">
        <li><span class="hl-badge">${icon('pdf')}</span><span>Nhập PDF giữ đúng bố cục gốc, chạy ngoại tuyến trong mạng lớp học</span></li>
        <li><span class="hl-badge">${icon('report')}</span><span>Quiz nhiều lượt, điểm danh QR xoay vòng, đám mây từ và báo cáo chuyên cần</span></li>
        <li><span class="hl-badge">${icon('sparkle')}</span><span>Trợ lý AI soạn bài, tạo quiz và tóm tắt phản hồi cả lớp ngay trên lớp</span></li>
      </ul>
      <a class="button secondary" href="/join">${icon('qr')}Tham gia với vai trò sinh viên</a>
    </section>
    <form class="card gateway-form" id="teacher-access">
      <h2>${title}</h2>
      ${!register && sso ? `<a class="button secondary wide" href="/api/auth/sso/login">${icon('user')}Đăng nhập bằng ${enc(sso.name)}</a>` : ''}
      <label>Tên đăng nhập<input name="name" autocomplete="username" maxlength="50" value="${enc(name)}" placeholder="Nhập tên đăng nhập" required></label>
      <label>Mật khẩu<input type="password" name="password" autocomplete="${register ? 'new-password' : 'current-password'}"
        maxlength="128" ${register ? 'minlength="8"' : ''} placeholder="Nhập mật khẩu" required></label>
      ${register ? '<label>Nhập lại mật khẩu<input type="password" name="confirm" autocomplete="new-password" maxlength="128" placeholder="Nhập lại mật khẩu" required></label>' : ''}
      ${register && inviteRequired ? '<label>Mã mời giảng viên<input name="inviteCode" autocomplete="off" maxlength="128" placeholder="Nhập mã mời từ quản trị trường" required></label>' : ''}
      ${register ? '<p class="muted">Mật khẩu tối thiểu 8 ký tự.</p>' : ''}
      <p class="auth-message" role="status" ${notice ? '' : 'hidden'}>${enc(notice)}</p>
      <button class="primary wide">${register ? 'Tạo tài khoản giảng viên' : 'Vào trang quản lý'}</button>
      <div class="actions"><span class="muted">${register ? 'Đã có tài khoản?' : 'Chưa có tài khoản?'}</span>
        <button type="button" class="quiet" data-auth-switch>${register ? 'Đăng nhập' : 'Đăng ký'}</button>
      </div>
      ${canRestore ? `<button class="quiet" type="button" id="open-restore">${icon('backup')}Khôi phục bản sao lưu</button>` : ''}
    </form>
  </main></div>
  ${canRestore ? `<dialog id="restore-dialog" aria-labelledby="restore-title">
    <form id="restore-form" class="dialog-form">
      <div class="section-head"><h2 id="restore-title">Khôi phục bản sao lưu</h2><button type="button" class="quiet" id="cancel-restore">Đóng</button></div>
      <p class="muted">Chọn tệp JSON đã tải từ NMPM. Sau khi khôi phục, đăng nhập bằng tài khoản trong bản sao lưu.</p>
      <label>Tệp sao lưu<input type="file" name="backup" accept=".json,application/json" required></label>
      <p role="status" class="auth-message error" hidden></p>
      <button class="primary">Khôi phục dữ liệu</button>
    </form></dialog>` : ''}`, `<a class="button secondary" href="/join">${icon('qr')}Vào lớp</a>`);
  const form = document.querySelector('#teacher-access');
  const message = form.querySelector('[role="status"]');
  const switchMode = form.querySelector('[data-auth-switch]');
  const explain = (text) => {
    message.textContent = text;
    message.hidden = false;
    message.classList.add('error');
  };
  switchMode.onclick = () => renderTeacherAccess({ register: !register, name: form.elements.name.value, target, canRestore, inviteRequired, sso });
  if (canRestore) {
    const dialog = document.querySelector('#restore-dialog');
    const restore = document.querySelector('#restore-form');
    document.querySelector('#open-restore').onclick = () => dialog.showModal();
    document.querySelector('#cancel-restore').onclick = () => dialog.close();
    restore.onsubmit = event => {
      event.preventDefault();
      const status = restore.querySelector('[role="status"]');
      const file = restore.elements.backup.files[0];
      setBusy(event.submitter, async () => {
        status.hidden = true;
        try {
          if (file.size > 32 * 1024 * 1024) throw new Error('Tệp sao lưu vượt giới hạn 32 MiB.');
          await api('/backup/restore', { method: 'POST', data: JSON.parse(await file.text()) });
          dialog.close();
          renderTeacherAccess({ notice: 'Đã khôi phục dữ liệu. Đăng nhập để tiếp tục.', target });
        } catch (error) {
          status.textContent = error instanceof SyntaxError ? 'Tệp sao lưu JSON không hợp lệ.' : error.message;
          status.hidden = false;
        }
      });
    };
  }
  form.onsubmit = (event) => {
    event.preventDefault();
    const data = new FormData(form);
    const credentials = { name: data.get('name'), password: data.get('password') };
    if (register && data.has('inviteCode')) credentials.inviteCode = data.get('inviteCode');
    if (register && credentials.password !== data.get('confirm')) return explain('Hai lần nhập mật khẩu chưa khớp.');
    switchMode.disabled = true;
    setBusy(event.submitter, async () => {
      try {
        if (register) {
          const account = await api('/auth/register', { method: 'POST', data: credentials });
          renderTeacherAccess({ name: account.name, notice: 'Đã đăng ký. Nhập mật khẩu để đăng nhập.', target, inviteRequired });
          document.querySelector('#teacher-access [name="password"]').focus();
        } else {
          await api('/auth', { method: 'POST', data: credentials });
          location.replace(target);
        }
      } catch (error) {
        explain(error.message);
      } finally {
        switchMode.disabled = false;
      }
    });
  };
}

function teacherDestination() {
  const path = location.pathname;
  if (path === '/reports' || /^\/(host|project|report)\/[A-Z2-9]{6}$/.test(path)) return path;
  return new URLSearchParams(location.search).get('ai') === '1' ? '/studio?ai=1' : '/studio';
}

function blankSlide(layout = 'content') {
  // getRandomValues also works for a LAN URL served over HTTP.
  const id = [...crypto.getRandomValues(new Uint8Array(16))].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return { id, layout, title: 'Slide mới', body: '', notes: '', quiz: null };
}

const newDeck = () => ({ title: 'Bài giảng mới', slides: [blankSlide('title')] });

function reportLinks(rooms) {
  return rooms.map(({ title, code }) =>
    `<a href="/report/${enc(code)}">${enc(title)}<span>${enc(code)}</span></a>`).join('') ||
    '<p class="muted">Chưa có phiên đã kết thúc.</p>';
}

async function studio(auth) {
  const [initialDecks, rooms, courses] = await Promise.all([api('/decks'), api('/rooms'), api('/courses')]);
  let library = initialDecks;
  let deck = library.length ? await api('/decks/' + library[0].id) : newDeck();
  let index = 0;
  let busy = false;

  shell(`<main class="studio">
    <aside class="library">
      <h2>Thư viện bài giảng</h2>
      <button class="wide secondary" data-action="new">${icon('plus')}Bài giảng mới</button>
      <div id="library-list"></div>
      <h2 class="sessions-heading">Phiên đang chạy</h2>
      <div class="session-list">${rooms.map((room) => `<a href="/host/${enc(room.code)}">${enc(room.title)}<span>Mã ${enc(room.code)}</span></a>`).join('') || '<p class="muted">Chưa có phiên đang chạy.</p>'}</div>
    </aside>
    <section class="workspace">
      <div class="workspace-top">
        <div><span class="eyebrow">Trình soạn bài giảng</span><h1 id="deck-heading"></h1><p id="save-status" class="save-indicator" role="status"></p></div>
        <div class="actions">
          <details class="command-menu">
            <summary class="button">${icon('plus')}Công cụ soạn bài</summary>
            <div class="card command-menu-items">
              <button data-action="import-pdf">${icon('pdf')}Nhập PDF</button>
              <button data-action="import">${icon('ppt')}Nhập PowerPoint</button>
              <button data-action="export-pptx">${icon('download')}Xuất PowerPoint (.pptx)</button>
              <button data-action="idea">${icon('sparkle')}Tạo với AI</button>
            </div>
          </details>
          <button data-action="save">${icon('save')}Lưu bài</button>
          <button class="primary" data-action="start">${icon('play')}Bắt đầu phiên</button>
        </div>
      </div>
      <div class="workspace-grid">
        <section class="canvas-column">
          <div class="section-head"><h2>Xem trước slide</h2><span id="slide-position" class="pill"></span></div>
          <div id="slide-preview"></div>
          <div class="section-head slide-strip-head"><h2>Danh sách slide</h2><button data-action="add">${icon('plus')}Thêm slide</button></div>
          <div id="strip" class="strip" aria-label="Danh sách slide"></div>
        </section>
        <aside class="card inspector" id="inspector"></aside>
      </div>
    </section>
  </main>
  <input id="pptx-file" type="file" accept=".pptx" hidden>
  <input id="pdf-file" type="file" accept=".pdf,application/pdf" hidden>
  <dialog id="idea-dialog">
    <form id="idea-form" class="dialog-form">
      <div class="section-head"><h2>${icon('sparkle')}Tạo bài giảng với AI</h2><button data-action="cancel-idea" type="button" class="quiet" aria-label="Đóng">Đóng</button></div>
      <label>Chủ đề<input name="topic" maxlength="250" required placeholder="Ví dụ: Tránh đặt trùng ghế"></label>
      <label>Đối tượng học<input name="audience" maxlength="150" required placeholder="Ví dụ: Sinh viên năm hai"></label>
      <label>Số slide<input type="number" name="count" min="1" max="12" value="6" required></label>
      <button class="primary">${icon('sparkle')}Tạo bản nháp</button>
    </form>
  </dialog>
  <dialog id="ai-dialog"></dialog>`,
  `<details class="command-menu">
    <summary class="button account-name">${icon('user')}${enc(auth.name)}</summary>
    <div class="card command-menu-items">
      <a class="button" href="/courses">${icon('brand')}Lớp học phần</a>
      <a class="button" href="/reports">${icon('report')}Báo cáo buổi học</a>
      ${auth.isAdmin ? `<a class="button" href="/admin">${icon('settings')}Quản trị trường</a>` : ''}
      ${auth.isAdmin ? `<a class="button" href="/billing">${icon('report')}Gói cước & Thanh toán</a>` : ''}
      ${auth.canBackup ? `<button type="button" data-action="backup">${icon('backup')}Sao lưu dữ liệu</button>` : ''}
      <button data-action="ai-settings">${icon('settings')}Cài đặt AI</button>
      <button data-action="logout">${icon('logout')}Đăng xuất</button>
    </div>
  </details>`);
  if (auth.canBackup) {
    document.querySelector('[data-action="backup"]').onclick = event => {
      event.stopPropagation();
      const button = event.currentTarget;
      const menu = button.closest('.command-menu');
      if (menu) {
        menu.open = false;
        menu.querySelector('summary').focus();
      }
      setBusy(button, async () => {
        const response = await fetch('/api/backup');
        if (!response.ok) {
          const payload = await response.json().catch(() => null);
          throw new Error(payload?.error ?? 'Chưa tải được bản sao lưu.');
        }
        const archive = URL.createObjectURL(await response.blob());
        const link = document.createElement('a');
        link.href = archive;
        link.download = 'NMPM-SaoLuu-' + new Date().toISOString().slice(0, 10) + '.json';
        link.click();
        setTimeout(() => URL.revokeObjectURL(archive), 1000);
        show('Đã tải bản sao lưu. Lưu tệp ở nơi chỉ người quản trị truy cập.');
      });
    };
  }

  const aiPanel = setupAiPanel(document.querySelector('#ai-dialog'), api, ({ configured }) => {
    auth.aiConfigured = configured;
    const missing = document.querySelector('[data-ai-missing]');
    if (missing) missing.hidden = configured;
  });
  if (new URLSearchParams(location.search).get('ai') === '1') aiPanel.open();

  const current = () => deck.slides[index];
  const syncBadge = () => {
    document.querySelector('#deck-heading').textContent = deck.title || 'Bài giảng mới';
    const status = document.querySelector('#save-status');
    const unsaved = dirty || !deck.id;
    status.dataset.dirty = String(unsaved);
    status.textContent = unsaved ? 'Chưa lưu thay đổi' : 'Đã lưu vào thư viện';
  };
  const mark = () => { dirty = true; syncBadge(); };
  const libraryHtml = () => library.map((item) => `<button class="library-item ${item.id === deck.id ? 'selected' : ''}" data-action="select-deck" data-id="${enc(item.id)}">${enc(item.title)}<span>${item.slides} slide</span></button>`).join('');

  function renderPreview() {
    syncBadge();
    document.querySelector('#slide-position').textContent = 'Slide ' + (index + 1) + ' / ' + deck.slides.length;
    update('#slide-preview', slideFace(current(), index, deck.slides.length));
    update('#strip', deck.slides.map((item, position) =>
      `<button data-action="select-slide" data-index="${position}" class="thumb ${position === index ? 'selected' : ''}" aria-pressed="${position === index}">
        <span class="thumb-index">${String(position + 1).padStart(2, '0')}</span>
        <span>${enc(item.title || 'Slide mới')}</span></button>`).join(''));
    renderMathIn(document.querySelector('#slide-preview'));
  }

  function quizEditor(item) {
    const quiz = item.quiz;
    if (!quiz) return '<button data-action="manual-quiz">+ Soạn quiz</button>';
    const correctSet = new Set(quiz.multiple ? (quiz.correctIndices ?? [quiz.correctIndex]) : [quiz.correctIndex]);
    return `<div class="quiz-editor">
      <label class="check"><input type="checkbox" data-quiz="multiple" ${quiz.multiple ? 'checked' : ''}> Cho phép chọn nhiều đáp án đúng</label>
      <label>Câu hỏi (hỗ trợ LaTeX $...$)<textarea data-quiz="question" maxlength="450">${enc(quiz.question)}</textarea></label>
      ${quiz.options.map((option, choice) => `<label>Lựa chọn ${choice + 1}<input data-option="${choice}" maxlength="280" value="${enc(option)}"></label>`).join('')}
      <div class="actions"><button data-action="more-option" ${quiz.options.length >= 5 ? 'disabled' : ''}>+ Lựa chọn</button>
      <button data-action="less-option" ${quiz.options.length <= 2 ? 'disabled' : ''}>Bớt lựa chọn</button></div>
      ${quiz.multiple
        ? `<fieldset><legend>Các đáp án đúng</legend>${quiz.options.map((_, choice) =>
            `<label class="check"><input type="checkbox" data-correct-choice="${choice}" ${correctSet.has(choice) ? 'checked' : ''}> Lựa chọn ${choice + 1}</label>`).join('')}</fieldset>`
        : `<label>Đáp án đúng<select data-quiz="correctIndex">
            ${quiz.options.map((_, choice) => `<option value="${choice}" ${choice === quiz.correctIndex ? 'selected' : ''}>Lựa chọn ${choice + 1}</option>`).join('')}
          </select></label>`}
      <label>Giải thích<textarea data-quiz="explanation" maxlength="900">${enc(quiz.explanation)}</textarea></label>
      <p id="quiz-approval" class="muted">${quiz.approved ? 'Đã duyệt' : 'Bản nháp · Chờ duyệt'}</p>
      <div class="actions"><button class="secondary" data-action="approve">Duyệt quiz</button>
        <button data-action="bank-save" ${quiz.approved ? '' : 'disabled'}>Lưu vào ngân hàng</button>
        <button data-action="remove-quiz">Xóa quiz</button></div>
    </div>`;
  }


  async function renderPptxText(panel, slide, sourceId, position) {
    try {
      const boxes = await api('/pptx-source/' + sourceId + '/slides/' + position);
      if (!panel.isConnected) return;
      const edits = new Map(slide.pptxEdits ?? []);
      panel.innerHTML = boxes.map(({ name, paragraphs }) =>
        `<fieldset><legend>${enc(name)}</legend>
          ${paragraphs.map(({ text, runs }, paragraph) => `
            ${runs.length > 1 ? `<p class="muted">${enc(text)}</p>` : ''}
            ${runs.map(({ id, text: original }, run) => `
              <label>${runs.length === 1 ? 'Đoạn ' + (paragraph + 1) : 'Đoạn ' + (paragraph + 1) + ', phần ' + (run + 1)}
                <input data-pptx-run="${id}" maxlength="4000" value="${enc(edits.get(id) ?? original)}">
              </label>`).join('')}`).join('')}
        </fieldset>`).join('') || '<p class="muted">Slide này không có hộp chữ chỉnh được.</p>';
    } catch (error) {
      if (panel.isConnected) panel.textContent = error.message;
    }
  }

  function renderInspector() {
    const item = current();
    const chosen = new Set(item.quiz?.sourceIds ?? [item.id]);
    const aiState = `<p class="muted" data-ai-missing ${auth.aiConfigured ? 'hidden' : ''}>Chọn nguồn trong Cài đặt AI để sử dụng.</p>`;
    const node = document.querySelector('#inspector');
    const expanded = new Set([...node.querySelectorAll('details[open]')].map((panel) => panel.dataset.section));
    const open = (section) => expanded.has(section) ? 'open' : '';
    const native = Boolean(deck.pptxSource);
    node.innerHTML = `<div class="section-head"><h2>Chỉnh sửa slide</h2>${native ? '' : `<button class="danger-outline" data-action="remove" ${deck.slides.length === 1 ? 'disabled' : ''}>Xóa slide</button>`}</div>
      <label>Tên bài giảng<input id="deck-title" maxlength="160" value="${enc(deck.title)}"></label>
      <label>Lớp học phần<select id="deck-course">
        <option value="">Chưa gắn lớp học phần</option>
        ${courses.map(c => `<option value="${enc(c.id)}" ${deck.courseId === c.id ? 'selected' : ''}>${enc(c.code)} · ${enc(c.name)}</option>`).join('')}
      </select></label>
      ${native ? `<section class="activity-stack" aria-label="Chỉnh chữ trong PowerPoint">
        <h3>Chữ trong PowerPoint</h3>
        <p class="muted">Bản xuất chứa chữ đã sửa. Ảnh xem trước hiển thị slide lúc nhập.</p>
        <div id="pptx-text-editor" class="activity-stack" aria-live="polite">Đang đọc chữ trong slide…</div>
      </section>` : `<label>Mẫu slide<select data-field="layout">
        ${Object.entries(layouts).map(([key, label]) => `<option value="${key}" ${item.layout === key ? 'selected' : ''}>${label}</option>`).join('')}
      </select></label>
      <label>Tiêu đề (hỗ trợ LaTeX $...$)<input data-field="title" maxlength="180" value="${enc(item.title)}"></label>
      <label>Nội dung<textarea rows="5" data-field="body" maxlength="3000" placeholder="Nhập hoặc dán nội dung bài giảng, dùng $x^2$ cho công thức toán">${enc(item.body)}</textarea></label>`}
      ${item.powerPoint ? `<label>Cách trình chiếu<select id="powerpoint-layout">
        <option value="original" ${item.powerPoint.show ? 'selected' : ''}>Bố cục gốc</option>
        <option value="editable" ${!item.powerPoint.show ? 'selected' : ''}>${native ? 'Văn bản đã trích' : 'Nội dung chỉnh sửa'}</option>
      </select></label>` : ''}
      <details class="fold-section" data-section="notes" ${open('notes')}>
        <summary>Ghi chú riêng</summary>
        <label>Ghi chú thuyết trình<textarea rows="3" data-field="notes" maxlength="3000">${enc(item.notes)}</textarea></label>
      </details>
      ${native ? '' : `<details class="fold-section" data-section="rewrite" ${open('rewrite')}>
        <summary>${icon('sparkle')}Biên tập bằng AI</summary>
        <div class="activity-stack">
        <label>AI biên tập<select id="rewrite-mode">
          <option value="shorten">Rút gọn nội dung</option><option value="split">Chia thành nhiều slide</option>
          <option value="notes">Gợi ý ghi chú</option><option value="expand">Viết lại và bổ sung</option>
        </select></label>
        <button class="ai-btn" data-action="rewrite">${icon('sparkle')}Biên tập bằng AI</button>
        </div>
      </details>`}
      <details class="fold-section" data-section="quiz" ${open('quiz')}>
        <summary>Quiz trên slide này</summary>
        <div class="activity-stack">
        <fieldset id="sources"><legend>Slide làm căn cứ</legend>
          <div class="source-list">${deck.slides.map((entry, position) => `<label class="check"><input type="checkbox" value="${enc(entry.id)}" ${chosen.has(entry.id) ? 'checked' : ''}> ${position + 1}. ${enc(entry.title)}</label>`).join('')}</div>
        </fieldset>
        <button class="ai-btn" data-action="ai-quiz">${icon('sparkle')}Tạo quiz bằng AI</button>${aiState}
        ${quizEditor(item)}
        </div>
      </details>`;
    if (native) void renderPptxText(node.querySelector('#pptx-text-editor'), item, deck.pptxSource.id, index);
  }

  function render() {
    document.querySelector('[data-action="add"]').hidden = Boolean(deck.pptxSource);
    update('#library-list', libraryHtml());
    renderPreview();
    renderInspector();
  }

  function unapproveSources(slideId) {
    for (const item of deck.slides) if (item.quiz?.sourceIds.includes(slideId)) item.quiz.approved = false;
    if (current().quiz) approvalLabel();
  }

  function approvalLabel() {
    const label = document.querySelector('#quiz-approval');
    if (label) label.textContent = current().quiz.approved ? 'Đã duyệt' : 'Bản nháp · Chờ duyệt';
    const bank = document.querySelector('[data-action="bank-save"]');
    if (bank) bank.disabled = !current().quiz?.approved;
  }

  function sources() {
    return [...document.querySelectorAll('#sources input:checked')].map((input) => input.value);
  }

  document.querySelector('#inspector').addEventListener('input', ({ target }) => {
    const item = current();
    if (target.id === 'deck-title') deck.title = target.value;
    else if (target.id === 'deck-course') deck.courseId = target.value || null;
    else if (target.id === 'powerpoint-layout' && item.powerPoint) item.powerPoint.show = target.value === 'original';
    else if (target.dataset.pptxRun !== undefined) {
      const edits = new Map(item.pptxEdits ?? []);
      edits.set(Number(target.dataset.pptxRun), target.value);
      item.pptxEdits = Array.from(edits);
      unapproveSources(item.id);
    } else if (target.dataset.field) {
      item[target.dataset.field] = target.value;
      if (['title', 'body'].includes(target.dataset.field)) unapproveSources(item.id);
    } else if (target.dataset.quiz === 'multiple') {
      item.quiz.multiple = target.checked;
      if (target.checked) item.quiz.correctIndices = [item.quiz.correctIndex ?? 0];
      else {
        item.quiz.correctIndex = item.quiz.correctIndices?.[0] ?? item.quiz.correctIndex ?? 0;
        delete item.quiz.correctIndices;
      }
      item.quiz.approved = false;
      mark();
      renderInspector();
      return;
    } else if (target.dataset.correctChoice !== undefined && item.quiz) {
      const checked = [...document.querySelectorAll('[data-correct-choice]:checked')].map(el => Number(el.dataset.correctChoice));
      item.quiz.correctIndices = checked;
      item.quiz.correctIndex = checked[0] ?? 0;
      item.quiz.approved = false;
      approvalLabel();
    } else if (target.dataset.quiz) {
      item.quiz[target.dataset.quiz] = target.dataset.quiz === 'correctIndex' ? Number(target.value) : target.value;
      item.quiz.approved = false;
      approvalLabel();
    } else if (target.dataset.option !== undefined) {
      item.quiz.options[Number(target.dataset.option)] = target.value;
      item.quiz.approved = false;
      approvalLabel();
    } else if (target.matches('#sources input') && item.quiz) {
      item.quiz.sourceIds = sources();
      item.quiz.approved = false;
      approvalLabel();
    } else return;
    mark();
    renderPreview();
  });

  async function save() {
    deck = await api('/decks' + (deck.id ? '/' + deck.id : ''), { method: deck.id ? 'PUT' : 'POST', data: deck });
    dirty = false;
    library = [{ id: deck.id, title: deck.title, slides: deck.slides.length }, ...library.filter(({ id }) => id !== deck.id)];
    render();
    return deck;
  }

  function work(button, action) {
    if (busy) return;
    busy = true;
    const inspector = document.querySelector('#inspector');
    inspector.inert = true;
    return setBusy(button, action)?.finally(() => { busy = false; inspector.inert = false; });
  }

  function allowReplace() {
    return !dirty || window.confirm('Bỏ thay đổi chưa lưu của bài giảng hiện tại?');
  }

  function useNew(result) {
    deck = result;
    index = 0;
    mark();
    render();
  }

  app.addEventListener('click', (event) => {
    const button = event.target.closest('button[data-action]');
    if (!button || busy) return;
    const menu = button.closest('.command-menu');
    if (menu) {
      menu.open = false;
      menu.querySelector('summary').focus();
    }
    const { action } = button.dataset;
    const item = current();
    switch (action) {
      case 'select-deck':
        if (deck.id === button.dataset.id || !allowReplace()) return;
        work(button, async () => {
          deck = await api('/decks/' + button.dataset.id);
          dirty = false;
          index = 0;
          render();
        });
        break;
      case 'new':
        if (allowReplace()) useNew(newDeck());
        break;
      case 'select-slide':
        index = Number(button.dataset.index);
        render();
        break;
      case 'add':
        if (deck.pptxSource) return;
        if (deck.slides.length === 40) return show('Mỗi bài có tối đa 40 slide.', true);
        deck.slides.splice(++index, 0, blankSlide());
        mark();
        render();
        break;
      case 'remove': {
        if (deck.pptxSource) return;
        if (!window.confirm('Xóa slide này khỏi bản đang soạn?')) return;
        deck.slides.splice(index, 1);
        const affected = [];
        deck.slides.forEach((entry, position) => {
          if (!entry.quiz?.sourceIds.includes(item.id)) return;
          entry.quiz.sourceIds = entry.quiz.sourceIds.filter((id) => id !== item.id);
          entry.quiz.approved = false;
          affected.push(position + 1);
        });
        index = Math.min(index, deck.slides.length - 1);
        mark();
        render();
        if (affected.length) {
          show('Slide vừa xóa là căn cứ quiz ở slide ' + affected.join(', ') + '. Hãy chọn lại slide nguồn trước khi duyệt.');
        }
        break;
      }
      case 'save':
        work(button, async () => { await save(); show('Đã lưu bài giảng.'); });
        break;
      case 'start':
        work(button, async () => {
          if (dirty || !deck.id) await save();
          const { code } = await api('/rooms', { method: 'POST', data: { deckId: deck.id } });
          location.href = '/host/' + code;
        });
        break;
      case 'logout':
        if (allowReplace()) work(button, async () => {
          await api('/auth', { method: 'DELETE' });
          dirty = false;
          location.href = '/';
        });
        break;
      case 'ai-settings':
        aiPanel.open();
        break;
      case 'idea':
        if (!auth.aiConfigured) return aiPanel.open();
        if (allowReplace()) document.querySelector('#idea-dialog').showModal();
        break;
      case 'cancel-idea':
        document.querySelector('#idea-dialog').close();
        break;
      case 'import-pdf':
        if (allowReplace()) document.querySelector('#pdf-file').click();
        break;
      case 'import':
        if (allowReplace()) document.querySelector('#pptx-file').click();
        break;
      case 'export-pptx':
        work(button, async () => {
          if (dirty || !deck.id) await save();
          const response = await fetch('/api/decks/' + deck.id + '/pptx');
          if (!response.ok) {
            const payload = await response.json().catch(() => null);
            throw new Error(payload?.error ?? 'Chưa xuất được tệp PowerPoint.');
          }
          const fileUrl = URL.createObjectURL(await response.blob());
          const link = document.createElement('a');
          link.href = fileUrl;
          const slug = (deck.title || 'bai-giang').trim().replace(/[\\/:*?"<>|]+/g, '-').slice(0, 80) || 'bai-giang';
          link.download = slug + '.pptx';
          link.click();
          setTimeout(() => URL.revokeObjectURL(fileUrl), 1000);
          show('Đã xuất tệp PowerPoint (.pptx).');
        });
        break;
      case 'rewrite': {
        if (deck.pptxSource) return;
        if (!auth.aiConfigured) return aiPanel.open();
        const mode = document.querySelector('#rewrite-mode').value;
        work(button, async () => {
          const rewritten = await api('/ai/rewrite', { method: 'POST', data: { mode, title: item.title, body: item.body } });
          if (deck.slides.length + rewritten.length - 1 > 40) throw new Error('Bài giảng sẽ vượt quá 40 slide.');
          const [first, ...rest] = rewritten;
          if (mode === 'notes') item.notes = first.notes;
          else {
            Object.assign(item, { title: first.title, body: first.body, notes: first.notes });
            if (item.powerPoint) item.powerPoint.show = false;
            if (rest.length) deck.slides.splice(index + 1, 0, ...rest);
            unapproveSources(item.id);
          }
          mark();
          render();
          show('Đã áp dụng bản nháp. Bạn có thể sửa trước khi lưu.');
        });
        break;
      }
      case 'ai-quiz': {
        if (!auth.aiConfigured) return aiPanel.open();
        if (item.quiz && !window.confirm('Thay quiz hiện tại bằng bản nháp AI?')) return;
        const selected = new Set(sources());
        const slides = deck.slides.filter((entry) => selected.has(entry.id)).map(({ id, title, body }) => ({ id, title, body }));
        work(button, async () => {
          item.quiz = await api('/ai/quiz', { method: 'POST', data: { slides } });
          mark();
          renderInspector();
        });
        break;
      }
      case 'manual-quiz':
        item.quiz = { question: '', options: ['', ''], correctIndex: 0, explanation: '', sourceIds: sources(), approved: false };
        mark();
        renderInspector();
        break;
      case 'approve':
        if (!item.quiz.question.trim() || !item.quiz.explanation.trim() || !item.quiz.sourceIds.length ||
            (item.quiz.multiple && !item.quiz.correctIndices?.length) ||
            item.quiz.options.some((option) => !option.trim()) ||
            new Set(item.quiz.options.map((option) => option.trim().toLowerCase())).size !== item.quiz.options.length) {
          return show('Điền câu hỏi, các lựa chọn khác nhau, ít nhất một đáp án đúng, giải thích và slide nguồn trước khi duyệt.', true);
        }
        item.quiz.approved = true;
        mark();
        approvalLabel();
        show('Quiz đã duyệt. Lưu bài để sử dụng trong phiên mới.');
        break;
      case 'remove-quiz':
        item.quiz = null;
        mark();
        renderInspector();
        break;
      case 'bank-save':
        work(button, async () => {
          if (dirty || !deck.id) await save();
          await api('/quiz-library', { method: 'POST', data: { deckId: deck.id, slideId: item.id } });
          show('Đã lưu câu hỏi vào ngân hàng.');
        });
        break;
      case 'more-option':
        item.quiz.options.push('');
        item.quiz.approved = false;
        mark();
        renderInspector();
        break;
      case 'less-option':
        item.quiz.options.pop();
        item.quiz.correctIndex = Math.min(item.quiz.correctIndex, item.quiz.options.length - 1);
        if (item.quiz.multiple) {
          item.quiz.correctIndices = (item.quiz.correctIndices ?? []).filter(i => i < item.quiz.options.length);
          if (!item.quiz.correctIndices.length) item.quiz.correctIndices = [0];
        }
        item.quiz.approved = false;
        mark();
        renderInspector();
        break;
    }
  });

  document.querySelector('#idea-form').onsubmit = (event) => {
    event.preventDefault();
    const data = Object.fromEntries(new FormData(event.currentTarget));
    data.count = Number(data.count);
    work(event.submitter, async () => {
      useNew(await api('/ai/slides', { method: 'POST', data }));
      document.querySelector('#idea-dialog').close();
      show('Đã tạo bài giảng nháp. Hãy kiểm tra và chỉnh sửa.');
    });
  };

  document.querySelector('#pptx-file').onchange = (event) => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (!/\.pptx$/i.test(file.name)) return show('Chọn tệp có đuôi .pptx.', true);
    if (file.size > 24 * 1024 * 1024) return show('Tệp PowerPoint vượt giới hạn 24 MiB.', true);
    const button = document.querySelector('[data-action="import"]');
    work(button, async () => {
      document.querySelector('#save-status').textContent = 'Đang đọc và dựng slide PowerPoint…';
      try {
        const result = await api('/import/pptx', { method: 'POST', file, signal: AbortSignal.timeout(90_000) });
        useNew({
          title: file.name.slice(0, -5).trim().slice(0, 160) || 'Bài giảng nhập',
          slides: result.slides,
          ...(result.pptxSource && { pptxSource: result.pptxSource })
        });
        show(!result.pptxSource
          ? `Đã nhập ${result.slides.length} slide. Bản xuất sẽ dùng mẫu PowerPoint cơ bản.`
          : result.originalLayout
          ? `Đã nhập ${result.slides.length} slide theo bố cục PowerPoint.`
          : result.layoutReason === 'quota'
            ? `Đã nhập ${result.slides.length} slide dạng chỉnh sửa vì kho hình ảnh đã gần đầy.`
            : `Đã nhập ${result.slides.length} slide dạng chỉnh sửa. Để giữ nguyên bố cục slide, hãy xuất sang PDF rồi chọn Nhập PDF.`);
      } finally {
        syncBadge();
      }
    });
  };

  document.querySelector('#pdf-file').onchange = (event) => {
    const file = event.target.files[0];
    event.target.value = '';
    if (!file) return;
    if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') return show('Chọn tệp có đuôi .pdf.', true);
    if (file.size > 24 * 1024 * 1024) return show('Tệp PDF vượt giới hạn 24 MiB.', true);
    const button = document.querySelector('[data-action="import-pdf"]');
    work(button, async () => {
      const status = document.querySelector('#save-status');
      status.textContent = 'Đang đọc tệp PDF…';
      try {
        const pages = await renderPdfSlides(file, (number, total) => {
          status.textContent = `Đang dựng trang PDF ${number} / ${total}…`;
        });
        status.textContent = 'Đang lưu các slide PDF…';
        const result = await api('/import/pdf', { method: 'POST', data: { pages }, signal: AbortSignal.timeout(90_000) });
        useNew({ title: file.name.replace(/\.pdf$/i, '').trim().slice(0, 160) || 'Bài giảng PDF', slides: result.slides });
        show(`Đã nhập ${result.slides.length} slide theo bố cục gốc từ PDF.`);
      } finally {
        syncBadge();
      }
    });
  };
  render();
}

function joinScreen(code = '') {
  shell(`<div class="gateway-wrap"><main class="gateway">
    <section class="gateway-intro"><div class="eyebrow">${icon('qr')}Giao diện sinh viên</div>
      <h1>Tham gia buổi học trực tiếp</h1>
      <p>Theo dõi slide trên điện thoại, trả lời câu hỏi trắc nghiệm, gửi phản hồi hiểu bài và đặt câu hỏi cho giảng viên theo thời gian thực.</p>
      <ul class="gateway-highlights">
        <li><span class="hl-badge">${icon('check')}</span><span>Xem lại các slide đã chiếu và quay về bài giảng bất cứ lúc nào</span></li>
        <li><span class="hl-badge">${icon('hand')}</span><span>Giơ tay phát biểu, gửi câu hỏi ẩn danh và tham gia hoạt động nhóm</span></li>
      </ul>
    </section>
    <form id="join-form" class="card gateway-form">
      <h2>Vào lớp học</h2>
      ${code ? `<p><span class="room-code">${enc(code)}</span></p><label>Tên hiển thị của bạn<input name="name" maxlength="50" autocomplete="nickname" placeholder="Ví dụ: Nguyễn Minh Anh" required></label>` :
        '<label>Mã phiên (6 ký tự)<input class="code-input" name="code" minlength="6" maxlength="6" pattern="[A-Za-z2-9]{6}" autocomplete="off" required placeholder="ABC234"></label>'}
      <button class="primary wide">${code ? 'Tham gia phiên học' : 'Tiếp tục'}</button>
    </form>
  </main></div>`);
  document.querySelector('#join-form').onsubmit = (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    if (!code) {
      location.href = '/join/' + String(data.get('code')).trim().toUpperCase();
      return;
    }
    setBusy(event.submitter, async () => {
      try {
        const { state } = await api('/rooms/' + code + '/join', { method: 'POST', data: { name: data.get('name') } });
        if (state === 'joined') await live(code, 'student');
        else waitingScreen(code, state);
      } catch (error) {
        show(error.message, true);
      }
    });
  };
}

function waitingScreen(code, state) {
  const messages = { waiting: 'Đang chờ giảng viên cho vào lớp.', rejected: 'Giảng viên đã từ chối yêu cầu tham gia.',
    ended: 'Phiên học đã kết thúc.' };
  shell(`<main class="gateway single"><section class="card"><h1>Phiên ${enc(code)}</h1>
    <p id="waiting-message" aria-live="polite">${messages[state]}</p><a class="button" href="/join">Nhập mã phiên khác</a></section></main>`);
  if (state !== 'waiting') return;
  const message = document.querySelector('#waiting-message');
  async function check() {
    try {
      const membership = await api('/rooms/' + code + '/membership');
      if (membership.joined) {
        await live(code, 'student');
        return;
      }
      if (membership.state !== 'waiting') return waitingScreen(code, membership.state === 'new' ? 'rejected' : membership.state);
    } catch {
      message.textContent = 'Đang kết nối lại phòng chờ…';
      setTimeout(check, 1500);
      return;
    }
    message.textContent = messages.waiting;
    setTimeout(check, 1000);
  }
  setTimeout(check, 1000);
}

const phaseNames = { ready: 'Sẵn sàng', open: 'Đang mở', closed: 'Đã đóng', published: 'Đã công bố' };
const phaseTones = { ready: '', open: 'success', closed: 'warning', published: '' };

function quizPanel(quiz, role, ended, { choice = null, choices = null, blocked = false } = {}) {
  if (!quiz) return role === 'host' ? '<p class="muted">Slide này chưa có quiz đã duyệt.</p>' : '';
  const showResults = role === 'host' || quiz.phase === 'published';
  const total = quiz.submissions ?? (quiz.counts?.reduce((sum, value) => sum + value, 0) ?? 0);
  const canVote = role === 'student' && quiz.phase === 'open' && quiz.myChoice === null && !ended;
  const multi = Boolean(quiz.multiple);
  const selectedSet = new Set(multi ? (choices ?? []) : (choice !== null ? [choice] : []));
  const correctSet = new Set(multi && quiz.correctIndices?.length ? quiz.correctIndices : [quiz.correctIndex]);
  const formatLetters = (list) => list.map(i => String.fromCharCode(65 + i)).join(', ');
  const mySelected = multi && Array.isArray(quiz.myChoices) ? quiz.myChoices : (quiz.myChoice !== null && quiz.myChoice !== undefined ? [quiz.myChoice] : []);
  const buttonActions = { ready: ['open', 'Mở quiz'], open: ['close', 'Đóng quiz'], closed: ['publish', 'Công bố kết quả'] };
  const action = role === 'host' && !ended ? buttonActions[quiz.phase] : null;
  return `<div class="quiz-panel">
    <div class="section-head"><h2>Quiz · Lượt ${quiz.number}</h2><span class="pill ${phaseTones[quiz.phase] ?? ''}">${phaseNames[quiz.phase]}</span></div>
    ${multi ? '<p class="pill">Chọn nhiều đáp án đúng</p>' : ''}
    <p class="quiz-title" data-math>${enc(quiz.question)}</p>
    ${showResults ? `<p class="muted">${total} lượt nộp</p>` : ''}
    <${canVote ? 'form id="quiz-answer-form"' : 'div'} class="quiz-choices">
    <div class="choices">${quiz.options.map((option, index) => {
      const letter = String.fromCharCode(65 + index);
      const answer = `<span class="choice-letter">${letter}</span><span data-math>${enc(option)}</span>`;
      if (canVote) return `<label class="choice selectable"><input type="${multi ? 'checkbox' : 'radio'}" name="quiz-choice" value="${index}"
        ${selectedSet.has(index) ? 'checked' : ''} ${blocked ? 'disabled' : ''}>${answer}</label>`;
      const count = showResults ? quiz.counts[index] : 0;
      const pct = total ? Math.round((count / total) * 100) : 0;
      return `<div class="choice ${showResults && correctSet.has(index) ? 'correct' : ''}">
        <div>${answer}${showResults ? `<span class="choice-count" aria-label="${count} lượt">${count}${total ? ' · ' + pct + '%' : ''}</span>` : ''}</div>
        ${showResults && total ? `<progress class="choice-bar" max="100" value="${pct}" aria-label="Tỷ lệ chọn đáp án ${letter}: ${pct}%"></progress>` : ''}
      </div>`;
    }).join('')}</div>
    ${canVote ? `<button class="primary" type="submit" ${!selectedSet.size || blocked ? 'disabled' : ''}>${icon('check')}Nộp đáp án</button></form>` : '</div>'}
    ${role === 'student' && mySelected.length ? `<p class="pill success">${icon('check')}Bạn đã chọn ${formatLetters(mySelected)}</p>` : ''}
    ${showResults && quiz.phase !== 'ready' ? `<p class="quiz-explanation"><strong>Đáp án ${formatLetters([...correctSet])}.</strong> <span data-math>${enc(quiz.explanation)}</span></p>` : ''}
    ${action ? `<button class="primary wide" data-host="${action[0]}">${action[1]}</button>` : ''}
  </div>`;
}

function sharePanel(state, role) {
  if (!state.showQr) return '';
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(new URL(state.joinUrl).hostname);
  return `<section class="share">
    <img width="136" height="136" alt="Mã QR tham gia phiên ${enc(state.code)}" src="/api/rooms/${enc(state.code)}/qr">
    <div><h2>Quét mã để vào lớp</h2><p><span class="room-code">${enc(state.code)}</span></p>
      <a href="${enc(state.joinUrl)}" ${role === 'host' ? 'target="_blank" rel="noopener"' : ''}>${enc(state.joinUrl)}</a>
      ${role === 'host' ? `<div class="actions share-actions"><button class="secondary" data-copy-join>${icon('copy')}Sao chép link</button></div>
        ${loopback ? '<p class="muted">Kết nối máy tính vào mạng nội bộ rồi mở lại Mo-NMPM.cmd để tạo QR cho điện thoại.</p>' : ''}` : ''}</div>
  </section>`;
}

async function copyJoinLink(url, link) {
  try {
    await navigator.clipboard.writeText(url);
    return true;
  } catch {
    const selection = window.getSelection();
    if (!link || !selection) return false;
    link.focus();
    const range = document.createRange();
    range.selectNodeContents(link);
    selection.removeAllRanges();
    selection.addRange(range);
    // LAN links can be served over HTTP, where Clipboard API is unavailable.
    try {
      if (!document.execCommand('copy')) return false;
      selection.removeAllRanges();
      return true;
    } catch {
      return false;
    }
  }
}

async function live(code, role) {
  const room = '/rooms/' + code;
  const query = '?role=' + role;
  let state = await api(room + '/view' + query);
  let lookingAt = null;
  let hostTask = null;
  let hostSynced = false;
  const hostBusy = () => Boolean(hostTask) && !hostSynced;
  let studentPending = false;
  let questionFilter = 'all';
  let questionSort = 'newest';
  let bankSelection = '';
  let inkTool = '';
  let stroke = null;
  let shownGroup = null;
  const imageBase = '/api' + room + '/media';
  const receiptKey = 'nmpm-quiz-pending:' + code;
  const prefillAttToken = role === 'student' ? (new URLSearchParams(location.search).get('att') ?? '').trim().toUpperCase().slice(0, 6) : '';
  let pendingQuiz = null;
  if (role === 'student') {
    try {
      const saved = JSON.parse(sessionStorage.getItem(receiptKey));
      if (typeof saved?.roundId === 'string' && Number.isInteger(saved.index) &&
        (Number.isInteger(saved.choice) || Array.isArray(saved.choices))) pendingQuiz = saved;
    } catch {
      // Private browsing can disable storage. The current tab still keeps the submission.
    }
  }
  let quizChoice;
  let confirmed;
  let sendingQuiz;
  let receipt;
  let connectionState = state.ended ? 'ended' : navigator.onLine ? 'connecting' : 'offline';
  const roleName = { host: 'Điều khiển trình chiếu', student: 'Theo dõi bài giảng', projector: 'Màn hình chiếu' }[role];
  document.title = state.title + ' · Lớp Học Live';

  if (role === 'host') {
    shell(`<main class="live-host">
      <div class="workspace-top"><div><div class="eyebrow">${roleName}</div><h1>${enc(state.title)}</h1><p id="connection" class="connection" role="status"></p></div>
        <div class="actions"><a class="button secondary" href="/project/${code}" target="_blank" rel="noopener">${icon('projector')}Mở màn hình chiếu</a>
          <button class="danger-outline" data-host="end" id="end-session">${icon('stop')}Kết thúc phiên</button>
          <details class="command-menu"><summary class="button quiet">Thêm</summary><div class="card command-menu-items">
            <a class="button" href="/studio">Về thư viện</a><a class="button" href="/report/${code}">${icon('report')}Báo cáo phiên</a>
          </div></details></div></div>
      <div class="host-grid">
        <section class="canvas-column">
          <div id="host-metrics" class="metrics"></div>
          <div class="section-head"><h2>Đang chiếu <span id="host-progress-label" class="pill"></span></h2><div id="navigation" class="actions"></div></div>
          <progress class="stage-progress" id="host-progress-bar" max="1" value="1" aria-label="Tiến độ bài giảng"></progress>
          <div id="stage"></div>
          <div id="host-notes" class="host-notes"></div>
          <div class="section-head slide-strip-head"><h2>Dàn ý bài giảng</h2></div><div id="live-strip" class="strip"></div>
        </section>
        <aside class="live-sidebar">
          <section class="card" id="host-share"></section>
          <section class="card" id="live-quiz"></section>
          <details class="card fold-section">
            <summary>Tương tác lớp học</summary>
            <section id="attendance-host" class="activity-stack"></section>
            <section id="live-poll-host" class="activity-stack"></section>
            <form class="activity-stack" id="poll-setup">
              <h2>Bình chọn nhanh & Đám mây từ</h2>
              <label>Loại hoạt động<select name="kind" id="poll-kind">
                <option value="wordcloud">Đám mây từ (Word Cloud)</option>
                <option value="poll">Bình chọn nhanh (Poll)</option>
              </select></label>
              <label>Câu hỏi<input name="prompt" maxlength="240" placeholder="VD: Một từ mô tả bài học hôm nay?" required></label>
              <label id="poll-options-wrap" hidden>Các phương án (mỗi dòng 1 phương án, 2–6 dòng)<textarea name="options" rows="3" placeholder="Rất rõ&#10;Tạm ổn&#10;Cần ví dụ thêm"></textarea></label>
              <button type="submit" class="secondary">${icon('play')}Mở tương tác nhanh</button>
            </form>
            <section aria-label="Vẽ trên slide"><h2>Vẽ trên slide</h2><div id="ink-tools" class="actions"></div></section>
            <section id="questions"></section>
            <section id="hands"></section>
            <section id="waiting"></section>
            <section id="exit-host" class="activity-stack"></section>
            <form class="activity-stack" id="exit-setup">
              <label>Câu hỏi cuối buổi<input name="prompt" maxlength="240" value="Phần nào em còn chưa rõ?" required></label>
              <button type="submit">Mở phiếu cuối buổi</button>
            </form>
            <form class="activity-stack" id="group-setup">
              <h2>Hoạt động nhóm</h2>
              <label>Đề bài<textarea name="task" maxlength="450" rows="2" required></textarea></label>
              <label>Số nhóm<input name="teams" type="number" min="2" max="12" value="2" required></label>
              <label>Thời gian (giây)<input name="seconds" type="number" min="10" max="1800" value="90" required></label>
              <button type="submit">Bắt đầu hoạt động nhóm</button>
            </form>
            <div id="group"></div>
          </details>
        </aside>
      </div>
    </main><dialog id="end-dialog" aria-labelledby="end-title"><form id="end-form" class="dialog-form">
      <h2 id="end-title">Kết thúc phiên học?</h2><p id="end-note" class="muted"></p>
      <div class="actions dialog-actions"><button type="button" id="cancel-end" autofocus>Tiếp tục dạy</button>
        <button class="danger" type="submit">Kết thúc và lưu</button></div>
    </form></dialog>`, `<span class="room-code">${code}</span>`);
  } else if (role === 'projector') {
    app.innerHTML = `<main class="projector">
      <div class="section-head"><h1>${enc(state.title)}</h1><div class="actions"><span class="room-code">${code}</span>
        <button type="button" id="fullscreen" aria-pressed="false">${icon('fullscreen')}Toàn màn hình</button></div></div>
      <p id="connection" class="connection" role="status"></p>
      <div id="stage"></div><div id="projection-extras"></div>
    </main>`;
  } else {
    shell(`<main class="student">
      <div class="section-head"><div><div class="eyebrow">${roleName}</div><h1>${enc(state.title)}</h1></div><span class="room-code">${code}</span></div>
      <p id="connection" class="connection" role="status"></p>
      <div id="stage"></div><div id="student-navigation" class="actions"></div>
      <section id="attendance-student"></section>
      <section id="live-poll-student"></section>
      <section id="public-question"></section><section id="live-quiz"></section>
      <section id="quiz-receipt" class="card" aria-label="Biên nhận quiz" hidden>
        <p role="status"></p><button id="retry-quiz" class="primary" type="button">Thử lại</button>
      </section>
      <div id="reactions"></div>
      <form id="exit-answer" class="card activity-stack" hidden>
        <h2>Phiếu cuối buổi</h2><label><span id="exit-prompt"></span><textarea name="message" maxlength="500" rows="3" required></textarea></label>
        <button class="primary" type="submit">Gửi phản hồi</button>
      </form>
      <p id="exit-confirmation" class="status-note" role="status" hidden>Đã gửi phiếu cuối buổi.</p>
      <section id="shared-questions" class="card"></section>
      <section id="group" class="card"></section>
      <form id="group-answer" class="card activity-stack" hidden>
        <label>Câu trả lời đại diện nhóm<textarea name="message" maxlength="600" rows="2" required></textarea></label>
        <button>Gửi câu trả lời nhóm</button>
      </form>
      <form id="ask-form" class="card">
        <label>Đặt câu hỏi cho giảng viên<textarea name="message" rows="2" maxlength="400" required></textarea></label>
        <button class="secondary">Gửi câu hỏi</button>
      </form>
    </main>`);
  }

  function draw() {
    if (role === 'host') {
      const n = state.slides.length;
      const blocked = state.ended || state.quiz?.phase === 'open';
      const next = state.slides[state.cursor + 1];
      const current = state.slides[state.cursor];
      document.querySelector('#end-session').disabled = blocked;
      update('#host-metrics', `<div class="metric-participants"><strong>${state.participants}</strong><span>đã tham gia</span></div>
        <div class="metric-understood"><strong>${state.reactions.understood}</strong><span>em hiểu</span></div>
        <div class="metric-unclear"><strong>${state.reactions.unclear}</strong><span>em chưa rõ</span></div>`);
      const progressLabel = document.querySelector('#host-progress-label');
      if (progressLabel) progressLabel.textContent = `${state.cursor + 1} / ${n}`;
      const progressBar = document.querySelector('#host-progress-bar');
      if (progressBar) { progressBar.max = Math.max(1, n); progressBar.value = state.cursor + 1; }
      update('#navigation', `<button data-host="navigate" data-value="${state.cursor - 1}" ${blocked || !state.cursor ? 'disabled' : ''}>${icon('prev')}Slide trước <kbd class="kbd">←</kbd></button>
        <button class="primary" data-host="navigate" data-value="${state.cursor + 1}" ${blocked || !next ? 'disabled' : ''}>Slide tiếp <kbd class="kbd">→</kbd>${icon('next')}</button>`);
      update('#stage', liveSlide(slideFace(current, state.cursor, n, imageBase)));
      update('#ink-tools', `<button data-ink-tool="pen" aria-pressed="${inkTool === 'pen'}" ${state.ended ? 'disabled' : ''}>${icon('pen')}Bút</button>
        <button data-ink-tool="highlight" aria-pressed="${inkTool === 'highlight'}" ${state.ended ? 'disabled' : ''}>${icon('highlight')}Tô sáng</button>
        <button data-host="ink-undo" ${state.ended || !state.ink.length ? 'disabled' : ''}>${icon('undo')}Hoàn tác</button>
        <button data-host="ink-clear" ${state.ended || !state.ink.length ? 'disabled' : ''}>${icon('trash')}Xóa nét</button>`);
      update('#host-notes', `<section class="card"><h3>Ghi chú riêng</h3><p class="notes">${enc(current.notes || 'Chưa có ghi chú cho slide này.')}</p></section>
        <section class="card"><h3>Slide tiếp theo</h3><p>${enc(next?.title ?? 'Đã đến cuối bài giảng')}</p></section>`);
      update('#live-strip', state.slides.map((entry, index) => `<button class="thumb ${index === state.cursor ? 'selected' : ''}" data-host="navigate" data-value="${index}" ${blocked || index > state.revealed + 1 ? 'disabled' : ''}>
        <span class="thumb-index">${String(index + 1).padStart(2, '0')}</span><span>${enc(entry.title)}</span></button>`).join(''));
      update('#host-share', `<div class="section-head"><h2>Tham gia phiên</h2><button data-host="qr" ${state.ended ? 'disabled' : ''}>${icon('qr')}${state.showQr ? 'Ẩn QR' : 'Hiện QR'}</button></div>
        ${sharePanel(state, 'host') || `<p class="muted">${state.ended ? 'Phiên đã kết thúc.' : 'Mã phiên ' + code}</p>`}`);
      update('#live-quiz', quizPanel(state.quiz, role, state.ended) + quizHistory(state.quizHistory) + quizBank(state, bankSelection));
      update('#attendance-host', attendancePanel(state.attendance, code, 'host', state.ended));
      update('#live-poll-host', livePollPanel(state.poll, 'host', state.ended));
      document.querySelector('#poll-setup').hidden = state.ended || Boolean(state.poll?.open);
      update('#questions', questionQueue(state.questions, questionFilter, questionSort, state.ended));
      update('#hands', handQueue(state.hands, state.ended));
      update('#waiting', waitingQueue(state));
      document.querySelector('#exit-setup').hidden = state.ended || Boolean(state.exitTicket);
      const ticket = state.exitTicket;
      update('#exit-host', ticket ? `<h2>Phiếu cuối buổi</h2><p>${enc(ticket.prompt)}</p><p class="muted">${ticket.count} phản hồi</p>
        ${ticket.open && !state.ended ? '<button data-host="exit-close">Đóng phiếu</button>' : '<p class="muted">Đã đóng phiếu</p>'}` : '<h2>Phiếu cuối buổi</h2>');
      document.querySelector('#group-setup').hidden = state.ended || Boolean(state.group?.open);
      update('#group', groupPanel(state.group, role));
    } else if (role === 'projector') {
      update('#stage', liveSlide(slideFace(state.current, state.cursor, state.totalSlides, imageBase)));
      update('#projection-extras', `${state.ended ? '<p class="card">Phiên học đã kết thúc.</p>' : sharePanel(state, role)}
        ${attendancePanel(state.attendance, code, 'projector', state.ended)}
        ${livePollPanel(state.poll, 'projector', state.ended)}
        ${state.quiz ? quizPanel(state.quiz, role, state.ended) + quizHistory(state.quizHistory) : ''}
        ${state.group?.open ? '<section>' + groupPanel(state.group, role) + '</section>' : ''}
        ${state.publicQuestion ? `<section class="card spotlight-question"><div class="eyebrow">Câu hỏi từ lớp</div><p>${enc(state.publicQuestion)}</p></section>` : ''}`);
    } else {
      const shown = lookingAt ?? state.cursor;
      const entry = state.slides[shown] ?? state.current;
      update('#stage', liveSlide(slideFace(entry, shown, state.totalSlides, imageBase)));
      update('#student-navigation', `<button data-browse="${shown - 1}" ${!shown ? 'disabled' : ''}>${icon('prev')}Slide trước</button>
        ${lookingAt !== null ? '<button class="secondary" data-browse="live">Về bài giảng</button>' : '<span class="pill success">Đang theo dõi trực tiếp</span>'}
        <button data-browse="${shown + 1}" ${shown >= state.slides.length - 1 ? 'disabled' : ''}>Slide sau${icon('next')}</button>`);
      update('#attendance-student', attendancePanel(state.attendance, code, 'student', state.ended, prefillAttToken));
      update('#live-poll-student', livePollPanel(state.poll, 'student', state.ended));
      update('#public-question', state.publicQuestion ? `<div class="card spotlight-question"><div class="eyebrow">Câu hỏi từ lớp</div><p>${enc(state.publicQuestion)}</p></div>` : '');
      const quiz = state.quiz && confirmed?.roundId === state.quiz.id
        ? { ...state.quiz, myChoice: confirmed.choice, ...(confirmed.choices ? { myChoices: confirmed.choices } : {}) } : state.quiz;
      const activePending = pendingQuiz && pendingQuiz.roundId === quiz?.id;
      const activeSend = sendingQuiz && sendingQuiz.roundId === quiz?.id;
      const activeReceipt = receipt && receipt.roundId === quiz?.id ? receipt.text : '';
      update('#live-quiz', quiz ? quizPanel(quiz, role, state.ended, {
        choice: quizChoice?.roundId === quiz.id ? quizChoice.choice : null,
        choices: quizChoice?.roundId === quiz.id ? quizChoice.choices : null,
        blocked: Boolean(activePending || activeSend || connectionState !== 'online')
      }) + quizHistory(state.quizHistory) : '');
      const receiptNode = document.querySelector('#quiz-receipt');
      receiptNode.hidden = !activePending && !activeReceipt;
      const receiptText = activePending
        ? activeSend ? 'Đang gửi đáp án…' : 'Chưa xác nhận đã nộp. Thử lại khi có kết nối.'
        : activeReceipt;
      const receiptStatus = receiptNode.querySelector('[role="status"]');
      if (receiptStatus.textContent !== receiptText) receiptStatus.textContent = receiptText;
      const retry = document.querySelector('#retry-quiz');
      retry.hidden = !activePending;
      retry.disabled = Boolean(activeSend) || connectionState !== 'online';
      const ticket = state.exitTicket;
      document.querySelector('#exit-answer').hidden = !ticket?.open || ticket.submitted || state.ended;
      document.querySelector('#exit-prompt').textContent = ticket?.prompt ?? '';
      document.querySelector('#exit-confirmation').hidden = !ticket?.submitted;
      update('#reactions', state.ended ? '<p class="card">Phiên học đã kết thúc.</p>' : lookingAt !== null ? '' : `<div class="actions">
        <button data-student="reaction" data-value="understood" aria-pressed="${state.myReaction === 'understood'}">${icon('thumbUp')}<span>Em hiểu</span></button>
        <button data-student="reaction" data-value="unclear" aria-pressed="${state.myReaction === 'unclear'}">${icon('help')}<span>Em chưa rõ</span></button>
        <button data-student="hand" data-enabled="${!state.handRaised}" aria-pressed="${state.handRaised}">${icon('hand')}<span>${state.handRaised ? 'Hạ tay' : 'Giơ tay'}</span></button></div>`);
      document.querySelector('#ask-form').hidden = state.ended;
      update('#shared-questions', sharedQuestions(state.questions, state.ended));
      update('#group', groupPanel(state.group, role));
      const groupForm = document.querySelector('#group-answer');
      if (shownGroup !== state.group?.id) {
        groupForm.reset();
        shownGroup = state.group?.id;
      }
      groupForm.hidden = Boolean(state.ended || !state.group?.open || !state.group.team || state.group.answer);
    }
    renderInk();
    tickGroupClocks();
    renderMathIn(app);
  }

  function renderInk() {
    const saved = role === 'student' && lookingAt !== null && lookingAt !== state.cursor ? [] : state.ink;
    const preview = stroke?.index === state.cursor ? [...saved, stroke] : saved;
    drawInk(preview, role === 'host' && inkTool && !state.ended);
  }

  function sendHost(data, button) {
    if (hostBusy() || state.ended || !button || button.disabled) return;
    const previous = hostTask;
    hostSynced = false;
    const task = setBusy(button, async () => {
      if (previous) await previous;
      if (state.ended) return false;
      await api(room + '/host', { method: 'POST', data });
      if (data.action === 'quiz-save') show('Đã lưu câu hỏi vào ngân hàng.');
      return true;
    });
    if (!task) return;
    hostTask = task;
    return task.finally(() => {
      if (hostTask === task) hostTask = null;
    });
  }

  function storePending(submission) {
    pendingQuiz = submission;
    try {
      if (submission) sessionStorage.setItem(receiptKey, JSON.stringify(submission));
      else sessionStorage.removeItem(receiptKey);
    } catch {
      // Keep the pending submission in memory until the server confirms it.
    }
  }

  function confirmQuiz(roundId, choice, choices) {
    confirmed = { roundId, choice, ...(choices ? { choices } : {}) };
    storePending(null);
    const letters = (choices?.length ? choices : [choice]).map(i => String.fromCharCode(65 + i)).join(', ');
    receipt = { roundId, text: 'Máy chủ đã nhận đáp án ' + letters + '.' };
  }

  function reconcilePending() {
    if (!pendingQuiz) return;
    if (state.quiz?.id === pendingQuiz.roundId && Number.isInteger(state.quiz.myChoice)) {
      confirmQuiz(state.quiz.id, state.quiz.myChoice, state.quiz.myChoices);
    } else if (state.ended || state.quiz?.id !== pendingQuiz.roundId) {
      storePending(null);
    }
  }

  async function submitQuiz(submission) {
    if (sendingQuiz?.roundId === submission.roundId || state.quiz?.id !== submission.roundId || connectionState !== 'online') return;
    sendingQuiz = submission;
    storePending(submission);
    draw();
    try {
      await api(room + '/student', {
        method: 'POST', data: { action: 'answer', ...submission }, signal: AbortSignal.timeout(8000)
      });
      if (pendingQuiz === submission) confirmQuiz(submission.roundId, submission.choice, submission.choices);
    } catch (error) {
      if (pendingQuiz === submission && error.status >= 400 && error.status < 500) {
        storePending(null);
        receipt = { roundId: submission.roundId, text: error.message };
      }
    } finally {
      if (sendingQuiz === submission) sendingQuiz = undefined;
      draw();
    }
  }

  if (role === 'host') {
    const dialog = document.querySelector('#end-dialog');
    document.querySelector('#cancel-end').onclick = () => dialog.close();
    document.querySelector('#end-form').onsubmit = async event => {
      event.preventDefault();
      if (await sendHost({ action: 'end' }, event.submitter)) dialog.close();
    };
    const exit = document.querySelector('#exit-setup');
    exit.onsubmit = event => {
      event.preventDefault();
      sendHost({ action: 'exit-open', prompt: exit.elements.prompt.value }, event.submitter);
    };
    const pollSetup = document.querySelector('#poll-setup');
    const pollKind = document.querySelector('#poll-kind');
    const pollOptionsWrap = document.querySelector('#poll-options-wrap');
    const syncPollOptions = () => {
      const isPoll = pollKind.value === 'poll';
      pollOptionsWrap.hidden = !isPoll;
      pollSetup.elements.options.required = isPoll;
    };
    pollKind.onchange = syncPollOptions;
    syncPollOptions();
    pollSetup.onsubmit = event => {
      event.preventDefault();
      const kind = pollKind.value;
      const prompt = pollSetup.elements.prompt.value;
      const options = kind === 'poll'
        ? pollSetup.elements.options.value.split(/\r?\n/).map(s => s.trim()).filter(Boolean)
        : [];
      sendHost({ action: 'poll-start', kind, prompt, options }, event.submitter)?.then(ok => {
        if (ok) pollSetup.reset();
        syncPollOptions();
      });
    };
    app.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || dialog.open ||
        event.target.closest('input, textarea, select, summary, [contenteditable="true"]')) return;
      const direction = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0;
      if (!direction) return;
      const button = document.querySelector('#navigation [data-value="' + (state.cursor + direction) + '"]');
      if (!button || button.disabled) return;
      event.preventDefault();
      button.click();
    });
    const point = (event, layer) => {
      const box = layer.getBoundingClientRect();
      return [[event.clientX - box.left, box.width], [event.clientY - box.top, box.height]]
        .map(([position, dimension]) => Math.round(Math.max(0, Math.min(1, position / dimension)) * 1000));
    };
    app.addEventListener('pointerdown', event => {
      const layer = event.target.closest('.ink-enabled');
      if (!layer || !event.isPrimary || event.button !== 0 || !inkTool) return;
      event.preventDefault();
      layer.setPointerCapture(event.pointerId);
      stroke = { tool: inkTool, points: [point(event, layer)], index: state.cursor, pointer: event.pointerId };
    });
    app.addEventListener('pointermove', event => {
      if (!stroke || stroke.pointer !== event.pointerId || stroke.index !== state.cursor) return;
      const layer = event.target.closest('.ink-enabled');
      if (!layer) return;
      const next = point(event, layer);
      const previous = stroke.points.at(-1);
      if (Math.hypot(next[0] - previous[0], next[1] - previous[1]) < 4) return;
      if (stroke.points.length < 120) stroke.points.push(next);
      else stroke.points[119] = next;
      renderInk();
    });
    function finishStroke(event, commit) {
      if (!stroke || stroke.pointer !== event.pointerId) return;
      const { tool, points, index } = stroke;
      stroke = null;
      if (!commit || state.ended || index !== state.cursor) return renderInk();
      const layer = document.querySelector('.ink-layer');
      const last = point(event, layer);
      if (points.length < 120) points.push(last);
      else points[119] = last;
      api(room + '/host', { method: 'POST', data: { action: 'ink', tool, points, index } })
        .catch(error => { renderInk(); show(error.message, true); });
    }
    app.addEventListener('pointerup', event => finishStroke(event, true));
    app.addEventListener('pointercancel', event => finishStroke(event, false));
    app.addEventListener('lostpointercapture', event => finishStroke(event, false));
  }

  const connection = document.querySelector('#connection');
  const connectionLabels = {
    connecting: 'Đang kết nối…', online: 'Đang trực tuyến', offline: 'Mất kết nối mạng',
    reconnecting: 'Đang kết nối lại…', ended: 'Phiên đã kết thúc · Báo cáo đã lưu'
  };
  function showConnection(next) {
    connectionState = next;
    connection.dataset.state = next;
    connection.textContent = connectionLabels[next];
  }
  let stream;
  const clock = state.ended ? null : setInterval(tickGroupClocks, 300);
  function receiveState({ data }) {
    const previousCursor = state.cursor;
    state = JSON.parse(data);
    hostSynced = true;
    if (state.cursor !== previousCursor) { bankSelection = ''; stroke = null; }
    if (lookingAt === state.cursor) lookingAt = null;
    reconcilePending();
    showConnection(state.ended ? 'ended' : 'online');
    if (state.ended) { stream.close(); clearInterval(clock); }
    draw();
  }
  function connect() {
    stream?.close();
    stream = new EventSource('/api' + room + '/events' + query);
    stream.addEventListener('state', receiveState);
    stream.onerror = () => {
      if (!state.ended) {
        showConnection(navigator.onLine ? 'reconnecting' : 'offline');
        draw();
      }
    };
  }
  reconcilePending();
  showConnection(connectionState);
  if (!state.ended) connect();
  window.addEventListener('offline', () => {
    if (state.ended) return;
    stream?.close();
    showConnection('offline');
    draw();
  });
  window.addEventListener('online', () => {
    if (state.ended) return;
    showConnection('reconnecting');
    draw();
    connect();
  });
  window.addEventListener('pagehide', (event) => {
    if (!event.persisted) { stream?.close(); clearInterval(clock); }
  });

  const fullscreen = document.querySelector('#fullscreen');
  if (fullscreen) {
    fullscreen.hidden = !document.fullscreenEnabled;
    fullscreen.onclick = () => {
      const task = document.fullscreenElement ? document.exitFullscreen() : document.querySelector('.projector').requestFullscreen();
      task.catch(() => show('Trình duyệt chưa thể chuyển sang toàn màn hình.', true));
    };
    document.addEventListener('fullscreenchange', () => {
      const active = Boolean(document.fullscreenElement);
      fullscreen.setAttribute('aria-pressed', String(active));
      fullscreen.innerHTML = icon('fullscreen') + (active ? 'Thoát toàn màn hình' : 'Toàn màn hình');
    });
  }

  app.onchange = ({ target }) => {
    if (target.name === 'quiz-choice' && state.quiz) {
      if (state.quiz.multiple) {
        const selected = [...target.form.querySelectorAll('input[name="quiz-choice"]:checked')].map(el => Number(el.value)).sort((a, b) => a - b);
        quizChoice = { roundId: state.quiz.id, choice: selected[0] ?? 0, choices: selected };
        target.form.querySelector('[type="submit"]').disabled = !selected.length;
      } else {
        quizChoice = { roundId: state.quiz.id, choice: Number(target.value) };
        target.form.querySelector('[type="submit"]').disabled = false;
      }
    } else if (target.id === 'question-filter') { questionFilter = target.value; draw(); }
    else if (target.id === 'question-sort') { questionSort = target.value; draw(); }
    else if (target.id === 'quiz-bank') {
      bankSelection = target.value;
      document.querySelector('[data-host="quiz-select"]').disabled = !bankSelection;
    } else if (target.dataset.questionStatus && !hostBusy()) {
      const previous = hostTask;
      hostSynced = false;
      target.disabled = true;
      const task = Promise.resolve(previous)
        .then(() => api(room + '/host', { method: 'POST', data: { action: 'question-status', id: Number(target.dataset.questionStatus), status: target.value } }))
        .catch(error => { show(error.message, true); target.value = state.questions.find(q => q.id === Number(target.dataset.questionStatus))?.status ?? 'pending'; })
        .finally(() => {
          if (hostTask === task) hostTask = null;
          target.disabled = false;
        });
      hostTask = task;
    }
  };

  app.onclick = (event) => {
    const button = event.target.closest('button');
    if (!button) return;
    if (button.id === 'retry-quiz' && pendingQuiz) {
      void submitQuiz(pendingQuiz);
    } else if (button.dataset.pollChoice !== undefined && !studentPending && !state.ended) {
      studentPending = true;
      setBusy(button, async () => {
        await api(room + '/student', {
          method: 'POST',
          data: { action: 'poll-answer', pollId: Number(button.dataset.pollId), choice: Number(button.dataset.pollChoice) }
        });
        show('Đã gửi bình chọn.');
      })?.finally(() => { studentPending = false; });
    } else if (button.hasAttribute('data-copy-join')) {
      copyJoinLink(state.joinUrl, document.querySelector('#host-share .share a')).then((copied) =>
        show(copied ? 'Đã sao chép link tham gia.' : 'Link đã được chọn. Nhấn Ctrl+C để sao chép.'));
    } else if (button.dataset.inkTool) {
      inkTool = inkTool === button.dataset.inkTool ? '' : button.dataset.inkTool;
      draw();
      if (inkTool && matchMedia('(max-width: 650px)').matches) document.querySelector('#stage').scrollIntoView({ block: 'start' });
    } else if (button.hasAttribute('data-browse')) {
      if (button.dataset.browse === 'live') {
        lookingAt = null;
      } else {
        const target = Math.max(0, Math.min(state.slides.length - 1, Number(button.dataset.browse)));
        lookingAt = target === state.cursor ? null : target;
      }
      draw();
    } else if (button.dataset.host && !hostBusy() && !state.ended) {
      const { host: action, value, enabled } = button.dataset;
      if (action === 'end') {
        document.querySelector('#end-note').textContent = state.closeAfterSession
          ? 'Báo cáo sẽ được lưu. NMPM tự đóng CMD sau khi mọi phiên đang dùng kết thúc.'
          : 'Báo cáo sẽ được lưu và lớp sẽ ngừng nhận tương tác.';
        document.querySelector('#end-dialog').showModal();
        return;
      }
      const data = { action: action === 'quiz-retry' ? 'quiz-select' : action,
        index: action === 'navigate' ? Number(value) : state.cursor, show: !state.showQr,
        id: value ? Number(value) : null, studentId: value, enabled: enabled === 'true', roundId: state.quiz?.id ?? null };
      if (action === 'quiz-select') data.libraryId = bankSelection;
      sendHost(data, button);
    } else if (button.dataset.student && !studentPending && !state.ended) {
      const { student: action, value, enabled } = button.dataset;
      studentPending = true;
      const data = { action, index: state.cursor, kind: value, choice: Number(value),
        roundId: state.quiz?.id, id: Number(value), enabled: enabled === 'true' };
      setBusy(button, async () => {
        await api(room + '/student', { method: 'POST', data });
      })?.finally(() => { studentPending = false; });
    }
  };

  if (role === 'student') {
    app.addEventListener('submit', event => {
      if (event.target.id === 'attendance-form') {
        event.preventDefault();
        const form = event.target;
        setBusy(event.submitter, async () => {
          await api(room + '/student', {
            method: 'POST',
            data: { action: 'attendance-checkin', studentCode: form.elements.studentCode.value, token: form.elements.token.value }
          });
          show('Đã xác nhận điểm danh thành công.');
        });
        return;
      }
      if (event.target.id === 'wordcloud-form') {
        event.preventDefault();
        const form = event.target;
        setBusy(event.submitter, async () => {
          await api(room + '/student', {
            method: 'POST',
            data: { action: 'poll-answer', pollId: Number(form.dataset.pollId), text: form.elements.text.value }
          });
          form.reset();
          show('Đã gửi từ khóa lên đám mây từ.');
        });
        return;
      }
      if (event.target.id !== 'quiz-answer-form') return;
      event.preventDefault();
      if (state.quiz?.phase === 'open' && quizChoice?.roundId === state.quiz.id && pendingQuiz?.roundId !== state.quiz.id) {
        if (state.quiz.multiple && !quizChoice.choices?.length) return;
        void submitQuiz({ ...quizChoice, index: state.cursor });
      }
    });
    const form = document.querySelector('#exit-answer');
    form.onsubmit = event => {
      event.preventDefault();
      setBusy(event.submitter, async () => {
        await api(room + '/student', { method: 'POST', data: { action: 'exit-answer', message: form.elements.message.value } });
        form.reset();
        show('Đã gửi phiếu cuối buổi.');
      });
    };
  }

  const ask = document.querySelector('#ask-form');
  if (ask) ask.onsubmit = (event) => {
    event.preventDefault();
    const message = new FormData(ask).get('message');
    setBusy(event.submitter, async () => {
      await api(room + '/student', { method: 'POST', data: { action: 'question', message } });
      ask.reset();
      show('Đã gửi câu hỏi cho giảng viên.');
    });
  };
  const groupSetup = document.querySelector('#group-setup');
  if (groupSetup) groupSetup.onsubmit = event => {
    event.preventDefault();
    const values = new FormData(groupSetup);
    sendHost({ action: 'group-start', task: values.get('task'), teams: Number(values.get('teams')), seconds: Number(values.get('seconds')) }, event.submitter);
  };
  const groupAnswer = document.querySelector('#group-answer');
  if (groupAnswer) groupAnswer.onsubmit = event => {
    event.preventDefault();
    const message = new FormData(groupAnswer).get('message');
    setBusy(event.submitter, async () => {
      await api(room + '/student', { method: 'POST', data: { action: 'group-answer', id: state.group.id, message } });
      groupAnswer.reset();
      show('Nhóm đã nộp câu trả lời.');
    });
  };
  draw();
}

async function main() {
  const [, page, code, sub] = location.pathname.split('/');
  if (page === 'project') {
    try { return await live(code, 'projector'); }
    catch (error) {
      if (error.status !== 401) throw error;
      const auth = await api('/auth');
      return renderTeacherAccess({ register: auth.needsSetup, canRestore: auth.canRestore, inviteRequired: auth.inviteRequired, sso: auth.sso });
    }
  }
  if (page === 'join') {
    if (code) {
      const membership = await api('/rooms/' + code + '/membership');
      if (membership.joined) return live(code, 'student');
      if (membership.state !== 'new') return waitingScreen(code, membership.state);
    }
    return joinScreen(code);
  }
  const auth = await api('/auth');
  if (!auth.teacher) return renderTeacherAccess({ register: page === 'register' || (page !== 'login' && auth.needsSetup),
    canRestore: auth.canRestore, inviteRequired: auth.inviteRequired, sso: auth.sso });
  if (page === 'host') return live(code, 'host');
  if (page === 'courses') return coursesPage({ shell, api, show, setBusy });
  if (page === 'course' && code) return courseDetailPage(code, { shell, api, show, setBusy });
  if (page === 'admin') {
    if (!auth.isAdmin) throw new Error('Chỉ tài khoản quản trị trường mới mở được trang này.');
    return adminPage({ shell, api, show, setBusy });
  }
  if (page === 'billing') {
    if (!auth.isAdmin) throw new Error('Chỉ tài khoản quản trị trường mới mở được trang này.');
    if (code === 'pay' && sub) return billingPayPage(sub, { shell, api, show, setBusy });
    return billingPage({ shell, api, show, setBusy });
  }
  if (page === 'reports') {
    const finished = await api('/rooms?ended=1');
    return shell(`<main class="live-host"><section class="card"><h1>Báo cáo buổi học</h1>
      <div class="session-list">${reportLinks(finished)}</div></section></main>`,
    '<a class="button" href="/studio">Về thư viện</a>');
  }
  if (page === 'report') {
    const path = '/rooms/' + code + '/report';
    shell(reportMarkup(await api(path), '/api' + path + '-csv'), '<a class="button" href="/studio">Về thư viện</a>');
    const summaryBtn = document.querySelector('#run-ai-summary');
    if (summaryBtn) {
      summaryBtn.onclick = () => setBusy(summaryBtn, async () => {
        const result = await api('/rooms/' + code + '/ai-summary', { method: 'POST', data: {} });
        const box = document.querySelector('#ai-summary-output');
        box.hidden = false;
        box.innerHTML = `<div class="section-head"><h3>${enc(result.headline)}</h3><span class="pill ai">${icon('sparkle')}Tóm tắt AI</span></div>
          <div class="review-grid">
            <div><h3>Điểm lớp hay vướng</h3><ul class="review-list">${result.strugglingPoints.map(p => `<li>${enc(p)}</li>`).join('')}</ul></div>
            ${result.questionThemes.length ? `<div><h3>Chủ đề câu hỏi chính</h3><ul class="review-list">${result.questionThemes.map(p => `<li>${enc(p)}</li>`).join('')}</ul></div>` : ''}
            <div><h3>Gợi ý giảng lại</h3><ul class="review-list">${result.teachingActions.map(p => `<li>${enc(p)}</li>`).join('')}</ul></div>
          </div>`;
        show('Đã tạo bản tóm tắt phản hồi bằng AI.');
      });
    }
    return;
  }
  return studio(auth);
}

main().catch((error) => {
  shell(`<main class="gateway single"><section class="card"><h1>Không mở được trang</h1><p>${enc(error.message)}</p>
    <a class="button secondary" href="/join">Nhập mã phiên</a></section></main>`);
});
