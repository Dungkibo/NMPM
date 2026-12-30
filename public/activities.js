export const enc = (value = '') => String(value).replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
})[char]);

const iconPaths = {
  brand: '<path d="M2 7.5 12 3l10 4.5-10 4.5Z"/><path d="M6 10.5V16c0 1.8 2.7 3 6 3s6-1.2 6-3v-5.5"/><path d="M22 8v6"/>',
  play: '<polygon points="6 4 20 12 6 20 6 4"/>',
  save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2Z"/><path d="M17 21v-8H7v8"/><path d="M7 3v5h8"/>',
  pdf: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6"/><path d="M8 15h8"/><path d="M8 12h4"/>',
  ppt: '<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M12 16v4"/><path d="M8 20h8"/>',
  sparkle: '<path d="m12 3 1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9Z"/><path d="M19 3v3"/><path d="M20.5 4.5h-3"/>',
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/>',
  projector: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8"/><path d="M12 17v4"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2"/>',
  prev: '<path d="m15 18-6-6 6-6"/>',
  next: '<path d="m9 18 6-6-6-6"/>',
  qr: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><path d="M14 14h3v3h-3z"/><path d="M18 18h3v3h-3z"/>',
  copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  pen: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  highlight: '<path d="m9 11-6 6v3h9l3-3"/><path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"/>',
  undo: '<path d="M3 7v6h6"/><path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  thumbUp: '<path d="M7 10v12"/><path d="M15 5.88 14 10h5.83a2 2 0 0 1 1.92 2.56l-2.33 8A2 2 0 0 1 17.5 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.76a2 2 0 0 0 1.79-1.11L12 2a3.13 3.13 0 0 1 3 3.88Z"/>',
  help: '<circle cx="12" cy="12" r="10"/><path d="M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3"/><path d="M12 17h.01"/>',
  hand: '<path d="M18 11V6a2 2 0 0 0-4 0"/><path d="M14 10V4a2 2 0 0 0-4 0v2"/><path d="M10 10.5V6a2 2 0 0 0-4 0v8"/><path d="M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.8 0-4.5-.9-5.9-2.3L3.3 16.9a2 2 0 0 1 2.8-2.8L8 16"/>',
  fullscreen: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><path d="m7 10 5 5 5-5"/><path d="M12 15V3"/>',
  settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 0 1 0 4h-.09c-.66 0-1.25.4-1.51 1Z"/>',
  logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5"/><path d="M21 12H9"/>',
  report: '<path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/>',
  backup: '<path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16"/><path d="M16 16h5v5"/>',
  user: '<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>'
};

export const icon = (name, size = '') =>
  `<svg class="ico${size ? ' ' + size : ''}" viewBox="0 0 24 24" aria-hidden="true">${iconPaths[name] ?? ''}</svg>`;

const questionStatus = { pending: 'Chưa trả lời', later: 'Để cuối buổi', answered: 'Đã trả lời' };
const filters = [['all', 'Tất cả'], ...Object.entries(questionStatus)];
const percent = ({ correct, submissions }) => submissions ? Math.round(100 * correct / submissions) + '%' : '—';
const scoreTone = ({ correct, submissions }) => {
  if (!submissions) return '';
  const ratio = correct / submissions;
  return ratio >= 0.7 ? 'success' : ratio >= 0.4 ? 'warning' : 'danger';
};
const selectOption = (value, label, selected) =>
  `<option value="${enc(value)}" ${selected === value ? 'selected' : ''}>${enc(label)}</option>`;

export function questionQueue(questions, filter, sort, ended) {
  const visible = questions.filter(q => filter === 'all' || q.status === filter)
    .sort((a, b) => (sort === 'votes' ? b.votes - a.votes : 0) || b.id - a.id);
  return `<div class="section-head"><h2>Hàng đợi câu hỏi</h2><span class="pill">${questions.length}</span></div>
    <div class="activity-filters">
      <label>Trạng thái<select id="question-filter">${filters.map(([id, label]) => selectOption(id, label, filter)).join('')}</select></label>
      <label>Sắp xếp<select id="question-sort">${selectOption('newest', 'Mới nhất', sort)}${selectOption('votes', 'Nhiều bình chọn', sort)}</select></label>
    </div>
    ${visible.map(q => `<div class="class-question"><div class="section-head"><strong>${enc(q.name)}</strong>
      <span class="pill">${q.votes} bình chọn</span></div><p>${enc(q.message)}</p>
      <label>Trạng thái<select data-question-status="${q.id}" ${ended ? 'disabled' : ''}>
        ${Object.entries(questionStatus).map(([id, label]) => selectOption(id, label, q.status)).join('')}
      </select></label>
      <div class="actions question-actions">
        <button data-host="question-list" data-value="${q.id}" data-enabled="${!q.listed}" ${ended ? 'disabled' : ''}>${q.listed ? 'Ẩn khỏi danh sách lớp' : 'Duyệt cho lớp bình chọn'}</button>
        <button class="${q.public ? 'secondary' : ''}" data-host="question" data-value="${q.public ? '' : q.id}" ${ended ? 'disabled' : ''}>${icon('projector')}${q.public ? 'Gỡ khỏi màn chiếu' : 'Chiếu câu hỏi'}</button>
      </div></div>`).join('') || '<p class="muted">Chưa có câu hỏi ở trạng thái này.</p>'}`;
}

export function sharedQuestions(questions, ended) {
  if (!questions.length) return '';
  const ordered = [...questions].sort((a, b) => b.votes - a.votes || b.id - a.id);
  return `<div class="section-head"><h2>Câu hỏi của lớp</h2><span class="pill">${ordered.length}</span></div>${ordered.map(q => `<div class="class-question">
    <p>${enc(q.message)}</p><div class="actions"><span class="pill ${q.status === 'answered' ? 'success' : ''}">${questionStatus[q.status]}</span>
    <button data-student="question-vote" data-value="${q.id}" data-enabled="${!q.voted}" aria-pressed="${Boolean(q.voted)}"
      ${ended ? 'disabled' : ''}>${icon('thumbUp')}Em cũng muốn hỏi · ${q.votes}</button></div></div>`).join('')}`;
}

export function handQueue(hands, ended) {
  return `<div class="section-head"><h2>Giơ tay phát biểu</h2><span class="pill ${hands.length ? 'warning' : ''}">${hands.length}</span></div>${hands.length ? `<ol class="activity-list">${hands.map(hand => `<li>
    <span>${enc(hand.name)}</span><button data-host="hand-lower" data-value="${enc(hand.id)}" ${ended ? 'disabled' : ''}>Hạ tay</button></li>`).join('')}</ol>`
    : '<p class="muted">Chưa có ai giơ tay.</p>'}`;
}

export function waitingQueue(state) {
  return `<div class="section-head"><h2>Phòng chờ</h2><button class="${state.waitingEnabled ? 'secondary' : ''}" data-host="waiting-toggle" data-enabled="${!state.waitingEnabled}" ${state.ended ? 'disabled' : ''}>
    ${state.waitingEnabled ? 'Tắt phòng chờ' : 'Bật phòng chờ'}</button></div>
    ${state.waitingEnabled ? '<p class="muted">Mở màn hình chiếu từ trình duyệt đã đăng nhập.</p>' : ''}
    ${state.waiting.length && !state.ended ? `<button class="primary" data-host="waiting-admit-all">${icon('check')}Cho tất cả vào (${state.waiting.length})</button>
      <ul class="activity-list">${state.waiting.map(entry => `<li><strong>${enc(entry.name)}</strong><div class="actions">
        <button class="secondary" data-host="waiting-admit" data-value="${enc(entry.id)}">Cho vào</button>
        <button class="danger-outline" data-host="waiting-reject" data-value="${enc(entry.id)}">Từ chối</button></div></li>`).join('')}</ul>` : ''}`;
}

export function quizBank(state, selection) {
  if (state.ended) return '';
  const ready = !state.quiz || ['ready', 'published'].includes(state.quiz.phase);
  return `<div class="activity-stack">
    ${state.quiz ? `<button data-host="quiz-save">${icon('save')}Lưu vào ngân hàng</button>` : ''}
    ${state.quiz?.phase === 'published' ? `<button class="secondary" data-host="quiz-retry">${icon('plus')}Thêm lượt với câu hiện tại</button>` : ''}
    ${ready && state.quizLibrary.length ? `<label>Ngân hàng câu hỏi<select id="quiz-bank">
      ${selectOption('', 'Chọn câu hỏi đã duyệt', selection)}
      ${state.quizLibrary.map(item => selectOption(item.id, item.question, selection)).join('')}
    </select></label><button data-host="quiz-select" ${selection ? '' : 'disabled'}>Dùng câu đã chọn</button>` : ''}
  </div>`;
}

export function quizHistory(rounds) {
  if (rounds.length < 2) return '';
  return `<div class="round-history"><h3>So sánh lượt quiz</h3><ul>
    ${rounds.map(round => `<li>Lượt ${round.number} · ${enc(round.question)} <strong>${round.correct}/${round.submissions} đúng (${percent(round)})</strong></li>`).join('')}
  </ul></div>`;
}

export function groupPanel(group, role) {
  if (!group) return '';
  const countdown = group.open ? `<span class="pill warning" data-deadline="${group.deadline}"></span>` : '<span class="pill">Đã đóng</span>';
  const details = role === 'host' ? `<ul class="activity-list">${Array.from({ length: group.teams }, (_, index) => {
    const team = index + 1;
    const answer = group.answers.find(item => item.team === team);
    const members = group.members.filter(item => item.team === team).map(item => enc(item.name));
    return `<li><strong>Nhóm ${team}</strong><span>${members.join(', ')}</span>
      <span class="muted">${answer ? enc(answer.body) : 'Chưa nộp'}</span></li>`;
  }).join('')}</ul>` : '';
  return `<div class="section-head"><h2>Hoạt động nhóm</h2>${countdown}</div><p>${enc(group.task)}</p>
    <p class="muted">${group.submitted}/${group.teams} nhóm đã nộp</p>
    ${role === 'student' && group.team ? `<p><span class="pill">Bạn thuộc nhóm ${group.team}</span></p>
      ${group.answer ? `<p class="quiz-explanation">Nhóm đã nộp: ${enc(group.answer)}</p>` : ''}` : ''}
    ${details}${role === 'host' && group.open ? `<button class="danger-outline" data-host="group-close">${icon('stop')}Đóng hoạt động nhóm</button>` : ''}`;
}

export function tickGroupClocks() {
  for (const node of document.querySelectorAll('[data-deadline]')) {
    const seconds = Math.max(0, Math.ceil((Number(node.dataset.deadline) - Date.now()) / 1000));
    const label = seconds ? `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}` : 'Hết giờ';
    if (node.textContent !== label) node.textContent = label;
  }
}

export function liveSlide(html) {
  return `<div class="ink-stage">${html}<svg class="ink-layer" viewBox="0 0 1000 1000"
    preserveAspectRatio="none" aria-hidden="true"></svg></div>`;
}

export function drawInk(strokes, enabled) {
  const layer = document.querySelector('.ink-layer');
  if (!layer) return;
  const html = strokes.map(stroke => `<polyline class="ink-${stroke.tool === 'highlight' ? 'highlight' : 'pen'}"
    points="${stroke.points.map(([x, y]) => Number(x) + ',' + Number(y)).join(' ')}" />`).join('');
  if (layer.dataset.render !== html) {
    layer.dataset.render = html;
    layer.innerHTML = html;
  }
  layer.classList.toggle('ink-enabled', Boolean(enabled));
}

export function reportMarkup(report, csvPath) {
  const unclear = report.slides.filter(slide => slide.unclear > 0).sort((a, b) => b.unclear - a.unclear).slice(0, 3);
  const allRounds = report.slides.flatMap(slide => slide.rounds.map(round => ({ ...round, slide })));
  const review = allRounds
    .filter(round => round.submissions && round.correct < round.submissions)
    .sort((a, b) => a.correct / a.submissions - b.correct / b.submissions || b.submissions - a.submissions).slice(0, 3);
  const totalSubmissions = allRounds.reduce((sum, round) => sum + round.submissions, 0);
  const totalCorrect = allRounds.reduce((sum, round) => sum + round.correct, 0);
  const avgAccuracy = totalSubmissions ? Math.round(100 * totalCorrect / totalSubmissions) + '%' : '—';

  return `<main class="report">
    <div class="workspace-top">
      <div>
        <div class="eyebrow">${icon('report')}Báo cáo tổng hợp buổi học</div>
        <h1>${enc(report.title)}</h1>
        <p class="muted">Phiên <span class="room-code">${enc(report.code)}</span> · <span class="pill ${report.ended ? '' : 'success'}">${report.ended ? 'Đã kết thúc' : 'Đang diễn ra'}</span></p>
      </div>
      <div class="actions">
        <button type="button" class="ai-btn" id="run-ai-summary">${icon('sparkle')}AI tóm tắt phản hồi lớp</button>
        <a class="button primary" href="${enc(csvPath)}">${icon('download')}Tải CSV</a>
      </div>
    </div>
    <section id="ai-summary-output" class="card ai-summary-card" hidden></section>
    <section class="report-kpis" aria-label="Chỉ số tổng quan">
      <div class="report-kpi"><strong>${report.participants}</strong><span>Người tham gia</span></div>
      <div class="report-kpi"><strong>${allRounds.length}</strong><span>Lượt quiz đã chạy</span></div>
      <div class="report-kpi"><strong>${avgAccuracy}</strong><span>Tỷ lệ trả lời đúng</span></div>
      <div class="report-kpi"><strong>${report.openQuestions.length}</strong><span>Câu hỏi còn mở</span></div>
    </section>
    <section class="card review-card"><h2>Nội dung cần ôn tập</h2>
      ${unclear.length || review.length ? `<div class="review-grid">
        ${unclear.length ? `<div><h3>Slide có nhiều lượt chưa rõ</h3><ol class="review-list">${unclear.map(slide => `<li>
          <a href="#slide-${slide.index}">${slide.index + 1}. ${enc(slide.title)}</a><span>${slide.unclear} lượt chưa rõ</span></li>`).join('')}</ol></div>` : ''}
        ${review.length ? `<div><h3>Quiz có tỷ lệ sai cao</h3><ol class="review-list">${review.map(round => `<li>
          <a href="#slide-${round.slide.index}">${enc(round.question)}</a>
          <span>${Math.round(100 * (1 - round.correct / round.submissions))}% sai · ${round.submissions} lượt nộp</span></li>`).join('')}</ol></div>` : ''}
      </div>` : '<p class="muted">Chưa có phản hồi chưa rõ hoặc đáp án sai cần xem lại.</p>'}
    </section>
    <section class="card"><h2>Kết quả chi tiết theo slide</h2>
      <div class="report-table"><table><thead><tr><th scope="col">Slide</th><th scope="col">Quiz</th><th scope="col">Em hiểu</th>
        <th scope="col">Em chưa rõ</th></tr></thead><tbody>
      ${report.slides.map(slide => `<tr id="slide-${slide.index}"><th scope="row">${slide.index + 1}. ${enc(slide.title)}</th>
        <td>${slide.rounds.map(round => `<div>Lượt ${round.number}: <span class="pill ${scoreTone(round)}">${round.correct}/${round.submissions} đúng (${percent(round)})</span>
          ${round.commonWrong ? `<div class="muted">Sai phổ biến: ${enc(round.commonWrong.option)} (${round.commonWrong.count} lượt)</div>` : ''}</div>`).join('') || '—'}</td>
        <td>${slide.understood}</td><td>${slide.unclear}</td></tr>`).join('')}
      </tbody></table></div>
    </section>
    ${report.exitTicket ? `<section class="card"><div class="section-head"><h2>Phiếu cuối buổi</h2><span class="pill">${report.exitTicket.replies.length} phản hồi</span></div>
      <p><strong>${enc(report.exitTicket.prompt)}</strong></p>
      ${report.exitTicket.replies.length ? `<ul class="review-list">${report.exitTicket.replies.map(reply => `<li>${enc(reply)}</li>`).join('')}</ul>` : '<p class="muted">Chưa có phản hồi.</p>'}
    </section>` : ''}
    ${report.attendance?.length ? `<section class="card"><div class="section-head"><h2>Danh sách điểm danh</h2><span class="pill success">${report.attendance.length} có mặt</span></div>
      <div class="report-table"><table><thead><tr><th scope="col">MSSV</th><th scope="col">Họ tên</th><th scope="col">Thời gian điểm danh</th></tr></thead><tbody>
      ${report.attendance.map(rec => `<tr><td><span class="room-code">${enc(rec.studentCode)}</span></td><td>${enc(rec.name)}</td><td>${new Date(rec.checkedAt).toLocaleTimeString('vi-VN')}</td></tr>`).join('')}
      </tbody></table></div></section>` : ''}
    <section class="card"><div class="section-head"><h2>Câu hỏi còn mở</h2><span class="pill">${report.openQuestions.length}</span></div>${report.openQuestions.length ? `<ul class="review-list">
      ${report.openQuestions.map(q => `<li>${enc(q.message)} <span class="muted">· ${questionStatus[q.status]}</span></li>`).join('')}</ul>`
      : '<p class="muted">Không có câu hỏi còn mở.</p>'}</section>
  </main>`;
}
