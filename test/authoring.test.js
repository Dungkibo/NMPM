import assert from 'node:assert/strict';
import { once } from 'node:events';
import { test } from 'node:test';
import { crc32 } from 'node:zlib';
import { createAuthoring, importPptx } from '../src/authoring.js';
import { createApp } from '../src/server.js';

function zipFiles(files) {
  const records = [];
  const index = [];
  let offset = 0;
  for (const [path, text] of Object.entries(files)) {
    const name = Buffer.from(path);
    const payload = Buffer.from(text);
    const crc = crc32(payload);
    const entry = Buffer.alloc(30);
    entry.writeUInt32LE(0x04034b50);
    entry.writeUInt16LE(20, 4);
    entry.writeUInt32LE(crc, 14);
    entry.writeUInt32LE(payload.length, 18);
    entry.writeUInt32LE(payload.length, 22);
    entry.writeUInt16LE(name.length, 26);
    records.push(entry, name, payload);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(payload.length, 20);
    central.writeUInt32LE(payload.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    index.push(central, name);
    offset += entry.length + name.length + payload.length;
  }
  const middle = Buffer.concat(index);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(index.length / 2, 8);
  end.writeUInt16LE(index.length / 2, 10);
  end.writeUInt32LE(middle.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...records, middle, end]);
}

test('ảnh PowerPoint trả 304 sau khi kiểm tra quyền và kết xuất được hủy khi đóng máy chủ', async context => {
  const rendered = Buffer.from([0xff, 0xd8, 0xff, 1]);
  const started = Promise.withResolvers();
  const canceled = Promise.withResolvers();
  let jobs = 0;
  const app = await createApp({
    teacherPassword: 'powerpoint-test',
    renderSlides: async (buffer, count, { signal }) => {
      assert.ok(Buffer.isBuffer(buffer));
      assert.equal(count, 1);
      if (++jobs === 1) return [{ width: 1600, height: 900, data: rendered }];
      started.resolve();
      await once(signal, 'abort');
      canceled.resolve();
      return null;
    }
  });
  context.after(app.close);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const origin = 'http://127.0.0.1:' + app.server.address().port;
  const auth = await fetch(origin + '/api/auth', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'powerpoint-test' })
  });
  const cookie = auth.headers.get('set-cookie').split(';')[0];
  await auth.json();
  const pptx = zipFiles({
    'ppt/presentation.xml': '<p:presentation xmlns:p="urn:p" xmlns:r="urn:r"><p:sldIdLst><p:sldId r:id="r"/></p:sldIdLst></p:presentation>',
    'ppt/_rels/presentation.xml.rels': '<Relationships><Relationship Id="r" Type="urn/slide" Target="slides/slide1.xml"/></Relationships>',
    'ppt/slides/slide1.xml': '<sld><p><t>Slide kiểm thử</t></p></sld>'
  });
  const upload = () => fetch(origin + '/api/import/pptx', {
    method: 'POST',
    headers: { Cookie: cookie, 'Content-Type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation' },
    body: pptx
  });

  const first = await upload();
  assert.equal(first.status, 200);
  const imported = await first.json();
  assert.equal(imported.originalLayout, true);
  const url = origin + '/api/media/' + imported.slides[0].powerPoint.id;
  const media = await fetch(url, { headers: { Cookie: cookie } });
  assert.equal(media.headers.get('cache-control'), 'private, no-cache');
  const tag = media.headers.get('etag');
  assert.ok(tag);
  assert.deepEqual(Buffer.from(await media.arrayBuffer()), rendered);
  const unchanged = await fetch(url, { headers: { Cookie: cookie, 'If-None-Match': 'W/' + tag } });
  assert.equal(unchanged.status, 304);
  assert.equal(await unchanged.text(), '');
  const unauthenticated = await fetch(url, { headers: { 'If-None-Match': tag } });
  assert.equal(unauthenticated.status, 401);
  await unauthenticated.json();

  const next = upload();
  await started.promise;
  const closing = app.close();
  await canceled.promise;
  const interrupted = await next;
  assert.equal(interrupted.status, 503);
  await interrupted.json();
  await closing;
});

test('nhập tiêu đề và văn bản PPTX theo thứ tự trong bài', async () => {
  const slideXml = (title) => `<p:sld xmlns:p="urn:p" xmlns:a="urn:a"><p:cSld><p:spTree>
    <p:sp><p:nvSpPr><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr><p:txBody><a:p><a:r><a:t>${title}</a:t></a:r></a:p></p:txBody></p:sp>
    <p:sp><p:txBody><a:p><a:r><a:t>Nội dung</a:t></a:r><a:br/><a:r><a:t>Dòng hai</a:t></a:r></a:p></p:txBody></p:sp>
  </p:spTree></p:cSld></p:sld>`;
  const pptx = zipFiles({
    'PPT/Presentation.XML': '<p:presentation xmlns:p="urn:p" xmlns:r="urn:r"><p:sldIdLst><p:sldId id="251" r:id="rId2"/><p:sldId id="256" r:id="rId1"/></p:sldIdLst></p:presentation>',
    'ppt/_RELS/Presentation.XML.RELS': '<Relationships><Relationship Id="ignored"/><Relationship Id="rId1" Type="urn/slide" Target="Slides/SLIDE1.XML"/><Relationship Id="rId2" Type="urn/slide" Target="slides/slide2.xml"/></Relationships>',
    'ppt/slides/slide1.xml': slideXml('Thứ hai'),
    'ppt/slides/slide2.xml': slideXml('Đầu tiên').replace('</p:spTree>',
      '<p:pic xmlns:r="urn:r"><p:cNvPr descr="Ảnh minh họa"/><a:blip r:embed="img"/></p:pic><p:graphicFrame xmlns:r="urn:r"><p:chart r:id="chart"/></p:graphicFrame></p:spTree>'),
    'ppt/slides/_rels/slide2.xml.rels': '<Relationships><Relationship Id="img" Type="urn/image" Target="../media/PICTURE.PNG"/><Relationship Id="chart" Type="urn/chart" Target="../charts/chart1.xml"/></Relationships>',
    'ppt/media/picture.png': Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jEKsAAAAASUVORK5CYII=', 'base64'),
    'ppt/charts/chart1.xml': '<chartSpace><chart><title><p><t>Tỷ lệ tham gia</t></p></title><ser><tx><v>Lớp A</v></tx><cat><pt idx="0"><v>Tuần 1</v></pt></cat><val><pt idx="0"><v>42</v></pt></val></ser></chart></chartSpace>'
  });
  const images = [];
  const slides = await importPptx(pptx, { addImage(type, data) {
    images.push({ type, size: data.length });
    return 'picture';
  } });
  assert.deepEqual(slides.map(({ title }) => title), ['Đầu tiên', 'Thứ hai']);
  assert.equal(slides[0].body, 'Nội dung\nDòng hai');
  assert.equal(images[0].type, 'image/png');
  assert.deepEqual(slides[0].images, [{ id: 'picture', alt: 'Ảnh minh họa' }]);
  assert.deepEqual(slides[0].charts, [{ title: 'Tỷ lệ tham gia', categories: ['Tuần 1'], series: [{ name: 'Lớp A', values: [42] }] }]);
  await assert.rejects(importPptx(Buffer.from('not a zip')), { status: 400 });
});

test('AI dùng JSON, giữ slide nguồn hợp lệ và luôn trả quiz nháp', async () => {
  const called = [];
  const pending = [
    { title: 'Đặt ghế', slides: [{ title: 'Ghế A5', body: 'Yêu cầu giữ ghế.', notes: 'Gợi ý' }] },
    { question: 'Ghế đã giữ chưa?', options: ['Có', 'Chưa'], correctIndex: 1, explanation: 'Chờ xác nhận.', sourceIds: ['s1', 'unknown'] },
    { slides: [{ title: 'Ghế A5', body: 'Xác nhận trên máy chủ.', notes: 'Gợi ý mới' }] }
  ];
  const authoring = createAuthoring({
    key: 'fixture',
    model: 'fixture-model',
    fetcher: async (url, options) => {
      called.push({ url, body: JSON.parse(options.body) });
      return Response.json({ choices: [{ message: { content: JSON.stringify(pending.shift()) } }] });
    }
  });
  const drafted = await authoring.generateSlides({ topic: 'Tranh chấp khi đặt ghế', audience: 'Sinh viên', count: 1 });
  assert.equal(drafted.slides[0].layout, 'title');
  const quiz = await authoring.generateQuiz({ slides: [{ id: 's1', title: drafted.slides[0].title, body: drafted.slides[0].body }] });
  assert.deepEqual(quiz.sourceIds, ['s1']);
  assert.equal(quiz.approved, false);
  assert.equal(quiz.correctIndex, 1);
  assert.equal((await authoring.rewrite({ mode: 'shorten', title: 'Ghế A5', body: 'Yêu cầu giữ ghế.' }))[0].body, 'Xác nhận trên máy chủ.');
  assert.equal(called[0].body.model, 'fixture-model');
  assert.equal(called[0].body.response_format.type, 'json_object');
  assert.equal(called[0].body.chat_template_kwargs, undefined);
  assert.equal(called[0].url, 'https://api.openai.com/v1/chat/completions');
  await assert.rejects(createAuthoring().generateSlides({ topic: 'X', audience: 'Y', count: 1 }), { status: 503 });
});

test('AI llama.cpp dùng địa chỉ độc lập và hỗ trợ kết nối localhost không cần key', async () => {
  let call;
  const options = { provider: 'llama.cpp', baseUrl: 'http://127.0.0.1:9099/v1/', model: 'class-model' };
  const authoring = createAuthoring({
    ...options,
    fetcher: async (url, { headers, body, redirect }) => {
      call = { url, headers, body: JSON.parse(body), redirect };
      return Response.json({ choices: [{ message: {
        content: JSON.stringify({ title: 'Bài mẫu', slides: [{ title: 'Bài mẫu' }] })
      } }] });
    }
  });
  assert.equal(authoring.configured, true);
  assert.equal((await authoring.generateSlides({ topic: 'Bài mẫu', audience: 'Sinh viên', count: 1 })).title, 'Bài mẫu');
  assert.equal(call.url, 'http://127.0.0.1:9099/v1/chat/completions');
  assert.equal(call.headers.Authorization, undefined);
  assert.equal(call.redirect, 'error');
  assert.deepEqual(call.body.chat_template_kwargs, { enable_thinking: false });
  assert.equal(call.body.stream, false);
  assert.equal(createAuthoring({ provider: 'llama.cpp', model: 'class-model' }).configured, false);
  assert.equal(createAuthoring({ ...options, baseUrl: 'https://example.invalid/v1' }).configured, false);
});

test('nhập PDF lưu ảnh bố cục gốc, phục vụ PDF.js cục bộ và từ chối dữ liệu không hợp lệ', async context => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46]);
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jEKsAAAAASUVORK5CYII=', 'base64');
  const app = await createApp({ teacherPassword: 'pdf-test', renderSlides: async () => null });
  context.after(app.close);
  app.server.listen(0, '127.0.0.1');
  await once(app.server, 'listening');
  const origin = 'http://127.0.0.1:' + app.server.address().port;

  // Kiểm tra tài nguyên PDF.js phục vụ cục bộ và chặn path traversal
  const pdfLib = await fetch(origin + '/pdfjs/pdf.min.mjs');
  assert.equal(pdfLib.status, 200);
  assert.match(pdfLib.headers.get('content-type'), /text\/javascript/);
  await pdfLib.arrayBuffer();
  const pdfWorker = await fetch(origin + '/pdfjs/pdf.worker.min.mjs');
  assert.equal(pdfWorker.status, 200);
  await pdfWorker.arrayBuffer();
  const traversal = await fetch(origin + '/pdfjs/cmaps/..%2f..%2fpackage.json');
  assert.equal(traversal.status, 404);
  await traversal.json();

  // Chưa đăng nhập bị chặn 401
  const unauth = await fetch(origin + '/api/import/pdf', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pages: [{ title: 'T1', body: '', width: 1600, height: 900, image: jpeg.toString('base64') }] })
  });
  assert.equal(unauth.status, 401);
  await unauth.json();

  const auth = await fetch(origin + '/api/auth', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: 'pdf-test' })
  });
  const cookie = auth.headers.get('set-cookie').split(';')[0];
  await auth.json();

  // Từ chối ảnh không phải JPEG và kích thước không hợp lệ
  for (const payload of [
    { pages: [] },
    { pages: [{ title: 'Sai ảnh', body: '', width: 1600, height: 900, image: png.toString('base64') }] },
    { pages: [{ title: 'Quá rộng', body: '', width: 1601, height: 900, image: jpeg.toString('base64') }] }
  ]) {
    const bad = await fetch(origin + '/api/import/pdf', {
      method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' }, body: JSON.stringify(payload)
    });
    assert.equal(bad.status, 400);
    await bad.json();
  }

  // Nhập hợp lệ 2 trang PDF và chiếu trên phòng học
  const ok = await fetch(origin + '/api/import/pdf', {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pages: [
        { title: 'Trang bìa PDF', body: 'Phụ đề trang 1', width: 1600, height: 900, image: jpeg.toString('base64') },
        { title: '', body: 'Nội dung trang 2', width: 1200, height: 900, image: jpeg.toString('base64') }
      ]
    })
  });
  assert.equal(ok.status, 200);
  const imported = await ok.json();
  assert.equal(imported.originalLayout, true);
  assert.equal(imported.slides.length, 2);
  assert.equal(imported.slides[0].layout, 'title');
  assert.equal(imported.slides[1].title, 'Slide 2');
  assert.equal(imported.slides[0].powerPoint.show, true);

  // Lưu bài, mở phòng và xác nhận máy chiếu tải được ảnh trang PDF
  const saved = await (await fetch(origin + '/api/decks', {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ title: 'Bài giảng PDF', slides: imported.slides })
  })).json();
  const { code } = await (await fetch(origin + '/api/rooms', {
    method: 'POST', headers: { Cookie: cookie, 'Content-Type': 'application/json' },
    body: JSON.stringify({ deckId: saved.id })
  })).json();
  const projector = await (await fetch(origin + `/api/rooms/${code}/view?role=projector`)).json();
  assert.equal(projector.current.powerPoint.id, imported.slides[0].powerPoint.id);
  const media = await fetch(origin + `/api/rooms/${code}/media/${projector.current.powerPoint.id}`);
  assert.equal(media.status, 200);
  assert.equal(media.headers.get('content-type'), 'image/jpeg');
  assert.deepEqual(Buffer.from(await media.arrayBuffer()), jpeg);
});
