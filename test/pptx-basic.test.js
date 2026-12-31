import assert from 'node:assert/strict';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { test } from 'node:test';
import yauzl from 'yauzl';
import { importPptx } from '../src/authoring.js';
import { createApp } from '../src/server.js';
import {
  buildZipBuffer,
  createPresentation,
  createPptxBuffer,
  editPptxFile,
  readPptxBuffer,
  readPptxFile,
  writePptxFile
} from '../src/pptx-basic.js';

import { XMLSerializer, DOMParser } from '@xmldom/xmldom';
import { pptxMime } from '../src/decks.js';
import { exportOriginalPptx, getOriginalPptxText, inspectOriginalPptx } from '../src/pptx-original.js';

async function zipParts(buffer) {
  const archive = await yauzl.fromBufferPromise(buffer, { lazyEntries: true });
  const parts = new Map();
  try {
    for await (const entry of archive.eachEntry()) {
      const bytes = [];
      for await (const chunk of await archive.openReadStreamPromise(entry)) bytes.push(chunk);
      parts.set(entry.fileName, Buffer.concat(bytes));
    }
  } finally {
    archive.close();
  }
  return parts;
}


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

async function unpackZipEntries(buffer) {
  const map = new Map();
  const zip = await yauzl.fromBufferPromise(buffer, { lazyEntries: true });
  try {
    for await (const entry of zip.eachEntry()) {
      const chunks = [];
      const stream = await zip.openReadStreamPromise(entry);
      try {
        for await (const c of stream) chunks.push(c);
      } finally {
        stream.destroy();
      }
      map.set(entry.fileName, Buffer.concat(chunks));
    }
  } finally {
    zip.close();
  }
  return map;
}

function repackZip(entriesMap) {
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[i] = c >>> 0;
  }
  const crc32 = (b) => {
    let crc = 0xffffffff;
    for (let i = 0; i < b.length; i++) crc = crcTable[(crc ^ b[i]) & 0xff] ^ (crc >>> 8);
    return (crc ^ 0xffffffff) >>> 0;
  };
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, raw] of entriesMap.entries()) {
    const nb = Buffer.from(name, 'utf8');
    const comp = deflateRawSync(raw);
    const sum = crc32(raw);
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(0x0800, 6); l.writeUInt16LE(8, 8);
    l.writeUInt32LE(sum, 14); l.writeUInt32LE(comp.length, 18); l.writeUInt32LE(raw.length, 22); l.writeUInt16LE(nb.length, 26);
    locals.push(l, nb, comp);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(8, 10);
    c.writeUInt32LE(sum, 16); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(raw.length, 24); c.writeUInt16LE(nb.length, 28); c.writeUInt32LE(offset, 42);
    centrals.push(c, nb);
    offset += l.length + nb.length + comp.length;
  }
  const cd = Buffer.concat(centrals);
  const e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(entriesMap.size, 8); e.writeUInt16LE(entriesMap.size, 10);
  e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, e]);
}

// 1x1 PNG hợp lệ thật
const SAMPLE_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d4948445200000001000000010802000000907753de0000000c49444154789c6360f8cf000002050102a746c29d0000000049454e44ae426082',
  'hex'
);

test('pptx-basic: giữ nguyên byte-for-byte slide chưa sửa, nền, ảnh nhúng, theme và định dạng chữ khi chỉnh sửa tệp .pptx có sẵn', async () => {
  // Tạo tệp .pptx gốc giàu thành phần: theme màu tùy chỉnh, ảnh nhúng PNG, nền riêng, hiệu ứng chuyển trang và màu chữ riêng
  const baseBuffer = createPptxBuffer({
    title: 'Slide gốc thiết kế đẹp',
    author: 'Thiết kế viên',
    slides: [
      { layout: 'title', title: 'Bìa giữ nguyên', body: 'Không động tới slide này', notes: 'Ghi chú bìa' },
      { layout: 'content', title: 'Slide sẽ chỉnh chữ', body: 'Dòng cũ 1\nDòng cũ 2', notes: 'Ghi chú cũ' }
    ]
  });
  const richEntries = await unpackZipEntries(baseBuffer);

  // Tùy biến theme màu đặc trưng #FF5500
  const customTheme = richEntries.get('ppt/theme/theme1.xml').toString('utf8').replace('1D4ED8', 'FF5500');
  richEntries.set('ppt/theme/theme1.xml', Buffer.from(customTheme, 'utf8'));

  // Thêm ảnh PNG vào ppt/media/image1.png + đăng ký Content_Types + gắn <p:pic> & <p:bg> & <p:transition> vào cả slide 1 và slide 2
  richEntries.set('ppt/media/image1.png', SAMPLE_PNG);
  const ctWithPng = richEntries.get('[Content_Types].xml').toString('utf8')
    .replace('</Types>', '<Default Extension="png" ContentType="image/png"/></Types>');
  richEntries.set('[Content_Types].xml', Buffer.from(ctWithPng, 'utf8'));

  const picXml = `<p:pic><p:nvPicPr><p:cNvPr id="99" name="HinhMinhHoa" descr="Anh goc"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId9"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr><a:xfrm><a:off x="500000" y="500000"/><a:ext cx="1200000" cy="1200000"/></a:xfrm></p:spPr></p:pic>`;
  const bgXml = `<p:bg><p:bgPr><a:solidFill><a:srgbClr val="112233"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>`;
  const transitionXml = `<p:transition spd="med"><p:fade/></p:transition>`;

  for (const num of [1, 2]) {
    const sKey = `ppt/slides/slide${num}.xml`;
    let sXml = richEntries.get(sKey).toString('utf8');
    sXml = sXml.replace('<p:spTree>', bgXml + '<p:spTree>');
    sXml = sXml.replace('</p:spTree>', picXml + '</p:spTree>');
    sXml = sXml.replace('</p:sld>', transitionXml + '</p:sld>');
    if (num === 2) {
      // Đổi màu tiêu đề slide 2 sang AABBCC, cỡ chữ 3600 để kiểm chứng sửa chữ vẫn giữ định dạng
      sXml = sXml.replace('sz="3200"', 'sz="3600"').replace('val="1D4ED8"', 'val="AABBCC"');
    }
    richEntries.set(sKey, Buffer.from(sXml, 'utf8'));

    const rKey = `ppt/slides/_rels/slide${num}.xml.rels`;
    const rXml = richEntries.get(rKey).toString('utf8').replace(
      '</Relationships>',
      '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>'
    );
    richEntries.set(rKey, Buffer.from(rXml, 'utf8'));
  }

  const richPptx = repackZip(richEntries);
  const originalSlide1Bytes = richEntries.get('ppt/slides/slide1.xml');
  const originalThemeBytes = richEntries.get('ppt/theme/theme1.xml');

  // 1) Đọc rồi lưu lại không sửa gì -> giữ nguyên tuyệt đối slide 1, slide 2, ảnh, theme
  const untouched = await readPptxBuffer(richPptx);
  const passThroughEntries = await unpackZipEntries(untouched.toBuffer());
  assert.deepEqual(passThroughEntries.get('ppt/slides/slide1.xml'), originalSlide1Bytes);
  assert.deepEqual(passThroughEntries.get('ppt/slides/slide2.xml'), richEntries.get('ppt/slides/slide2.xml'));
  assert.deepEqual(passThroughEntries.get('ppt/media/image1.png'), SAMPLE_PNG);
  assert.deepEqual(passThroughEntries.get('ppt/theme/theme1.xml'), originalThemeBytes);

  // 2) Chỉnh sửa CHỈ slide 2, thêm slide 3 và đổi vị trí -> slide 1, ảnh, theme giữ nguyên 100%, slide 2 giữ nền/ảnh/màu chữ/hiệu ứng!
  const deck = await readPptxBuffer(richPptx);
  deck.updateSlide(1, { title: 'Slide 2 đã đổi tiêu đề', body: 'Nội dung mới A\nNội dung mới B', notes: 'Ghi chú sau sửa' });
  deck.addSlide({ layout: 'content', title: 'Slide 3 thêm mới', body: 'Điểm bổ sung' });
  const editedBuffer = deck.toBuffer();
  const editedEntries = await unpackZipEntries(editedBuffer);

  // Slide 1 chưa chạm tới -> byte-for-byte y hệt bản gốc
  assert.deepEqual(editedEntries.get('ppt/slides/slide1.xml'), originalSlide1Bytes);
  // Ảnh nhúng và theme màu #FF5500 -> byte-for-byte y hệt bản gốc
  assert.deepEqual(editedEntries.get('ppt/media/image1.png'), SAMPLE_PNG);
  assert.deepEqual(editedEntries.get('ppt/theme/theme1.xml'), originalThemeBytes);

  // Slide 2 đã sửa chữ -> vẫn giữ nguyên nền #112233, ảnh HinhMinhHoa, hiệu ứng <p:fade/> và màu chữ #AABBCC cỡ 3600!
  const editedSlide2Xml = editedEntries.get('ppt/slides/slide2.xml').toString('utf8');
  assert.match(editedSlide2Xml, /Slide 2 đã đổi tiêu đề/);
  assert.match(editedSlide2Xml, /Nội dung mới A/);
  assert.match(editedSlide2Xml, /Nội dung mới B/);
  assert.match(editedSlide2Xml, /val="112233"/);
  assert.match(editedSlide2Xml, /name="HinhMinhHoa"/);
  assert.match(editedSlide2Xml, /<p:fade\s*\/>/);
  assert.match(editedSlide2Xml, /sz="3600"/);
  assert.match(editedSlide2Xml, /val="AABBCC"/);

  // Đọc lại bằng cả readPptxBuffer và importPptx (kèm ảnh!) đều hợp lệ hoàn toàn
  const reloaded = await readPptxBuffer(editedBuffer);
  assert.equal(reloaded.slides.length, 3);
  assert.equal(reloaded.slides[0].title, 'Bìa giữ nguyên');
  assert.equal(reloaded.slides[1].title, 'Slide 2 đã đổi tiêu đề');
  assert.equal(reloaded.slides[1].body, 'Nội dung mới A\nNội dung mới B');
  assert.equal(reloaded.slides[1].notes, 'Ghi chú sau sửa');
  assert.equal(reloaded.slides[2].title, 'Slide 3 thêm mới');

  const collectedImages = [];
  const imported = await importPptx(editedBuffer, {
    addImage(mime, bytes) {
      collectedImages.push({ mime, bytes });
      return 'img-' + collectedImages.length;
    }
  });
  assert.equal(imported.length, 3);
  assert.equal(imported[0].images?.length, 1);
  assert.equal(imported[1].images?.length, 1);
  assert.deepEqual(collectedImages[0].bytes, SAMPLE_PNG);
});


test('PPTX gốc: giữ kích thước, định dạng, hình ảnh và các phần không sửa', async () => {
  const original = createPptxBuffer({
    title: 'Giữ bố cục gốc',
    slides: [
      { layout: 'title', title: 'Tiêu đề gốc', body: 'Phụ đề', notes: 'Ghi chú gốc' },
      { title: 'Slide thứ hai', body: 'Chữ gốc' }
    ]
  });
  const parts = await zipParts(original);
  parts.set('ppt/presentation.xml', Buffer.from(parts.get('ppt/presentation.xml').toString()
    .replace('cx="12192000" cy="6858000"', 'cx="9144000" cy="6858000"')));
  parts.set('ppt/media/image1.png', Buffer.from('89504e470d0a1a0a010203', 'hex'));
  const source = buildZipBuffer([...parts]);
  const [notes] = await inspectOriginalPptx(source);
  assert.equal(notes, 'Ghi chú gốc');
  assert.deepEqual(await exportOriginalPptx(source, [{ notes }, { notes: '' }]), source);

  const [titleBox] = await getOriginalPptxText(source, 0);
  const [{ id }] = titleBox.paragraphs[0].runs;
  const edited = await exportOriginalPptx(source, [
    { notes: 'Ghi chú mới\nDòng thứ hai', pptxEdits: [[id, 'Tiêu đề mới & tiếng Việt']] },
    { notes: '' }
  ]);
  const output = await zipParts(edited);
  assert.deepEqual([...parts.keys()], [...output.keys()]);
  for (const [name, value] of parts) {
    if (['ppt/slides/slide1.xml', 'ppt/notesSlides/notesSlide1.xml'].includes(name)) continue;
    assert.deepEqual(output.get(name), value, name);
  }
  const first = parts.get('ppt/slides/slide1.xml').toString();
  const second = output.get('ppt/slides/slide1.xml').toString().replace('Tiêu đề mới &amp; tiếng Việt', 'Tiêu đề gốc');
  const parser = new DOMParser();
  const serializer = new XMLSerializer();
  assert.equal(serializer.serializeToString(parser.parseFromString(second, 'application/xml')),
    serializer.serializeToString(parser.parseFromString(first, 'application/xml')));
  assert.deepEqual(await inspectOriginalPptx(edited), ['Ghi chú mới\nDòng thứ hai', '']);

  const withNotes = await exportOriginalPptx(source, [{ notes }, { notes: 'Ghi chú mới trên slide chưa có ghi chú' }]);
  assert.deepEqual(await inspectOriginalPptx(withNotes), [notes, 'Ghi chú mới trên slide chưa có ghi chú']);
});

test('PPTX gốc qua Studio: phân quyền nguồn, lưu chỉnh sửa và khôi phục được', async context => {
  const app = await createApp({ teacherPassword: 'pptx-source-password', renderSlides: async () => null });
  const restored = await createApp({ teacherPassword: 'pptx-source-password', renderSlides: async () => null });
  async function start(instance) {
    context.after(instance.close);
    instance.server.listen(0, '127.0.0.1');
    await once(instance.server, 'listening');
    return 'http://127.0.0.1:' + instance.server.address().port;
  }
  async function request(origin, path, cookie, method = 'GET', body) {
    const headers = cookie ? { Cookie: cookie } : {};
    if (body !== undefined) headers['Content-Type'] = Buffer.isBuffer(body) ? pptxMime : 'application/json';
    return fetch(origin + '/api' + path, {
      method, headers, body: body === undefined || Buffer.isBuffer(body) ? body : JSON.stringify(body)
    });
  }
  const origin = await start(app);
  const account = { name: 'Giảng viên PPTX', password: 'pptx-owner-password' };
  const register = await request(origin, '/auth/register', null, 'POST', account);
  assert.equal(register.status, 201);
  await register.json();
  const login = await request(origin, '/auth', null, 'POST', account);
  const cookie = login.headers.get('set-cookie').split(';')[0];
  await login.json();

  const input = createPptxBuffer({
    title: 'Mẫu PowerPoint', slides: [{ title: 'Chữ ban đầu', notes: 'Ghi chú ban đầu' }]
  });
  const imported = await request(origin, '/import/pptx', cookie, 'POST', input);
  assert.equal(imported.status, 200);
  const { pptxSource, slides } = await imported.json();
  assert.ok(pptxSource.id);
  const path = '/pptx-source/' + pptxSource.id + '/slides/0';
  assert.equal((await request(origin, path)).status, 401);
  assert.equal((await request(origin, '/media/' + pptxSource.id, cookie)).status, 404);
  const boxes = await (await request(origin, path, cookie)).json();
  const [{ id, text }] = boxes[0].paragraphs[0].runs;
  assert.equal(text, 'Chữ ban đầu');

  const created = await request(origin, '/decks', cookie, 'POST', { title: 'Mẫu PowerPoint', pptxSource, slides });
  assert.equal(created.status, 201);
  const deck = await created.json();
  const exportPath = '/decks/' + deck.id + '/pptx';
  const baseline = await request(origin, exportPath, cookie);
  assert.deepEqual(Buffer.from(await baseline.arrayBuffer()), input);

  deck.slides[0].pptxEdits = [[id, 'Chữ đã sửa']];
  deck.slides[0].notes = 'Ghi chú mới';
  const saved = await request(origin, '/decks/' + deck.id, cookie, 'PUT', deck);
  assert.equal(saved.status, 200);
  await saved.json();
  const response = await request(origin, exportPath, cookie);
  const data = Buffer.from(await response.arrayBuffer());
  assert.equal((await readPptxBuffer(data)).getSlide(0).title, 'Chữ đã sửa');
  assert.deepEqual(await inspectOriginalPptx(data), ['Ghi chú mới']);

  const backup = await request(origin, '/backup', cookie);
  assert.equal(backup.status, 200);
  const restoredOrigin = await start(restored);
  const restore = await request(restoredOrigin, '/backup/restore', null, 'POST', await backup.json());
  assert.equal(restore.status, 200);
  await restore.json();
  const nextLogin = await request(restoredOrigin, '/auth', null, 'POST', account);
  const nextCookie = nextLogin.headers.get('set-cookie').split(';')[0];
  await nextLogin.json();
  const restoredExport = await request(restoredOrigin, exportPath, nextCookie);
  assert.equal(restoredExport.status, 200);
  assert.deepEqual(Buffer.from(await restoredExport.arrayBuffer()), data);
});

test('pptx-basic chất lượng cao: lọc footer/sldNum, dọn rác removeSlide, duplicateSlide, replaceText, inspect và bảo mật', async () => {
  // 1. Dựng tệp gốc có footer (ftr), số trang (sldNum), ảnh nhúng và 3 slide
  const base = createPptxBuffer({
    title: 'Kiến trúc NMPM',
    author: 'GV Kiểm thử',
    slides: [
      { layout: 'title', title: 'Trang bìa NMPM', body: '', notes: 'Mở đầu NMPM' },
      { layout: 'content', title: 'Slide giữ thiết kế', body: '  Dòng có khoảng trắng  \nNội dung NMPM', notes: 'Ghi chú 2' },
      { layout: 'content', title: 'Slide sẽ xóa', body: 'Tạm thời', notes: 'Ghi chú sẽ bị dọn' }
    ]
  });
  const entries = await unpackZipEntries(base);
  entries.set('ppt/media/image1.png', SAMPLE_PNG);
  entries.set('[Content_Types].xml', Buffer.from(
    entries.get('[Content_Types].xml').toString('utf8').replace('</Types>', '<Default Extension="png" ContentType="image/png"/></Types>'),
    'utf8'
  ));
  const chromeXml =
    '<p:sp><p:nvSpPr><p:cNvPr id="50" name="Footer"/><p:cNvSpPr/><p:nvPr><p:ph type="ftr" idx="11"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Chân trang trường học</a:t></a:r></a:p></p:txBody></p:sp>' +
    '<p:sp><p:nvSpPr><p:cNvPr id="51" name="SlideNum"/><p:cNvSpPr/><p:nvPr><p:ph type="sldNum" idx="12"/></p:nvPr></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>‹#›</a:t></a:r></a:p></p:txBody></p:sp>';
  const picXml = '<p:pic><p:nvPicPr><p:cNvPr id="90" name="LogoTruong"/><p:cNvPicPr/><p:nvPr/></p:nvPicPr><p:blipFill><a:blip r:embed="rId9"/><a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr/></p:pic>';

  // Gắn footer + sldNum vào slide 1 (và bỏ subTitle trên slide 1 để test thêm body không đụng sldNum)
  let s1 = entries.get('ppt/slides/slide1.xml').toString('utf8');
  s1 = s1.replace('</p:spTree>', chromeXml + '</p:spTree>');
  entries.set('ppt/slides/slide1.xml', Buffer.from(s1, 'utf8'));

  // Gắn footer + sldNum + ảnh + nền riêng vào slide 2
  let s2 = entries.get('ppt/slides/slide2.xml').toString('utf8');
  s2 = s2.replace('<p:spTree>', '<p:bg><p:bgPr><a:solidFill><a:srgbClr val="0A192F"/></a:solidFill></p:bgPr></p:bg><p:spTree>')
    .replace('</p:spTree>', chromeXml + picXml + '</p:spTree>');
  entries.set('ppt/slides/slide2.xml', Buffer.from(s2, 'utf8'));
  entries.set('ppt/slides/_rels/slide2.xml.rels', Buffer.from(
    entries.get('ppt/slides/_rels/slide2.xml.rels').toString('utf8')
      .replace('</Relationships>', '<Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="../media/image1.png"/></Relationships>'),
    'utf8'
  ));
  const richBuf = buildZipBuffer([...entries]);

  const deck = await readPptxBuffer(richBuf);
  // Footer & sldNum KHÔNG lọt vào body!
  assert.equal(deck.getSlide(0).body, '');
  assert.doesNotMatch(deck.getSlide(1).body, /Chân trang|‹#›/);
  assert.equal(deck.inspect().mediaCount, 1);
  assert.equal(deck.inspect().slides[1].imageCount, 1);

  // Nhân bản slide 2 (giữ nguyên nền #0A192F + ảnh LogoTruong), sửa tiêu đề bản sao, xóa slide 3, replaceText
  const dup = deck.duplicateSlide(1);
  assert.equal(dup.index, 2);
  deck.updateSlide(2, { title: 'Bản sao slide 2', body: '  Giữ khoảng trắng đầu cuối  ' });
  deck.removeSlide(3); // xóa slide gốc thứ 3 ("Slide sẽ xóa")
  const rep = deck.replaceText('NMPM', 'Lớp Học Live');
  assert.ok(rep.replacements >= 2);
  assert.ok(rep.slidesChanged >= 2);

  const outBuf = deck.toBuffer();
  const outParts = await unpackZipEntries(outBuf);

  // Slide 3 gốc và notesSlide3 gốc đã bị dọn sạch (không để rác OOXML gây cảnh báo Repair trong PowerPoint)
  assert.equal(outParts.has('ppt/slides/slide3.xml'), false);
  assert.equal(outParts.has('ppt/notesSlides/notesSlide3.xml'), false);
  assert.doesNotMatch(outParts.get('[Content_Types].xml').toString('utf8'), /slide3\.xml|notesSlide3\.xml/);
  assert.doesNotMatch(outParts.get('ppt/_rels/presentation.xml.rels').toString('utf8'), /slides\/slide3\.xml/);
  // app.xml cập nhật đúng số slide = 3
  assert.match(outParts.get('docProps/app.xml').toString('utf8'), /<Slides>3<\/Slides>/);

  // Bản sao slide 2 (slide4.xml) giữ nguyên nền #0A192F, ảnh LogoTruong, footer và xml:space="preserve"
  const clonedXml = outParts.get('ppt/slides/slide4.xml').toString('utf8');
  assert.match(clonedXml, /Bản sao slide 2/);
  assert.match(clonedXml, /val="0A192F"/);
  assert.match(clonedXml, /name="LogoTruong"/);
  assert.match(clonedXml, /xml:space="preserve"/);
  assert.deepEqual(outParts.get('ppt/media/image1.png'), SAMPLE_PNG);

  // Đọc lại bản đã xuất
  const reloaded = await readPptxBuffer(outBuf);
  assert.equal(reloaded.slides.length, 3);
  assert.equal(reloaded.getSlide(0).title, 'Trang bìa Lớp Học Live');
  assert.equal(reloaded.getSlide(0).notes, 'Mở đầu Lớp Học Live');
  assert.equal(reloaded.getSlide(2).title, 'Bản sao slide 2');

  // Kiểm tra bảo mật: tệp mã hóa OLE2 & tệp ký số _xmlsignatures & xuất 0 slide
  const encryptedBuf = Buffer.concat([Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), Buffer.alloc(64)]);
  await assert.rejects(() => readPptxBuffer(encryptedBuf), /mật khẩu|mã hóa/i);

  const signedEntries = await unpackZipEntries(base);
  signedEntries.set('_xmlsignatures/sig1.xml', Buffer.from('<Signature/>', 'utf8'));
  const signedDeck = await readPptxBuffer(buildZipBuffer([...signedEntries]));
  assert.equal(signedDeck.inspect().hasSignedXml, true);
  assert.ok(signedDeck.toBuffer().length > 0); // pass-through vẫn cho phép
  signedDeck.updateSlide(0, { title: 'Sửa tệp đã ký' });
  assert.throws(() => signedDeck.toBuffer(), /ký số/i);

  const emptyDeck = await readPptxBuffer(base);
  emptyDeck.removeSlide(2);
  emptyDeck.removeSlide(1);
  emptyDeck.removeSlide(0);
  assert.throws(() => emptyDeck.toBuffer(), /ít nhất 1 slide/i);
});

test('pptx-basic trên tệp PowerPoint thật (OOP-10-Design Patterns.pptx): không lẫn footer/số trang, giữ nguyên slide & ảnh gốc', async (t) => {
  const realPath = 'OOP-10-Design Patterns.pptx';
  if (!existsSync(realPath)) return t.skip('Không có tệp mẫu thật trong thư mục làm việc');

  const raw = await readFile(realPath);
  const origParts = await unpackZipEntries(raw);
  const deck = await readPptxBuffer(raw);
  const info = deck.inspect();
  assert.equal(info.slideCount, 20);
  assert.equal(info.mediaCount, 12);

  // Slide 1 không bị dính footer hay ‹#› vào body
  assert.equal(deck.getSlide(0).body, '');
  assert.doesNotMatch(deck.getSlide(1).body, /‹#›|Nguyễn Minh Huy/);

  // Nhân bản slide 4, sửa chữ trên bản sao, xóa slide cuối cùng -> 19 slide gốc còn lại & 12 ảnh giữ nguyên byte-for-byte
  deck.duplicateSlide(3, 4);
  deck.updateSlide(4, { title: 'Bản sao Giới thiệu mẫu thiết kế' });
  deck.removeSlide(20); // xóa slide thứ 20 gốc (giờ ở index 20)

  const editedBuf = deck.toBuffer();
  const editedParts = await unpackZipEntries(editedBuf);
  for (const [k, v] of origParts) {
    if (/^ppt\/media\//i.test(k)) assert.deepEqual(editedParts.get(k), v, 'media changed: ' + k);
  }
  // Slide 1..19 gốc không bị sửa phải giữ nguyên từng byte
  for (let n = 1; n <= 19; n++) {
    assert.deepEqual(editedParts.get(`ppt/slides/slide${n}.xml`), origParts.get(`ppt/slides/slide${n}.xml`), `slide${n} changed`);
  }
  // Slide 20 đã xóa không còn rác trong ZIP
  assert.equal(editedParts.has('ppt/slides/slide20.xml'), false);

  const reread = await readPptxBuffer(editedBuf);
  assert.equal(reread.slides.length, 20);
  assert.equal(reread.getSlide(4).title, 'Bản sao Giới thiệu mẫu thiết kế');
});


test('thay chữ trong đúng hộp và giữ các run 20 pt và 28 pt còn lại', async () => {
  const entries = await unpackZipEntries(createPptxBuffer({
    slides: [{ layout: 'content', title: 'Tiêu đề', body: 'Hộp A' }]
  }));
  const path = 'ppt/slides/slide1.xml';
  const source = entries.get(path).toString('utf8')
    .replace('<a:t>Hộp A</a:t></a:r>', '<a:t>Hộp A</a:t></a:r><a:r><a:rPr sz="2800" b="1"/><a:t> đoạn đậm</a:t></a:r>')
    .replace('</p:spTree>', '<p:sp><p:nvSpPr><p:cNvPr id="5" name="Hộp phụ"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/>' +
      '<p:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:rPr sz="1600"/><a:t>Hộp B</a:t></a:r></a:p></p:txBody></p:sp></p:spTree>');
  entries.set(path, Buffer.from(source));
  const presentation = await readPptxBuffer(buildZipBuffer([...entries]));
  assert.deepEqual(presentation.replaceText('Hộp A', 'Hộp đã sửa'), { slidesChanged: 1, replacements: 1 });
  assert.deepEqual(presentation.replaceText('Hộp B', 'Hộp C'), { slidesChanged: 1, replacements: 1 });
  const edited = await unpackZipEntries(presentation.toBuffer());
  const contents = edited.get(path).toString('utf8');
  const parser = new DOMParser();
  const document = parser.parseFromString(contents, 'application/xml');
  const runs = Array.from(document.getElementsByTagName('a:r')).slice(1).map(run => [
    run.getElementsByTagName('a:t')[0].textContent,
    run.getElementsByTagName('a:rPr')[0].getAttribute('sz')
  ]);
  assert.deepEqual(runs, [['Hộp đã sửa', '2000'], [' đoạn đậm', '2800'], ['Hộp C', '1600']]);
  assert.equal((await readPptxBuffer(presentation.toBuffer())).getSlide(0).body, 'Hộp đã sửa đoạn đậm\nHộp C');

  presentation.updateSlide(0, { body: 'Hộp đã sửa đoạn đậm\nHộp D' });
  assert.equal((await readPptxBuffer(presentation.toBuffer())).getSlide(0).body, 'Hộp đã sửa đoạn đậm\nHộp D');
  presentation.replaceText('sửa đoạn', 'chỉnh đoạn');
  const crossing = presentation.toBuffer();
  assert.equal((await readPptxBuffer(crossing)).getSlide(0).body, 'Hộp đã chỉnh đoạn đậm\nHộp D');
  const crossingXml = (await unpackZipEntries(crossing)).get(path).toString('utf8');
  assert.match(crossingXml, /sz="2800" b="1"\/><a:t[^>]*> đoạn đậm<\/a:t>/);
});

test('đọc Section, giữ 20 slide 4:3 và cập nhật bố cục, hộp chữ, thành viên Section', async () => {
  const entries = await unpackZipEntries(createPptxBuffer({
    slides: Array.from({ length: 20 }, (_, index) => ({
      layout: index === 0 ? 'title' : 'content', title: 'Slide ' + (index + 1)
    }))
  }));
  const path = 'ppt/presentation.xml';
  const ids = offset => Array.from({ length: 10 }, (_, index) => '<p14:sldId id="' + (256 + offset + index) + '"/>').join('');
  const sections = '<p:extLst><p:ext uri="{521415D9-36F7-43E2-AB2F-B90AF26B5E84}">' +
    '<p14:sectionLst xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main">' +
    '<p14:section name="Phần 1" id="{03153541-3848-4843-AB9A-79B0B35DE6AB}"><p14:sldIdLst>' + ids(0) + '</p14:sldIdLst></p14:section>' +
    '<p14:section name="Phần 2" id="{B1465710-A648-463B-8261-07E580739942}"><p14:sldIdLst>' + ids(10) + '</p14:sldIdLst></p14:section>' +
    '</p14:sectionLst></p:ext></p:extLst>';
  entries.set(path, Buffer.from(entries.get(path).toString('utf8')
    .replace('cx="12192000" cy="6858000"', 'cx="9144000" cy="6858000"')
    .replace('</p:presentation>', sections + '</p:presentation>')));
  const input = buildZipBuffer([...entries]);
  assert.equal((await importPptx(input)).length, 20);
  const deck = await readPptxBuffer(input);
  assert.equal(deck.slides.length, 20);

  deck.updateSlide(0, { layout: 'content' });
  deck.updateSlide(1, { layout: 'title' });
  deck.addSlide({ title: 'Slide 4:3 mới', body: 'Giữ chữ trong khung' }, 4);
  deck.removeSlide(20);
  const output = deck.toBuffer();
  assert.equal((await importPptx(output)).length, 20);
  const reloaded = await readPptxBuffer(output);
  assert.equal(reloaded.getSlide(0).layout, 'content');
  assert.equal(reloaded.getSlide(1).layout, 'title');
  assert.equal(reloaded.getSlide(4).title, 'Slide 4:3 mới');

  const parts = await unpackZipEntries(output);
  const parse = name => new DOMParser().parseFromString(parts.get(name).toString('utf8'), 'application/xml');
  const doc = parse(path);
  const size = doc.getElementsByTagName('p:sldSz')[0];
  const width = Number(size.getAttribute('cx'));
  const height = Number(size.getAttribute('cy'));
  assert.deepEqual([width, height], [9144000, 6858000]);
  const pOrder = Array.from(doc.getElementsByTagName('p:sldId'), node => node.getAttribute('id'));
  const secOrder = Array.from(doc.getElementsByTagName('p14:sldId'), node => node.getAttribute('id'));
  assert.deepEqual(pOrder, secOrder);
  assert.deepEqual(Array.from(doc.getElementsByTagName('p14:section'), node => node.getElementsByTagName('p14:sldId').length), [11, 9]);
  for (const box of Array.from(parse('ppt/slides/slide21.xml').getElementsByTagName('a:xfrm')).filter(box =>
    box.parentNode.localName === 'spPr')) {
    const off = box.getElementsByTagName('a:off')[0];
    const ext = box.getElementsByTagName('a:ext')[0];
    assert.ok(Number(off.getAttribute('x')) + Number(ext.getAttribute('cx')) <= width);
    assert.ok(Number(off.getAttribute('y')) + Number(ext.getAttribute('cy')) <= height);
  }
  assert.match(parts.get('ppt/slides/_rels/slide1.xml.rels').toString('utf8'), /slideLayout2\.xml/);
  assert.match(parts.get('ppt/slides/_rels/slide2.xml.rels').toString('utf8'), /slideLayout1\.xml/);
});
