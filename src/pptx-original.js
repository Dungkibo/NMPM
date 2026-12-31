import { posix } from 'node:path';
import { XMLSerializer } from '@xmldom/xmldom';
import yauzl from 'yauzl';
import { AppError } from './decks.js';
import { buildZipBuffer, find, notesSlideXml, paragraphText, parseXml, relationTargets } from './pptx-basic.js';

const presentationPart = 'ppt/presentation.xml';
const contentTypesPart = '[content_types].xml';
const relationshipNamespace = 'http://schemas.openxmlformats.org/package/2006/relationships';
const relationshipType = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const notesType = 'application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml';
const xmlPaths = /^(?:\[content_types\]\.xml|ppt\/(?:presentation\.xml|_rels\/presentation\.xml\.rels|(?:slides|notesslides)\/(?:[^/]+\.xml|_rels\/[^/]+\.xml\.rels)))$/i;
const serializer = new XMLSerializer();

const children = (node, name) => Array.from(node?.childNodes ?? []).filter(child => child.localName === name);
const child = (node, name) => children(node, name)[0];
const relsPath = part => posix.join(posix.dirname(part), '_rels', posix.basename(part) + '.rels');

async function readParts(buffer, all = false) {
  const archive = await yauzl.fromBufferPromise(Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer), {
    lazyEntries: true, strictFileNames: true
  });
  const parts = new Map();
  let total = 0;
  let xmlBytes = 0;
  try {
    if (archive.entryCount > 2500) throw new Error('Too many PPTX parts');
    for await (const entry of archive.eachEntry()) {
      const key = entry.fileName.toLowerCase();
      const isXml = xmlPaths.test(key);
      total += entry.uncompressedSize;
      if (total > 160 * 1024 * 1024) throw new Error('PPTX is too large');
      if (!all && !isXml) continue;
      if (parts.has(key)) throw new Error('Duplicate PPTX part');
      if (isXml) {
        xmlBytes += entry.uncompressedSize;
        if (entry.uncompressedSize > 2 * 1024 * 1024 || xmlBytes > 16 * 1024 * 1024) throw new Error('PPTX XML is too large');
      }
      const chunks = [];
      for await (const chunk of await archive.openReadStreamPromise(entry)) chunks.push(chunk);
      parts.set(key, { name: entry.fileName, data: Buffer.concat(chunks) });
    }
  } finally {
    archive.close();
  }
  return parts;
}

function openModel(parts) {
  const getXml = part => parts.get(part)?.data.toString('utf8');
  const presentation = parseXml(getXml(presentationPart));
  if (!parts.has(contentTypesPart)) throw new Error('Missing content types');
  const list = child(presentation.documentElement, 'sldIdLst');
  const relationships = relationTargets(getXml(relsPath(presentationPart)), presentationPart);
  const slides = children(list, 'sldId').map(ref => {
    const attr = Array.from(ref.attributes).find(attribute => attribute.localName === 'id' && attribute.namespaceURI);
    const relation = relationships.get(attr?.value);
    if (relation?.type !== 'slide' || !parts.has(relation.target)) throw new Error('Missing slide');
    return relation.target;
  });
  if (!slides.length || new Set(slides).size !== slides.length) throw new Error('Invalid presentation order');

  function loadSlide(index) {
    const path = slides[index];
    if (!path) throw new AppError(404, 'Không tìm thấy slide trong tệp PowerPoint.');
    const document = parseXml(getXml(path));
    const rel = [...relationTargets(getXml(relsPath(path)), path).values()].find(entry => entry.type === 'notesSlide');
    const notesPath = rel?.target;
    const notesDocument = getXml(notesPath) ? parseXml(getXml(notesPath)) : null;
    const notesShape = notesDocument && find(notesDocument, 'sp').find(shape =>
      find(shape, 'ph').some(ph => ph.getAttribute('type') === 'body'));
    return { path, document, notesPath, notesDocument, notesShape };
  }

  return { slides, relationships, loadSlide };
}

function notesText(shape) {
  return children(child(shape, 'txBody'), 'p').map(paragraphText).join('\n').trim();
}

function textBoxes(document) {
  const result = [];
  let runIndex = 0;
  for (const shape of find(document, 'sp')) {
    const textBody = child(shape, 'txBody');
    if (!textBody) continue;
    const paragraphs = children(textBody, 'p').map(paragraph => {
      const runs = children(paragraph, 'r').map(run => {
        const node = child(run, 't');
        return node ? { node, id: runIndex++, text: node.textContent } : null;
      }).filter(Boolean);
      return { text: paragraphText(paragraph), runs };
    }).filter(paragraph => paragraph.runs.length);
    if (!paragraphs.length) continue;
    const name = find(shape, 'cNvPr')[0]?.getAttribute('name') || 'Hộp văn bản';
    result.push({ name, paragraphs });
  }
  return result;
}

export async function inspectOriginalPptx(buffer) {
  const model = openModel(await readParts(buffer));
  return model.slides.map((_, index) => notesText(model.loadSlide(index).notesShape));
}

export async function getOriginalPptxText(buffer, index) {
  const { document } = openModel(await readParts(buffer)).loadSlide(index);
  return textBoxes(document).map(({ name, paragraphs }) => ({
    name,
    paragraphs: paragraphs.map(({ text, runs }) => ({ text, runs: runs.map(({ id, text }) => ({ id, text })) }))
  }));
}

function updateNotes(shape, value) {
  const body = child(shape, 'txBody');
  const paragraphs = children(body, 'p');
  const lines = value.split('\n');
  for (const [index, line] of lines.entries()) {
    const existing = paragraphs[index];
    const paragraph = existing ?? paragraphs.at(-1)?.cloneNode(true);
    const nodes = find(paragraph, 't');
    if (!nodes.length && line) {
      const template = parseXml(notesSlideXml(line));
      const regular = find(template, 'r')[0];
      const end = child(paragraph, 'endParaRPr');
      paragraph.insertBefore(paragraph.ownerDocument.importNode(regular, true), end ?? null);
    } else {
      for (const [i, node] of nodes.entries()) node.textContent = i === 0 ? line : '';
    }
    if (!existing) body.appendChild(paragraph);
  }
  for (const paragraph of paragraphs.slice(lines.length)) body.removeChild(paragraph);
}

function relate(document, type, target) {
  const root = document.documentElement;
  const used = new Set(children(root, 'Relationship').map(relation => relation.getAttribute('Id')));
  let number = 1;
  while (used.has('rId' + number)) number++;
  const relationship = document.createElementNS(relationshipNamespace, root.prefix ? root.prefix + ':Relationship' : 'Relationship');
  relationship.setAttribute('Id', 'rId' + number);
  relationship.setAttribute('Type', relationshipType + type);
  relationship.setAttribute('Target', target);
  root.appendChild(relationship);
}

function writeNotes(parts, model, source, value, putXml) {
  const { notesPath, notesDocument, notesShape, path } = source;
  if (notesShape && children(child(notesShape, 'txBody'), 'p').length) {
    updateNotes(notesShape, value);
    putXml(notesPath, notesDocument);
    return;
  }

  const template = parseXml(notesSlideXml(value));
  if (notesDocument) {
    const tree = find(notesDocument, 'spTree')[0];
    const shape = notesDocument.importNode(find(template, 'sp')[0], true);
    if (notesShape) {
      const body = child(notesShape, 'txBody');
      if (body) notesShape.removeChild(body);
      notesShape.appendChild(child(shape, 'txBody'));
    } else {
      const ids = new Set(find(notesDocument, 'cNvPr').map(node => node.getAttribute('id')));
      let shapeId = 1;
      while (ids.has(String(shapeId))) shapeId++;
      find(shape, 'cNvPr')[0].setAttribute('id', String(shapeId));
      tree.insertBefore(shape, child(tree, 'extLst') ?? null);
    }
    putXml(notesPath, notesDocument);
    return;
  }

  const getName = part => parts.get(part)?.name ?? part;
  let number = 1;
  while (parts.has('ppt/notesslides/notesslide' + number + '.xml') || parts.has('ppt/notesslides/_rels/notesslide' + number + '.xml.rels')) number++;
  const newPath = 'ppt/notesSlides/notesSlide' + number + '.xml';
  const slideName = getName(path);
  const slideRelsPath = relsPath(slideName);
  const newRels = () => parseXml('<Relationships xmlns="' + relationshipNamespace + '"/>');
  const link = parts.get(slideRelsPath.toLowerCase());
  const slideRels = link ? parseXml(link.data.toString('utf8')) : newRels();
  if (notesPath) throw new AppError(422, 'Tệp PowerPoint thiếu phần ghi chú được tham chiếu.');
  relate(slideRels, 'notesSlide', posix.relative(posix.dirname(slideName), newPath));
  const notesRels = newRels();
  relate(notesRels, 'slide', posix.relative(posix.dirname(newPath), slideName));
  const master = [...model.relationships.values()].find(entry => entry.type === 'notesMaster');
  if (master) relate(notesRels, 'notesMaster', posix.relative(posix.dirname(newPath), getName(master.target)));
  const types = parseXml(parts.get(contentTypesPart).data.toString('utf8'));
  const root = types.documentElement;
  const override = types.createElementNS(root.namespaceURI, root.prefix ? root.prefix + ':Override' : 'Override');
  override.setAttribute('PartName', '/' + newPath);
  override.setAttribute('ContentType', notesType);
  root.appendChild(override);
  putXml(contentTypesPart, types);
  putXml(slideRelsPath, slideRels);
  putXml(newPath, template);
  putXml(relsPath(newPath), notesRels);
}

export async function exportOriginalPptx(buffer, slides) {
  const parts = await readParts(buffer, true);
  const model = openModel(parts);
  if (model.slides.length !== slides.length) throw new AppError(409, 'Danh sách slide không khớp tệp PowerPoint gốc.');
  let changed = false;
  const putXml = (path, document) => {
    const key = path.toLowerCase();
    const name = parts.get(key)?.name ?? path;
    parts.set(key, { name, data: Buffer.from(serializer.serializeToString(document)) });
    changed = true;
  };

  for (const [index, { notes, pptxEdits = [] }] of slides.entries()) {
    const source = model.loadSlide(index);
    if (pptxEdits.length) {
      const runs = textBoxes(source.document).flatMap(box => box.paragraphs.flatMap(paragraph => paragraph.runs));
      let changedText = false;
      for (const [id, value] of pptxEdits) {
        const run = runs[id];
        if (!run || run.id !== id) throw new AppError(400, 'Không tìm thấy đoạn chữ trong tệp PowerPoint gốc.');
        if (value !== run.text) {
          run.node.textContent = value;
          changedText = true;
        }
      }
      if (changedText) putXml(source.path, source.document);
    }
    if (notes !== undefined && notes !== notesText(source.notesShape).slice(0, 3000).trim()) {
      writeNotes(parts, model, source, notes, putXml);
    }
  }
  if (!changed) return buffer;
  if ([...parts.keys()].some(name => name.startsWith('_xmlsignatures/'))) {
    throw new AppError(422, 'Tệp PowerPoint đã được ký. Hãy dùng bản chưa ký để chỉnh sửa.');
  }
  return buildZipBuffer([...parts.values()].map(({ name, data }) => [name, data]));
}
