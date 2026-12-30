# AI Usage & Verification Audit Log (`AI_LOG.md`)

Tài liệu này ghi nhận minh bạch quá trình sử dụng công cụ AI hỗ trợ phát triển, kiểm thử, sửa lỗi và đóng gói đồ án **Lớp Học Live (NMPM)**, phân tách rõ vai trò hỗ trợ của AI với các bước kiểm chứng, phản biện và quyết định của tác giả (Human-in-the-loop).

---

## 1. Thông tin chung

| Hạng mục | Chi tiết |
| --- | --- |
| Dự án | **Lớp Học Live (NMPM)** — Ứng dụng trình chiếu giảng dạy tương tác thời gian thực & Trợ lý AI |
| Tác giả / Người duyệt | Thanh Dung |
| Công cụ AI sử dụng | Google Antigravity (hỗ trợ phân tích mã nguồn, thiết kế kiến trúc, sinh mã, viết kiểm thử hồi quy và tự động hóa quay demo) |
| Ngôn ngữ & Nền tảng | Node.js `>=24` (ESM, `node:sqlite`, `node:http`, `node:test`), Vanilla HTML/CSS/JS, Docker Compose |
| Trạng thái kiểm thử tự động | **37/37** ca kiểm thử đạt (`npm test`) · Benchmark tải **150** sinh viên đồng thời (`npm run benchmark`, 0 lỗi) |

---

## 2. Nhật ký các mốc phát triển & kiểm chứng

### Mốc 1 — Kiểm tra kiến trúc ban đầu & Nhập PDF ngoại tuyến không cần PowerPoint / LibreOffice
- **Vấn đề thực tế (tác giả nêu ra):** Trên máy giảng viên không cài PowerPoint hay LibreOffice, gói Windows đóng gói kèm LibreOffice Portable nặng ~348 MB.
- **AI hỗ trợ:**
  - Phân tích luồng dựng slide PPTX hiện hữu (`src/powerpoint-layout.js`, `scripts/package-windows.js`).
  - Thiết kế và tích hợp luồng **Nhập PDF trực tiếp trên trình duyệt** bằng `pdfjs-dist@6.5.438` phục vụ cục bộ ([public/pdf-import.js](public/pdf-import.js), `POST /api/import/pdf` trong [src/server.js](src/server.js)), giữ nguyên bố cục trang slide dưới dạng ảnh và đồng thời trích xuất văn bản để tạo quiz AI.
  - Gỡ LibreOffice Portable khỏi bộ đóng gói Windows ([scripts/package-windows.js](scripts/package-windows.js)), giảm dung lượng bản đóng gói thử nghiệm từ ~347,7 MB xuống ~57,6 MB.
- **Lỗi phát hiện & đã sửa trong quá trình kiểm thử trình duyệt:**
  - Breaking change ở `pdfjs-dist` v6 (`doc?.destroy is not a function`) → chuyển sang `loadingTask?.destroy()`.
  - Số trang ở chân trang PDF bị lấy nhầm làm tiêu đề slide → sắp xếp dòng văn bản theo tọa độ `y` giảm dần, `x` tăng dần.
- **Kiểm chứng:** Thử nhập tệp PDF thật trên trình duyệt + bổ sung test tự động trong [test/authoring.test.js](test/authoring.test.js) (`21/21` đạt tại mốc này).

### Mốc 2 — Nâng cấp UX/UI thương mại giáo dục & Bản vá từ phản hồi kiểm thử thực tế
- **Yêu cầu tác giả:** Nâng cấp giao diện theo chuẩn sản phẩm giáo dục thương mại, sau đó tác giả trực tiếp kiểm thử bản Windows đóng gói và báo cáo **3 lỗi tái hiện được**.
- **AI hỗ trợ sửa 3 lỗi thực tế:**
  1. **Nút "Mở quiz" bị bỏ qua lần bấm đầu sau khi chuyển slide** ([public/app.js](public/app.js)): Thay cờ boolean `hostPending` bằng chuỗi hàng đợi `hostTask` kết hợp đồng bộ trạng thái SSE `hostSynced`.
  2. **Menu "Công cụ soạn bài" bị cắt ~16 px bên trái ở chiều rộng 320 / 360 / 390 px** ([public/styles.css](public/styles.css)): Căn lại neo `.studio .workspace-top .command-menu-items { left: 0; right: auto; }`.
  3. **Một số nút chính cao 42 px và mục menu cao 40 px** ([public/styles.css](public/styles.css)): Nâng chuẩn vùng chạm tối thiểu lên `44px`.
- **Kiểm chứng:** Kiểm tra lại trên trình duyệt ở các viewport `320px`, `360px`, `390px`, `1280px` và chạy lại bộ test tự động.

### Mốc 3 — Nâng cấp 1 máy chủ dùng chung cho nhiều giảng viên trong trường
- **Yêu cầu tác giả:** Đánh giá khả năng dùng chung 1 máy chủ cho nhiều giảng viên và nhiều lớp cùng thời điểm.
- **AI hỗ trợ:**
  - Tách lưu ảnh slide từ BLOB SQLite sang đĩa (`data/media/`) kèm hạn mức `MEDIA_QUOTA_MB` riêng theo từng tài khoản giảng viên và kiểm tra chống path traversal khi khôi phục.
  - Bổ sung mã mời đăng ký giảng viên (`TEACHER_INVITE_CODE`), chế độ chia sẻ AI máy chủ (`SHARE_SERVER_AI`), cấu hình AI từ xa an toàn (khóa AI local chỉ dùng trên máy chủ), giới hạn `MAX_ROOM_STREAMS`, `JOIN_RATE_LIMIT` và hỗ trợ reverse proxy HTTPS (`TRUST_PROXY`).
- **Kiểm chứng:** Bổ sung bộ kiểm thử chuyên biệt [test/school-server.test.js](test/school-server.test.js).

### Mốc 4 — Lộ trình thương mại hóa (Giai đoạn 1, 2 và 3)
- **Giai đoạn 1 — Chuẩn hóa giảng dạy đại học** ([src/school-stage1.js](src/school-stage1.js), [public/math-render.js](public/math-render.js), [public/stage1-views.js](public/stage1-views.js), [test/stage1-features.test.js](test/stage1-features.test.js)):
  - Công thức toán học **LaTeX ngoại tuyến** (`katex@0.19.5` phục vụ cục bộ, tuân thủ CSP chặt).
  - Quản lý **Lớp học phần** (`/courses`, `/course/:id`) và xuất **CSV chuyên cần theo MSSV**.
  - **Điểm danh QR xoay vòng mỗi 20 giây** + nhập MSSV chống điểm danh hộ.
  - **Bình chọn nhanh (Poll)**, **Đám mây từ (Word Cloud)** và **Quiz nhiều đáp án đúng (Multi-select)**.
  - **Trang Quản trị trường** (`/admin`) tạo/khóa tài khoản giảng viên, đặt lại mật khẩu và đổi mã mời động.
- **Giai đoạn 2 — Hạ tầng doanh nghiệp & Tích hợp LMS/SSO** ([src/media-store.js](src/media-store.js), [src/event-bus.js](src/event-bus.js), [src/sso-oidc.js](src/sso-oidc.js), [src/lti-13.js](src/lti-13.js), [src/ai-stage2.js](src/ai-stage2.js), [Dockerfile](Dockerfile), [docker-compose.yml](docker-compose.yml), [test/stage2-enterprise.test.js](test/stage2-enterprise.test.js)):
  - Lưu trữ ảnh S3/MinIO/R2 bằng chữ ký **AWS SigV4** không cần thêm SDK nặng.
  - **Redis Pub/Sub Event Bus** (giao thức RESP) đồng bộ sự kiện giữa nhiều tiến trình Node.js.
  - Đăng nhập **SSO OIDC** (PKCE + xác thực JWKS RS256 + giới hạn tên miền trường).
  - Tích hợp **LMS chuẩn LTI 1.3** (JWKS, OIDC Login/Launch, đồng bộ điểm chuyên cần AGS).
  - **AI tóm tắt phản hồi lớp học** sau buổi dạy + hạn mức lượt AI hàng tháng theo giảng viên.
  - Đóng gói **Docker & Docker Compose** (Node.js + Redis + MinIO).
- **Giai đoạn 3 — SaaS Đa trường, Tuân thủ dữ liệu & Kiểm thử tải** ([src/saas-stage3.js](src/saas-stage3.js), [public/manifest.webmanifest](public/manifest.webmanifest), [public/sw.js](public/sw.js), [scripts/load-test.js](scripts/load-test.js), [test/stage3-saas.test.js](test/stage3-saas.test.js)):
  - **Multi-tenant & White-label** (không gian riêng, màu thương hiệu, giới hạn seat theo gói).
  - **Gói cước thương mại & Thanh toán** (`/billing`, Webhook ký HMAC-SHA256, cổng VNPay 2.1.0 ký HMAC-SHA512).
  - **Audit Log** và công cụ **ẩn danh dữ liệu sinh viên phiên cũ** (tham chiếu NĐ 13/2023/NĐ-CP).
  - **PWA** (`manifest.webmanifest`, `sw.js`, `icon.svg`) và **PowerPoint Add-in Manifest** (`/api/addin/manifest.xml`).
  - **Kiểm thử tải đồng thời** (`scripts/load-test.js`): đạt 150 sinh viên đồng thời (Join + SSE + Điểm danh QR + Quiz) với 0 lỗi.

### Mốc 5 — Khắc phục 4 lỗi hồi quy phát hiện sau nghiệm thu Giai đoạn 3
Tác giả kiểm thử toàn diện hệ thống và báo cáo 4 lỗi thực tế; AI hỗ trợ khoanh vùng, sửa mã và bổ sung kiểm thử hồi quy:
1. **Sao lưu JSON bỏ sót dữ liệu SaaS** ([src/backup.js](src/backup.js)): Bổ sung `tenants`, `billing_orders`, `audit_logs`, `lti_platforms`, `lti_links`, `ai_usage` vào quy trình xuất/nhập đúng thứ tự khóa ngoại, đồng thời giữ tương thích ngược với tệp sao lưu cũ.
2. **Không mở được Đám mây từ ngay sau Bình chọn nhanh** ([public/app.js](public/app.js)): Đồng bộ `required` của ô phương án trong `syncPollOptions()` sau `pollSetup.reset()`.
3. **Thêm giảng viên từ `/admin` luôn tính vào trường mặc định** ([src/teacher-accounts.js](src/teacher-accounts.js), [src/school-stage1.js](src/school-stage1.js), [src/server.js](src/server.js), [public/stage1-views.js](public/stage1-views.js)): Bổ sung chọn `tenantId` khi tạo tài khoản, xác thực bằng `getTenantStrict()`, kiểm tra seat đúng trường và hiển thị cột đơn vị.
4. **Đơn VNPay dừng ở trạng thái chờ, thiếu URL thanh toán** ([src/saas-stage3.js](src/saas-stage3.js), [src/server.js](src/server.js), [public/stage1-views.js](public/stage1-views.js)): Trả về `checkoutUrl` (URL cổng VNPay 2.1.0 có chữ ký `HMAC-SHA512` khi có cấu hình khóa, hoặc trang xác nhận thử nghiệm `/billing/pay/:id` khi chạy nội bộ) cùng endpoint `GET /api/billing/vnpay-return`.
- **Kiểm chứng:** Bổ sung 2 ca kiểm thử hồi quy trong [test/stage3-saas.test.js](test/stage3-saas.test.js) (**33/33 đạt**) và xác minh trực tiếp cả 3 luồng giao diện trên trình duyệt (0 lỗi console).

### Mốc 6 — Sản xuất video demo toàn bộ tính năng
- **Quy trình phối hợp Human-in-the-loop:**
  - Tác giả tự biên tập rút gọn kịch bản ([demo/NMPM-Voice-Script-Nam.txt](demo/NMPM-Voice-Script-Nam.txt)) và trực tiếp thu âm giọng thật.
  - AI hỗ trợ lọc nhiễu/cân âm lượng (`-16 LUFS`), tự động quay đồng bộ song song 2 màn hình (**Giảng viên/Máy chiếu** + **Điện thoại Android Sinh viên**) bằng Playwright + FFmpeg, căn chỉnh khớp nhịp thao tác theo phản hồi thực tế của tác giả (như điều chỉnh mốc `01:40` và lùi thao tác *Bắt đầu phiên* `+2 giây`), xuất bản chính thức tại [demo/NMPM-Full-Feature-Demo.mp4](demo/NMPM-Full-Feature-Demo.mp4).

### Mốc 7 — Module đọc/tạo/chỉnh sửa `.pptx` cơ bản & Tích hợp vào Studio
- **Yêu cầu tác giả:** Xây dựng module độc lập chỉ đọc, tạo và chỉnh sửa tệp `.pptx` cơ bản rồi tích hợp trực tiếp vào trình soạn bài cạnh **Nhập PDF** và **Tạo với AI**.
- **AI hỗ trợ:**
  - Viết [src/pptx-basic.js](src/pptx-basic.js) tự đóng gói ZIP Deflate/CRC-32 + chuẩn OpenXML 16:9 (hỗ trợ bố cục `title`/`content`, gạch đầu dòng và `notesSlides` ghi chú thuyết trình) không cần thêm thư viện ngoài.
  - Tích hợp endpoint `GET /api/decks/:id/pptx` (có kiểm tra quyền sở hữu tài khoản), bảo toàn ghi chú khi `POST /api/import/pptx` và thêm nút **Xuất PowerPoint (.pptx)** trong menu **Công cụ soạn bài** ([public/app.js](public/app.js)).
- **Kiểm chứng:** Bổ sung 4 ca kiểm thử đơn vị & tích hợp HTTP trong [test/pptx-basic.test.js](test/pptx-basic.test.js) (tổng **37/37** đạt).

---

## 3. Phân định phạm vi kiểm chứng & Hạn chế hiện tại

- **Đã kiểm chứng tự động (`33/33` test đạt, 0 lỗi):** HTTP/SSE đồng bộ 3 vai trò, phân quyền & cookie ký HMAC, tài khoản nhiều giảng viên, nhập PDF & PPTX, sao lưu/khôi phục JSON (kể cả SaaS & bản cũ), S3 SigV4 (máy chủ giả lập cục bộ), Redis Pub/Sub (TCP mock cục bộ), OIDC SSO (IdP RS256 cục bộ), LTI 1.3 (Platform mock cục bộ), Multi-tenant, Webhook HMAC-SHA256, VNPay 2.1.0 HMAC-SHA512, Audit Log & ẩn danh dữ liệu.
- **Đã kiểm chứng trực tiếp trên trình duyệt:** Đăng ký/đăng nhập, nhập PDF thật, LaTeX KaTeX, trình chiếu đồng bộ + vẽ bút, điểm danh QR 20s, Quiz nhiều đáp án, Poll → Đám mây từ không tải lại trang, AI tạo quiz nháp & tóm tắt lớp (qua endpoint Ollama mô phỏng cục bộ), `/admin` đa trường và `/billing/pay`.
- **Chưa kiểm thử trên hạ tầng sản xuất bên ngoài:** Kết nối cổng VNPay Sandbox/Production thật bằng tài khoản doanh nghiệp, Moodle/Canvas thật, IdP trường học thật (Microsoft Entra ID / Google Workspace), và quét QR trên nhiều dòng điện thoại thật qua Wi-Fi giảng đường có cách ly AP (AP Isolation).
