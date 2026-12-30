import { enc, icon } from './activities.js';

const formatMb = (bytes) => (bytes / (1024 * 1024)).toFixed(1) + ' MiB';
const formatTime = (ms) => new Date(ms).toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const formatDate = (ms) => new Date(ms).toLocaleDateString('vi-VN');

export function attendancePanel(attendance, code, role, ended, prefillToken = '') {
  if (role === 'host') {
    if (!attendance?.open) {
      const records = attendance?.records ?? [];
      return `<div class="section-head"><h2>Điểm danh QR xoay vòng</h2><span class="pill">${records.length} có mặt</span></div>
        ${!ended ? `<div class="actions"><button class="secondary" data-host="attendance-open">${icon('qr')}Mở điểm danh (đổi mã 20s)</button></div>` : ''}
        ${records.length ? `<ul class="activity-list">${records.map(r => `<li><strong>${enc(r.studentCode)}</strong><span>${enc(r.name)} · ${formatTime(r.checkedAt)}</span></li>`).join('')}</ul>`
          : '<p class="muted">Mở điểm danh để sinh mã QR tự đổi mỗi 20 giây, chống quét hộ.</p>'}`;
    }
    const qrUrl = `/api/rooms/${enc(code)}/attendance-qr?token=${encodeURIComponent(attendance.token)}`;
    return `<div class="section-head"><h2>Điểm danh đang mở</h2><span class="pill success">${attendance.count} có mặt</span></div>
      <div class="attendance-qr-card">
        <img width="152" height="152" alt="Mã QR điểm danh ${enc(attendance.token)}" src="${qrUrl}">
        <div>
          <p class="muted">Mã đổi sau <span class="pill warning" data-deadline="${attendance.expiresAt}"></span></p>
          <p><span class="room-code">${enc(attendance.token)}</span></p>
          <button class="danger-outline" data-host="attendance-close">${icon('stop')}Đóng điểm danh</button>
        </div>
      </div>
      ${attendance.records?.length ? `<ul class="activity-list">${attendance.records.map(r => `<li><strong>${enc(r.studentCode)}</strong><span>${enc(r.name)} · ${formatTime(r.checkedAt)}</span></li>`).join('')}</ul>` : ''}`;
  }

  if (role === 'projector') {
    if (!attendance?.open) return '';
    const qrUrl = `/api/rooms/${enc(code)}/attendance-qr?token=${encodeURIComponent(attendance.token)}`;
    return `<section class="card attendance-projector">
      <div class="section-head"><h2>${icon('qr')}Điểm danh lớp học</h2><span class="pill success">${attendance.count} đã điểm danh</span></div>
      <div class="attendance-qr-card">
        <img width="176" height="176" alt="QR điểm danh ${enc(attendance.token)}" src="${qrUrl}">
        <div>
          <p class="muted">Quét QR hoặc nhập mã trên điện thoại</p>
          <p><span class="room-code attendance-token-lg">${enc(attendance.token)}</span></p>
          <p class="muted">Đổi mã sau <span class="pill warning" data-deadline="${attendance.expiresAt}"></span></p>
        </div>
      </div>
    </section>`;
  }

  // Student
  if (!attendance) return '';
  if (attendance.checkedIn) {
    return `<div class="card attendance-done"><span class="pill success">${icon('check')}Đã điểm danh · MSSV ${enc(attendance.studentCode)}</span></div>`;
  }
  if (!attendance.open || ended) return '';
  return `<form id="attendance-form" class="card activity-stack">
    <div class="section-head"><h2>${icon('qr')}Điểm danh buổi học</h2><span class="pill success">Đang mở</span></div>
    <label>Mã số sinh viên (MSSV)<input name="studentCode" maxlength="32" autocomplete="off" placeholder="Ví dụ: 22021234" required></label>
    <label>Mã điểm danh trên máy chiếu (6 ký tự)<input class="code-input" name="token" maxlength="6" minlength="6" autocomplete="off" value="${enc(prefillToken)}" placeholder="ABC234" required></label>
    <button class="primary wide" type="submit">${icon('check')}Xác nhận có mặt</button>
  </form>`;
}

export function livePollPanel(poll, role, ended) {
  if (!poll) return '';
  const kindLabel = poll.kind === 'wordcloud' ? 'Đám mây từ' : 'Bình chọn nhanh';
  const results = poll.kind === 'poll'
    ? `<div class="choices">${poll.options.map((option, index) => {
        const count = poll.counts[index] ?? 0;
        const pct = poll.total ? Math.round((count / poll.total) * 100) : 0;
        return `<div class="choice">
          <div><span class="choice-letter">${String.fromCharCode(65 + index)}</span><span>${enc(option)}</span>
          <span class="choice-count">${count}${poll.total ? ' · ' + pct + '%' : ''}</span></div>
          ${poll.total ? `<progress class="choice-bar" max="100" value="${pct}"></progress>` : ''}
        </div>`;
      }).join('')}</div>`
    : `<div class="word-cloud" aria-label="Đám mây từ khóa">${poll.words?.length
        ? poll.words.map(item => `<span class="wc-item wc-${item.weight}" title="${item.count} lượt">${enc(item.text)} <em>${item.count}</em></span>`).join('')
        : '<p class="muted">Chưa có từ khóa nào được gửi.</p>'}</div>`;

  if (role === 'host') {
    return `<div class="live-poll-box">
      <div class="section-head"><h2>${kindLabel}</h2><span class="pill ${poll.open ? 'success' : ''}">${poll.open ? 'Đang mở' : 'Đã đóng'} · ${poll.total}</span></div>
      <p class="quiz-title">${enc(poll.prompt)}</p>
      ${results}
      ${poll.open && !ended ? `<button class="danger-outline" data-host="poll-close">${icon('stop')}Đóng ${kindLabel.toLowerCase()}</button>` : ''}
    </div>`;
  }

  if (role === 'projector') {
    return `<section class="card live-poll-box">
      <div class="section-head"><h2>${kindLabel}</h2><span class="pill ${poll.open ? 'success' : ''}">${poll.total} phản hồi</span></div>
      <p class="quiz-title">${enc(poll.prompt)}</p>
      ${results}
    </section>`;
  }

  // Student
  const canAnswer = poll.open && !ended && poll.myResponse === null;
  if (canAnswer && poll.kind === 'poll') {
    return `<div class="card live-poll-box">
      <div class="section-head"><h2>${kindLabel}</h2><span class="pill success">Đang mở</span></div>
      <p class="quiz-title">${enc(poll.prompt)}</p>
      <div class="choices">${poll.options.map((option, index) => `
        <button type="button" class="choice selectable poll-vote-btn" data-poll-choice="${index}" data-poll-id="${poll.id}">
          <span class="choice-letter">${String.fromCharCode(65 + index)}</span><span>${enc(option)}</span>
        </button>`).join('')}</div>
    </div>`;
  }
  if (canAnswer && poll.kind === 'wordcloud') {
    return `<form id="wordcloud-form" class="card activity-stack" data-poll-id="${poll.id}">
      <div class="section-head"><h2>${kindLabel}</h2><span class="pill success">Đang mở</span></div>
      <p class="quiz-title">${enc(poll.prompt)}</p>
      <label>Gửi từ khóa ngắn (tối đa 5 từ)<input name="text" maxlength="40" autocomplete="off" placeholder="Ví dụ: Đồng bộ hóa" required></label>
      <button class="primary wide" type="submit">${icon('check')}Gửi từ khóa</button>
    </form>`;
  }
  return `<div class="card live-poll-box">
    <div class="section-head"><h2>${kindLabel}</h2><span class="pill">${poll.open ? 'Đã gửi' : 'Đã đóng'} · ${poll.total}</span></div>
    <p class="quiz-title">${enc(poll.prompt)}</p>
    ${poll.myResponse !== null ? `<p class="pill success">${icon('check')}Phản hồi của bạn: ${enc(poll.kind === 'poll' ? poll.options[poll.myResponse] : poll.myResponse)}</p>` : ''}
    ${results}
  </div>`;
}

export async function coursesPage({ shell, api, show, setBusy }) {
  let courses = await api('/courses');
  function draw() {
    shell(`<main class="report">
      <div class="workspace-top">
        <div><div class="eyebrow">${icon('brand')}Quản lý giảng dạy theo học kỳ</div><h1>Lớp học phần</h1></div>
        <a class="button secondary" href="/studio">Về trình soạn bài</a>
      </div>
      <form id="course-create" class="card course-form">
        <h2>Tạo lớp học phần mới</h2>
        <div class="course-form-grid">
          <label>Mã lớp học phần<input name="code" maxlength="32" placeholder="VD: INT3306-1" required></label>
          <label>Tên môn học / lớp<input name="name" maxlength="120" placeholder="VD: Phát triển ứng dụng Web" required></label>
          <label>Học kỳ<input name="term" maxlength="40" placeholder="VD: HK1 2026-2027"></label>
        </div>
        <button class="primary" type="submit">${icon('plus')}Tạo lớp học phần</button>
      </form>
      <section class="course-grid">
        ${courses.length ? courses.map(c => `<article class="card course-card">
          <div class="section-head"><span class="room-code">${enc(c.code)}</span>${c.term ? `<span class="pill">${enc(c.term)}</span>` : ''}</div>
          <h3>${enc(c.name)}</h3>
          <p class="muted">${c.decks} bài giảng · ${c.rooms} buổi học</p>
          <div class="actions">
            <a class="button secondary" href="/course/${enc(c.id)}">${icon('report')}Xem chuyên cần & buổi học</a>
            <button class="danger-outline" data-delete-course="${enc(c.id)}">${icon('trash')}Xóa</button>
          </div>
        </article>`).join('') : '<div class="card"><p class="muted">Chưa có lớp học phần nào. Tạo lớp ở trên rồi gắn vào bài giảng trong Studio.</p></div>'}
      </section>
    </main>`, '<a class="button" href="/studio">Về thư viện</a>');

    document.querySelector('#course-create').onsubmit = event => {
      event.preventDefault();
      const form = event.currentTarget;
      const values = Object.fromEntries(new FormData(form));
      setBusy(event.submitter, async () => {
        await api('/courses', { method: 'POST', data: values });
        courses = await api('/courses');
        show('Đã tạo lớp học phần ' + values.code.toUpperCase() + '.');
        draw();
      });
    };
    for (const button of document.querySelectorAll('[data-delete-course]')) {
      button.onclick = () => {
        if (!window.confirm('Xóa lớp học phần này? Các bài giảng và báo cáo cũ vẫn được giữ lại.')) return;
        setBusy(button, async () => {
          await api('/courses/' + button.dataset.deleteCourse, { method: 'DELETE' });
          courses = await api('/courses');
          show('Đã xóa lớp học phần.');
          draw();
        });
      };
    }
  }
  draw();
}

export async function courseDetailPage(courseId, { shell, api, show, setBusy }) {
  const summary = await api('/courses/' + courseId + '/summary');
  const { course, sessions, attendanceSessions, roster, lti } = summary;
  shell(`<main class="report">
    <div class="workspace-top">
      <div>
        <div class="eyebrow">${icon('brand')}Tổng hợp lớp học phần</div>
        <h1>${enc(course.code)} · ${enc(course.name)}</h1>
        ${course.term ? `<p class="muted">Học kỳ: ${enc(course.term)}</p>` : ''}
        ${lti ? `<p class="pill">${icon('check')}Liên kết LMS: ${enc(lti.platformName)}</p>` : ''}
      </div>
      <div class="actions">
        ${lti?.canSyncGrades ? `<button type="button" class="secondary" id="lti-sync-grades">${icon('backup')}Đồng bộ điểm về LMS</button>` : ''}
        <a class="button primary" href="/api/courses/${enc(course.id)}/attendance-csv">${icon('download')}Tải CSV chuyên cần</a>
        <a class="button" href="/courses">Danh sách lớp</a>
      </div>
    </div>
    <section class="report-kpis">
      <div class="report-kpi"><strong>${sessions.length}</strong><span>Buổi học đã mở</span></div>
      <div class="report-kpi"><strong>${attendanceSessions}</strong><span>Buổi có điểm danh</span></div>
      <div class="report-kpi"><strong>${roster.length}</strong><span>Sinh viên đã điểm danh</span></div>
    </section>
    <section class="card">
      <h2>Bảng chuyên cần theo MSSV</h2>
      ${roster.length ? `<div class="report-table"><table>
        <thead><tr><th>MSSV</th><th>Họ tên</th><th>Có mặt</th><th>Tỷ lệ chuyên cần</th></tr></thead>
        <tbody>${roster.map(r => `<tr>
          <td><span class="room-code">${enc(r.studentCode)}</span></td>
          <td>${enc(r.name)}</td>
          <td>${r.present} / ${r.totalSessions} buổi</td>
          <td><span class="pill ${r.rate >= 80 ? 'success' : r.rate >= 50 ? 'warning' : 'danger'}">${r.rate}%</span></td>
        </tr>`).join('')}</tbody>
      </table></div>` : '<p class="muted">Chưa có dữ liệu điểm danh cho lớp học phần này.</p>'}
    </section>
    <section class="card">
      <h2>Các buổi học thuộc lớp</h2>
      ${sessions.length ? `<div class="report-table"><table>
        <thead><tr><th>Mã phiên</th><th>Bài giảng</th><th>Ngày</th><th>Tham gia / Điểm danh</th><th>Báo cáo</th></tr></thead>
        <tbody>${sessions.map(s => `<tr>
          <td><span class="room-code">${enc(s.code)}</span></td>
          <td>${enc(s.title)}</td>
          <td>${formatDate(s.created)}</td>
          <td>${s.participants} tham gia · ${s.attended} điểm danh</td>
          <td><a class="button secondary" href="/report/${enc(s.code)}">Xem báo cáo</a></td>
        </tr>`).join('')}</tbody>
      </table></div>` : '<p class="muted">Chưa có buổi học nào gắn với lớp học phần này.</p>'}
    </section>
  </main>`, '<a class="button" href="/courses">Lớp học phần</a>');
  const syncBtn = document.querySelector('#lti-sync-grades');
  if (syncBtn) {
    syncBtn.onclick = () => setBusy(syncBtn, async () => {
      const result = await api('/courses/' + courseId + '/lti-sync', { method: 'POST', data: {} });
      show(`Đã đồng bộ ${result.synced} điểm chuyên cần sang ${result.platform}.`);
    });
  }
}

export async function billingPage({ shell, api, show, setBusy }) {
  let data = await api('/billing/plans');
  const formatVnd = (n) => new Intl.NumberFormat('vi-VN').format(n) + '₫';
  const params = new URLSearchParams(location.search);
  const paidRef = params.get('paid');
  const failedRef = params.get('failed');
  function draw() {
    const { tenant, plans, orders, vnpayConfigured } = data;
    shell(`<main class="report">
      <div class="workspace-top">
        <div>
          <div class="eyebrow">${icon('brand')}Bản quyền & Gói cước thương mại</div>
          <h1>Gói cước & Thanh toán</h1>
          <p class="muted">Đơn vị: <strong>${enc(tenant.name)}</strong> · Gói hiện tại: <span class="pill success">${enc(tenant.plan.toUpperCase())}</span> · Tối đa <strong>${tenant.seatLimit}</strong> giảng viên${tenant.expiresAt ? ' · Hạn đến ' + formatDate(tenant.expiresAt) : ''} · Cổng VNPay: <strong>${vnpayConfigured ? 'Đã kết nối' : 'Chế độ thử nghiệm nội bộ'}</strong></p>
        </div>
        <div class="actions">
          <a class="button secondary" href="/admin">${icon('settings')}Quản trị trường</a>
          <a class="button" href="/studio">Về trình soạn bài</a>
        </div>
      </div>
      ${paidRef ? `<p class="auth-message">Đã xác nhận thanh toán thành công đơn ${enc(paidRef)} và kích hoạt gói cước mới.</p>` : ''}
      ${failedRef ? `<p class="auth-message error">Thanh toán cho đơn ${enc(failedRef)} chưa hoàn tất. Bạn có thể thử thanh toán lại bên dưới.</p>` : ''}
      <section class="course-grid">
        ${plans.map(p => `<article class="card course-card">
          <div class="section-head"><h2>${enc(p.name)}</h2>${tenant.plan === p.id ? '<span class="pill success">Đang dùng</span>' : ''}</div>
          <p><strong>${p.priceVnd ? formatVnd(p.priceVnd) + ' / tháng' : 'Miễn phí'}</strong></p>
          <ul class="review-list">${p.features.map(f => `<li>${enc(f)}</li>`).join('')}</ul>
          ${p.id !== 'free' ? `<button class="primary wide" data-checkout-plan="${enc(p.id)}">${icon('check')}Nâng cấp ${enc(p.name)} (VNPay)</button>` : ''}
        </article>`).join('')}
      </section>
      <section class="card">
        <h2>Lịch sử hóa đơn & thanh toán</h2>
        ${orders.length ? `<div class="report-table"><table>
          <thead><tr><th>Mã đơn</th><th>Gói</th><th>Chu kỳ</th><th>Số tiền</th><th>Cổng</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
          <tbody>${orders.map(o => `<tr>
            <td><span class="room-code">${enc(o.reference)}</span></td>
            <td>${enc(o.plan.toUpperCase())}</td>
            <td>${o.months} tháng</td>
            <td>${formatVnd(o.amount_vnd)}</td>
            <td>${enc(o.provider)}</td>
            <td><span class="pill ${o.status === 'paid' ? 'success' : o.status === 'canceled' ? 'danger' : 'warning'}">${o.status === 'paid' ? 'Đã thanh toán' : o.status === 'canceled' ? 'Đã hủy' : 'Chờ thanh toán'}</span></td>
            <td>${o.status === 'pending' && o.checkoutUrl ? `<a class="button secondary" href="${enc(o.checkoutUrl)}">Thanh toán ngay</a>` : '—'}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<p class="muted">Chưa có đơn thanh toán nào.</p>'}
      </section>
    </main>`, '<a class="button" href="/admin">Quản trị trường</a>');

    for (const button of document.querySelectorAll('[data-checkout-plan]')) {
      button.onclick = () => {
        const plan = button.dataset.checkoutPlan;
        setBusy(button, async () => {
          const order = await api('/billing/checkout', { method: 'POST', data: { plan, months: 12, provider: 'vnpay' } });
          if (order.checkoutUrl) {
            location.href = order.checkoutUrl;
            return;
          }
          data = await api('/billing/plans');
          show(`Đã tạo hóa đơn ${order.reference} (${formatVnd(order.amount_vnd)} / 12 tháng).`);
          draw();
        });
      };
    }
  }
  draw();
}

export async function billingPayPage(orderId, { shell, api, show, setBusy }) {
  const order = await api('/billing/orders/' + orderId);
  const formatVnd = (n) => new Intl.NumberFormat('vi-VN').format(n) + '₫';
  shell(`<main class="report">
    <div class="workspace-top">
      <div>
        <div class="eyebrow">${icon('brand')}Cổng thanh toán đơn hàng</div>
        <h1>Thanh toán hóa đơn ${enc(order.reference)}</h1>
      </div>
      <a class="button" href="/billing">Quay lại gói cước</a>
    </div>
    <section class="card activity-stack">
      <div class="section-head"><h2>Chi tiết đơn nâng cấp</h2>
        <span class="pill ${order.status === 'paid' ? 'success' : order.status === 'canceled' ? 'danger' : 'warning'}">${order.status === 'paid' ? 'Đã thanh toán' : order.status === 'canceled' ? 'Đã hủy' : 'Chờ thanh toán'}</span>
      </div>
      <p>Gói dịch vụ: <strong>${enc(order.plan.toUpperCase())}</strong> · Chu kỳ: <strong>${order.months} tháng</strong></p>
      <p>Số tiền cần thanh toán: <strong>${formatVnd(order.amount_vnd)}</strong> (Cổng: ${enc(order.provider)})</p>
      ${order.status === 'pending' ? (order.vnpayConfigured
        ? `<p class="muted">Bấm nút bên dưới để chuyển sang cổng VNPay chính thức.</p>
           <div class="actions"><a class="button primary" href="${enc(order.checkoutUrl)}">${icon('check')}Chuyển tới cổng VNPay</a>
           <button type="button" class="danger-outline" id="cancel-billing-order">Hủy đơn</button></div>`
        : `<p class="muted">Máy chủ chưa cấu hình khóa VNPay thật (<code>VNPAY_TMN_CODE</code> / <code>VNPAY_HASH_SECRET</code>). Bạn có thể xác nhận thanh toán thử nghiệm ngay tại đây để kích hoạt gói cước.</p>
           <div class="actions">
             <button type="button" class="primary" id="complete-billing-order">${icon('check')}Xác nhận đã thanh toán</button>
             <button type="button" class="danger-outline" id="cancel-billing-order">Hủy đơn</button>
           </div>`)
        : '<div class="actions"><a class="button primary" href="/billing">Xem trạng thái gói cước</a></div>'}
    </section>
  </main>`, '<a class="button" href="/billing">Gói cước</a>');

  const completeBtn = document.querySelector('#complete-billing-order');
  if (completeBtn) {
    completeBtn.onclick = () => setBusy(completeBtn, async () => {
      await api('/billing/orders/' + orderId + '/complete', { method: 'POST', data: {} });
      location.replace('/billing?paid=' + encodeURIComponent(order.reference));
    });
  }
  const cancelBtn = document.querySelector('#cancel-billing-order');
  if (cancelBtn) {
    cancelBtn.onclick = () => setBusy(cancelBtn, async () => {
      await api('/billing/orders/' + orderId + '/cancel', { method: 'POST', data: {} });
      show('Đã hủy đơn ' + order.reference + '.');
      location.replace('/billing?failed=' + encodeURIComponent(order.reference));
    });
  }
}

export async function adminPage({ shell, api, show, setBusy }) {
  let [overview, tenants, auditLogs] = await Promise.all([api('/admin/overview'), api('/saas/tenants'), api('/admin/audit-logs?limit=30')]);
  async function reload() {
    [overview, tenants, auditLogs] = await Promise.all([api('/admin/overview'), api('/saas/tenants'), api('/admin/audit-logs?limit=30')]);
  }
  function draw() {
    const { totals, teachers, settings, ltiPlatforms = [], infrastructure = {} } = overview;
    const base = location.origin;
    const quotaText = (q) => !q ? '—' : q.limit > 0 ? `${q.used} / ${q.limit}` : `${q.used} / ∞`;
    shell(`<main class="report">
      <div class="workspace-top">
        <div>
          <div class="eyebrow">${icon('settings')}Quản trị hệ thống trường học</div>
          <h1>Bảng điều khiển quản trị trường</h1>
          <div class="actions">
            <span class="pill">Kho ảnh: ${enc((infrastructure.storageMode || 'disk').toUpperCase())}</span>
            <span class="pill">Realtime: ${enc((infrastructure.eventBusMode || 'local').toUpperCase())}</span>
            <span class="pill ${infrastructure.ssoEnabled ? 'success' : ''}">SSO: ${infrastructure.ssoEnabled ? enc(infrastructure.ssoProvider) : 'Tắt'}</span>
          </div>
        </div>
        <div class="actions">
          <a class="button secondary" href="/billing">${icon('report')}Gói cước & Thanh toán</a>
          <a class="button" href="/api/addin/manifest.xml">${icon('download')}PowerPoint Add-in</a>
          <a class="button" href="/studio">Về trình soạn bài</a>
        </div>
      </div>
      <section class="report-kpis">
        <div class="report-kpi"><strong>${totals.teachers}</strong><span>Tài khoản giảng viên</span></div>
        <div class="report-kpi"><strong>${totals.courses}</strong><span>Lớp học phần</span></div>
        <div class="report-kpi"><strong>${totals.decks}</strong><span>Bài giảng</span></div>
        <div class="report-kpi"><strong>${totals.activeRooms} / ${totals.endedRooms}</strong><span>Phiên chạy / đã lưu</span></div>
        <div class="report-kpi"><strong>${formatMb(totals.mediaBytes)}</strong><span>Tổng kho ảnh</span></div>
      </section>
      <div class="admin-grid">
        <form id="admin-settings-form" class="card activity-stack">
          <h2>Mã mời đăng ký giảng viên</h2>
          <p class="muted">Khi đặt mã mời, giảng viên đăng ký từ máy khác phải nhập đúng mã này (sinh viên không tự đăng ký được). Để trống để quay về chế độ ${settings.allowLanRegister ? 'mở tự do trong LAN' : 'chỉ đăng ký tại máy chủ'}.</p>
          <label>Mã mời giảng viên<input name="inviteCode" maxlength="64" value="${enc(settings.inviteCode)}" placeholder="VD: TRUONG-GV-2026"></label>
          <p class="muted">Hạn mức ảnh: <strong>${settings.mediaQuotaMb} MiB/GV</strong> · SSE/phòng: <strong>${settings.maxRoomStreams}</strong> · Join/phút: <strong>${settings.joinRateLimit}</strong> · Chia sẻ AI: <strong>${settings.shareServerAi ? 'Bật' : 'Tắt'}</strong></p>
          <button class="primary" type="submit">${icon('save')}Lưu mã mời</button>
        </form>
        <form id="admin-create-teacher" class="card activity-stack">
          <h2>Tạo tài khoản giảng viên</h2>
          <label>Đơn vị / Trường<select name="tenantId">
            ${tenants.map(t => `<option value="${enc(t.id)}">${enc(t.name)} (${enc(t.slug)}) · ${t.seatsUsed}/${t.seatLimit} GV</option>`).join('')}
          </select></label>
          <label>Tên đăng nhập<input name="name" maxlength="50" required placeholder="VD: TS. Nguyễn Văn A"></label>
          <label>Mật khẩu ban đầu<input type="password" name="password" minlength="8" maxlength="128" required placeholder="Tối thiểu 8 ký tự"></label>
          <button class="primary" type="submit">${icon('plus')}Tạo tài khoản</button>
        </form>
      </div>
      <section class="card">
        <h2>Danh sách giảng viên & Hạn mức AI tháng</h2>
        <div class="report-table"><table>
          <thead><tr><th>Giảng viên</th><th>Đơn vị / Trường</th><th>Lớp / Bài / Phiên</th><th>Kho ảnh</th><th>Lượt AI tháng</th><th>Trạng thái</th><th>Thao tác</th></tr></thead>
          <tbody>${teachers.map(t => {
            const tenant = tenants.find(item => item.id === t.tenantId);
            return `<tr>
            <td><strong>${enc(t.name)}</strong> ${t.primary ? '<span class="pill">Quản trị chính</span>' : ''}</td>
            <td>${enc(tenant?.name ?? t.tenantId ?? 'default')}</td>
            <td>${t.courses} lớp · ${t.decks} bài · ${t.rooms} phiên (${t.activeRooms} đang chạy)</td>
            <td>${formatMb(t.mediaBytes)}</td>
            <td><span class="pill ai">${quotaText(t.aiQuota)}</span></td>
            <td><span class="pill ${t.disabled ? 'danger' : 'success'}">${t.disabled ? 'Đã khóa' : 'Hoạt động'}</span></td>
            <td><div class="actions">
              ${t.primary ? '' : `<button class="${t.disabled ? 'secondary' : 'danger-outline'}" data-toggle-teacher="${enc(t.id)}" data-disabled="${!t.disabled}">${t.disabled ? 'Mở khóa' : 'Tạm khóa'}</button>`}
              <button data-ai-limit="${enc(t.id)}" data-name="${enc(t.name)}">Hạn mức AI</button>
              <button data-reset-password="${enc(t.id)}" data-name="${enc(t.name)}">Đặt lại mật khẩu</button>
            </div></td>
          </tr>`;
          }).join('')}</tbody>
        </table></div>
      </section>
      <section class="card activity-stack">
        <h2>Tích hợp LMS chuẩn LTI 1.3 (Moodle / Canvas)</h2>
        <p class="muted">Dùng 3 đường dẫn dưới đây khi đăng ký công cụ NMPM trong quản trị LTI 1.3 của Moodle hoặc Canvas:</p>
        <p class="muted">Login URL: <code>${enc(base)}/api/lti/login</code> · Launch URL: <code>${enc(base)}/api/lti/launch</code> · JWKS URL: <code>${enc(base)}/api/lti/jwks</code></p>
        <form id="admin-lti-form" class="course-form-grid">
          <label>Tên LMS<input name="name" maxlength="100" required placeholder="VD: Moodle Trường ĐH"></label>
          <label>Issuer URL<input name="issuer" maxlength="500" required placeholder="https://lms.truong.edu.vn"></label>
          <label>Client ID<input name="clientId" maxlength="160" required placeholder="client-id-tu-lms"></label>
          <label>Auth Endpoint<input name="authEndpoint" maxlength="500" required placeholder="https://lms.../mod/lti/auth.php"></label>
          <label>Token Endpoint (AGS)<input name="tokenEndpoint" maxlength="500" placeholder="https://lms.../mod/lti/token.php"></label>
          <label>JWKS URI<input name="jwksUri" maxlength="500" required placeholder="https://lms.../mod/lti/certs.php"></label>
          <button class="primary" type="submit">${icon('plus')}Thêm nền tảng LMS</button>
        </form>
        ${ltiPlatforms.length ? `<div class="report-table"><table>
          <thead><tr><th>Tên LMS</th><th>Issuer</th><th>Client ID</th><th>Thao tác</th></tr></thead>
          <tbody>${ltiPlatforms.map(p => `<tr>
            <td><strong>${enc(p.name)}</strong></td><td>${enc(p.issuer)}</td><td><code>${enc(p.clientId)}</code></td>
            <td><button class="danger-outline" data-delete-lti="${enc(p.id)}">${icon('trash')}Xóa</button></td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<p class="muted">Chưa kết nối hệ thống LMS nào.</p>'}
      </section>
      <section class="card activity-stack">
        <h2>Đa trường / Multi-tenant & Thương hiệu riêng</h2>
        <form id="admin-tenant-form" class="course-form-grid">
          <label>Mã trường (slug)<input name="slug" maxlength="40" required placeholder="VD: dh-bach-khoa"></label>
          <label>Tên đơn vị / trường<input name="name" maxlength="120" required placeholder="VD: ĐH Bách Khoa"></label>
          <label>Gói cước<select name="plan"><option value="free">Miễn phí (5 GV)</option><option value="pro">Pro (30 GV)</option><option value="school">Enterprise (500 GV)</option></select></label>
          <label>Màu thương hiệu<input name="primaryColor" value="#1d4ed8" maxlength="7"></label>
          <button class="primary" type="submit">${icon('plus')}Tạo không gian trường</button>
        </form>
        <div class="report-table"><table>
          <thead><tr><th>Mã (slug)</th><th>Tên đơn vị</th><th>Gói</th><th>Giảng viên</th><th>Trạng thái</th></tr></thead>
          <tbody>${tenants.map(t => `<tr>
            <td><code>${enc(t.slug)}</code></td><td><strong>${enc(t.name)}</strong></td>
            <td><span class="pill">${enc(t.plan.toUpperCase())}</span></td>
            <td>${t.seatsUsed} / ${t.seatLimit}</td>
            <td><span class="pill ${t.active ? 'success' : 'danger'}">${t.active ? 'Hoạt động' : 'Tạm ngưng'}</span></td>
          </tr>`).join('')}</tbody>
        </table></div>
      </section>
      <section class="card activity-stack">
        <div class="section-head">
          <h2>Nhật ký kiểm toán & Bảo vệ dữ liệu cá nhân</h2>
          <button type="button" class="danger-outline" id="purge-student-data">${icon('trash')}Ẩn danh dữ liệu SV phiên cũ</button>
        </div>
        ${auditLogs.length ? `<div class="report-table"><table>
          <thead><tr><th>Thời gian</th><th>Người thực hiện</th><th>Hành động</th><th>Đối tượng</th><th>IP</th></tr></thead>
          <tbody>${auditLogs.map(log => `<tr>
            <td>${formatTime(log.created)}</td><td>${enc(log.actorName)}</td>
            <td><code>${enc(log.action)}</code></td><td>${enc(log.target)}</td><td>${enc(log.ip || '—')}</td>
          </tr>`).join('')}</tbody>
        </table></div>` : '<p class="muted">Chưa có bản ghi kiểm toán nào.</p>'}
      </section>
    </main>`, '<a class="button" href="/studio">Về thư viện</a>');

    document.querySelector('#admin-settings-form').onsubmit = event => {
      event.preventDefault();
      const inviteCode = new FormData(event.currentTarget).get('inviteCode');
      setBusy(event.submitter, async () => {
        await api('/admin/settings', { method: 'PUT', data: { inviteCode } });
        await reload();
        show('Đã cập nhật mã mời giảng viên.');
        draw();
      });
    };
    document.querySelector('#admin-create-teacher').onsubmit = event => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(event.currentTarget));
      setBusy(event.submitter, async () => {
        await api('/admin/teachers', { method: 'POST', data });
        await reload();
        show('Đã tạo tài khoản ' + data.name + '.');
        draw();
      });
    };
    document.querySelector('#admin-lti-form').onsubmit = event => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(event.currentTarget));
      setBusy(event.submitter, async () => {
        await api('/admin/lti-platforms', { method: 'POST', data });
        await reload();
        show('Đã thêm kết nối LMS ' + data.name + '.');
        draw();
      });
    };
    document.querySelector('#admin-tenant-form').onsubmit = event => {
      event.preventDefault();
      const data = Object.fromEntries(new FormData(event.currentTarget));
      setBusy(event.submitter, async () => {
        await api('/saas/tenants', { method: 'POST', data });
        await reload();
        show('Đã tạo không gian cho ' + data.name + '.');
        draw();
      });
    };
    document.querySelector('#purge-student-data').onclick = (event) => {
      const days = window.prompt('Ẩn danh tên và xóa danh sách điểm danh các phiên đã kết thúc quá bao nhiêu ngày? (0 = tất cả phiên đã kết thúc):', '180');
      if (days === null) return;
      setBusy(event.currentTarget, async () => {
        const res = await api('/admin/purge-student-data', { method: 'POST', data: { olderThanDays: Number(days) } });
        await reload();
        show(`Đã xử lý ${res.roomsAffected} phiên: ẩn danh ${res.studentsAnonymized} sinh viên, xóa ${res.attendanceRemoved} bản ghi điểm danh.`);
        draw();
      });
    };
    for (const button of document.querySelectorAll('[data-delete-lti]')) {
      button.onclick = () => setBusy(button, async () => {
        await api('/admin/lti-platforms/' + button.dataset.deleteLti, { method: 'DELETE' });
        await reload();
        show('Đã xóa cấu hình LMS.');
        draw();
      });
    }
    for (const button of document.querySelectorAll('[data-ai-limit]')) {
      button.onclick = () => {
        const raw = window.prompt('Nhập số lượt AI tối đa/tháng cho ' + button.dataset.name + ' (0 = không giới hạn, để trống = dùng mặc định trường):');
        if (raw === null) return;
        const aiMonthlyLimit = raw.trim() === '' ? null : Number(raw.trim());
        setBusy(button, async () => {
          await api('/admin/teachers/' + button.dataset.aiLimit, { method: 'PUT', data: { aiMonthlyLimit } });
          await reload();
          show('Đã cập nhật hạn mức AI cho ' + button.dataset.name + '.');
          draw();
        });
      };
    }
    for (const button of document.querySelectorAll('[data-toggle-teacher]')) {
      button.onclick = () => {
        const disabled = button.dataset.disabled === 'true';
        setBusy(button, async () => {
          await api('/admin/teachers/' + button.dataset.toggleTeacher, { method: 'PUT', data: { disabled } });
          await reload();
          show(disabled ? 'Đã tạm khóa tài khoản.' : 'Đã mở khóa tài khoản.');
          draw();
        });
      };
    }
    for (const button of document.querySelectorAll('[data-reset-password]')) {
      button.onclick = () => {
        const password = window.prompt('Nhập mật khẩu mới (tối thiểu 8 ký tự) cho ' + button.dataset.name + ':');
        if (!password) return;
        setBusy(button, async () => {
          await api('/admin/teachers/' + button.dataset.resetPassword, { method: 'PUT', data: { password } });
          show('Đã đặt lại mật khẩu cho ' + button.dataset.name + '.');
        });
      };
    }
  }
  draw();
}
