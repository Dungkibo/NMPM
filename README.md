# Lớp Học Live (NMPM)

Ứng dụng web trình chiếu giảng dạy tương tác thời gian thực tích hợp Trợ lý AI — chạy gọn từ laptop cá nhân của giảng viên cho đến máy chủ trường học và mô hình SaaS đa trường.

> **Video demo toàn bộ tính năng (2 màn hình Giảng viên & Điện thoại Sinh viên, có thuyết minh):**
> [demo/NMPM-Full-Feature-Demo.mp4](demo/NMPM-Full-Feature-Demo.mp4) (`1600×900 HD`, `3 phút 57 giây`)

---

## Tính năng nổi bật

### 1. Soạn bài giảng & Trợ lý AI
- **Nhập PDF giữ nguyên 100% bố cục gốc ngoại tuyến:** Xử lý trực tiếp trên trình duyệt bằng `pdfjs-dist` cục bộ, không cần cài PowerPoint hay LibreOffice.
- **Nhập & Xuất PowerPoint (`.pptx`) cơ bản:** Đọc văn bản, ghi chú thuyết trình, ảnh, biểu đồ để chỉnh sửa trực tiếp trong Studio và xuất lại thành tệp `.pptx` chuẩn OpenXML 16:9 bằng module `src/pptx-basic.js` ngay trong menu **Công cụ soạn bài** (bên cạnh **Nhập PDF** và **Tạo với AI**).
- **Công thức toán học LaTeX ngoại tuyến:** Hiển thị sắc nét bằng `KaTeX` phục vụ cục bộ, tuân thủ CSP chặt.
- **Trợ lý AI linh hoạt (Local & Cloud):** Tạo bài giảng nháp, biên tập nội dung slide, tự sinh câu hỏi trắc nghiệm bám sát slide nguồn và **AI tóm tắt phản hồi lớp** sau buổi học. Hỗ trợ chạy cục bộ (`llama.cpp portable`, `Ollama`) lẫn API đám mây (`OpenAI`, `OpenRouter`, `Ollama Cloud`). Mọi câu hỏi AI sinh ra luôn ở trạng thái **Bản nháp · Chờ giảng viên duyệt**.

### 2. Trình chiếu đồng bộ 3 màn hình theo thời gian thực (SSE)
- **Giảng viên (`/host/:code`):** Chuyển slide, ghi chú riêng, **vẽ bút / tô sáng trực tiếp lên slide**, quản lý phòng chờ, chiếu câu hỏi sinh viên lên bảng.
- **Máy chiếu (`/project/:code`):** Giao diện sạch riêng cho giảng đường (chỉ hiện nội dung công khai, QR và kết quả đã công bố).
- **Sinh viên di động (`/join`):** Vào lớp bằng mã 6 ký tự hoặc quét QR, tự đồng bộ slide & nét vẽ, bấm **Em hiểu / Em chưa rõ**, **Giơ tay**, gửi câu hỏi Q&A, làm **Hoạt động nhóm** và gửi **Phiếu cuối buổi**.

### 3. Tương tác lớp học & Điểm danh chống gian lận
- **Điểm danh QR xoay vòng mỗi 20 giây + MSSV:** Mã QR và chuỗi 6 ký tự liên tục tự đổi để hạn chế điểm danh hộ.
- **Quiz 1 đáp án & Nhiều đáp án đúng (Multi-select):** Chống nộp trùng, giữ biên nhận khi rớt mạng, quản lý **Ngân hàng câu hỏi** và nhiều lượt trên cùng slide.
- **Bình chọn nhanh (Quick Poll) & Đám mây từ (Word Cloud):** Cập nhật biểu đồ phần trăm và trọng số từ khóa tức thì.
- **Lớp học phần & Báo cáo CSV (`/courses`, `/report/:code`):** Tự tổng hợp buổi học, tỷ lệ làm đúng, câu sai nhiều, bảng tỷ lệ chuyên cần theo MSSV và xuất file CSV.

### 4. Quản trị trường học, Tích hợp LMS/SSO & SaaS Đa trường
- **Quản trị trường (`/admin`):** Quản lý giảng viên (tạo/khóa/đặt lại mật khẩu/hạn mức AI tháng), đổi mã mời động.
- **Đa trường (Multi-tenant) & White-label:** Tách không gian trường, màu thương hiệu, hạn mức giảng viên theo từng đơn vị.
- **Gói cước & Thanh toán (`/billing`):** Tích hợp Webhook ký `HMAC-SHA256` và cổng **VNPay 2.1.0** ký `HMAC-SHA512` (kèm trang xác nhận thử nghiệm `/billing/pay/:id` khi chưa cấu hình khóa VNPay thật).
- **Tích hợp doanh nghiệp:** Object Storage S3/MinIO (AWS SigV4), Redis Pub/Sub Event Bus, SSO OIDC (PKCE + JWKS RS256), LMS chuẩn **LTI 1.3** (Moodle / Canvas + AGS Grade Sync), **Audit Log**, ẩn danh dữ liệu sinh viên cuối kỳ (NĐ 13/2023/NĐ-CP), **PWA** và **PowerPoint Add-in Manifest** (`/api/addin/manifest.xml`).
- **Sao lưu & Khôi phục JSON:** Lưu trữ toàn bộ dữ liệu lớp học, hình ảnh và bảng SaaS, tương thích ngược với bản sao lưu cũ.

---

## Khởi chạy nhanh

### Cách 1 — Chạy từ mã nguồn (Node.js `>= 24`)

```powershell
npm ci
npm start
```

Mở [http://127.0.0.1:3000](http://127.0.0.1:3000), đăng ký tài khoản quản trị đầu tiên rồi đăng nhập vào `/studio`.

Các lệnh hữu ích:
- `npm run dev` — Chạy chế độ tự tải lại khi sửa mã.
- `npm run lan` (hoặc bấm đúp `Mo-NMPM.cmd` trên Windows) — Tự chọn IP LAN để sinh viên dùng điện thoại cùng Wi-Fi quét QR.
- `npm test` — Chạy toàn bộ bộ kiểm thử tự động (**37/37** ca kiểm thử).
- `npm run benchmark` — Chạy kiểm thử tải đồng thời (mặc định 150 sinh viên/phòng).

### Cách 2 — Chạy bằng Docker Compose (Node.js + Redis + MinIO)

```powershell
copy .env.example .env
docker compose up -d --build
```

Ứng dụng chạy tại `http://localhost:3000` (MinIO Console tại `http://localhost:9001`). Xem cấu hình đầy đủ trong [.env.example](.env.example).

### Cách 3 — Đóng gói bản Windows Portable

Xem hướng dẫn chi tiết trong [HUONG-DAN-CHAY.md](HUONG-DAN-CHAY.md) và [docs/TIEN-DO-VA-BAN-GIAO.md](docs/TIEN-DO-VA-BAN-GIAO.md):

```powershell
npm run package:windows -- "<đường dẫn LICENSE của Node.js>"
```

---

## Kiến trúc hệ thống

```mermaid
flowchart LR
    GV[Giảng viên /host] -->|HTTP JSON| APP[Node.js HTTP + SSE]
    SV[Sinh viên /join] -->|HTTP JSON| APP
    APP -->|SSE theo quyền| GV
    APP -->|SSE theo quyền| SV
    APP -->|SSE chỉ đọc| MC[Máy chiếu /project]
    APP --> DB[(SQLite WAL)]
    APP --> MEDIA[(Disk / S3 MinIO)]
    APP --> BUS[(Local / Redis PubSub)]
    APP --> AI[AI Local / Cloud API]
    APP --> EXT[OIDC SSO · LMS LTI 1.3 · VNPay]
```

---

## Cấu trúc thư mục

```text
NMPM/
├── src/                        # Mã nguồn backend (Node.js ESM)
│   ├── server.js               # HTTP router, cookie HMAC, SSE, CSP, QR, media & webhook
│   ├── classroom.js            # SQLite WAL, bài giảng, phiên học, phân quyền vai trò
│   ├── teacher-accounts.js     # Đăng ký/đăng nhập (scrypt), phân quyền & multi-tenant
│   ├── decks.js                # Cấu trúc slide, kiểm tra giới hạn & bài mẫu
│   ├── quiz-rounds.js          # Vòng đời quiz (đơn & nhiều đáp án), ngân hàng câu hỏi
│   ├── activities.js           # Q&A, giơ tay, phòng chờ, hoạt động nhóm, nét vẽ, phiếu cuối buổi
│   ├── authoring.js            # Nhập PPTX & chuẩn hóa bản nháp AI
│   ├── pptx-basic.js           # Đọc, tạo mới, chỉnh sửa và xuất tệp .pptx cơ bản (OpenXML 16:9)
│   ├── ai-client.js            # Client JSON AI (llama.cpp, Ollama, OpenAI, OpenRouter)
│   ├── ai-settings.js          # Hồ sơ cấu hình AI theo từng giảng viên
│   ├── llama-portable.js       # Quản lý vòng đời llama.cpp portable & tải model GGUF
│   ├── powerpoint-layout.js    # Kết xuất bố cục PPTX tùy chọn qua LibreOffice/UNO
│   ├── backup.js               # Sao lưu & khôi phục JSON nguyên tử (bao gồm dữ liệu SaaS)
│   ├── school-stage1.js        # Lớp học phần, điểm danh QR 20s, Poll/Word Cloud, quản trị
│   ├── media-store.js          # Lưu trữ ảnh S3 / MinIO / R2 bằng AWS SigV4
│   ├── event-bus.js            # Event Bus cục bộ & Redis Pub/Sub (RESP)
│   ├── sso-oidc.js             # Đăng nhập SSO OIDC (PKCE + JWKS RS256)
│   ├── lti-13.js               # Tích hợp LMS LTI 1.3 & đồng bộ điểm AGS
│   ├── ai-stage2.js            # AI tóm tắt phản hồi lớp & hạn mức lượt AI hàng tháng
│   └── saas-stage3.js          # Multi-tenant, gói cước, VNPay 2.1.0, Audit Log & ẩn danh NĐ 13
├── public/                     # Giao diện frontend (HTML/CSS/ES Modules, không cần build)
│   ├── app.js                  # Studio, Host, Projector, Student, Report
│   ├── stage1-views.js         # Giao diện Lớp học phần, Quản trị trường & Thanh toán VNPay
│   ├── activities.js           # Thành phần tương tác, báo cáo & bộ icon SVG
│   ├── pdf-import.js           # Dựng slide PDF ngoại tuyến bằng pdfjs-dist
│   ├── math-render.js          # Kết xuất công thức LaTeX bằng KaTeX cục bộ
│   ├── ai-panel.js             # Hộp thoại cài đặt nguồn AI
│   ├── styles.css              # Hệ thống thiết kế thương mại giáo dục responsive
│   └── manifest.webmanifest, sw.js, icon.svg  # Tài nguyên PWA
├── test/                       # 12 bộ kiểm thử tự động (37/37 ca đạt)
├── scripts/                    # Launcher LAN/Windows, đóng gói ZIP & load-test 150 SV
├── demo/                       # Video demo chính thức & kịch bản thuyết minh
├── docs/                       # Báo cáo đồ án, nhật ký tiến độ & lịch sử bản vá
├── AI_LOG.md                   # Nhật ký minh bạch việc sử dụng AI & kiểm chứng
├── HUONG-DAN-CHAY.md           # Hướng dẫn vận hành gói Windows
├── Dockerfile & docker-compose.yml
└── .env.example                # Mẫu biến môi trường triển khai
```

---

## Tài liệu liên quan

- **Nhật ký sử dụng AI & kiểm chứng:** [AI_LOG.md](AI_LOG.md)
- **Tiến độ & tài liệu bàn giao:** [docs/TIEN-DO-VA-BAN-GIAO.md](docs/TIEN-DO-VA-BAN-GIAO.md)
- **Hướng dẫn chạy gói Windows:** [HUONG-DAN-CHAY.md](HUONG-DAN-CHAY.md)
- **Báo cáo đồ án cuối kỳ:** [docs/report/Do_an_cuoi_ky_Trinh_chieu_tuong_tac_AI.pdf](docs/report/Do_an_cuoi_ky_Trinh_chieu_tuong_tac_AI.pdf)
- **Video demo sản phẩm:** [demo/NMPM-Full-Feature-Demo.mp4](demo/NMPM-Full-Feature-Demo.mp4)
