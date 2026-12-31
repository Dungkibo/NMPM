# Nhật ký sử dụng AI và kiểm chứng đồ án

Nhật ký ghi việc dùng AI để hỗ trợ phát triển, kiểm thử và làm video cho đồ án **Lớp Học Live (NMPM)**. Tiêu chí sử dụng AI trong ứng dụng được đối chiếu với [đề bài](docs/report/Do_an_cuoi_ky_Trinh_chieu_tuong_tac_AI.pdf). Trong sản phẩm, giảng viên chọn slide làm căn cứ, kiểm tra bản nháp và duyệt quiz trước khi dùng. Khi làm đồ án, tác giả đưa yêu cầu, thu âm lời thoại và phản hồi các lỗi cần sửa.

---

## 1. Thông tin chung

| Hạng mục | Chi tiết |
| --- | --- |
| Dự án | **Lớp Học Live (NMPM)** — Ứng dụng trình chiếu giảng dạy tương tác thời gian thực & Trợ lý AI |
| Tác giả / Người duyệt | Thanh Dung |
| AI hỗ trợ thực hiện đồ án | Google Antigravity theo các mốc lịch sử trong nhật ký. Codex hỗ trợ rà module PPTX, kiểm thử hồi quy, dựng và rà video, đối chiếu tài liệu nộp. |
| AI trong sản phẩm và demo | Qwen 2.5 Instruct chạy bằng llama.cpp portable. Trong demo, nguồn này sinh bản nháp slide, quiz từ slide đã chọn và bản tóm tắt phản hồi lớp. |
| Ngôn ngữ & Nền tảng | Node.js `>=24` (ESM, `node:sqlite`, `node:http`, `node:test`), Vanilla HTML/CSS/JS, Docker Compose |
| Lần xác minh hồ sơ | **31/12/2026**, Windows x64, Node.js 26.1.0. `npm test` đạt **44/44** ca. `npm run benchmark` ghi nhận **150** sinh viên giả lập trong một phiên cục bộ, 0 lỗi. |

---

## 2. Nhật ký các mốc phát triển và kiểm chứng

Số liệu ghi trong từng mốc là kết quả tại thời điểm phát triển. Mục 3 ghi kết quả dùng cho hồ sơ nộp.

### Mốc 1 — Kiểm tra kiến trúc ban đầu & Nhập PDF ngoại tuyến không cần PowerPoint / LibreOffice
- **Vấn đề thực tế (tác giả nêu ra):** Trên máy giảng viên không cài PowerPoint hay LibreOffice, gói Windows đóng gói kèm LibreOffice Portable nặng ~348 MB.
- **AI hỗ trợ:**
  - Phân tích luồng dựng slide PPTX hiện hữu (`src/powerpoint-layout.js`, `scripts/package-windows.js`).
  - Thiết kế và tích hợp luồng **Nhập PDF trực tiếp trên trình duyệt** bằng `pdfjs-dist@6.5.438` phục vụ cục bộ ([public/pdf-import.js](public/pdf-import.js), `POST /api/import/pdf` trong [src/server.js](src/server.js)), giữ nguyên bố cục trang slide dưới dạng ảnh và đồng thời trích xuất văn bản để tạo quiz AI.
  - Chuyển bản đóng gói nhẹ sang luồng PDF.js cục bộ ([scripts/package-windows.js](scripts/package-windows.js)). Khi cần ảnh xem trước PPTX, ứng dụng có thể gọi bộ kết xuất LibreOffice tại máy chủ nếu có.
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
- **Giai đoạn 3 — SaaS đa trường, quản lý dữ liệu và kiểm thử tải** ([src/saas-stage3.js](src/saas-stage3.js), [public/manifest.webmanifest](public/manifest.webmanifest), [public/sw.js](public/sw.js), [scripts/load-test.js](scripts/load-test.js), [test/stage3-saas.test.js](test/stage3-saas.test.js)):
  - **Multi-tenant & White-label** (không gian riêng, màu thương hiệu, giới hạn seat theo gói).
  - **Gói cước thương mại & Thanh toán** (`/billing`, Webhook ký HMAC-SHA256, cổng VNPay 2.1.0 ký HMAC-SHA512).
  - **Audit Log** và công cụ **ẩn danh dữ liệu sinh viên phiên cũ**.
  - **PWA** (`manifest.webmanifest`, `sw.js`, `icon.svg`) và **PowerPoint Add-in Manifest** (`/api/addin/manifest.xml`).
  - **Kiểm thử tải đồng thời** (`scripts/load-test.js`): đạt 150 sinh viên đồng thời (Join + SSE + Điểm danh QR + Quiz) với 0 lỗi.

### Mốc 5 — Khắc phục 4 lỗi hồi quy phát hiện sau nghiệm thu Giai đoạn 3
Tác giả kiểm thử hệ thống và báo cáo 4 lỗi. AI hỗ trợ khoanh vùng, sửa mã và bổ sung kiểm thử hồi quy.
1. **Sao lưu JSON bỏ sót dữ liệu SaaS** ([src/backup.js](src/backup.js)): Bổ sung `tenants`, `billing_orders`, `audit_logs`, `lti_platforms`, `lti_links`, `ai_usage` vào quy trình xuất/nhập đúng thứ tự khóa ngoại, đồng thời giữ tương thích ngược với tệp sao lưu cũ.
2. **Không mở được Đám mây từ ngay sau Bình chọn nhanh** ([public/app.js](public/app.js)): Đồng bộ `required` của ô phương án trong `syncPollOptions()` sau `pollSetup.reset()`.
3. **Thêm giảng viên từ `/admin` luôn tính vào trường mặc định** ([src/teacher-accounts.js](src/teacher-accounts.js), [src/school-stage1.js](src/school-stage1.js), [src/server.js](src/server.js), [public/stage1-views.js](public/stage1-views.js)): Bổ sung chọn `tenantId` khi tạo tài khoản, xác thực bằng `getTenantStrict()`, kiểm tra seat đúng trường và hiển thị cột đơn vị.
4. **Đơn VNPay dừng ở trạng thái chờ, thiếu URL thanh toán** ([src/saas-stage3.js](src/saas-stage3.js), [src/server.js](src/server.js), [public/stage1-views.js](public/stage1-views.js)): Trả về `checkoutUrl` (URL cổng VNPay 2.1.0 có chữ ký `HMAC-SHA512` khi có cấu hình khóa, hoặc trang xác nhận thử nghiệm `/billing/pay/:id` khi chạy nội bộ) cùng endpoint `GET /api/billing/vnpay-return`.
- **Kiểm chứng:** Bổ sung 2 ca kiểm thử hồi quy trong [test/stage3-saas.test.js](test/stage3-saas.test.js) (**33/33 đạt**) và xác minh trực tiếp cả 3 luồng giao diện trên trình duyệt (0 lỗi console).

### Mốc 6 - Quay, dựng và kiểm tra video demo

- **Phần tác giả thực hiện.** Biên tập [kịch bản](demo/NMPM-Voice-Script-Nam.txt), tự thu [Voice.m4a](demo/Voice.m4a) và phản hồi về lỗi dải đen ở đầu video cùng các mốc thao tác cần chỉnh.
- **Phần AI hỗ trợ.** Tạo [Voice.srt](demo/Voice.srt) từ bản thu, dùng Playwright ghi cảnh thao tác trên giao diện NMPM và FFmpeg để dựng. Phần phiên học ghép màn hình giảng viên, máy chiếu và hai điện thoại giả lập. Giảng viên trong demo tạo slide nháp bằng AI local, chọn slide nguồn, sửa và duyệt quiz, rồi dùng kết quả của hai sinh viên để giảng lại.
- **Cách xử lý phản hồi.** Quay lại hai cảnh mở đầu có dải đen. Canh lại thêm slide và nhập LaTeX ở **01:02**, tên đã điểm danh ở **02:39**, trạng thái quiz đã đóng ở **03:19** và mục Moodle/Canvas ở **05:05**. Bản MP4 ghép track âm thanh gốc và 61 mục phụ đề từ `Voice.srt`.
- **Kiểm chứng.** Rà toàn bộ 9.446 khung hình của MP4 cuối, kết quả 0 dải đen. So sánh mã băm payload AAC với bản thu gốc và đối chiếu thời gian, nội dung của 61 mục phụ đề. Xem [video bàn giao](demo/NMPM-Full-Feature-Demo.mp4).

### Mốc 7 — Module đọc/tạo/chỉnh sửa `.pptx` cơ bản & Tích hợp vào Studio
- **Yêu cầu tác giả:** Xây dựng module độc lập chỉ đọc, tạo và chỉnh sửa tệp `.pptx` cơ bản rồi tích hợp trực tiếp vào trình soạn bài cạnh **Nhập PDF** và **Tạo với AI**.
- **AI hỗ trợ:**
  - Viết [src/pptx-basic.js](src/pptx-basic.js) tự đóng gói ZIP Deflate/CRC-32 + chuẩn OpenXML 16:9 (hỗ trợ bố cục `title`/`content`, gạch đầu dòng và `notesSlides` ghi chú thuyết trình) không cần thêm thư viện ngoài.
  - Tích hợp endpoint `GET /api/decks/:id/pptx` (có kiểm tra quyền sở hữu tài khoản), bảo toàn ghi chú khi `POST /api/import/pptx` và thêm nút **Xuất PowerPoint (.pptx)** trong menu **Công cụ soạn bài** ([public/app.js](public/app.js)).
- **Kiểm chứng:** Bổ sung 4 ca kiểm thử đơn vị & tích hợp HTTP trong [test/pptx-basic.test.js](test/pptx-basic.test.js) (tổng **37/37** đạt).

### Mốc 8 - Đọc, sửa và xuất lại PowerPoint gốc

- **Yêu cầu tác giả.** Giữ đủ 20 slide OOP-10, tỷ lệ 4:3, bố cục, cỡ chữ và hình ảnh khi đọc, sửa chữ hoặc ghi chú và xuất lại.
- **Phần AI hỗ trợ.** Rà [module PPTX gốc](src/pptx-original.js), [API lưu/xuất](src/server.js), [trình soạn bài](public/app.js) và các ràng buộc khi sao lưu/khôi phục. Luồng xuất cập nhật các đoạn chữ, ghi chú được chọn trong gói gốc. Luồng tạo bài mới dùng mẫu 16:9.
- **Kiểm chứng.** [Bộ kiểm thử PPTX](test/pptx-basic.test.js) đọc tệp OOP-10 thật, kiểm tra hình ảnh và phần bố cục gốc, xác minh cỡ chữ 20 pt và 28 pt ở mẫu kiểm thử định dạng, và kiểm tra mẫu 20 slide 4:3 có Section. Bản xuất trong lần quay OOP-10 đủ 20 slide và giữ 12 mục hình ảnh nhúng theo từng byte.
- **Phạm vi.** Ảnh bố cục trong Studio là ảnh lúc nhập, nếu có bộ kết xuất. Thay đổi chữ và ghi chú được ghi vào PPTX xuất ra. Biên tập nội dung bằng AI thực hiện trên slide soạn trong Studio. PPTX đã nhập có thể làm nguồn tạo quiz AI.

---

## 3. Kết quả xác minh dùng cho hồ sơ nộp

| Hạng mục | Kết quả và môi trường kiểm tra |
| --- | --- |
| Hồi quy | `npm test` trên Windows x64, Node.js 26.1.0, **44 đạt / 0 lỗi / 0 bỏ qua**. Bộ test dùng dữ liệu tạm, gồm phân quyền, SSE, chu trình quiz, nhập/xuất PPTX, sao lưu và phục hồi. |
| Tải cục bộ | `npm run benchmark` trên loopback với SQLite trong bộ nhớ. **150** sinh viên giả lập, 150 luồng SSE, 150 lượt điểm danh và 150 lượt nộp quiz được ghi nhận, **0 lỗi**. P95 vào lớp 178,16 ms và P95 lượt nộp quiz 1.756,08 ms ở lần chạy xác minh. |
| Trình duyệt | Video quay thao tác trên NMPM với một giao diện giảng viên, một máy chiếu và hai điện thoại giả lập. AI trong video thực sự sinh bản nháp bằng llama.cpp và giữ bước duyệt của giảng viên. |
| Tích hợp ngoài | Kiểm thử tự động dùng dịch vụ mô phỏng hoặc cấu hình cục bộ cho S3, Redis, OIDC, LTI và VNPay. Việc kết nối Moodle/Canvas, cổng VNPay và IdP trường cần nghiệm thu bằng môi trường thực của đơn vị. |

Hai quyết định về đồng bộ và phân quyền, tiêu chí demo và cách bàn giao được trình bày trong [báo cáo kỹ thuật](docs/TIEN-DO-VA-BAN-GIAO.md).
