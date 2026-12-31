import { randomUUID } from 'node:crypto';

export const pptxMime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
export const maxPptxFileBytes = 24 * 1024 * 1024;
export const slideMediaLimit = 18 * 1024 * 1024;

export class AppError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function fields(value, limit, label, { optional = false } = {}) {
  if (optional && value == null) return '';
  if (typeof value !== 'string' || value.trim().length > limit || (!optional && !value.trim())) {
    throw new AppError(400, 'Kiểm tra ' + label + ' (tối đa ' + limit + ' ký tự).');
  }
  return value.trim();
}

export function slide(data = {}) {
  return { id: randomUUID(), layout: 'content', title: '', body: '', notes: '', quiz: null, ...data };
}

function slideVisuals({ images, charts, powerPoint }) {
  const visuals = {};
  if (powerPoint !== undefined) {
    if (!powerPoint || typeof powerPoint.id !== 'string' || !/^[0-9a-f-]{36}$/.test(powerPoint.id) ||
      !Number.isInteger(powerPoint.width) || powerPoint.width < 1 || powerPoint.width > 1600 ||
      !Number.isInteger(powerPoint.height) || powerPoint.height < 1 || powerPoint.height > 1200) {
      throw new AppError(400, 'Bố cục PowerPoint không hợp lệ.');
    }
    const { id, width, height, show } = powerPoint;
    visuals.powerPoint = { id, width, height, show: show !== false };
  }
  if (images !== undefined) {
    if (!Array.isArray(images) || images.length > 6 ||
      images.some(image => typeof image?.id !== 'string' || !/^[0-9a-f-]{36}$/.test(image.id))) {
      throw new AppError(400, 'Hình ảnh trên slide không hợp lệ.');
    }
    visuals.images = images.map(({ id, alt }) => ({ id, alt: fields(alt ?? '', 160, 'mô tả ảnh', { optional: true }) }));
  }
  if (charts !== undefined) {
    if (!Array.isArray(charts) || charts.length > 3 || charts.some(chart => !chart || typeof chart !== 'object')) {
      throw new AppError(400, 'Biểu đồ trên slide không hợp lệ.');
    }
    visuals.charts = charts.map(({ title, categories, series }) => {
      if (!Array.isArray(categories) || !categories.length || categories.length > 12 ||
        !Array.isArray(series) || !series.length || series.length > 4 ||
        series.some(entry => !Array.isArray(entry?.values) || entry.values.length !== categories.length ||
          entry.values.some(value => value !== null && !Number.isFinite(value)))) {
        throw new AppError(400, 'Dữ liệu biểu đồ không hợp lệ.');
      }
      return {
        title: fields(title, 160, 'tên biểu đồ'),
        categories: categories.map(label => fields(label, 100, 'nhãn biểu đồ')),
        series: series.map(({ name, values }) => ({ name: fields(name, 100, 'tên chuỗi dữ liệu'), values }))
      };
    });
  }
  return visuals;
}

export function quizDraft(data, sourceIds, { requireSources = true } = {}) {
  const options = Array.isArray(data?.options) ? data.options : [];
  if (options.length < 2 || options.length > 5) {
    throw new AppError(400, 'Quiz cần 2–5 lựa chọn và ít nhất một đáp án đúng.');
  }
  const multiple = data?.multiple === true;
  let correctIndex = data?.correctIndex;
  let correctIndices;
  if (multiple) {
    const raw = Array.isArray(data.correctIndices) ? data.correctIndices : (Number.isInteger(correctIndex) ? [correctIndex] : []);
    if (!raw.length || raw.some(i => !Number.isInteger(i) || i < 0 || i >= options.length)) {
      throw new AppError(400, 'Chọn ít nhất một đáp án đúng hợp lệ.');
    }
    correctIndices = [...new Set(raw)].sort((a, b) => a - b);
    correctIndex = correctIndices[0];
  } else if (!Number.isInteger(correctIndex) || correctIndex < 0 || correctIndex >= options.length) {
    throw new AppError(400, 'Quiz cần 2–5 lựa chọn và một đáp án đúng.');
  }
  const checked = options.map((option) => fields(option, 280, 'lựa chọn'));
  if (new Set(checked.map((option) => option.toLowerCase())).size !== checked.length) {
    throw new AppError(400, 'Các lựa chọn cần khác nhau.');
  }
  if (requireSources && !sourceIds.length) throw new AppError(400, 'Chọn ít nhất một slide làm căn cứ.');
  return {
    question: fields(data.question, 450, 'câu hỏi'),
    options: checked,
    correctIndex,
    ...(multiple ? { multiple: true, correctIndices } : {}),
    explanation: fields(data.explanation, 900, 'giải thích'),
    sourceIds,
    approved: false
  };
}

function pptxEdits(value) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 1000 || value.some(edit =>
    !Array.isArray(edit) || edit.length !== 2 || !Number.isSafeInteger(edit[0]) || edit[0] < 0 ||
    typeof edit[1] !== 'string' || edit[1].length > 4000 || !edit[1].isWellFormed() ||
    /[\u0000-\u001f\ufffe\uffff]/u.test(edit[1])) ||
    new Set(value.map(([id]) => id)).size !== value.length) {
    throw new AppError(400, 'Đoạn chữ PowerPoint không hợp lệ.');
  }
  return value;
}

export function validateDeck(data) {
  if (!Array.isArray(data?.slides) || data.slides.length < 1 || data.slides.length > 40 ||
      data.slides.some((item) => typeof item?.id !== 'string' || !/^[a-zA-Z0-9-]{1,64}$/.test(item.id))) {
    throw new AppError(400, 'Bài giảng cần từ 1 đến 40 slide hợp lệ.');
  }
  const ids = new Set(data.slides.map((item) => item.id));
  if (ids.size !== data.slides.length) throw new AppError(400, 'Mã slide bị trùng.');
  const source = data.pptxSource;
  if (source !== undefined && (!source || typeof source.id !== 'string' || !/^[0-9a-f-]{36}$/.test(source.id) ||
    !Array.isArray(source.slideIds) || source.slideIds.length !== data.slides.length ||
    source.slideIds.some((id, index) => id !== data.slides[index].id))) {
    throw new AppError(400, 'Danh sách slide phải giữ thứ tự của tệp PowerPoint gốc.');
  }
  return {
    ...(source && { pptxSource: { id: source.id, slideIds: [...source.slideIds] } }),
    title: fields(data.title, 160, 'tên bài giảng'),
    slides: data.slides.map((item) => {
      if (!['title', 'content', 'quiz'].includes(item.layout)) throw new AppError(400, 'Mẫu slide không hợp lệ.');
      let quiz = null;
      if (item.quiz) {
        const sourceIds = Array.isArray(item.quiz.sourceIds) ? [...new Set(item.quiz.sourceIds)] : [];
        if (sourceIds.some((id) => !ids.has(id))) throw new AppError(400, 'Slide nguồn không còn trong bài giảng.');
        const approved = item.quiz.approved === true;
        quiz = { ...quizDraft(item.quiz, sourceIds, { requireSources: approved }), approved };
      }
      const notes = fields(item.notes, 3000, 'ghi chú', { optional: true });
      if (source && (!notes.isWellFormed() || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/u.test(notes))) {
        throw new AppError(400, 'Ghi chú có ký tự không hợp lệ trong PowerPoint.');
      }
      return {
        id: item.id,
        layout: item.layout,
        title: fields(item.title, 180, 'tiêu đề slide'),
        body: fields(item.body, 3000, 'nội dung slide', { optional: true }),
        notes,
        quiz,
        ...(source && item.pptxEdits !== undefined && { pptxEdits: pptxEdits(item.pptxEdits) }),
        ...slideVisuals(item)
      };
    })
  };
}

export function exampleDeck() {
  const slides = [
    slide({ layout: 'title', title: 'Hai người, một chỗ ngồi', body: 'Điều gì xảy ra khi An và Bình cùng chọn ghế A5?', notes: 'Mời lớp quét QR. Hỏi ai từng thấy một ghế biến mất lúc thanh toán.' }),
    slide({ title: 'Một ghế, hai yêu cầu', body: 'An nhìn thấy A5 còn trống.\nBình cũng nhìn thấy A5 còn trống.\nCả hai gửi yêu cầu giữ ghế gần như cùng lúc.', notes: 'Cho lớp dự đoán trước khi nói về trạng thái giữ ghế.' }),
    slide({ title: 'Nhìn thấy trống chưa phải đã giữ', body: 'Danh sách ghế phản ánh trạng thái ở thời điểm tải.\nHệ thống phải xác nhận yêu cầu giữ ghế thành công.\nMột ghế chỉ được giữ thành công bởi một người tại một thời điểm.', notes: 'Dừng lại nếu nhiều sinh viên gửi “Em chưa rõ”.' }),
    slide({ layout: 'quiz', title: 'Cùng kiểm tra', body: 'An và Bình cùng nhìn thấy ghế A5 còn trống. Điều đó có nghĩa là cả hai đã giữ được ghế chưa?', notes: 'Mở quiz. Đóng khi lớp nộp xong, rồi chọn thời điểm công bố.' }),
    slide({ title: 'Giữ ghế là một thao tác có điều kiện', body: 'Máy chủ kiểm tra và ghi nhận việc giữ ghế trong cùng một thao tác.\nSau khi một người giữ ghế thành công, yêu cầu còn lại phải chọn ghế khác.' })
  ];
  slides[3].quiz = {
    question: slides[3].body,
    options: ['Có, vì cả hai đều thấy ghế còn trống.', 'Không, máy chủ còn phải xác nhận yêu cầu giữ ghế.'],
    correctIndex: 1,
    explanation: 'Nhìn thấy ghế trống chỉ phản ánh một trạng thái trước đó. Quyền giữ ghế chỉ có sau khi máy chủ xác nhận.',
    sourceIds: [slides[2].id],
    approved: true
  };
  return { title: 'Hai người, một chỗ ngồi', slides };
}
