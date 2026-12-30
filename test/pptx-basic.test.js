import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { importPptx } from '../src/authoring.js';
import { createApp } from '../src/server.js';
import {
  createPresentation,
  createPptxBuffer,
  editPptxFile,
  readPptxBuffer,
  readPptxFile,
  writePptxFile
} from '../src/pptx-basic.js';

test('pptx-basic: tạo mới, đọc lại và tương thích với importPptx hiện có', async () => {
  const buffer = createPptxBuffer({
    title: 'Bài giảng Kiến trúc Phần mềm',
    author: 'TS. Nguyễn Minh Anh',
    slides: [
      {
        layout: 'title',
        title: 'Kiến trúc Web Thời Gian Thực',
        body: 'Học phần INT3306 · Học kỳ 2',
        notes: 'Giới thiệu tổng quan bài học trong 2 phút.'
      },
      {
        layout: 'content',
        title: 'Server-Sent Events (SSE)',
        body: 'Kết nối HTTP một chiều bền vững\nTự động nối lại khi mất mạng\nĐộ trễ thấp dưới 50ms',
        notes: 'Nhấn mạnh điểm khác biệt so với Polling.'
      }
    ]
  });

  // Đọc lại bằng chính module pptx-basic
  const parsed = await readPptxBuffer(buffer);
  assert.equal(parsed.title, 'Bài giảng Kiến trúc Phần mềm');
  assert.equal(parsed.author, 'TS. Nguyễn Minh Anh');
  assert.equal(parsed.slides.length, 2);
  assert.equal(parsed.slides[0].layout, 'title');
  assert.equal(parsed.slides[0].title, 'Kiến trúc Web Thời Gian Thực');
  assert.equal(parsed.slides[0].body, 'Học phần INT3306 · Học kỳ 2');
  assert.equal(parsed.slides[0].notes, 'Giới thiệu tổng quan bài học trong 2 phút.');
  assert.equal(parsed.slides[1].layout, 'content');
  assert.equal(parsed.slides[1].title, 'Server-Sent Events (SSE)');
  assert.match(parsed.slides[1].body, /Tự động nối lại khi mất mạng/);
  assert.equal(parsed.slides[1].notes, 'Nhấn mạnh điểm khác biệt so với Polling.');

  // Kiểm tra tương thích ngược với trình nhập PPTX có sẵn của NMPM (src/authoring.js)
  const imported = await importPptx(buffer);
  assert.equal(imported.length, 2);
  assert.equal(imported[0].title, 'Kiến trúc Web Thời Gian Thực');
  assert.equal(imported[1].title, 'Server-Sent Events (SSE)');
});

test('pptx-basic: đọc tệp từ đĩa, thêm/sửa/di chuyển/xóa slide và ghi ra tệp mới', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'nmpm-pptx-basic-'));
  try {
    const srcPath = join(dir, 'goc.pptx');
    const editedPath = join(dir, 'da-sua.pptx');

    await writePptxFile(srcPath, {
      title: 'Bài gốc',
      author: 'Giảng viên A',
      slides: [
        { layout: 'title', title: 'Trang bìa', body: 'Phiên bản 1' },
        { layout: 'content', title: 'Nội dung A', body: 'Ý 1\nÝ 2' },
        { layout: 'content', title: 'Nội dung tạm', body: 'Sẽ xóa' }
      ]
    });

    await editPptxFile(srcPath, editedPath, (deck) => {
      deck.title = 'Bài đã cập nhật';
      deck.updateSlide(1, { title: 'Nội dung A (mới)', body: 'Ý 1\nÝ 2\nÝ 3', notes: 'Ghi chú mới' });
      deck.removeSlide(2);
      deck.addSlide({ layout: 'content', title: 'Tổng kết', body: 'Ôn tập và hỏi đáp' });
      deck.moveSlide(2, 1);
    });

    const reloaded = await readPptxFile(editedPath);
    assert.equal(reloaded.title, 'Bài đã cập nhật');
    assert.equal(reloaded.author, 'Giảng viên A');
    assert.equal(reloaded.slides.length, 3);
    assert.equal(reloaded.slides[0].title, 'Trang bìa');
    assert.equal(reloaded.slides[1].title, 'Tổng kết');
    assert.equal(reloaded.slides[2].title, 'Nội dung A (mới)');
    assert.equal(reloaded.slides[2].body, 'Ý 1\nÝ 2\nÝ 3');
    assert.equal(reloaded.slides[2].notes, 'Ghi chú mới');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('pptx-basic: kiểm tra lỗi chỉ số và dữ liệu đầu vào không hợp lệ', async () => {
  const deck = createPresentation({ title: 'Demo' });
  deck.addSlide({ title: 'Slide 1', body: 'Nội dung' });
  assert.throws(() => deck.getSlide(5), RangeError);
  assert.throws(() => deck.removeSlide(-1), RangeError);
  await assert.rejects(() => readPptxBuffer(Buffer.from('not-a-pptx')), /không phải tệp \.pptx|End of central directory/i);
});

test('pptx-basic HTTP: xuất bài giảng ra .pptx theo đúng quyền và nhập lại giữ nguyên ghi chú', async context => {
  const app = await createApp({ renderSlides: async () => null });
  context.after(app.close);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const origin = 'http://127.0.0.1:' + app.server.address().port;

  await fetch(origin + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'GV Xuất PPTX', password: 'pptx-password-1' })
  });
  const login1 = await fetch(origin + '/api/auth', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'GV Xuất PPTX', password: 'pptx-password-1' })
  });
  const cookie1 = login1.headers.get('set-cookie').split(';')[0];

  const created = await (await fetch(origin + '/api/decks', {
    method: 'POST', headers: { Cookie: cookie1, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: 'Bài giảng Xuất PPTX',
      slides: [
        { id: 's1', layout: 'title', title: 'Mở đầu', body: 'Giới thiệu môn học', notes: 'Chào lớp', quiz: null },
        { id: 's2', layout: 'content', title: 'Phần chính', body: 'Ý 1\nÝ 2', notes: 'Giải thích kỹ ý 2', quiz: null }
      ]
    })
  })).json();

  // Xuất .pptx từ bài giảng đã lưu
  const exportRes = await fetch(`${origin}/api/decks/${created.id}/pptx`, { headers: { Cookie: cookie1 } });
  assert.equal(exportRes.status, 200);
  assert.equal(exportRes.headers.get('content-type'), 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  assert.match(exportRes.headers.get('content-disposition') ?? '', /\.pptx"/);
  const pptxBytes = Buffer.from(await exportRes.arrayBuffer());

  // Tài khoản khác không xuất được bài giảng của GV 1
  await fetch(origin + '/api/auth/register', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'GV Khác', password: 'pptx-password-2' })
  });
  const login2 = await fetch(origin + '/api/auth', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'GV Khác', password: 'pptx-password-2' })
  });
  const cookie2 = login2.headers.get('set-cookie').split(';')[0];
  const forbidden = await fetch(`${origin}/api/decks/${created.id}/pptx`, { headers: { Cookie: cookie2 } });
  assert.equal(forbidden.status, 404);

  // Nhập lại đúng tệp .pptx vừa xuất qua POST /api/import/pptx -> giữ đủ tiêu đề, nội dung và ghi chú
  const reimportRes = await fetch(origin + '/api/import/pptx', {
    method: 'POST',
    headers: {
      Cookie: cookie1,
      'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    },
    body: pptxBytes
  });
  assert.equal(reimportRes.status, 200);
  const reimported = await reimportRes.json();
  assert.equal(reimported.slides.length, 2);
  assert.equal(reimported.slides[0].title, 'Mở đầu');
  assert.equal(reimported.slides[0].notes, 'Chào lớp');
  assert.equal(reimported.slides[1].title, 'Phần chính');
  assert.equal(reimported.slides[1].body, 'Ý 1\nÝ 2');
  assert.equal(reimported.slides[1].notes, 'Giải thích kỹ ý 2');
});
