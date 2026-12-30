const maxPdfFile = 24 * 1024 * 1024;
const maxPdfPages = 40;
const mediaBudget = 11.5 * 1024 * 1024;

let pdfjsPromise;

async function loadPdfJs() {
  if (!pdfjsPromise) {
    pdfjsPromise = import('/pdfjs/pdf.min.mjs').then(lib => {
      lib.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';
      return lib;
    });
  }
  return pdfjsPromise;
}

function extractLines(content) {
  const rows = [];
  for (const item of content.items ?? []) {
    if (typeof item?.str !== 'string' || !item.str.trim()) continue;
    const x = Array.isArray(item.transform) ? item.transform[4] : 0;
    const y = Array.isArray(item.transform) ? item.transform[5] : 0;
    let row = rows.find(entry => Math.abs(entry.y - y) <= 4);
    if (!row) rows.push(row = { y, parts: [] });
    row.parts.push({ x, text: item.str.trim() });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows.map(row => row.parts.sort((a, b) => a.x - b.x).map(part => part.text).join(' ').trim()).filter(Boolean);
}

function encodeCanvas(canvas, quality) {
  const url = canvas.toDataURL('image/jpeg', quality);
  const comma = url.indexOf(',');
  if (comma === -1 || !url.startsWith('data:image/jpeg;base64,')) {
    throw new Error('Trình duyệt không tạo được ảnh JPEG cho trang PDF.');
  }
  const image = url.slice(comma + 1);
  const padding = image.endsWith('==') ? 2 : image.endsWith('=') ? 1 : 0;
  return { image, bytes: Math.floor((image.length * 3) / 4) - padding };
}

async function renderPageToCanvas(page, canvas, maxWidth, maxHeight) {
  const base = page.getViewport({ scale: 1 });
  const scale = Math.min(maxWidth / Math.max(1, base.width), maxHeight / Math.max(1, base.height));
  const viewport = page.getViewport({ scale });
  const width = Math.max(1, Math.min(1600, Math.round(viewport.width)));
  const height = Math.max(1, Math.min(1200, Math.round(viewport.height)));
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { alpha: false });
  context.fillStyle = '#ffffff';
  context.fillRect(0, 0, width, height);
  await page.render({ canvasContext: context, viewport }).promise;
  return { width, height };
}

export async function renderPdfSlides(file, onProgress) {
  if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
    throw new Error('Chọn tệp có đuôi .pdf.');
  }
  if (file.size > maxPdfFile) {
    throw new Error('Tệp PDF vượt giới hạn 24 MiB.');
  }
  const data = new Uint8Array(await file.arrayBuffer());
  const pdfjs = await loadPdfJs();
  let loadingTask;
  let doc;
  try {
    loadingTask = pdfjs.getDocument({
      data,
      cMapUrl: '/pdfjs/cmaps/',
      cMapPacked: true,
      standardFontDataUrl: '/pdfjs/standard_fonts/',
      wasmUrl: '/pdfjs/wasm/',
      useWasm: false,
      isEvalSupported: false,
      useSystemFonts: true
    });
    doc = await loadingTask.promise;
  } catch (error) {
    await loadingTask?.destroy().catch(() => {});
    if (error?.name === 'PasswordException') {
      throw new Error('Không đọc được tệp PDF có đặt mật khẩu.');
    }
    throw new Error('Không đọc được tệp PDF. Hãy dùng tệp PDF chuẩn không đặt mật khẩu.');
  }

  const canvas = document.createElement('canvas');
  try {
    const count = doc.numPages;
    if (count < 1 || count > maxPdfPages) {
      throw new Error('Tệp PDF cần có từ 1 đến 40 trang.');
    }
    const pages = [];
    let usedBytes = 0;
    for (let number = 1; number <= count; number++) {
      onProgress?.(number, count);
      const page = await doc.getPage(number);
      try {
        const remaining = count - number + 1;
        const targetBytes = Math.max(80_000, Math.floor((mediaBudget - usedBytes) / remaining));
        let { width, height } = await renderPageToCanvas(page, canvas, 1600, 1200);
        let encoded = encodeCanvas(canvas, 0.84);
        if (encoded.bytes > targetBytes) encoded = encodeCanvas(canvas, 0.72);
        if (encoded.bytes > targetBytes) encoded = encodeCanvas(canvas, 0.6);
        if (encoded.bytes > targetBytes) {
          ({ width, height } = await renderPageToCanvas(page, canvas, 1280, 960));
          encoded = encodeCanvas(canvas, 0.68);
        }
        usedBytes += encoded.bytes;
        if (usedBytes > 12 * 1024 * 1024) {
          throw new Error('Ảnh các trang PDF quá nặng (vượt 12 MiB). Hãy giảm số trang hoặc nén nhẹ tệp PDF.');
        }
        const lines = extractLines(await page.getTextContent());
        const title = (lines.shift() || 'Slide ' + number).slice(0, 180);
        const body = lines.join('\n').slice(0, 3000);
        pages.push({ title, body, width, height, image: encoded.image });
      } finally {
        page.cleanup();
      }
    }
    return pages;
  } finally {
    canvas.width = 0;
    canvas.height = 0;
    await loadingTask?.destroy();
  }
}
