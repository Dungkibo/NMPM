# Bản vá đợt 3 — NMPM (Lớp Học Live)

Tài liệu này tổng hợp bản vá cho **10 vấn đề mới** phát hiện sau khi bổ sung các tính năng kết xuất PowerPoint, sao lưu/khôi phục JSON và biên nhận nộp quiz.

Đây là hồ sơ lịch sử của đợt vá. Xem [báo cáo kỹ thuật và bàn giao](TIEN-DO-VA-BAN-GIAO.md) để đối chiếu luồng PPTX và kết quả kiểm thử của bản nộp.

## Danh sách tệp cần cập nhật

| STT | Tệp mã nguồn | Hạng mục sửa | Mức độ |
| :--- | :--- | :--- | :--- |
| 1 | `src/classroom.js` | Thêm cột `created` và cơ chế tự dọn ảnh mồ côi `pruneUnusedMedia()` cho `slide_media` | Cao |
| 2 | `src/server.js` | Phân biệt lỗi đầy kho ảnh (`layoutReason: 'quota'`), truyền `AbortSignal` cho `renderSlides`, thêm `ETag`/`304` cho ảnh slide, nâng `requestTimeout: 60_000` | Cao / Trung bình / Thấp |
| 3 | `public/app.js` | Sửa kẹt `pendingQuiz` & `receiptMessage`, bỏ ghi đè `#end-session`, tự tắt `powerPoint.show` khi AI biên tập, sửa DOM fallback ảnh & đóng menu sao lưu | Trung bình / Thấp |
| 4 | `src/powerpoint-layout.js` | Xếp hàng tuần tự lượt kết xuất, hỗ trợ hủy theo `AbortSignal` khi đóng máy chủ, ghi log chẩn đoán | Trung bình |
| 5 | `src/authoring.js` | Kiểm tra tổng lũy kế `xmlBytes`/`mediaBytes` ngay trong vòng lặp đọc luồng giải nén `.pptx` | Trung bình |
| 6 | `src/backup.js` | Kiểm tra JSON cho `quiz_library`/`quiz_rounds`/`annotations`, kiểm tra biên `cursor`/`revealed` của `rooms` và trần 18 MiB `slide_media` | Trung bình |

---

## 1. `src/classroom.js` — Tự dọn ảnh mồ côi trong `slide_media`

### 1.1. Bổ sung cột `created` cho bảng `slide_media`

Ngay sau khi tạo các bảng trong `createClassroom(filename)`, thêm cột `created` nếu chưa tồn tại (tương thích ngược với CSDL cũ):

```js
  if (!all('PRAGMA table_info(slide_media)').some(({ name }) => name === 'created')) {
    db.exec('ALTER TABLE slide_media ADD COLUMN created INTEGER NOT NULL DEFAULT 0');
  }
```

### 1.2. Thêm hàm `pruneUnusedMedia()` và gọi trong `saveMedia()` / `saveDeck()`

Thêm hàm `pruneUnusedMedia` ngay trước `saveMedia`:

```js
  function pruneUnusedMedia(graceMs = 30 * 60_000) {
    const referenced = new Set();
    for (const table of ['decks', 'rooms']) {
      for (const { document } of all('SELECT document FROM ' + table)) {
        const { slides = [] } = JSON.parse(document);
        for (const item of slides) {
          if (item.powerPoint?.id) referenced.add(item.powerPoint.id);
          for (const image of item.images ?? []) referenced.add(image.id);
        }
      }
    }
    const cutoff = Date.now() - graceMs;
    const remove = db.prepare('DELETE FROM slide_media WHERE id = ?');
    for (const { id, created } of all('SELECT id, created FROM slide_media')) {
      if (!referenced.has(id) && created < cutoff) remove.run(id);
    }
  }
```

Cập nhật `saveMedia(entries, owner)` để dọn rác trước khi kiểm tra trần 18 MiB và ghi dấu `created`:

```js
  function saveMedia(entries, owner) {
    if (!entries.length) return;
    const now = Date.now();
    db.exec('BEGIN IMMEDIATE');
    try {
      pruneUnusedMedia();
      const needed = entries.reduce((total, entry) => total + entry.data.length, 0);
      let used = one('SELECT coalesce(sum(length(data)), 0) AS bytes FROM slide_media').bytes;
      if (used + needed > 18 * 1024 * 1024) {
        // Nếu vẫn vượt trần, dọn cả ảnh nháp chưa lưu cũ hơn 2 phút.
        pruneUnusedMedia(2 * 60_000);
        used = one('SELECT coalesce(sum(length(data)), 0) AS bytes FROM slide_media').bytes;
      }
      if (used + needed > 18 * 1024 * 1024) {
        throw new AppError(409, 'Kho hình ảnh đã đầy. Chọn bản PowerPoint có ảnh nhẹ hơn.');
      }
      const insert = db.prepare('INSERT INTO slide_media(id, owner_id, mime, data, created) VALUES (?, ?, ?, ?, ?)');
      for (const { id, mime, data } of entries) insert.run(id, owner, mime, data, now);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }
```

Trong `saveDeck()`, gọi `pruneUnusedMedia();` ngay sau khi cập nhật bài giảng thành công (trước `return getDeck(id, owner);`).

---

## 2. `src/powerpoint-layout.js` — Xếp hàng tuần tự, hỗ trợ hủy và ghi log

Thay thế phần khai báo biến `running` và hàm `renderPowerPoint`:

```js
const previewLimit = 12 * 1024 * 1024;
const stopDelay = 1200;
let queue = Promise.resolve();

async function renderOnce(buffer, count, signal) {
  if (!program || signal?.aborted) return null;
  let folder;
  let tempRoot;
  let office;
  let stopped;
  const killOffice = () => {
    if (!office?.pid || office.exitCode !== null) return;
    run(join(windows, 'System32', 'taskkill.exe'), ['/PID', String(office.pid), '/T', '/F'],
      { windowsHide: true, timeout: 5000 }).catch(() => {});
  };
  signal?.addEventListener('abort', killOffice, { once: true });
  try {
    tempRoot = await realpath(tmpdir());
    folder = await mkdtemp(join(tempRoot, 'nmpm-powerpoint-'));
    const input = join(folder, 'slides.pptx');
    await writeFile(input, buffer);
    const pipe = 'nmpm_' + randomUUID().replaceAll('-', '');
    const profile = pathToFileURL(join(folder, 'profile')).href;
    office = spawn(join(program, 'soffice.com'), [
      '-env:UserInstallation=' + profile, '--headless', '--nologo', '--nodefault', '--norestore',
      '--accept=pipe,name=' + pipe + ';urp;StarOffice.ComponentContext'
    ], { windowsHide: true, cwd: folder, stdio: 'ignore' });
    stopped = new Promise(resolve => {
      office.once('error', () => resolve(false));
      office.once('close', () => resolve(true));
    });
    if (!office.pid) return null;
    const { stdout } = await run(join(program, 'python.exe'), [script, pipe, input, folder, String(count)], {
      cwd: folder, windowsHide: true, timeout: 65_000, maxBuffer: 32_768, signal
    });
    const pages = JSON.parse(stdout);
    if (!Array.isArray(pages) || pages.length !== count) return null;
    const previews = [];
    let total = 0;
    for (const [index, { width, height }] of pages.entries()) {
      if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || width > 1600 || height < 1 || height > 1200) return null;
      const path = join(folder, String(index + 1) + '.jpg');
      const info = await stat(path);
      total += info.size;
      if (!info.isFile() || info.size > 5_000_000 || total > previewLimit) return null;
      const data = await readFile(path);
      if (!data.subarray(0, 3).equals(Buffer.from([0xff, 0xd8, 0xff]))) return null;
      previews.push({ data, width, height });
    }
    return previews;
  } catch (error) {
    if (!signal?.aborted) console.warn('powerpoint:', error?.message ?? error);
    return null;
  } finally {
    signal?.removeEventListener('abort', killOffice);
    try {
      if (office?.pid && !(await Promise.race([stopped, delay(stopDelay, false, { ref: false })])) && office.exitCode === null) {
        await run(join(windows, 'System32', 'taskkill.exe'), ['/PID', String(office.pid), '/T', '/F'],
          { windowsHide: true, timeout: 5000 }).catch(() => {});
        await Promise.race([stopped, delay(stopDelay, false, { ref: false })]);
      }
      if (folder) {
        const verified = await realpath(folder);
        if (dirname(verified) === tempRoot && basename(verified).startsWith('nmpm-powerpoint-')) {
          await rm(verified, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
        }
      }
    } catch {
      console.warn('Chưa dọn được thư mục tạm của bộ hiển thị PowerPoint.');
    }
  }
}

export function renderPowerPoint(buffer, count, { signal } = {}) {
  const task = queue.then(() => renderOnce(buffer, count, signal));
  queue = task.catch(() => {});
  return task;
}
```

---

## 3. `src/server.js` — `ETag` cho ảnh, `AbortSignal`, `layoutReason` và `requestTimeout`

### 3.1. Thêm hỗ trợ `ETag` / `304 Not Modified` cho `sendMedia()`

Thay thế hàm `sendMedia`:

```js
function sendMedia(req, res, id, { mime, data }) {
  const etag = '"' + id + '"';
  if (req.headers['if-none-match'] === etag) {
    res.writeHead(304, { ETag: etag, 'Cache-Control': 'private, no-cache' });
    return res.end();
  }
  res.writeHead(200, {
    'Content-Type': mime,
    'Content-Length': data.length,
    ETag: etag,
    'Cache-Control': 'private, no-cache'
  });
  res.end(data);
}
```

Cập nhật 2 chỗ gọi `sendMedia`:

```js
    const deckMedia = pathname.match(/^\/api\/media\/([0-9a-f-]{36})$/);
    if (method === 'GET' && deckMedia) return sendMedia(req, res, deckMedia[1], classroom.media(deckMedia[1], requireHost(req).id));
    const roomMedia = pathname.match(/^\/api\/rooms\/([A-Z2-9]{6})\/media\/([0-9a-f-]{36})$/);
    if (method === 'GET' && roomMedia) {
      const [, code, id] = roomMedia;
      const teacher = currentTeacher(req);
      const asset = teacher && classroom.ownsRoom(code, teacher.id) ? classroom.media(id, teacher.id)
        : classroom.roomMedia(code, id, classroom.studentById(code, studentId(req, code)));
      return sendMedia(req, res, id, asset);
    }
```

### 3.2. Truyền `AbortSignal` cho `renderSlides` và trả `layoutReason`

Trong `createApp`, khai báo `const shutdownSignal = new AbortController();` cùng các biến trạng thái, và gọi `shutdownSignal.abort();` trong `close()`.

Trong nhánh `POST /api/import/pptx`:

```js
      const previews = await renderSlides(buffer, slides.length, { signal: shutdownSignal.signal });
      let layoutReason = previews ? null : 'renderer';
      if (previews) {
        const layouts = previews.map(({ data, width, height }) => ({ id: randomUUID(), mime: 'image/jpeg', data, width, height }));
        try {
          classroom.saveMedia([...entries, ...layouts], owner);
          for (const [index, { id, width, height }] of layouts.entries()) {
            slides[index].powerPoint = { id, width, height, show: true };
          }
          return json(res, { slides, originalLayout: true });
        } catch (error) {
          if (error.status !== 409) throw error;
          layoutReason = 'quota';
        }
      }
      classroom.saveMedia(entries, owner);
      return json(res, { slides, originalLayout: false, layoutReason });
```

### 3.3. Nâng `requestTimeout` cho tải lên `.pptx` 24 MiB

```js
  const server = createServer({ requestTimeout: 60_000, headersTimeout: 15_000 }, (req, res) => {
```

---

## 4. `src/authoring.js` — Kiểm tra tổng byte giải nén thực tế trong vòng lặp

Trong `importPptx()`, cập nhật vòng lặp `for await (const chunk of stream)`:

```js
        try {
          for await (const chunk of stream) {
            entryBytes += chunk.length;
            const totalLimit = image ? 12_000_000 : 16_000_000;
            const currentTotal = image ? mediaBytes : xmlBytes;
            if (entryBytes > partLimit || currentTotal + entryBytes > totalLimit) {
              throw new Error('Invalid part size');
            }
            chunks.push(chunk);
          }
        } finally {
          stream.destroy();
        }
```

---

## 5. `src/backup.js` — Siết kiểm tra dữ liệu khi khôi phục

Trong hàm `restore(snapshot)`, khai báo `let restoredMediaBytes = 0;` trước vòng lặp `for (const [table, columns] of schema)` và bổ sung kiểm tra cho `rooms`, `quiz_library`, `quiz_rounds`, `annotations`, `slide_media`:

```js
          if (table === 'decks') validateDeck(JSON.parse(row.document));
          if (table === 'rooms') {
            const deck = validateDeck(JSON.parse(row.document));
            const maxIndex = deck.slides.length - 1;
            if (row.cursor < 0 || row.cursor > maxIndex || row.revealed < 0 || row.revealed > maxIndex || row.cursor > row.revealed) {
              throw new Error('Invalid room cursor');
            }
          }
          if (['quiz_library', 'quiz_rounds', 'annotations'].includes(table)) {
            const parsed = JSON.parse(row.document);
            if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Invalid document');
          }
          if (table === 'teachers' && (values[names.indexOf('salt')]?.length !== 16 ||
            values[names.indexOf('password_hash')]?.length !== 32)) throw new Error('Invalid teacher');
          if (table === 'slide_media') {
            const image = values[names.indexOf('data')];
            const type = image && mediaType(image);
            restoredMediaBytes += image?.length ?? 0;
            if (!type || image.length > 5_000_000 || restoredMediaBytes > 18 * 1024 * 1024 || type !== row.mime) {
              throw new Error('Invalid image');
            }
          }
```

---

## 6. `public/app.js` — Sửa 5 lỗi giao diện và trạng thái

### 6.1. An toàn DOM khi fallback ảnh PowerPoint

```js
app.addEventListener('error', event => {
  if (event.target.classList?.contains('powerpoint-slide')) {
    const frame = event.target.closest('.powerpoint-frame');
    const fallback = frame?.querySelector('.powerpoint-fallback')?.firstElementChild;
    if (fallback) frame.replaceWith(fallback);
  }
}, true);
```

### 6.2. Đóng menu tài khoản khi bấm Sao lưu dữ liệu

Trong handler `document.querySelector('[data-action="backup"]').onclick`:

```js
    document.querySelector('[data-action="backup"]').onclick = event => {
      event.stopPropagation();
      const menu = event.currentTarget.closest('.command-menu');
      if (menu) menu.open = false;
      setBusy(event.currentTarget, async () => {
        // ... giữ nguyên phần tải bản sao lưu ...
      });
    };
```

### 6.3. Tự chuyển sang xem nội dung chỉnh sửa khi Biên tập bằng AI & hiển thị lý do `layoutReason`

Trong `studio()`, nhánh `case 'rewrite'`:

```js
          if (mode === 'notes') item.notes = first.notes;
          else {
            Object.assign(item, { title: first.title, body: first.body, notes: first.notes });
            if (item.powerPoint) item.powerPoint.show = false;
            if (rest.length) deck.slides.splice(index + 1, 0, ...rest);
            unapproveSources(item.id);
          }
```

Trong `#pptx-file.onchange`:

```js
        show(result.originalLayout
          ? `Đã nhập ${result.slides.length} slide theo bố cục PowerPoint.`
          : result.layoutReason === 'quota'
            ? `Đã nhập ${result.slides.length} slide dạng chỉnh sửa vì kho hình ảnh đã gần đầy.`
            : `Đã nhập ${result.slides.length} slide dạng chỉnh sửa. Chưa dựng được bố cục PowerPoint trên máy chủ.`);
```

### 6.4. Sửa ghi đè nút `#end-session` và giữ hộp thoại mở nếu kết thúc lỗi

1. Trong `draw()` của vai trò `host`, **xóa** dòng thừa sau `update('#stage', ...)`:
   ```js
   document.querySelector('#end-session').disabled = state.ended; // <-- XÓA dòng này
   ```
2. Trong handler `#end-form.onsubmit`, chỉ đóng hộp thoại khi phiên thực sự đã kết thúc:
   ```js
    document.querySelector('#end-form').onsubmit = async event => {
      event.preventDefault();
      await sendHost({ action: 'end' }, event.submitter);
      if (state.ended) dialog.close();
    };
   ```

### 6.5. Sửa kẹt `pendingQuiz` và gắn `roundId` cho `receiptMessage`

Trong `live(code, role)`:

1. Đổi `let receiptMessage = '';` thành `let receipt = null;` (dạng `{ roundId, text }`).
2. Cập nhật `confirmQuiz`:
   ```js
  function confirmQuiz(roundId, choice) {
    confirmed = { roundId, choice };
    storePending(null);
    receipt = { roundId, text: 'Máy chủ đã nhận đáp án ' + String.fromCharCode(65 + choice) + '.' };
  }
   ```
3. Trong `submitQuiz(submission)`, đổi `receiptMessage = error.message;` thành `receipt = { roundId: submission.roundId, text: error.message };`.
4. Thêm hàm `reconcilePending()` và gọi ngay sau khi tải `state` ban đầu lẫn bên trong `receiveState()`:
   ```js
  function reconcilePending() {
    if (!pendingQuiz) return;
    if (state.quiz?.id === pendingQuiz.roundId && Number.isInteger(state.quiz.myChoice)) {
      confirmQuiz(state.quiz.id, state.quiz.myChoice);
    } else if (state.ended || (state.quiz && state.quiz.id !== pendingQuiz.roundId)) {
      storePending(null);
    }
  }
   ```
5. Trong `draw()` của vai trò `student`, chỉ khóa lượt quiz khớp `pendingQuiz` và chỉ hiện thẻ biên nhận cho đúng lượt hiện tại:
   ```js
      const activePending = pendingQuiz && (!state.quiz || pendingQuiz.roundId === state.quiz.id) ? pendingQuiz : null;
      const activeReceipt = receipt && receipt.roundId === state.quiz?.id ? receipt.text : '';
      update('#live-quiz', quiz ? quizPanel(quiz, role, state.ended, {
        choice: quizChoice?.roundId === quiz.id ? quizChoice.choice : null,
        blocked: Boolean(activePending || quizSending || connectionState !== 'online')
      }) + quizHistory(state.quizHistory) : '');
      const receiptNode = document.querySelector('#quiz-receipt');
      receiptNode.hidden = !activePending && !activeReceipt;
      const receiptText = quizSending ? 'Đang gửi đáp án…' : activePending
        ? 'Chưa xác nhận đã nộp. Thử lại khi có kết nối.' : activeReceipt;
      const receiptStatus = receiptNode.querySelector('[role="status"]');
      if (receiptStatus.textContent !== receiptText) receiptStatus.textContent = receiptText;
      const retry = document.querySelector('#retry-quiz');
      retry.hidden = !activePending;
      retry.disabled = quizSending || !['online', 'ended'].includes(connectionState);
   ```

---

## Checklist xác minh tại đợt vá

- [ ] **Dọn kho ảnh `slide_media`:** Nhập thử tệp `.pptx` nhiều ảnh rồi hủy không lưu, lặp lại nhiều lần — xác nhận `pruneUnusedMedia()` giải phóng ảnh mồ côi thay vì kẹt cứng 409 vĩnh viễn.
- [ ] **Biên nhận quiz & đổi lượt:** Ngắt mạng trên tab sinh viên ở lượt quiz 1, bấm nộp để hiện biên nhận chờ; giảng viên đóng lượt 1 và mở lượt 2; bật mạng lại — sinh viên có thể chọn và nộp lượt 2 bình thường, và thẻ biên nhận không bám sang slide không có quiz.
- [ ] **Nút Kết thúc phiên:** Khi quiz đang ở trạng thái **Đang mở**, nút **Kết thúc phiên** phải ở trạng thái `disabled`.
- [ ] **Cache ảnh slide (`304`):** Mở DevTools -> Network trên tab sinh viên, bấm qua lại giữa 2 slide có ảnh PowerPoint — các lần tải lại phải trả về `304 Not Modified`.
- [ ] **Biên tập bằng AI trên slide PowerPoint:** Nhập `.pptx`, bấm **Biên tập bằng AI** -> **Rút gọn nội dung** — khung xem trước tự chuyển sang hiển thị nội dung mới đã rút gọn.

## Kết quả áp dụng

- **Kho ảnh và sao lưu.** Kiểm thử với SQLite tạm xác nhận ảnh nháp quá hạn được dọn khi gần đầy và ảnh trong bài đã lưu hoặc phiên cũ vẫn tải được. Bản sao lưu thiếu cột `created` vẫn khôi phục được. Dữ liệu quiz hoặc vị trí slide sai bị từ chối.
- **Kết xuất PowerPoint.** Kiểm thử với LibreOffice thật xác nhận hủy lượt đang chạy, dọn thư mục tạm và xử lý các lượt chờ đúng thứ tự. Bản Windows tiếp tục mang sẵn bộ kết xuất.
- **Ảnh và AI.** Đã kiểm tra tệp thật 31 slide, phản hồi `304` sau khi kiểm tra quyền và khung xem trước tự đổi khi nhận nội dung AI rút gọn. Phản hồi AI trong ca này được mô phỏng.
- **Quiz và kết thúc phiên.** Trên Chrome ở chiều rộng 390 px, mô phỏng mất mạng giữa hai lượt rồi gửi được đáp án ở lượt mới. Nút kết thúc bị khóa khi quiz mở. Hộp thoại tiếp tục hiển thị khi gửi yêu cầu lỗi và CMD tự thoát khi kết thúc thành công.
- **Bộ kiểm thử tự động tại đợt vá.** `npm test` đạt 20/20 ở mốc lịch sử này.

## Đối chiếu với bản nộp ngày 31/12/2026

- Bộ kiểm thử hiện tại đạt **44/44**. Phạm vi kiểm chứng và kết quả đo tải nằm trong [nhật ký AI](../AI_LOG.md).
- Với bài giữ PPTX gốc, Studio dùng trình sửa từng đoạn chữ và ghi chú rồi xuất lại tệp gốc. Biên tập AI trên slide được thực hiện ở luồng nội dung soạn trong Studio. Slide PPTX đã nhập vẫn có thể làm căn cứ để tạo quiz.
- Gói Windows của đợt vá từng chứa bộ kết xuất PowerPoint. Script đóng gói hiện tại mang sẵn Node.js, llama.cpp, PDF.js và KaTeX. Việc dựng ảnh PPTX dùng LibreOffice hoặc runtime tương thích được phát hiện trên máy chủ.
