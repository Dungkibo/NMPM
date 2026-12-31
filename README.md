# Lớp Học Live (NMPM)

## Tải và chạy trên Windows x64

[**Tải NMPM-Chay-Thu-Gon.zip**](https://github.com/Dungkibo/NMPM/releases/download/v1.0.0/NMPM-Chay-Thu-Gon.zip)

1. Giải nén toàn bộ tệp ZIP vào một thư mục có quyền ghi.
2. Mở thư mục `NMPM-Chay-Thu` vừa giải nén rồi nhấp đúp `Mo-NMPM.cmd`. NMPM sẽ mở trong trình duyệt mặc định.
3. Lần đầu mở app, đăng ký tài khoản giảng viên rồi đăng nhập để thử bài mẫu.

## Giới thiệu

> Ứng dụng trình chiếu giảng dạy tương tác thời gian thực tích hợp Trợ lý AI — Node.js `>= 24` (ESM, `node:sqlite`, `node:http`, `node:test`) · **44/44** kiểm thử tự động · [Giấy phép MIT](LICENSE)

Lớp Học Live là đồ án về trình chiếu giảng dạy tương tác có AI hỗ trợ. Giảng viên soạn và điều khiển bài giảng, máy chiếu hiển thị nội dung chung, sinh viên theo dõi và tương tác trên điện thoại. Giảng viên dùng kết quả quiz và phản hồi của lớp để quyết định nội dung cần giảng lại.

[**Video demo**](demo/NMPM-Full-Feature-Demo.mp4) dài **5 phút 15 giây**, độ phân giải **2560 × 1440**, 30 fps. Phần giảng dạy hiển thị đồng thời màn hình giảng viên, máy chiếu và hai điện thoại giả lập. Video dùng bản thu của tác giả và 61 mục phụ đề tiếng Việt.

## Tính năng nổi bật

### 1. Soạn bài giảng & Trợ lý AI
- **Nhập PDF ngoại tuyến.** PDF.js dựng ảnh cho từng trang để giữ bố cục và trích văn bản làm nguồn cho quiz. Tệp PDF tối đa 24 MiB và 40 trang.
- **Chỉnh sửa và xuất PowerPoint (`.pptx`):** Khi nhập một gói PPTX chuẩn, Studio lưu tệp gốc. Sửa từng đoạn chữ hoặc ghi chú rồi chọn **Xuất PowerPoint (.pptx)** để giữ kích thước slide, định dạng chữ, hình và chủ đề của tệp gốc. Xem trước dùng ảnh dựng lúc nhập nếu có bộ kết xuất. Bài tạo mới trong Studio xuất theo mẫu 16:9.
- **Công thức toán học LaTeX ngoại tuyến:** Hiển thị sắc nét bằng `KaTeX` phục vụ cục bộ, tuân thủ CSP chặt.
- **Trợ lý AI cục bộ hoặc qua API.** Tạo bài giảng nháp, biên tập slide soạn trong Studio, tạo quiz từ slide nguồn và tóm tắt phản hồi lớp sau buổi học. Hỗ trợ chạy cục bộ (`llama.cpp portable`, `Ollama`) lẫn API đám mây (`OpenAI`, `OpenRouter`, `Ollama Cloud`). Câu hỏi AI sinh ra ở trạng thái **Bản nháp · Chờ giảng viên duyệt**. Chế độ giữ PPTX gốc hỗ trợ sửa chữ và ghi chú trực tiếp, đồng thời cho phép dùng slide đã nhập làm nguồn tạo quiz AI.

### 2. Trình chiếu đồng bộ ba giao diện theo thời gian thực (SSE)
- **Giảng viên (`/host/:code`):** Chuyển slide, ghi chú riêng, **vẽ bút / tô sáng trực tiếp lên slide**, quản lý phòng chờ, chiếu câu hỏi sinh viên lên bảng.
- **Máy chiếu (`/project/:code`):** Giao diện sạch riêng cho giảng đường (chỉ hiện nội dung công khai, QR và kết quả đã công bố).
- **Sinh viên di động (`/join`):** Vào lớp bằng mã 6 ký tự hoặc quét QR, tự đồng bộ slide và nét vẽ, xem lại slide đã công bố hoặc bấm **Về bài giảng**, bấm **Em hiểu / Em chưa rõ**, **Giơ tay**, gửi câu hỏi Q&A, làm **Hoạt động nhóm** và gửi **Phiếu cuối buổi**.

### 3. Tương tác lớp học & Điểm danh chống gian lận
- **Điểm danh QR xoay vòng mỗi 20 giây + MSSV:** Mã QR và chuỗi 6 ký tự liên tục tự đổi để hạn chế điểm danh hộ.
- **Quiz một hoặc nhiều đáp án đúng.** Giảng viên thực hiện riêng ba thao tác **Mở quiz**, **Đóng quiz** và **Công bố kết quả**. Hệ thống giữ biên nhận khi mất kết nối, chống tính trùng và hỗ trợ nhiều lượt trên cùng slide.
- **Bình chọn nhanh (Quick Poll) & Đám mây từ (Word Cloud):** Cập nhật biểu đồ phần trăm và trọng số từ khóa tức thì.
- **Lớp học phần & Báo cáo CSV (`/courses`, `/report/:code`):** Tự tổng hợp buổi học, tỷ lệ làm đúng, câu sai nhiều, bảng tỷ lệ chuyên cần theo MSSV và xuất file CSV.

### 4. Quản trị trường học, Tích hợp LMS/SSO & SaaS Đa trường
- **Quản trị trường (`/admin`):** Quản lý giảng viên (tạo/khóa/đặt lại mật khẩu/hạn mức AI tháng), đổi mã mời động.
- **Đa trường (Multi-tenant) & White-label:** Tách không gian trường, màu thương hiệu, hạn mức giảng viên theo từng đơn vị.
- **Gói cước & Thanh toán (`/billing`):** Tích hợp Webhook ký `HMAC-SHA256` và cổng **VNPay 2.1.0** ký `HMAC-SHA512` (kèm trang xác nhận thử nghiệm `/billing/pay/:id` khi chưa cấu hình khóa VNPay thật).
- **Tích hợp doanh nghiệp:** Object Storage S3/MinIO (AWS SigV4), Redis Pub/Sub Event Bus, SSO OIDC (PKCE + JWKS RS256), LMS chuẩn **LTI 1.3** (Moodle / Canvas + AGS Grade Sync), **Audit Log**, ẩn danh dữ liệu sinh viên từ các phiên cũ, **PWA** và **PowerPoint Add-in Manifest** (`/api/addin/manifest.xml`).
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
- `npm test` — Chạy bộ kiểm thử tự động. Lần chạy xác minh ngày 31/12/2026 đạt **44/44** ca.
- `npm run benchmark` — Chạy kiểm thử tải đồng thời (mặc định 150 sinh viên/phòng).

### Cách 2 — Chạy bằng Docker Compose (Node.js + Redis + MinIO)

```powershell
copy .env.example .env
docker compose up -d --build
```

Ứng dụng chạy tại `http://localhost:3000` (MinIO Console tại `http://localhost:9001`). Xem cấu hình đầy đủ trong [.env.example](.env.example).

### Cách 3 — Chạy bản Windows Portable hoặc tự đóng gói

Nếu tải gói chạy sẵn **`NMPM-Chay-Thu-Gon.zip`** từ mục **GitHub Releases**, chỉ cần giải nén vào thư mục có quyền ghi và nhấp đúp **`Mo-NMPM.cmd`** (đã kèm sẵn Node.js và thư viện, không cần cài đặt).

Để tự dựng gói đầy đủ từ mã nguồn hiện tại, dùng Windows x64, Node.js 24 trở lên, thư viện theo lockfile và runtime `llama.cpp` trong `runtime/llama/`. Truyền tệp giấy phép của đúng phiên bản Node.js đang dùng.

```powershell
npm run package:windows -- "<đường dẫn LICENSE của Node.js>"
```

Script đóng gói Node.js, llama.cpp, PDF.js và KaTeX. Ảnh xem trước bố cục PowerPoint dùng bộ kết xuất nếu máy chủ có LibreOffice hoặc runtime tương thích. Có thể nhập PDF để chiếu theo bố cục trang trên máy chưa có bộ kết xuất. Gói chạy thử hiện tại được bàn giao riêng dưới tên `NMPM-Chay-Thu-Gon.zip`. Giải nén toàn bộ gói rồi mở `Mo-NMPM.cmd` trên Windows x64. Xem [hướng dẫn chạy Windows](HUONG-DAN-CHAY.md).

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
│   ├── pptx-basic.js            # Đọc/chỉnh PPTX cơ bản và xuất bài mới theo mẫu 16:9
│   ├── pptx-original.js         # Áp dụng chỉnh sửa chữ và ghi chú vào tệp PPTX gốc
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
│   └── saas-stage3.js          # Đa trường, thanh toán, nhật ký và ẩn danh
├── public/                     # Giao diện frontend (HTML/CSS/ES Modules, không cần build)
│   ├── app.js                  # Studio, Host, Projector, Student, Report
│   ├── stage1-views.js         # Giao diện Lớp học phần, Quản trị trường & Thanh toán VNPay
│   ├── activities.js           # Thành phần tương tác, báo cáo & bộ icon SVG
│   ├── pdf-import.js           # Dựng slide PDF ngoại tuyến bằng pdfjs-dist
│   ├── math-render.js          # Kết xuất công thức LaTeX bằng KaTeX cục bộ
│   ├── ai-panel.js             # Hộp thoại cài đặt nguồn AI
│   ├── styles.css              # Hệ thống thiết kế thương mại giáo dục responsive
│   └── manifest.webmanifest, sw.js, icon.svg  # Tài nguyên PWA
├── test/                       # 12 tệp kiểm thử tự động
├── scripts/                    # Launcher LAN/Windows, đóng gói ZIP & load-test 150 SV
├── demo/                       # Video demo, phụ đề và kịch bản
├── TIEN-DO-VA-BAN-GIAO.md       # Báo cáo kỹ thuật và hồ sơ bàn giao
├── Do_an_cuoi_ky_Trinh_chieu_tuong_tac_AI.pdf # Đề bài cuối kỳ
├── AI_LOG.md                   # Nhật ký minh bạch việc sử dụng AI & kiểm chứng
├── HUONG-DAN-CHAY.md           # Hướng dẫn vận hành gói Windows
├── Dockerfile & docker-compose.yml
└── .env.example                # Mẫu biến môi trường triển khai
```

---

## Hồ sơ đồ án

- [Đề bài và tiêu chí demo cuối kỳ](Do_an_cuoi_ky_Trinh_chieu_tuong_tac_AI.pdf)
- [Báo cáo kỹ thuật và bàn giao](TIEN-DO-VA-BAN-GIAO.md) có bảng đối chiếu tiêu chí, mốc demo, quyết định kiến trúc và kết quả kiểm chứng.
- [Nhật ký sử dụng AI và kiểm chứng](AI_LOG.md)
- [Hướng dẫn chạy gói Windows](HUONG-DAN-CHAY.md)
- [Video demo](demo/NMPM-Full-Feature-Demo.mp4) và [phụ đề tiếng Việt](demo/Voice.srt)
- [Giấy phép mã nguồn (MIT)](LICENSE)
