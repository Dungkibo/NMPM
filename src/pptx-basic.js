import { readFile, writeFile } from 'node:fs/promises';
import { posix } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { DOMParser } from '@xmldom/xmldom';
import yauzl from 'yauzl';

const MAX_ENTRIES = 2500;
const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const MAX_XML_PART_BYTES = 2 * 1024 * 1024;
const MAX_TOTAL_XML_BYTES = 16 * 1024 * 1024;
const MAX_SLIDES = 200;

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const READ_XML_PATHS = /^(?:docprops\/core\.xml|ppt\/(?:presentation\.xml|_rels\/presentation\.xml\.rels|(?:slides|notesslides)\/(?:[^/]+\.xml|_rels\/[^/]+\.xml\.rels)))$/;

// --- Minimal ZIP writer (Deflate + CRC-32, UTF-8 filenames) ---

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries) {
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const [name, content] of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const compressed = deflateRawSync(raw);
    const checksum = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);   // Local file header signature
    local.writeUInt16LE(20, 4);           // Version needed (2.0)
    local.writeUInt16LE(0x0800, 6);       // UTF-8 filename flag
    local.writeUInt16LE(8, 8);            // Compression method: deflate
    local.writeUInt16LE(0, 10);           // Mod time
    local.writeUInt16LE(0x21, 12);        // Mod date (1980-01-01)
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);           // Extra field length
    localChunks.push(local, nameBuf, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0); // Central directory header signature
    central.writeUInt16LE(20, 4);         // Version made by
    central.writeUInt16LE(20, 6);         // Version needed
    central.writeUInt16LE(0x0800, 8);     // UTF-8 flag
    central.writeUInt16LE(8, 10);         // Deflate
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);         // Extra length
    central.writeUInt16LE(0, 32);         // Comment length
    central.writeUInt16LE(0, 34);         // Disk start
    central.writeUInt16LE(0, 36);         // Internal attrs
    central.writeUInt32LE(0, 38);         // External attrs
    central.writeUInt32LE(offset, 42);    // Local header offset
    centralChunks.push(central, nameBuf);

    offset += local.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralChunks);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);       // EOCD signature
  end.writeUInt16LE(0, 4);                // Disk number
  end.writeUInt16LE(0, 6);                // Disk with central dir
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDir.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);               // Comment length

  return Buffer.concat([...localChunks, centralDir, end]);
}

// --- XML helpers ---

function escapeXml(value = '') {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

function parseXml(xml) {
  if (!xml || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Tệp XML không hợp lệ hoặc không an toàn.');
  return new DOMParser({
    onError(level) {
      if (level !== 'warning') throw new Error('Không phân tích được XML trong tệp PPTX.');
    }
  }).parseFromString(xml, 'application/xml');
}

const find = (node, localName) =>
  Array.from(node.getElementsByTagName('*')).filter((el) => el.localName === localName);

const resolvePart = (parent, target) =>
  posix.resolve('/', posix.dirname(parent), target.replaceAll('\\', '/')).slice(1).toLowerCase();

function paragraphText(node) {
  return Array.from(node.getElementsByTagName('*'))
    .filter((child) => child.localName === 't' || child.localName === 'br')
    .map((child) => (child.localName === 'br' ? '\n' : child.textContent))
    .join('')
    .trim();
}

function relationTargets(xml, partPath) {
  if (!xml) return new Map();
  return new Map(
    find(parseXml(xml), 'Relationship')
      .filter((rel) => rel.getAttribute('Target') && rel.getAttribute('TargetMode')?.toLowerCase() !== 'external')
      .map((rel) => [
        rel.getAttribute('Id'),
        {
          type: rel.getAttribute('Type')?.split('/').at(-1),
          target: resolvePart(partPath, rel.getAttribute('Target'))
        }
      ])
  );
}

// --- Slide normalization ---

function normalizeSlide(input = {}, fallbackIndex = 0) {
  const layout = input.layout === 'title' ? 'title' : 'content';
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const body = typeof input.body === 'string' ? input.body.replace(/\r\n/g, '\n').trimEnd() : '';
  const notes = typeof input.notes === 'string' ? input.notes.replace(/\r\n/g, '\n').trimEnd() : '';
  return {
    layout,
    title: title || `Slide ${fallbackIndex + 1}`,
    body,
    notes
  };
}

// --- OpenXML PPTX templates (16:9 widescreen, valid in PowerPoint / LibreOffice / Google Slides) ---

function paragraphsXml(text, { fontSize = 2000, bold = false, color = '1E293B', bullet = false } = {}) {
  const lines = String(text ?? '').replace(/\r\n/g, '\n').split('\n');
  return lines
    .map((line) => {
      const trimmed = line.trim();
      const hasBullet = bullet && trimmed.length > 0;
      const cleanLine = hasBullet ? trimmed.replace(/^[•\-*]\s+/, '') : line;
      const pPr = hasBullet
        ? '<a:pPr marL="285750" indent="-285750"><a:buChar char="•"/></a:pPr>'
        : '<a:pPr><a:buNone/></a:pPr>';
      const rPr = `<a:rPr lang="vi-VN" sz="${fontSize}"${bold ? ' b="1"' : ''} dirty="0"><a:solidFill><a:srgbClr val="${color}"/></a:solidFill></a:rPr>`;
      return cleanLine
        ? `<a:p>${pPr}<a:r>${rPr}<a:t>${escapeXml(cleanLine)}</a:t></a:r></a:p>`
        : `<a:p>${pPr}<a:endParaRPr lang="vi-VN" sz="${fontSize}"/></a:p>`;
    })
    .join('');
}

function slideXml(slide) {
  const isTitle = slide.layout === 'title';
  const titlePh = isTitle ? 'ctrTitle' : 'title';
  const bodyPh = isTitle ? 'subTitle' : 'body';
  const titleBox = isTitle
    ? { x: 914400, y: 1828800, cx: 10363200, cy: 1463040, sz: 4400, color: '0F172A' }
    : { x: 685800, y: 457200, cx: 10820400, cy: 914400, sz: 3200, color: '1D4ED8' };
  const bodyBox = isTitle
    ? { x: 914400, y: 3505200, cx: 10363200, cy: 1828800, sz: 2200, color: '475569', bullet: false }
    : { x: 685800, y: 1554480, cx: 10820400, cy: 4663440, sz: 2000, color: '1E293B', bullet: true };

  return `${XML_HEADER}
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      <p:sp>
        <p:nvSpPr>
          <p:cNvPr id="2" name="Title 1"/>
          <p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>
          <p:nvPr><p:ph type="${titlePh}"/></p:nvPr>
        </p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="${titleBox.x}" y="${titleBox.y}"/><a:ext cx="${titleBox.cx}" cy="${titleBox.cy}"/></a:xfrm></p:spPr>
        <p:txBody>
          <a:bodyPr/>
          <a:lstStyle/>
          ${paragraphsXml(slide.title, { fontSize: titleBox.sz, bold: true, color: titleBox.color })}
        </p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr>
          <p:cNvPr id="3" name="Content 2"/>
          <p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>
          <p:nvPr><p:ph type="${bodyPh}" idx="1"/></p:nvPr>
        </p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="${bodyBox.x}" y="${bodyBox.y}"/><a:ext cx="${bodyBox.cx}" cy="${bodyBox.cy}"/></a:xfrm></p:spPr>
        <p:txBody>
          <a:bodyPr/>
          <a:lstStyle/>
          ${paragraphsXml(slide.body, { fontSize: bodyBox.sz, color: bodyBox.color, bullet: bodyBox.bullet })}
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>`;
}

function notesSlideXml(notes) {
  return `${XML_HEADER}
<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      <p:sp>
        <p:nvSpPr>
          <p:cNvPr id="2" name="Notes Placeholder 1"/>
          <p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr>
          <p:nvPr><p:ph type="body" idx="1"/></p:nvPr>
        </p:nvSpPr>
        <p:spPr/>
        <p:txBody>
          <a:bodyPr/>
          <a:lstStyle/>
          ${paragraphsXml(notes, { fontSize: 1200, color: '1E293B' })}
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:notes>`;
}

const THEME_XML = `${XML_HEADER}
<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Basic Theme">
  <a:themeElements>
    <a:clrScheme name="Basic">
      <a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1>
      <a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>
      <a:dk2><a:srgbClr val="1E293B"/></a:dk2>
      <a:lt2><a:srgbClr val="F8FAFC"/></a:lt2>
      <a:accent1><a:srgbClr val="1D4ED8"/></a:accent1>
      <a:accent2><a:srgbClr val="0284C7"/></a:accent2>
      <a:accent3><a:srgbClr val="0F766E"/></a:accent3>
      <a:accent4><a:srgbClr val="D97706"/></a:accent4>
      <a:accent5><a:srgbClr val="DC2626"/></a:accent5>
      <a:accent6><a:srgbClr val="7C3AED"/></a:accent6>
      <a:hlink><a:srgbClr val="2563EB"/></a:hlink>
      <a:folHlink><a:srgbClr val="7C3AED"/></a:folHlink>
    </a:clrScheme>
    <a:fontScheme name="Basic">
      <a:majorFont><a:latin typeface="Segoe UI"/><a:ea typeface=""/><a:cs typeface=""/></a:majorFont>
      <a:minorFont><a:latin typeface="Segoe UI"/><a:ea typeface=""/><a:cs typeface=""/></a:minorFont>
    </a:fontScheme>
    <a:fmtScheme name="Basic">
      <a:fillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:fillStyleLst>
      <a:lnStyleLst><a:ln w="9525"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="19050"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln><a:ln w="28575"><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:ln></a:lnStyleLst>
      <a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle></a:effectStyleLst>
      <a:bgFillStyleLst><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill><a:solidFill><a:schemeClr val="phClr"/></a:solidFill></a:bgFillStyleLst>
    </a:fmtScheme>
  </a:themeElements>
</a:theme>`;

const SLIDE_MASTER_XML = `${XML_HEADER}
<p:sldMaster xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg><p:bgRef idx="1001"><a:schemeClr val="bg1"/></p:bgRef></p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
    </p:spTree>
  </p:cSld>
  <p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/>
  <p:sldLayoutIdLst>
    <p:sldLayoutId id="2147483649" r:id="rId1"/>
    <p:sldLayoutId id="2147483650" r:id="rId2"/>
  </p:sldLayoutIdLst>
</p:sldMaster>`;

const slideLayoutXml = (type, name) => `${XML_HEADER}
<p:sldLayout xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"
  xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" type="${type}">
  <p:cSld name="${name}">
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sldLayout>`;

// --- Build PPTX Buffer ---

export function createPptxBuffer({ title = 'Bài trình chiếu', author = '', slides = [] } = {}) {
  const list = Array.isArray(slides) && slides.length
    ? slides.slice(0, MAX_SLIDES).map((s, i) => normalizeSlide(s, i))
    : [normalizeSlide({ layout: 'title', title }, 0)];

  const overrides = [
    '<Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>',
    '<Override PartName="/ppt/slideMasters/slideMaster1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideMaster+xml"/>',
    '<Override PartName="/ppt/slideLayouts/slideLayout1.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>',
    '<Override PartName="/ppt/slideLayouts/slideLayout2.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slideLayout+xml"/>',
    '<Override PartName="/ppt/theme/theme1.xml" ContentType="application/vnd.openxmlformats-officedocument.theme+xml"/>',
    '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>',
    '<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>'
  ];

  const presRels = [
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="slideMasters/slideMaster1.xml"/>'
  ];
  const sldIds = [];
  const entries = [];

  list.forEach((slide, idx) => {
    const num = idx + 1;
    const rId = `rId${num + 1}`;
    const layoutNum = slide.layout === 'title' ? 1 : 2;
    overrides.push(`<Override PartName="/ppt/slides/slide${num}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`);
    presRels.push(`<Relationship Id="${rId}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${num}.xml"/>`);
    sldIds.push(`<p:sldId id="${256 + idx}" r:id="${rId}"/>`);

    entries.push([`ppt/slides/slide${num}.xml`, slideXml(slide)]);

    const slideRels = [
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout${layoutNum}.xml"/>`
    ];
    if (slide.notes) {
      overrides.push(`<Override PartName="/ppt/notesSlides/notesSlide${num}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`);
      slideRels.push(`<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${num}.xml"/>`);
      entries.push([`ppt/notesSlides/notesSlide${num}.xml`, notesSlideXml(slide.notes)]);
      entries.push([
        `ppt/notesSlides/_rels/notesSlide${num}.xml.rels`,
        `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="../slides/slide${num}.xml"/></Relationships>`
      ]);
    }
    entries.push([
      `ppt/slides/_rels/slide${num}.xml.rels`,
      `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${slideRels.join('')}</Relationships>`
    ]);
  });

  const nowIso = new Date().toISOString();
  const contentTypes = `${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${overrides.join('')}</Types>`;
  const rootRels = `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  const coreXml = `${XML_HEADER}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escapeXml(title)}</dc:title><dc:creator>${escapeXml(author)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified></cp:coreProperties>`;
  const appXml = `${XML_HEADER}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>NMPM PPTX Basic</Application><Slides>${list.length}</Slides></Properties>`;
  const presentationXml = `${XML_HEADER}<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${sldIds.join('')}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  const presentationRelsXml = `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels.join('')}</Relationships>`;
  const masterRelsXml = `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout" Target="../slideLayouts/slideLayout2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>`;
  const layoutRelsXml = `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`;

  const allEntries = [
    ['[Content_Types].xml', contentTypes],
    ['_rels/.rels', rootRels],
    ['docProps/core.xml', coreXml],
    ['docProps/app.xml', appXml],
    ['ppt/presentation.xml', presentationXml],
    ['ppt/_rels/presentation.xml.rels', presentationRelsXml],
    ['ppt/theme/theme1.xml', THEME_XML],
    ['ppt/slideMasters/slideMaster1.xml', SLIDE_MASTER_XML],
    ['ppt/slideMasters/_rels/slideMaster1.xml.rels', masterRelsXml],
    ['ppt/slideLayouts/slideLayout1.xml', slideLayoutXml('title', 'Title Slide')],
    ['ppt/slideLayouts/_rels/slideLayout1.xml.rels', layoutRelsXml],
    ['ppt/slideLayouts/slideLayout2.xml', slideLayoutXml('obj', 'Title and Content')],
    ['ppt/slideLayouts/_rels/slideLayout2.xml.rels', layoutRelsXml],
    ...entries
  ];

  return buildZipBuffer(allEntries);
}

// --- Editable Presentation model ---

export function createPresentation({ title = 'Bài trình chiếu', author = '', slides = [] } = {}) {
  const state = {
    title: String(title || 'Bài trình chiếu').trim(),
    author: String(author || '').trim(),
    slides: Array.isArray(slides) ? slides.map((s, i) => normalizeSlide(s, i)) : []
  };

  function checkIndex(index) {
    if (!Number.isInteger(index) || index < 0 || index >= state.slides.length) {
      throw new RangeError(`Chỉ số slide không hợp lệ: ${index} (hiện có ${state.slides.length} slide).`);
    }
  }

  return {
    get title() { return state.title; },
    set title(value) { state.title = String(value || '').trim() || 'Bài trình chiếu'; },

    get author() { return state.author; },
    set author(value) { state.author = String(value || '').trim(); },

    get slides() { return state.slides; },

    getSlide(index) {
      checkIndex(index);
      return { ...state.slides[index] };
    },

    addSlide(slide, index = state.slides.length) {
      if (state.slides.length >= MAX_SLIDES) throw new Error(`Tối đa ${MAX_SLIDES} slide.`);
      const pos = Math.max(0, Math.min(state.slides.length, Number.isInteger(index) ? index : state.slides.length));
      const item = normalizeSlide(slide, pos);
      state.slides.splice(pos, 0, item);
      return { index: pos, slide: { ...item } };
    },

    updateSlide(index, patch = {}) {
      checkIndex(index);
      const current = state.slides[index];
      const next = normalizeSlide({
        layout: patch.layout ?? current.layout,
        title: patch.title ?? current.title,
        body: patch.body ?? current.body,
        notes: patch.notes ?? current.notes
      }, index);
      state.slides[index] = next;
      return { ...next };
    },

    removeSlide(index) {
      checkIndex(index);
      const [removed] = state.slides.splice(index, 1);
      return removed;
    },

    moveSlide(fromIndex, toIndex) {
      checkIndex(fromIndex);
      checkIndex(toIndex);
      if (fromIndex === toIndex) return;
      const [item] = state.slides.splice(fromIndex, 1);
      state.slides.splice(toIndex, 0, item);
    },

    toJSON() {
      return {
        title: state.title,
        author: state.author,
        slides: state.slides.map((s, index) => ({ index, ...s }))
      };
    },

    toBuffer() {
      return createPptxBuffer(state);
    },

    async saveFile(filePath) {
      await writeFile(filePath, this.toBuffer());
      return filePath;
    }
  };
}

// --- Read PPTX Buffer / File ---

export async function readPptxBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) {
    throw new Error('Dữ liệu đầu vào không phải tệp .pptx hợp lệ.');
  }

  const parts = new Map();
  const zip = await yauzl.fromBufferPromise(buffer, { lazyEntries: true });
  try {
    if (zip.entryCount > MAX_ENTRIES) throw new Error('Tệp .pptx chứa quá nhiều mục.');
    let archiveBytes = 0;
    let xmlBytes = 0;
    for await (const entry of zip.eachEntry()) {
      archiveBytes += entry.uncompressedSize;
      if (archiveBytes > MAX_ARCHIVE_BYTES) throw new Error('Dung lượng giải nén của tệp .pptx vượt giới hạn.');
      const key = entry.fileName.replaceAll('\\', '/').toLowerCase();
      if (!READ_XML_PATHS.test(key)) continue;
      if (entry.uncompressedSize > MAX_XML_PART_BYTES || xmlBytes + entry.uncompressedSize > MAX_TOTAL_XML_BYTES || parts.has(key)) {
        throw new Error('Kích thước phần XML trong tệp .pptx không hợp lệ.');
      }
      const chunks = [];
      let readBytes = 0;
      const stream = await zip.openReadStreamPromise(entry);
      try {
        for await (const chunk of stream) {
          readBytes += chunk.length;
          if (readBytes > MAX_XML_PART_BYTES || xmlBytes + readBytes > MAX_TOTAL_XML_BYTES) {
            throw new Error('Kích thước phần XML trong tệp .pptx không hợp lệ.');
          }
          chunks.push(chunk);
        }
      } finally {
        stream.destroy();
      }
      xmlBytes += readBytes;
      parts.set(key, Buffer.concat(chunks).toString('utf8'));
    }
  } finally {
    zip.close();
  }

  const presentationXml = parts.get('ppt/presentation.xml');
  if (!presentationXml) throw new Error('Thiếu ppt/presentation.xml trong tệp .pptx.');
  const presentation = parseXml(presentationXml);
  const targets = relationTargets(parts.get('ppt/_rels/presentation.xml.rels'), 'ppt/presentation.xml');
  const slideRefs = find(presentation, 'sldId');
  if (!slideRefs.length || slideRefs.length > MAX_SLIDES) {
    throw new Error(`Tệp .pptx cần có từ 1 đến ${MAX_SLIDES} slide.`);
  }

  let docTitle = '';
  let docAuthor = '';
  if (parts.has('docprops/core.xml')) {
    const coreDoc = parseXml(parts.get('docprops/core.xml'));
    docTitle = find(coreDoc, 'title')[0]?.textContent?.trim() ?? '';
    docAuthor = find(coreDoc, 'creator')[0]?.textContent?.trim() ?? '';
  }

  const slides = slideRefs.map((el, index) => {
    const relAttr = Array.from(el.attributes).find((a) => a.localName === 'id' && a.namespaceURI);
    const slideRel = targets.get(relAttr?.value);
    if (slideRel?.type !== 'slide' || !parts.has(slideRel.target)) {
      throw new Error(`Không tìm thấy slide thứ ${index + 1} trong tệp .pptx.`);
    }
    const slidePart = slideRel.target;
    const doc = parseXml(parts.get(slidePart));

    const titleShape = find(doc, 'sp').find((sp) =>
      find(sp, 'ph').some((ph) => ['title', 'ctrTitle'].includes(ph.getAttribute('type')))
    );
    const isCenterTitle = Boolean(
      titleShape && find(titleShape, 'ph').some((ph) => ph.getAttribute('type') === 'ctrTitle')
    );
    const titleParagraphs = titleShape ? find(titleShape, 'p') : [];
    const bodyParagraphs = find(doc, 'p')
      .filter((p) => !titleParagraphs.includes(p))
      .map(paragraphText)
      .filter(Boolean);
    const title = titleParagraphs.map(paragraphText).filter(Boolean).join(' ')
      || bodyParagraphs.shift()
      || `Slide ${index + 1}`;

    // Read optional speaker notes from notesSlide relationship
    let notes = '';
    const slideRelsPath = posix.join(posix.dirname(slidePart), '_rels', posix.basename(slidePart) + '.rels');
    const slideRels = relationTargets(parts.get(slideRelsPath), slidePart);
    const notesRel = [...slideRels.values()].find((r) => r.type === 'notesSlide');
    if (notesRel && parts.has(notesRel.target)) {
      const notesDoc = parseXml(parts.get(notesRel.target));
      const notesBody = find(notesDoc, 'sp').find((sp) =>
        find(sp, 'ph').some((ph) => ph.getAttribute('type') === 'body')
      );
      const notesPs = notesBody ? find(notesBody, 'p') : find(notesDoc, 'p');
      notes = notesPs.map(paragraphText).filter(Boolean).join('\n');
    }

    return {
      layout: isCenterTitle || index === 0 ? 'title' : 'content',
      title,
      body: bodyParagraphs.join('\n'),
      notes
    };
  });

  return createPresentation({
    title: docTitle || slides[0]?.title || 'Bài trình chiếu',
    author: docAuthor,
    slides
  });
}

export async function readPptxFile(filePath) {
  return readPptxBuffer(await readFile(filePath));
}

export async function writePptxFile(filePath, data) {
  await writeFile(filePath, createPptxBuffer(data));
  return filePath;
}

export async function editPptxFile(inputPath, outputPath, mutateFn) {
  const deck = await readPptxFile(inputPath);
  await mutateFn(deck);
  await deck.saveFile(outputPath);
  return deck;
}
