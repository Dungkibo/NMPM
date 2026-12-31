import { readFile, writeFile } from 'node:fs/promises';
import { posix } from 'node:path';
import { deflateRawSync } from 'node:zlib';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import yauzl from 'yauzl';

const MAX_ENTRIES = 2500;
const MAX_ARCHIVE_BYTES = 100 * 1024 * 1024;
const MAX_PART_BYTES = 24 * 1024 * 1024;
const MAX_SLIDES = 200;

const OLE2_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const CHROME_PLACEHOLDERS = new Set(['sldNum', 'ftr', 'dt', 'hdr']);

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const NS_A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const NS_P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const NS_P14 = 'http://schemas.microsoft.com/office/powerpoint/2010/main';
const NS_R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_RELS = 'http://schemas.openxmlformats.org/package/2006/relationships';
const NS_CT = 'http://schemas.openxmlformats.org/package/2006/content-types';
const NS_DC = 'http://purl.org/dc/elements/1.1/';
const NS_XML = 'http://www.w3.org/XML/1998/namespace';

const REL_TYPE_SLIDE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide';
const REL_TYPE_SLIDE_LAYOUT = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideLayout';
const REL_TYPE_NOTES_SLIDE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide';
const CT_SLIDE = 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml';
const CT_NOTES_SLIDE = 'application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml';

// --- Minimal ZIP writer (Deflate + CRC-32, UTF-8 filenames, DOS timestamp) ---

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

function dosDateTime(date) {
  if (!(date instanceof Date)) return { dosTime: 0, dosDate: 0x21 };
  const year = Math.max(1980, Math.min(2107, date.getFullYear()));
  const dosDate = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  const dosTime = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  return { dosTime, dosDate };
}

export function buildZipBuffer(entries, { date } = {}) {
  if (entries.length > 0xffff) throw new Error('Số lượng phần tử trong tệp ZIP vượt giới hạn 65535.');
  const { dosTime, dosDate } = dosDateTime(date);
  const localChunks = [];
  const centralChunks = [];
  let offset = 0;

  for (const [name, content] of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(String(content), 'utf8');
    const compressed = deflateRawSync(raw);
    const checksum = crc32(raw);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    localChunks.push(local, nameBuf, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(checksum, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    centralChunks.push(central, nameBuf);

    offset += local.length + nameBuf.length + compressed.length;
  }

  const centralDir = Buffer.concat(centralChunks);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralDir.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...localChunks, centralDir, end]);
}

// --- XML helpers ---

const serializer = new XMLSerializer();

function escapeXml(value = '') {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;');
}

export function parseXml(xml) {
  if (!xml || /<!DOCTYPE|<!ENTITY/i.test(xml)) throw new Error('Tệp XML không hợp lệ hoặc không an toàn.');
  return new DOMParser({
    onError(level) {
      if (level !== 'warning') throw new Error('Không phân tích được XML trong tệp PPTX.');
    }
  }).parseFromString(xml, 'application/xml');
}

function serializeXml(doc) {
  const out = serializer.serializeToString(doc);
  return out.startsWith('<?xml') ? out : `${XML_HEADER}\n${out}`;
}

export const find = (node, localName) =>
  Array.from(node.getElementsByTagName('*')).filter((el) => el.localName === localName);

const directChildren = (node, localName) =>
  Array.from(node?.childNodes ?? []).filter((el) => el.nodeType === 1 && el.localName === localName);

export function presentationSlideIds(document) {
  return directChildren(directChildren(document.documentElement, 'sldIdLst')[0], 'sldId');
}

const resolvePart = (parent, target) =>
  posix.resolve('/', posix.dirname(parent), target.replaceAll('\\', '/')).slice(1).toLowerCase();

export function paragraphText(node) {
  return Array.from(node.getElementsByTagName('*'))
    .filter((child) => child.localName === 't' || child.localName === 'br')
    .map((child) => (child.localName === 'br' ? '\n' : child.textContent))
    .join('')
    .trim();
}

export function relationTargets(xml, partPath) {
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

// --- Placeholder classification & In-place XML patching ---

function placeholderTypes(shape) {
  return find(shape, 'ph').map((ph) => ph.getAttribute('type') || '');
}

function isChromeShape(shape) {
  const types = placeholderTypes(shape);
  return types.length > 0 && types.every((t) => CHROME_PLACEHOLDERS.has(t));
}

function locateTitleAndBodyShapes(doc) {
  const shapes = find(doc, 'sp').filter((sp) => !isChromeShape(sp));
  const titleShape = shapes.find((sp) =>
    placeholderTypes(sp).some((t) => t === 'title' || t === 'ctrTitle')
  ) ?? shapes.find((sp) => find(sp, 'txBody').length > 0 && find(sp, 't').some((t) => t.textContent.trim())) ?? null;

  const bodyShape = shapes.find((sp) =>
    sp !== titleShape && placeholderTypes(sp).some((t) => t === 'body' || t === 'subTitle' || t === 'obj' || t === '')
  ) ?? shapes.find((sp) => sp !== titleShape && find(sp, 'txBody').length > 0) ?? null;

  return { titleShape, bodyShape };
}

function slideParagraphs(doc) {
  const { titleShape, bodyShape } = locateTitleAndBodyShapes(doc);
  const title = titleShape ? find(titleShape, 'p') : [];
  const excluded = new Set([...title, ...find(doc, 'sp').filter(isChromeShape).flatMap(shape => find(shape, 'p'))]);
  const body = find(doc, 'p').filter(paragraph => !excluded.has(paragraph));
  return { titleShape, bodyShape, title, body };
}

function extractSlideText(doc, index, layoutType) {
  const { titleShape, title, body } = slideParagraphs(doc);
  const placeholders = titleShape ? placeholderTypes(titleShape) : [];
  const layout = placeholders.includes('ctrTitle') ? 'title'
    : placeholders.includes('title') ? 'content' : layoutType ?? (index === 0 ? 'title' : 'content');
  const titleLines = title.map(paragraphText).filter(Boolean);
  const bodyLines = body.map(paragraphText).filter(Boolean);
  return {
    layout,
    title: titleLines.join('\n') || bodyLines.shift() || 'Slide ' + (index + 1),
    body: bodyLines.join('\n')
  };
}

function setRunText(node, value) {
  if (node.textContent === value) return;
  node.textContent = value;
  if (/^\s|\s$|\s{2}/.test(value)) node.setAttributeNS(NS_XML, 'xml:space', 'preserve');
}

function runGroups(paragraph) {
  const groups = [[]];
  for (const node of Array.from(paragraph.childNodes)) {
    if (node.localName === 'br' || node.localName === 'fld') groups.push([]);
    if (node.localName === 'r') {
      const text = directChildren(node, 't')[0];
      if (text) groups.at(-1).push(text);
    }
  }
  return groups;
}

function replaceRunRange(nodes, start, end, replacement) {
  const positions = [];
  let length = 0;
  for (const node of nodes) {
    const text = node.textContent;
    positions.push({ node, text, start: length, end: length + text.length });
    length += text.length;
  }

  if (start === end) {
    const edit = positions.find(position => position.end > start) ?? positions.at(-1);
    if (edit) {
      const offset = start - edit.start;
      setRunText(edit.node, edit.text.slice(0, offset) + replacement + edit.text.slice(offset));
    }
    return;
  }

  const touched = positions.filter(position => position.end > start && position.start < end && position.text.length);
  let remaining = replacement;
  for (const [index, position] of touched.entries()) {
    const first = Math.max(0, start - position.start);
    const last = Math.min(position.text.length, end - position.start);
    let count = index === touched.length - 1 ? remaining.length : last - first;
    const boundary = remaining.charCodeAt(count);
    if (boundary >= 0xdc00 && boundary <= 0xdfff) count++;
    const text = position.text.slice(0, first) + remaining.slice(0, count) + position.text.slice(last);
    setRunText(position.node, text);
    remaining = remaining.slice(count);
  }
}

function rewriteRunGroup(doc, paragraph, nodes, replacement) {
  if (!nodes.length) {
    if (!replacement) return;
    const run = doc.createElementNS(NS_A, 'a:r');
    const text = doc.createElementNS(NS_A, 'a:t');
    setRunText(text, replacement);
    run.appendChild(text);
    paragraph.insertBefore(run, directChildren(paragraph, 'endParaRPr')[0] ?? null);
    return;
  }
  rewriteRunSpan(nodes, nodes.map(node => node.textContent).join(''), replacement);
}

function rewriteRunSpan(nodes, current, replacement, offset = 0) {
  if (current === replacement) return;
  const before = [...current];
  const after = [...replacement];
  let prefix = 0;
  let suffix = 0;
  while (prefix < before.length && prefix < after.length && before[prefix] === after[prefix]) prefix++;
  while (suffix < before.length - prefix && suffix < after.length - prefix &&
    before[before.length - 1 - suffix] === after[after.length - 1 - suffix]) suffix++;
  const keepStart = before.slice(0, prefix).join('').length;
  const keepEnd = before.slice(before.length - suffix).join('').length;
  replaceRunRange(nodes, offset + keepStart, offset + current.length - keepEnd,
    after.slice(prefix, after.length - suffix).join(''));
}

function rewriteParagraph(doc, paragraph, value) {
  const groups = runGroups(paragraph);
  const lines = value.split('\n');
  groups.forEach((nodes, index) => {
    const text = index === groups.length - 1 ? lines.slice(index).join('\n') : lines[index] ?? '';
    rewriteRunGroup(doc, paragraph, nodes, text);
  });
}

function rewriteParagraphs(doc, paragraphs, txBody, value) {
  const lines = value.split('\n');
  let offset = 0;
  for (const paragraph of paragraphs) {
    const count = paragraphText(paragraph).split('\n').length;
    const next = lines.slice(offset, offset + count).join('\n');
    if (paragraphText(paragraph) !== next) rewriteParagraph(doc, paragraph, next);
    offset += count;
  }

  const template = paragraphs.at(-1);
  for (const line of lines.slice(offset)) {
    if (!txBody) break;
    const paragraph = template?.cloneNode(true) ?? doc.createElementNS(NS_A, 'a:p');
    rewriteParagraph(doc, paragraph, line);
    if (template) {
      const previous = directChildren(txBody, 'p').at(-1);
      txBody.insertBefore(paragraph, previous?.nextSibling ?? null);
    } else {
      txBody.appendChild(paragraph);
    }
  }
}

function replaceParagraphMatches(paragraphs, pattern, replacement) {
  let occurrences = 0;
  for (const paragraph of paragraphs) {
    for (const nodes of runGroups(paragraph)) {
      const current = nodes.map(node => node.textContent).join('');
      const matches = [...current.matchAll(pattern)];
      for (const match of matches.reverse()) {
        rewriteRunSpan(nodes, match[0], replacement, match.index);
      }
      occurrences += matches.length;
    }
  }
  return occurrences;
}

function noteParagraphs(doc) {
  const shapes = find(doc, 'sp');
  const shape = shapes.find(sp => placeholderTypes(sp).includes('body')) ??
    shapes.find(sp => !isChromeShape(sp) && find(sp, 'txBody').length > 0);
  return directChildren(shape && directChildren(shape, 'txBody')[0], 'p');
}

function patchNotesXmlInPlace(originalXml, notes) {
  const doc = parseXml(originalXml);
  const paragraphs = noteParagraphs(doc);
  if (!paragraphs.length) return notesSlideXml(notes);
  rewriteParagraphs(doc, paragraphs, paragraphs[0].parentNode, notes);
  return serializeXml(doc);
}

function patchSlideXmlInPlace(originalXml, patch, pageSize) {
  const doc = parseXml(originalXml);
  const { titleShape, bodyShape, title, body } = slideParagraphs(doc);

  if (patch.title !== undefined) {
    if (titleShape) rewriteParagraphs(doc, title, directChildren(titleShape, 'txBody')[0], patch.title);
    else appendTextShape(doc, 'Title', patch.layout, patch.title, pageSize);
  }
  if (patch.body !== undefined) {
    const active = body.filter(paragraph => paragraphText(paragraph));
    const target = active.at(-1)?.parentNode ?? directChildren(bodyShape, 'txBody')[0];
    if (target) {
      rewriteParagraphs(doc, active.length ? active : directChildren(target, 'p'), target, patch.body);
    } else if (patch.body) {
      appendTextShape(doc, 'Content', patch.layout, patch.body, pageSize);
    }
  }
  if (patch.changeLayout) {
    const shape = locateTitleAndBodyShapes(doc).titleShape;
    const properties = directChildren(directChildren(shape, 'nvSpPr')[0], 'nvPr')[0];
    if (properties) {
      let placeholder = directChildren(properties, 'ph')[0];
      if (!placeholder) {
        placeholder = doc.createElementNS(NS_P, 'p:ph');
        properties.insertBefore(placeholder, properties.firstChild);
      }
      placeholder.setAttribute('type', patch.layout === 'title' ? 'ctrTitle' : 'title');
    } else if (!shape) {
      appendTextShape(doc, 'Title', patch.layout, '', pageSize);
    }
  }
  return serializeXml(doc);
}

function patchCorePropsXml(originalXml, { title, author, touchModified = true }) {
  const doc = parseXml(originalXml);
  const root = doc.documentElement;
  const setTag = (localName, ns, prefix, val) => {
    let el = find(doc, localName)[0];
    if (!el) {
      el = doc.createElementNS(ns, `${prefix}:${localName}`);
      root.appendChild(el);
    }
    while (el.firstChild) el.removeChild(el.firstChild);
    el.appendChild(doc.createTextNode(val));
  };
  setTag('title', NS_DC, 'dc', title);
  setTag('creator', NS_DC, 'dc', author);
  if (touchModified) {
    const mod = find(doc, 'modified')[0];
    if (mod) {
      while (mod.firstChild) mod.removeChild(mod.firstChild);
      mod.appendChild(doc.createTextNode(new Date().toISOString()));
    }
  }
  return serializeXml(doc);
}

function patchAppPropsXml(originalXml, slideCount) {
  const doc = parseXml(originalXml);
  const slidesNode = find(doc, 'Slides')[0];
  if (!slidesNode) return originalXml;
  while (slidesNode.firstChild) slidesNode.removeChild(slidesNode.firstChild);
  slidesNode.appendChild(doc.createTextNode(String(slideCount)));
  return serializeXml(doc);
}

// --- Slide normalization ---

function normalizeSlide(input = {}, fallbackIndex = 0) {
  const layout = input.layout === 'title' ? 'title' : 'content';
  const title = typeof input.title === 'string' ? input.title.replace(/\r\n/g, '\n').trim() : '';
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
      const spaceAttr = /^\s|\s$|\s{2}/.test(cleanLine) ? ' xml:space="preserve"' : '';
      return cleanLine
        ? `<a:p>${pPr}<a:r>${rPr}<a:t${spaceAttr}>${escapeXml(cleanLine)}</a:t></a:r></a:p>`
        : `<a:p>${pPr}<a:endParaRPr lang="vi-VN" sz="${fontSize}"/></a:p>`;
    })
    .join('');
}

const widescreenSize = { width: 12192000, height: 6858000 };

function presentationSize(doc) {
  const size = directChildren(doc.documentElement, 'sldSz')[0];
  const width = Number(size?.getAttribute('cx'));
  const height = Number(size?.getAttribute('cy'));
  return Number.isSafeInteger(width) && Number.isSafeInteger(height) && width > 0 && height > 0
    ? { width, height } : widescreenSize;
}

function textShapeXml(role, layout, text, size, id) {
  const title = role === 'Title';
  const cover = layout === 'title';
  const ph = title ? (cover ? 'ctrTitle' : 'title') : (cover ? 'subTitle' : 'body');
  const box = title
    ? (cover
      ? { x: 914400, y: 1828800, cx: 10363200, cy: 1463040, fontSize: 4400, color: '0F172A' }
      : { x: 685800, y: 457200, cx: 10820400, cy: 914400, fontSize: 3200, color: '1D4ED8' })
    : (cover
      ? { x: 914400, y: 3505200, cx: 10363200, cy: 1828800, fontSize: 2200, color: '475569' }
      : { x: 685800, y: 1554480, cx: 10820400, cy: 4663440, fontSize: 2000, color: '1E293B', bullet: true });
  const horizontal = value => Math.round(value * size.width / widescreenSize.width);
  const vertical = value => Math.round(value * size.height / widescreenSize.height);
  return `<p:sp>
    <p:nvSpPr><p:cNvPr id="${id}" name="${role} ${id}"/><p:cNvSpPr><a:spLocks noGrp="1"/></p:cNvSpPr><p:nvPr><p:ph type="${ph}"${title ? '' : ' idx="1"'}/></p:nvPr></p:nvSpPr>
    <p:spPr><a:xfrm><a:off x="${horizontal(box.x)}" y="${vertical(box.y)}"/><a:ext cx="${horizontal(box.cx)}" cy="${vertical(box.cy)}"/></a:xfrm></p:spPr>
    <p:txBody><a:bodyPr/><a:lstStyle/>${paragraphsXml(text, { ...box, bold: title })}</p:txBody>
  </p:sp>`;
}

function appendTextShape(doc, role, layout, text, pageSize) {
  const tree = find(doc, 'spTree')[0];
  if (!tree) return;
  const id = Math.max(2, ...find(tree, 'cNvPr').map(node => Number(node.getAttribute('id')) || 0)) + 1;
  const snippet = parseXml(`<root xmlns:a="${NS_A}" xmlns:p="${NS_P}">${textShapeXml(role, layout, text, pageSize, id)}</root>`);
  tree.insertBefore(doc.importNode(directChildren(snippet.documentElement, 'sp')[0], true), directChildren(tree, 'extLst')[0] ?? null);
}

function slideXml(slide, pageSize = widescreenSize) {
  return ` ${XML_HEADER}
<p:sld xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      ${textShapeXml('Title', slide.layout, slide.title, pageSize, 2)}
      ${textShapeXml('Content', slide.layout, slide.body, pageSize, 3)}
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sld>`.trimStart();
}

export function notesSlideXml(notes) {
  return `${XML_HEADER}
<p:notes xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}">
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
<a:theme xmlns:a="${NS_A}" name="Basic Theme">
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
<p:sldMaster xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}">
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
<p:sldLayout xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}" type="${type}">
  <p:cSld name="${name}">
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
    </p:spTree>
  </p:cSld>
  <p:clrMapOvr><a:masterClrMapping/></p:clrMapOvr>
</p:sldLayout>`;

// --- Build fresh PPTX Buffer ---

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
    overrides.push(`<Override PartName="/ppt/slides/slide${num}.xml" ContentType="${CT_SLIDE}"/>`);
    presRels.push(`<Relationship Id="${rId}" Type="${REL_TYPE_SLIDE}" Target="slides/slide${num}.xml"/>`);
    sldIds.push(`<p:sldId id="${256 + idx}" r:id="${rId}"/>`);

    entries.push([`ppt/slides/slide${num}.xml`, slideXml(slide)]);

    const slideRels = [
      `<Relationship Id="rId1" Type="${REL_TYPE_SLIDE_LAYOUT}" Target="../slideLayouts/slideLayout${layoutNum}.xml"/>`
    ];
    if (slide.notes) {
      overrides.push(`<Override PartName="/ppt/notesSlides/notesSlide${num}.xml" ContentType="${CT_NOTES_SLIDE}"/>`);
      slideRels.push(`<Relationship Id="rId2" Type="${REL_TYPE_NOTES_SLIDE}" Target="../notesSlides/notesSlide${num}.xml"/>`);
      entries.push([`ppt/notesSlides/notesSlide${num}.xml`, notesSlideXml(slide.notes)]);
      entries.push([
        `ppt/notesSlides/_rels/notesSlide${num}.xml.rels`,
        `${XML_HEADER}<Relationships xmlns="${NS_RELS}"><Relationship Id="rId1" Type="${REL_TYPE_SLIDE}" Target="../slides/slide${num}.xml"/></Relationships>`
      ]);
    }
    entries.push([
      `ppt/slides/_rels/slide${num}.xml.rels`,
      `${XML_HEADER}<Relationships xmlns="${NS_RELS}">${slideRels.join('')}</Relationships>`
    ]);
  });

  const nowIso = new Date().toISOString();
  const contentTypes = `${XML_HEADER}<Types xmlns="${NS_CT}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${overrides.join('')}</Types>`;
  const rootRels = `${XML_HEADER}<Relationships xmlns="${NS_RELS}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`;
  const coreXml = `${XML_HEADER}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="${NS_DC}" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escapeXml(title)}</dc:title><dc:creator>${escapeXml(author)}</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${nowIso}</dcterms:modified></cp:coreProperties>`;
  const appXml = `${XML_HEADER}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>NMPM PPTX Basic</Application><Slides>${list.length}</Slides></Properties>`;
  const presentationXml = `${XML_HEADER}<p:presentation xmlns:a="${NS_A}" xmlns:r="${NS_R}" xmlns:p="${NS_P}"><p:sldMasterIdLst><p:sldMasterId id="2147483648" r:id="rId1"/></p:sldMasterIdLst><p:sldIdLst>${sldIds.join('')}</p:sldIdLst><p:sldSz cx="12192000" cy="6858000"/><p:notesSz cx="6858000" cy="9144000"/></p:presentation>`;
  const presentationRelsXml = `${XML_HEADER}<Relationships xmlns="${NS_RELS}">${presRels.join('')}</Relationships>`;
  const masterRelsXml = `${XML_HEADER}<Relationships xmlns="${NS_RELS}"><Relationship Id="rId1" Type="${REL_TYPE_SLIDE_LAYOUT}" Target="../slideLayouts/slideLayout1.xml"/><Relationship Id="rId2" Type="${REL_TYPE_SLIDE_LAYOUT}" Target="../slideLayouts/slideLayout2.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/theme" Target="../theme/theme1.xml"/></Relationships>`;
  const layoutRelsXml = `${XML_HEADER}<Relationships xmlns="${NS_RELS}"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slideMaster" Target="../slideMasters/slideMaster1.xml"/></Relationships>`;

  return buildZipBuffer([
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
  ]);
}

// --- Serialize edited presentation while preserving original PPTX package ---

function nextNumericSuffix(names, regex) {
  let max = 0;
  for (const name of names) {
    const m = name.match(regex);
    if (m) max = Math.max(max, Number(m[1]) || 0);
  }
  return max + 1;
}

function nextRelId(relsDoc) {
  let max = 0;
  for (const rel of find(relsDoc, 'Relationship')) {
    const m = (rel.getAttribute('Id') ?? '').match(/^rId(\d+)$/i);
    if (m) max = Math.max(max, Number(m[1]) || 0);
  }
  return `rId${max + 1}`;
}

function ensureContentTypeOverride(ctDoc, partName, contentType) {
  const normalized = partName.startsWith('/') ? partName : '/' + partName;
  const exists = find(ctDoc, 'Override').some(
    (el) => (el.getAttribute('PartName') ?? '').toLowerCase() === normalized.toLowerCase()
  );
  if (!exists) {
    const node = ctDoc.createElementNS(NS_CT, 'Override');
    node.setAttribute('PartName', normalized);
    node.setAttribute('ContentType', contentType);
    ctDoc.documentElement.appendChild(node);
    return true;
  }
  return false;
}

function removeContentTypeOverride(ctDoc, partName) {
  const normalized = (partName.startsWith('/') ? partName : '/' + partName).toLowerCase();
  let removed = false;
  for (const el of find(ctDoc, 'Override')) {
    if ((el.getAttribute('PartName') ?? '').toLowerCase() === normalized) {
      el.parentNode?.removeChild(el);
      removed = true;
    }
  }
  return removed;
}

function layoutRole(type) {
  if (type === 'title') return 'title';
  if (['obj', 'tx', 'twoObj', 'titleOnly', 'blank', 'objTx', 'txObj'].includes(type)) return 'content';
}

function slideLayouts(out) {
  return [...out.keys()].filter(key => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/i.test(key)).map(key => {
    const relPath = posix.join(posix.dirname(key), '_rels', posix.basename(key) + '.rels');
    const rels = relationTargets(out.get(relPath)?.toString('utf8'), key);
    return {
      key,
      role: layoutRole(parseXml(out.get(key).toString('utf8')).documentElement.getAttribute('type')),
      master: [...rels.values()].find(rel => rel.type === 'slideMaster')?.target
    };
  });
}

function updateSlideLayout(relsDoc, slidePath, layout, layouts) {
  const link = find(relsDoc, 'Relationship').find(node => node.getAttribute('Type').endsWith('/slideLayout'));
  if (!link) return false;
  const current = resolvePart(slidePath, link.getAttribute('Target'));
  const existing = layouts.find(entry => entry.key.toLowerCase() === current);
  if (existing?.role === layout) return false;
  const next = layouts.find(entry => entry.role === layout && entry.master === existing?.master);
  if (!next || current === next.key.toLowerCase()) return false;
  link.setAttribute('Target', posix.relative(posix.dirname(slidePath), next.key));
  return true;
}

function updateSections(presentation, slideIds) {
  const sectionList = find(presentation, 'sectionLst').find(node => node.namespaceURI === NS_P14);
  if (!sectionList) return;
  const sections = directChildren(sectionList, 'section');
  const destinations = new Map(slideIds.map((id, index) => [id, index]));
  const groups = sections.map((section, index) => {
    const list = directChildren(section, 'sldIdLst')[0];
    const starts = directChildren(list, 'sldId').map(node => destinations.get(node.getAttribute('id')))
      .filter(start => start !== undefined);
    return { section, list, index, start: starts.length ? Math.min(...starts) : Infinity };
  }).sort((a, b) => a.start - b.start || a.index - b.index);
  if (!groups.length) return;
  groups[0].start = 0;
  for (const [index, { section, list, start }] of groups.entries()) {
    if (!list) continue;
    for (const node of directChildren(list, 'sldId')) list.removeChild(node);
    for (const id of slideIds.slice(start, groups[index + 1]?.start ?? slideIds.length)) {
      const node = presentation.createElementNS(NS_P14, list.prefix ? list.prefix + ':sldId' : 'sldId');
      node.setAttribute('id', id);
      list.appendChild(node);
    }
    sectionList.appendChild(section);
  }
}

function buildPreservedPptxBuffer(state, pkg) {
  if (!state.slides.length) {
    throw new Error('Bài trình chiếu phải có ít nhất 1 slide để xuất tệp .pptx.');
  }

  const out = new Map(pkg.entries);
  const keyOf = (lowerPath) => pkg.lowerToKey.get(lowerPath.toLowerCase()) ?? lowerPath;
  const getText = (lowerPath) => {
    const buf = out.get(keyOf(lowerPath));
    return buf ? buf.toString('utf8') : null;
  };
  const setText = (path, text) => {
    const k = pkg.lowerToKey.get(path.toLowerCase()) ?? path;
    out.set(k, Buffer.from(text, 'utf8'));
    return k;
  };

  const ctXml = getText('[content_types].xml');
  const ctDoc = ctXml ? parseXml(ctXml) : null;
  const presXml = getText('ppt/presentation.xml');
  const presDoc = parseXml(presXml);
  const presRelsXml = getText('ppt/_rels/presentation.xml.rels');
  const presRelsDoc = parseXml(presRelsXml);

  let nextSlideNum = nextNumericSuffix(out.keys(), /^ppt\/slides\/slide(\d+)\.xml$/i);
  let nextNotesNum = nextNumericSuffix(out.keys(), /^ppt\/notesSlides\/notesSlide(\d+)\.xml$/i);
  let maxSldId = Math.max(
    255,
    ...presentationSlideIds(presDoc).map((el) => Number(el.getAttribute('id')) || 0)
  );

  const existingLayouts = slideLayouts(out);
  const layoutTarget = role => {
    const layout = existingLayouts.find(entry => entry.role === role) ?? existingLayouts[0];
    return layout ? posix.relative('ppt/slides', layout.key) : '../slideLayouts/slideLayout1.xml';
  };

  const finalSldRefs = [];
  const keptRelIds = new Set();
  let presRelsChanged = false;
  let ctChanged = false;
  let anyContentChanged = Boolean(state.metaDirty);

  for (const item of state.slides) {
    const src = item._source;
    if (src && !src.cloned) {
      keptRelIds.add(src.relId);
      if (src.slideXml) {
        out.set(src.slideKey, Buffer.from(src.slideXml, 'utf8'));
        anyContentChanged = true;
      }
      if (src.dirtyLayout && src.relsKey) {
        const rels = parseXml(out.get(src.relsKey).toString('utf8'));
        if (updateSlideLayout(rels, src.slideKey, item.layout, existingLayouts)) {
          out.set(src.relsKey, Buffer.from(serializeXml(rels), 'utf8'));
        }
      }
      if (src.dirtyNotes) {
        anyContentChanged = true;
        if (src.notesKey && out.has(src.notesKey)) {
          const patchedNotes = src.notesXml ?? patchNotesXmlInPlace(out.get(src.notesKey).toString('utf8'), item.notes);
          out.set(src.notesKey, Buffer.from(patchedNotes, 'utf8'));
        } else if (item.notes) {
          const nNum = nextNotesNum++;
          const notesPath = `ppt/notesSlides/notesSlide${nNum}.xml`;
          const notesRelsPath = `ppt/notesSlides/_rels/notesSlide${nNum}.xml.rels`;
          out.set(notesPath, Buffer.from(notesSlideXml(item.notes), 'utf8'));
          out.set(
            notesRelsPath,
            Buffer.from(`${XML_HEADER}<Relationships xmlns="${NS_RELS}"><Relationship Id="rId1" Type="${REL_TYPE_SLIDE}" Target="../${src.slideKey.replace(/^ppt\//i, '')}"/></Relationships>`, 'utf8')
          );
          const slideRelsKey = src.relsKey ?? posix.join(posix.dirname(src.slideKey), '_rels', posix.basename(src.slideKey) + '.rels');
          const slideRelsDoc = out.has(slideRelsKey)
            ? parseXml(out.get(slideRelsKey).toString('utf8'))
            : parseXml(`${XML_HEADER}<Relationships xmlns="${NS_RELS}"/>`);
          const nRel = slideRelsDoc.createElementNS(NS_RELS, 'Relationship');
          nRel.setAttribute('Id', nextRelId(slideRelsDoc));
          nRel.setAttribute('Type', REL_TYPE_NOTES_SLIDE);
          nRel.setAttribute('Target', `../notesSlides/notesSlide${nNum}.xml`);
          slideRelsDoc.documentElement.appendChild(nRel);
          out.set(slideRelsKey, Buffer.from(serializeXml(slideRelsDoc), 'utf8'));
          if (ctDoc && ensureContentTypeOverride(ctDoc, '/' + notesPath, CT_NOTES_SLIDE)) ctChanged = true;
        }
      }
      finalSldRefs.push({ id: src.sldIdValue, rId: src.relId });
    } else if (src && src.cloned) {
      // Cloned existing slide: preserve original XML, images, layout, transitions & relationships!
      anyContentChanged = true;
      const sNum = nextSlideNum++;
      const slidePath = `ppt/slides/slide${sNum}.xml`;
      const slideRelsPath = `ppt/slides/_rels/slide${sNum}.xml.rels`;
      const rId = nextRelId(presRelsDoc);
      const sldId = String(++maxSldId);

      out.set(slidePath, src.slideXml ? Buffer.from(src.slideXml, 'utf8') : pkg.entries.get(src.slideKey));

      // Clone original slide's relationships (images, layout, charts) and rewire notesSlide separately
      const relsDoc = src.relsKey && pkg.entries.has(src.relsKey)
        ? parseXml(pkg.entries.get(src.relsKey).toString('utf8'))
        : parseXml(`${XML_HEADER}<Relationships xmlns="${NS_RELS}"><Relationship Id="rId1" Type="${REL_TYPE_SLIDE_LAYOUT}" Target="${layoutTarget(item.layout)}"/></Relationships>`);
      if (src.dirtyLayout) updateSlideLayout(relsDoc, src.slideKey, item.layout, existingLayouts);
      for (const rel of find(relsDoc, 'Relationship')) {
        if ((rel.getAttribute('Type') ?? '').endsWith('/notesSlide')) {
          rel.parentNode?.removeChild(rel);
        }
      }
      if (item.notes) {
        const nNum = nextNotesNum++;
        const notesPath = `ppt/notesSlides/notesSlide${nNum}.xml`;
        const notesRelsPath = `ppt/notesSlides/_rels/notesSlide${nNum}.xml.rels`;
        const notesContent = src.notesXml ?? (src.notesKey && pkg.entries.has(src.notesKey)
          ? pkg.entries.get(src.notesKey).toString('utf8')
          : notesSlideXml(item.notes));
        out.set(notesPath, Buffer.from(notesContent, 'utf8'));
        out.set(
          notesRelsPath,
          Buffer.from(`${XML_HEADER}<Relationships xmlns="${NS_RELS}"><Relationship Id="rId1" Type="${REL_TYPE_SLIDE}" Target="../slides/slide${sNum}.xml"/></Relationships>`, 'utf8')
        );
        const nRel = relsDoc.createElementNS(NS_RELS, 'Relationship');
        nRel.setAttribute('Id', nextRelId(relsDoc));
        nRel.setAttribute('Type', REL_TYPE_NOTES_SLIDE);
        nRel.setAttribute('Target', `../notesSlides/notesSlide${nNum}.xml`);
        relsDoc.documentElement.appendChild(nRel);
        if (ctDoc && ensureContentTypeOverride(ctDoc, '/' + notesPath, CT_NOTES_SLIDE)) ctChanged = true;
      }
      out.set(slideRelsPath, Buffer.from(serializeXml(relsDoc), 'utf8'));

      const pRel = presRelsDoc.createElementNS(NS_RELS, 'Relationship');
      pRel.setAttribute('Id', rId);
      pRel.setAttribute('Type', REL_TYPE_SLIDE);
      pRel.setAttribute('Target', `slides/slide${sNum}.xml`);
      presRelsDoc.documentElement.appendChild(pRel);
      presRelsChanged = true;
      keptRelIds.add(rId);
      if (ctDoc && ensureContentTypeOverride(ctDoc, '/' + slidePath, CT_SLIDE)) ctChanged = true;
      finalSldRefs.push({ id: sldId, rId });
    } else {
      // Brand new slide added to existing presentation
      anyContentChanged = true;
      const sNum = nextSlideNum++;
      const slidePath = `ppt/slides/slide${sNum}.xml`;
      const slideRelsPath = `ppt/slides/_rels/slide${sNum}.xml.rels`;
      const rId = nextRelId(presRelsDoc);
      const sldId = String(++maxSldId);

      out.set(slidePath, Buffer.from(slideXml(item, pkg.size), 'utf8'));
      const slideRels = [
        `<Relationship Id="rId1" Type="${REL_TYPE_SLIDE_LAYOUT}" Target="${layoutTarget(item.layout)}"/>`
      ];
      if (item.notes) {
        const nNum = nextNotesNum++;
        const notesPath = `ppt/notesSlides/notesSlide${nNum}.xml`;
        const notesRelsPath = `ppt/notesSlides/_rels/notesSlide${nNum}.xml.rels`;
        out.set(notesPath, Buffer.from(notesSlideXml(item.notes), 'utf8'));
        out.set(
          notesRelsPath,
          Buffer.from(`${XML_HEADER}<Relationships xmlns="${NS_RELS}"><Relationship Id="rId1" Type="${REL_TYPE_SLIDE}" Target="../slides/slide${sNum}.xml"/></Relationships>`, 'utf8')
        );
        slideRels.push(`<Relationship Id="rId2" Type="${REL_TYPE_NOTES_SLIDE}" Target="../notesSlides/notesSlide${nNum}.xml"/>`);
        if (ctDoc && ensureContentTypeOverride(ctDoc, '/' + notesPath, CT_NOTES_SLIDE)) ctChanged = true;
      }
      out.set(
        slideRelsPath,
        Buffer.from(`${XML_HEADER}<Relationships xmlns="${NS_RELS}">${slideRels.join('')}</Relationships>`, 'utf8')
      );

      const pRel = presRelsDoc.createElementNS(NS_RELS, 'Relationship');
      pRel.setAttribute('Id', rId);
      pRel.setAttribute('Type', REL_TYPE_SLIDE);
      pRel.setAttribute('Target', `slides/slide${sNum}.xml`);
      presRelsDoc.documentElement.appendChild(pRel);
      presRelsChanged = true;
      keptRelIds.add(rId);
      if (ctDoc && ensureContentTypeOverride(ctDoc, '/' + slidePath, CT_SLIDE)) ctChanged = true;
      finalSldRefs.push({ id: sldId, rId });
    }
  }

  // Clean up orphaned slide XML, rels, notes & content-type overrides for removed slides
  for (const rel of find(presRelsDoc, 'Relationship')) {
    if ((rel.getAttribute('Type') ?? '') !== REL_TYPE_SLIDE) continue;
    const rId = rel.getAttribute('Id');
    if (keptRelIds.has(rId)) continue;
    const targetLower = resolvePart('ppt/presentation.xml', rel.getAttribute('Target') ?? '');
    const slideKey = pkg.lowerToKey.get(targetLower);
    if (slideKey) {
      out.delete(slideKey);
      if (ctDoc && removeContentTypeOverride(ctDoc, '/' + slideKey)) ctChanged = true;
      const slideRelsLower = posix.join(posix.dirname(targetLower), '_rels', posix.basename(targetLower) + '.rels');
      const slideRelsKey = pkg.lowerToKey.get(slideRelsLower);
      if (slideRelsKey && pkg.entries.has(slideRelsKey)) {
        const deletedRels = relationTargets(pkg.entries.get(slideRelsKey).toString('utf8'), targetLower);
        const notesRel = [...deletedRels.values()].find((r) => r.type === 'notesSlide');
        if (notesRel) {
          const nKey = pkg.lowerToKey.get(notesRel.target);
          if (nKey) {
            out.delete(nKey);
            if (ctDoc && removeContentTypeOverride(ctDoc, '/' + nKey)) ctChanged = true;
          }
          const nRelsKey = pkg.lowerToKey.get(posix.join(posix.dirname(notesRel.target), '_rels', posix.basename(notesRel.target) + '.rels'));
          if (nRelsKey) out.delete(nRelsKey);
        }
        out.delete(slideRelsKey);
      }
    }
    rel.parentNode?.removeChild(rel);
    presRelsChanged = true;
    anyContentChanged = true;
  }

  // Update <p:sldIdLst> only if slide order/count actually changed
  const sldIdLst = directChildren(presDoc.documentElement, 'sldIdLst')[0];
  const oldOrder = sldIdLst
    ? directChildren(sldIdLst, 'sldId').map((el) => {
        const relAttr = Array.from(el.attributes).find((a) => a.localName === 'id' && a.namespaceURI);
        return `${el.getAttribute('id')}:${relAttr?.value ?? ''}`;
      })
    : [];
  const newOrder = finalSldRefs.map((r) => `${r.id}:${r.rId}`);
  const orderChanged = oldOrder.length !== newOrder.length || oldOrder.some((v, i) => v !== newOrder[i]);

  if (orderChanged && sldIdLst) {
    for (const child of directChildren(sldIdLst, 'sldId')) sldIdLst.removeChild(child);
    for (const ref of finalSldRefs) {
      const node = presDoc.createElementNS(NS_P, 'p:sldId');
      node.setAttribute('id', String(ref.id));
      node.setAttributeNS(NS_R, 'r:id', ref.rId);
      sldIdLst.appendChild(node);
    }
    updateSections(presDoc, finalSldRefs.map(ref => ref.id));
    setText('ppt/presentation.xml', serializeXml(presDoc));
    anyContentChanged = true;
  }

  if (anyContentChanged && pkg.hasSignedXml) {
    throw new Error('Tệp .pptx đã được ký số (_xmlsignatures). Hãy dùng bản chưa ký để chỉnh sửa.');
  }

  // Keep docProps/core.xml and docProps/app.xml consistent when edits occur
  const coreKey = pkg.lowerToKey.get('docprops/core.xml');
  if (coreKey && anyContentChanged) {
    setText(coreKey, patchCorePropsXml(out.get(coreKey).toString('utf8'), state));
  }
  const appKey = pkg.lowerToKey.get('docprops/app.xml');
  if (appKey && oldOrder.length !== finalSldRefs.length) {
    setText(appKey, patchAppPropsXml(out.get(appKey).toString('utf8'), finalSldRefs.length));
  }

  if (presRelsChanged) setText('ppt/_rels/presentation.xml.rels', serializeXml(presRelsDoc));
  if (ctChanged && ctDoc) setText('[Content_Types].xml', serializeXml(ctDoc));

  return buildZipBuffer([...out.entries()]);
}

// --- Editable Presentation model ---

export function createPresentation({ title = 'Bài trình chiếu', author = '', slides = [] } = {}, _package = null) {
  const state = {
    title: String(title || 'Bài trình chiếu').trim(),
    author: String(author || '').trim(),
    metaDirty: false,
    slides: Array.isArray(slides)
      ? slides.map((s, i) => {
          const base = normalizeSlide(s, i);
          return s._source ? { ...base, _source: { ...s._source } } : base;
        })
      : []
  };

  function checkIndex(index) {
    if (!Number.isInteger(index) || index < 0 || index >= state.slides.length) {
      throw new RangeError(`Chỉ số slide không hợp lệ: ${index} (hiện có ${state.slides.length} slide).`);
    }
  }

  const publicSlide = ({ layout, title: t, body, notes }) => ({ layout, title: t, body, notes });

  return {
    get title() { return state.title; },
    set title(value) {
      const next = String(value || '').trim() || 'Bài trình chiếu';
      if (next !== state.title) {
        state.title = next;
        state.metaDirty = true;
      }
    },

    get author() { return state.author; },
    set author(value) {
      const next = String(value || '').trim();
      if (next !== state.author) {
        state.author = next;
        state.metaDirty = true;
      }
    },

    get slides() { return state.slides.map(publicSlide); },

    getSlide(index) {
      checkIndex(index);
      return publicSlide(state.slides[index]);
    },

    addSlide(slide, index = state.slides.length) {
      if (state.slides.length >= MAX_SLIDES) throw new Error(`Tối đa ${MAX_SLIDES} slide.`);
      const pos = Math.max(0, Math.min(state.slides.length, Number.isInteger(index) ? index : state.slides.length));
      const item = normalizeSlide(slide, pos);
      state.slides.splice(pos, 0, item);
      return { index: pos, slide: publicSlide(item) };
    },

    duplicateSlide(index, targetIndex = index + 1) {
      checkIndex(index);
      if (state.slides.length >= MAX_SLIDES) throw new Error(`Tối đa ${MAX_SLIDES} slide.`);
      const original = state.slides[index];
      const pos = Math.max(0, Math.min(state.slides.length, Number.isInteger(targetIndex) ? targetIndex : index + 1));
      const copy = {
        ...publicSlide(original),
        ...(original._source
          ? { _source: { ...original._source, cloned: true } }
          : {})
      };
      state.slides.splice(pos, 0, copy);
      return { index: pos, slide: publicSlide(copy) };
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
      if (current._source) {
        const source = { ...current._source };
        const textPatch = { layout: next.layout, changeLayout: next.layout !== current.layout };
        if (next.title !== current.title) textPatch.title = next.title;
        if (next.body !== current.body) textPatch.body = next.body;
        if (textPatch.changeLayout || textPatch.title !== undefined || textPatch.body !== undefined) {
          const xml = source.slideXml ?? _package.entries.get(source.slideKey).toString('utf8');
          source.slideXml = patchSlideXmlInPlace(xml, textPatch, _package.size);
        }
        if (textPatch.changeLayout) source.dirtyLayout = true;
        if (next.notes !== current.notes) {
          source.dirtyNotes = true;
          const notes = source.notesXml ?? _package.entries.get(source.notesKey)?.toString('utf8');
          if (notes) source.notesXml = patchNotesXmlInPlace(notes, next.notes);
        }
        next._source = source;
      }
      state.slides[index] = next;
      return publicSlide(next);
    },

    removeSlide(index) {
      checkIndex(index);
      const [removed] = state.slides.splice(index, 1);
      return publicSlide(removed);
    },

    moveSlide(fromIndex, toIndex) {
      checkIndex(fromIndex);
      checkIndex(toIndex);
      if (fromIndex === toIndex) return;
      const [item] = state.slides.splice(fromIndex, 1);
      state.slides.splice(toIndex, 0, item);
    },

    replaceText(search, replacement, { caseSensitive = false, includeNotes = true } = {}) {
      if (typeof search !== 'string' || !search) throw new Error('Chuỗi cần tìm không được để trống.');
      const repl = String(replacement ?? '');
      const escaped = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, caseSensitive ? 'g' : 'gi');
      let slidesChanged = 0;
      let replacements = 0;

      for (let i = 0; i < state.slides.length; i++) {
        const s = state.slides[i];
        if (s._source) {
          const source = { ...s._source };
          const slideDoc = parseXml(source.slideXml ?? _package.entries.get(source.slideKey).toString('utf8'));
          const { title, body } = slideParagraphs(slideDoc);
          const slideCount = replaceParagraphMatches([...title, ...body], regex, repl);
          let notesCount = 0;
          let notes = s.notes;
          if (includeNotes) {
            const currentXml = source.notesXml ?? _package.entries.get(source.notesKey)?.toString('utf8');
            if (currentXml) {
              const noteDoc = parseXml(currentXml);
              const paragraphs = noteParagraphs(noteDoc);
              notesCount = replaceParagraphMatches(paragraphs, regex, repl);
              if (notesCount) {
                source.notesXml = serializeXml(noteDoc);
                notes = paragraphs.map(paragraphText).filter(Boolean).join('\n');
              }
            } else {
              const updated = s.notes.replace(regex, () => { notesCount++; return repl; });
              if (notesCount) notes = updated;
            }
          }
          if (slideCount || notesCount) {
            if (slideCount) source.slideXml = serializeXml(slideDoc);
            if (notesCount) source.dirtyNotes = true;
            const text = slideCount ? extractSlideText(slideDoc, i, s.layout) : s;
            state.slides[i] = { ...publicSlide(text), notes, _source: source };
            replacements += slideCount + notesCount;
            slidesChanged++;
          }
          continue;
        }
        const patch = {};
        const countAndReplace = (val) => {
          let count = 0;
          const out = val.replace(regex, () => { count++; return repl; });
          return { out, count };
        };
        const tRes = countAndReplace(s.title);
        if (tRes.count) { patch.title = tRes.out; replacements += tRes.count; }
        const bRes = countAndReplace(s.body);
        if (bRes.count) { patch.body = bRes.out; replacements += bRes.count; }
        if (includeNotes) {
          const nRes = countAndReplace(s.notes);
          if (nRes.count) { patch.notes = nRes.out; replacements += nRes.count; }
        }
        if (Object.keys(patch).length) {
          this.updateSlide(i, patch);
          slidesChanged++;
        }
      }
      return { slidesChanged, replacements };
    },

    inspect() {
      const mediaCount = _package
        ? [..._package.entries.keys()].filter((k) => /^ppt\/media\//i.test(k)).length
        : 0;
      return {
        title: state.title,
        author: state.author,
        slideCount: state.slides.length,
        preservedPackage: Boolean(_package),
        mediaCount,
        hasSignedXml: Boolean(_package?.hasSignedXml),
        slides: state.slides.map((s, index) => ({
          index,
          layout: s.layout,
          title: s.title,
          bodyLines: s.body ? s.body.split('\n').length : 0,
          hasNotes: Boolean(s.notes),
          imageCount: s._source?.imageCount ?? 0,
          shapeCount: s._source?.shapeCount ?? 2,
          dirty: Boolean(!s._source || s._source.cloned || s._source.slideXml || s._source.dirtyNotes)
        }))
      };
    },

    toJSON() {
      return {
        title: state.title,
        author: state.author,
        slides: state.slides.map((s, index) => ({ index, ...publicSlide(s) }))
      };
    },

    toBuffer() {
      return _package ? buildPreservedPptxBuffer(state, _package) : createPptxBuffer(state);
    },

    async saveFile(filePath) {
      await writeFile(filePath, this.toBuffer());
      return filePath;
    }
  };
}

// --- Read PPTX Buffer / File (preserving entire original package for lossless editing) ---

export async function readPptxBuffer(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) {
    throw new Error('Dữ liệu đầu vào không phải tệp .pptx hợp lệ.');
  }
  if (buffer.subarray(0, 8).equals(OLE2_MAGIC)) {
    throw new Error('Tệp .pptx đang đặt mật khẩu hoặc bị mã hóa. Hãy mở khóa trước khi đọc.');
  }

  const entries = new Map();
  const lowerToKey = new Map();
  const zip = await yauzl.fromBufferPromise(buffer, { lazyEntries: true });
  try {
    if (zip.entryCount > MAX_ENTRIES) throw new Error('Tệp .pptx chứa quá nhiều mục.');
    let headerBytes = 0;
    let totalReadBytes = 0;
    for await (const entry of zip.eachEntry()) {
      if (entry.fileName.endsWith('/')) continue;
      const normalizedKey = entry.fileName.replaceAll('\\', '/');
      const lower = normalizedKey.toLowerCase();
      if (lower.startsWith('/') || lower.includes('../') || lowerToKey.has(lower)) {
        throw new Error('Đường dẫn phần tử trong tệp .pptx không hợp lệ.');
      }
      headerBytes += entry.uncompressedSize;
      if (entry.uncompressedSize > MAX_PART_BYTES || headerBytes > MAX_ARCHIVE_BYTES) {
        throw new Error('Dung lượng giải nén của tệp .pptx vượt giới hạn.');
      }
      const chunks = [];
      let readBytes = 0;
      const stream = await zip.openReadStreamPromise(entry);
      try {
        for await (const chunk of stream) {
          readBytes += chunk.length;
          totalReadBytes += chunk.length;
          if (readBytes > MAX_PART_BYTES || totalReadBytes > MAX_ARCHIVE_BYTES) {
            throw new Error('Dung lượng giải nén thực tế của tệp .pptx vượt giới hạn.');
          }
          chunks.push(chunk);
        }
      } finally {
        stream.destroy();
      }
      entries.set(normalizedKey, Buffer.concat(chunks));
      lowerToKey.set(lower, normalizedKey);
    }
  } finally {
    zip.close();
  }

  const getXml = (lowerPath) => {
    const key = lowerToKey.get(lowerPath.toLowerCase());
    return key ? entries.get(key).toString('utf8') : null;
  };

  const presentationXml = getXml('ppt/presentation.xml');
  if (!presentationXml) throw new Error('Thiếu ppt/presentation.xml trong tệp .pptx.');
  const presentation = parseXml(presentationXml);
  const targets = relationTargets(getXml('ppt/_rels/presentation.xml.rels'), 'ppt/presentation.xml');
  const slideRefs = presentationSlideIds(presentation);
  if (!slideRefs.length || slideRefs.length > MAX_SLIDES) {
    throw new Error(`Tệp .pptx cần có từ 1 đến ${MAX_SLIDES} slide.`);
  }

  let docTitle = '';
  let docAuthor = '';
  const coreXml = getXml('docprops/core.xml');
  if (coreXml) {
    const coreDoc = parseXml(coreXml);
    docTitle = find(coreDoc, 'title')[0]?.textContent?.trim() ?? '';
    docAuthor = find(coreDoc, 'creator')[0]?.textContent?.trim() ?? '';
  }

  const hasSignedXml = [...lowerToKey.keys()].some((k) => k.startsWith('_xmlsignatures/'));

  const slides = slideRefs.map((el, index) => {
    const relAttr = Array.from(el.attributes).find((a) => a.localName === 'id' && a.namespaceURI);
    const relId = relAttr?.value;
    const sldIdValue = el.getAttribute('id') ?? String(256 + index);
    const slideRel = targets.get(relId);
    const slideKey = slideRel?.type === 'slide' ? lowerToKey.get(slideRel.target) : null;
    if (!slideKey) throw new Error(`Không tìm thấy slide thứ ${index + 1} trong tệp .pptx.`);

    const doc = parseXml(entries.get(slideKey).toString('utf8'));
    const imageCount = find(doc, 'pic').length;
    const shapeCount = find(doc, 'sp').length;

    let notes = '';
    let notesKey = null;
    const slideRelsLower = posix.join(posix.dirname(slideRel.target), '_rels', posix.basename(slideRel.target) + '.rels');
    const relsKey = lowerToKey.get(slideRelsLower) ?? null;
    const slideRels = relationTargets(relsKey ? entries.get(relsKey).toString('utf8') : null, slideRel.target);
    const layoutRel = [...slideRels.values()].find(rel => rel.type === 'slideLayout');
    const layoutXml = layoutRel && getXml(layoutRel.target);
    const role = layoutXml && layoutRole(parseXml(layoutXml).documentElement.getAttribute('type'));
    const extracted = extractSlideText(doc, index, role || undefined);
    const notesRel = [...slideRels.values()].find((r) => r.type === 'notesSlide');
    if (notesRel) {
      notesKey = lowerToKey.get(notesRel.target) ?? null;
      if (notesKey) {
        const notesDoc = parseXml(entries.get(notesKey).toString('utf8'));
        const notesBody = find(notesDoc, 'sp').find((sp) => placeholderTypes(sp).includes('body'));
        const notesPs = notesBody ? find(notesBody, 'p') : find(notesDoc, 'p');
        notes = notesPs.map(paragraphText).filter(Boolean).join('\n');
      }
    }

    return {
      layout: extracted.layout,
      title: extracted.title,
      body: extracted.body,
      notes,
      _source: {
        slideKey,
        relsKey,
        notesKey,
        sldIdValue,
        relId,
        imageCount,
        shapeCount,
        cloned: false,
        dirtyLayout: false,
        dirtyNotes: false
      }
    };
  });

  return createPresentation(
    { title: docTitle || slides[0]?.title || 'Bài trình chiếu', author: docAuthor, slides },
    { entries, lowerToKey, hasSignedXml, size: presentationSize(presentation) }
  );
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
