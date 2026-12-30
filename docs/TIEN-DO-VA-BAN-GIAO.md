# Lớp Học Live (NMPM) — Tiến độ và bàn giao

NMPM là ứng dụng dạy học trong mạng nội bộ. Giảng viên soạn bài và điều khiển buổi học trên máy chủ Windows. Máy chiếu có giao diện riêng. Sinh viên mở liên kết hoặc quét QR để xem slide, làm quiz và tương tác từ trình duyệt điện thoại.

## 1. Trạng thái dự án

| Nội dung | Trạng thái |
| --- | --- |
| Mã nguồn | Đã hoàn thiện đầy đủ tính năng lõi + Giai đoạn 1, 2, 3 và bản vá hồi quy SaaS/VNPay/UI. |
| Môi trường xác minh | Windows x64, Node.js `26.1.0`. Chạy `npm test` đạt **33/33** (0 lỗi). |
| Kiểm thử tải | `npm run benchmark` đạt **150 sinh viên đồng thời** (Join + SSE + Điểm danh QR + Quiz), 0 lỗi. |
| Nhập PDF & LaTeX | Đã triển khai nhập PDF ngoại tuyến bằng `pdfjs-dist@6.5.438` (không cần LibreOffice/PowerPoint) và công thức toán `katex@0.19.5` cục bộ. |
| Demo & Tài liệu | Video demo song song 2 màn hình kèm thuyết minh tại [demo/NMPM-Full-Feature-Demo.mp4](../demo/NMPM-Full-Feature-Demo.mp4); nhật ký AI tại [AI_LOG.md](../AI_LOG.md). |
| Kiểm tra thực địa còn mở | Thử cổng VNPay Sandbox/Production thật, Moodle/Canvas thật, IdP OIDC thật và quét QR trên nhiều điện thoại qua Wi-Fi giảng đường thực tế. |

Các mốc đã hoàn thành

1. Tách tài khoản giảng viên, tài liệu và quyền sở hữu phiên; hoàn thiện vào lớp qua LAN và QR, tự đóng CMD theo vòng đời buổi học.
2. Tích hợp soạn bài bằng AI, cấu hình nguồn theo giảng viên và `llama.cpp` chạy cục bộ.
3. Thêm khôi phục kết nối, biên nhận quiz, phiếu cuối buổi, báo cáo cần ôn, sao lưu/khôi phục JSON và nhập ảnh/biểu đồ PowerPoint.
4. Áp dụng [bản vá đợt 3](ban-va-dot-3.md) và thay thế phụ thuộc LibreOffice nặng bằng **Nhập PDF ngoại tuyến (`pdfjs-dist`)**, cải thiện giao diện thương mại giáo dục và sửa 3 lỗi UX/mobile.
5. Hoàn thiện kiến trúc 1 máy chủ cho nhiều giáo viên (`data/media/`, quota riêng, mã mời, reverse proxy HTTPS) cùng **Giai đoạn 1** (KaTeX, Lớp học phần + CSV, QR xoay vòng 20s, Poll/Word Cloud/Multi-select Quiz, `/admin`), **Giai đoạn 2** (S3/MinIO SigV4, Redis Pub/Sub, SSO OIDC, LTI 1.3, AI tóm tắt lớp, Docker Compose) và **Giai đoạn 3** (Multi-tenant, VNPay 2.1.0, Audit Log & ẩn danh dữ liệu NĐ 13, PWA, PowerPoint Add-in, Load Test).
6. Sửa triệt để 4 lỗi hồi quy (Sao lưu JSON SaaS, Đám mây từ sau Bình chọn nhanh, gán giảng viên vào đúng trường trong `/admin`, và luồng `checkoutUrl` / `/billing/pay` VNPay).

## 2. Chạy và chuyển dự án sang máy khác

### Dùng bản phát hành

1. Chép toàn bộ ZIP sang máy chủ Windows x64 và giải nén vào một thư mục có quyền ghi.
2. Chạy `Mo-NMPM.cmd`. Gói mang sẵn Node.js, thư viện JavaScript, bộ kết xuất PowerPoint và llama.cpp. Khi đã có tệp model, AI cục bộ có thể chạy ngoại tuyến.
3. Đăng ký tài khoản giảng viên đầu tiên trên máy chủ hoặc khôi phục dữ liệu trước khi đăng ký. Sau khi đăng nhập, dùng bài mẫu **Hai người, một chỗ ngồi** để kiểm tra.
4. Cho điện thoại và máy chủ vào cùng mạng nội bộ. Mở một phiên, lấy QR mới và xác nhận URL chứa IP của máy chủ. Nếu có nhiều card mạng, đặt `LAN_IP` trong `.env`. Xem [hướng dẫn vận hành](HUONG-DAN-CHAY.md).

Khi kết thúc phiên, chế độ `--managed` tự đóng CMD nếu tài khoản chính hoặc giảng viên trên máy chủ đã yêu cầu kết thúc một phiên đang được theo dõi và mọi phiên đang dùng đã kết thúc. Có thể mở lại cùng lệnh để xem báo cáo. NMPM mở lại tab của phiên bản managed đang nghe tại địa chỉ và cổng đã chọn nếu nút được bấm thêm lần nữa.

### Tiếp tục phát triển từ mã nguồn

Chép `src/`, `public/`, `scripts/`, `test/`, `package.json`, `package-lock.json`, `.env.example`, các tệp `Mo-*.cmd` và các tài liệu Markdown. Nếu cần thử AI cục bộ hoặc dựng ZIP, chép thêm `runtime/llama/` cùng giấy phép. Có thể tạo lại `node_modules/` bằng lockfile. Thư mục `dist/` dùng để bàn giao bản chạy.

Tại thư mục gốc của dự án, dùng Node.js 24 trở lên.

```powershell
npm ci
npm test
npm start
```

Mở [http://127.0.0.1:3000](http://127.0.0.1:3000). `npm run dev` tự tải lại khi sửa mã. `npm run lan` chạy launcher từ mã nguồn để chọn IPv4 nội mạng. `npm start` phù hợp cho phát triển vì máy chủ tiếp tục chạy khi kết thúc lớp. Máy phát triển có thể dùng bộ kết xuất PowerPoint trong `runtime/powerpoint/program/` của gói ZIP hoặc bản LibreOffice đã cài ở vị trí Windows mà chương trình nhận diện.

| Biến trong `.env` | Công dụng |
| --- | --- |
| `HOST`, `PORT` | Địa chỉ nghe của máy chủ chạy từ mã nguồn, mặc định `127.0.0.1:3000`. Launcher LAN tự chọn địa chỉ nghe và vẫn dùng `PORT`. |
| `PUBLIC_BASE_URL` | Origin cho liên kết tham gia khi chạy `npm start`. Launcher LAN tự đặt origin theo IPv4 đã chọn. |
| `LAN_IP`, `NMPM_NO_BROWSER` | Chỉ định IPv4 cho launcher và bỏ mở trình duyệt tự động với `NMPM_NO_BROWSER=1`. |
| `DATABASE_PATH` | Đường dẫn SQLite. Mặc định `data/classroom.sqlite` bên cạnh mã nguồn hoặc trong thư mục giải nén. Model GGUF nằm dưới thư mục `models` cạnh cơ sở dữ liệu. |
| `ALLOW_LAN_REGISTER` | Mặc định `0`. Đặt `1` để cho phép đăng ký thêm tài khoản qua LAN sau khi đã tạo tài khoản đầu tiên trên máy chủ. |
| `AI_PROVIDER`, `AI_BASE_URL`, `AI_MODEL`, `AI_API_KEY` | Cấu hình AI mặc định của tài khoản chính. API key thật nên cấu hình riêng trên máy tiếp nhận. |
| `OLLAMA_BASE_URL` | Origin localhost của Ollama, mặc định `http://127.0.0.1:11434`. |

### Chuyển cơ sở dữ liệu và model

- **Qua giao diện.** Trên máy chủ cũ, đăng nhập tài khoản chính và chọn **Sao lưu dữ liệu**. Mở bản NMPM mới với cơ sở dữ liệu còn trống và chọn **Khôi phục bản sao lưu** ở màn hình đăng ký. Tệp JSON phiên bản `1` chứa tài khoản với mật khẩu đã băm, bài giảng, ảnh, phiên học, ngân hàng quiz và báo cáo. Tệp cần được lưu ở nơi chỉ người quản trị truy cập. Sau khi khôi phục, đăng nhập lại và nhập lại API key đã dùng trong giao diện.
- **Qua tệp SQLite.** Tắt NMPM ở cả hai đầu trước khi chép. Giữ `classroom.sqlite`, `classroom.sqlite-wal` và `classroom.sqlite-shm` cùng thư mục nếu các tệp phụ còn tồn tại. Chép vào một thư mục dữ liệu đích riêng hoặc chỉ định `DATABASE_PATH`. Giữ một bản sao trước khi nâng cấp để có thể quay lại.
- **Phân biệt hai bộ dữ liệu hiện có.** `data/classroom.sqlite` là cơ sở dữ liệu chính. `data/backups/tu-ban-windows-cu/` giữ bộ SQLite của bản Windows giải nén cũ, được di chuyển khi dọn dự án. Muốn đọc dữ liệu cũ, sao chép riêng bộ tệp đó vào thư mục thử nghiệm và trỏ `DATABASE_PATH` vào bản sao.
- **AI cục bộ.** Model không nằm trong ZIP hay gói sao lưu JSON. Chép riêng `data/models/` nếu máy tiếp nhận cần dùng lại các model hiện có. Giao diện cũng tải được model được hỗ trợ khi có Internet.

## 3. Đặc tả chức năng đã triển khai

| Phân hệ | Quy tắc và hành vi cần giữ |
| --- | --- |
| Tài khoản giảng viên | Đăng ký, đăng nhập và đăng xuất. Tài khoản đầu tiên trên máy chủ tiếp nhận dữ liệu từ cấu trúc cũ. Mỗi giảng viên quản lý bài giảng, phiên, ngân hàng quiz và thiết lập AI của mình. |
| Thư viện và soạn bài | Tạo bài, sửa văn bản và ghi chú, lưu bài, xem trước, thêm hoặc xóa slide. `revision` phát hiện ghi đè từ tab cũ. Nếu xóa slide nguồn, quiz liên quan trở lại nháp để chọn lại căn cứ. |
| Nhập PowerPoint | Nhập `.pptx`, giữ thứ tự và lấy văn bản, ảnh raster hỗ trợ, dữ liệu biểu đồ. Nếu kết xuất thành công, dùng một ảnh JPEG cho bố cục tĩnh của mỗi slide. Giảng viên có thể đổi **Cách trình chiếu** giữa bố cục và nội dung chỉnh sửa. AI sửa tiêu đề hoặc nội dung sẽ chuyển sang chế độ chỉnh sửa. Khi kết xuất lỗi hoặc gần đầy kho ảnh, giao diện thông báo lý do nếu có thể nhập dạng chỉnh sửa. |
| Phiên giảng dạy | Khi mở phiên, máy chủ lưu bản chụp của bài giảng. Giảng viên chuyển slide, bật hoặc ẩn QR, dùng phím mũi tên và mở máy chiếu toàn màn hình. Khi lần đầu công bố các slide, hệ thống đi theo thứ tự. Hết phiên, lưu báo cáo và đóng tương tác. |
| Tham gia và theo dõi | Sinh viên nhận diện theo cookie trình duyệt cho từng phiên. Có thể duyệt lại slide đã công bố, quay lại trực tiếp và tự tải trạng thái hiện tại khi kết nối lại. Phòng chờ hỗ trợ cho vào, từ chối hoặc duyệt tất cả. Khi bật phòng chờ, màn hình chiếu yêu cầu phiên đăng nhập của chủ phòng. |
| Quiz và ngân hàng | Quiz có 2–5 lựa chọn, một đáp án đúng, giải thích và slide căn cứ. Quiz AI là nháp. Quiz đã duyệt có thể đưa vào ngân hàng. Một slide có thể mở nhiều lượt. Lượt đang mở khóa chuyển slide và kết thúc phiên. Bình thường lớp xem câu hỏi khi mở và xem đáp án, thống kê khi công bố. |
| Nộp quiz và biên nhận | Mỗi sinh viên có tối đa một lượt nộp trên mỗi `roundId`. Gửi lại cùng mã lượt và lựa chọn đã ghi trả thành công mà không tăng số bài. Gửi lựa chọn khác cho cùng lượt đã ghi trả `409`. Giao diện lưu yêu cầu chờ trong `sessionStorage`, hiện nút thử lại và bỏ yêu cầu cũ khi sang lượt khác. |
| Câu hỏi và tương tác | Gửi câu hỏi riêng tới giảng viên, duyệt để lớp bình chọn hoặc chiếu công khai. Có biểu cảm theo slide, giơ tay, vẽ và hoàn tác nét vẽ, chia nhóm có thời hạn, một câu trả lời đại diện mỗi nhóm. |
| Phiếu cuối buổi | Giảng viên mở một câu hỏi và đóng khi cần. Mỗi sinh viên gửi một phản hồi. Báo cáo hiển thị câu trả lời mà không đính kèm tên sinh viên. |
| Báo cáo và xuất dữ liệu | Có tổng số trình duyệt đã tham gia, phản hồi theo slide, kết quả từng lượt quiz, lựa chọn sai thường gặp, câu hỏi còn mở và phiếu cuối buổi. Có CSV. Chủ phòng truy cập được đầy đủ danh sách phiên đã kết thúc. |
| Soạn nội dung với AI | Tạo bài giảng, tạo quiz từ slide đã chọn, biên tập hoặc tạo ghi chú. Hỗ trợ llama.cpp portable, Ollama cục bộ, Ollama Cloud, OpenAI, OpenRouter và nguồn mặc định trên máy chủ. Trình soạn bài vẫn dùng được bằng tay khi AI chưa cấu hình. |
| Sao lưu và phục hồi | Tài khoản chính thao tác từ máy chủ. Khôi phục vào cơ sở dữ liệu chưa có dữ liệu người dùng. Kiểm tra cấu trúc và giới hạn trước khi xác nhận giao dịch SQLite. Phiên đăng nhập trước đó và API key nhập qua giao diện không được chuyển qua bản sao lưu. |

## 4. Kiến trúc và kỹ thuật

```mermaid
flowchart LR
    GV[Giảng viên] -->|HTTP và SSE| APP[Node.js HTTP]
    SV[Sinh viên] -->|HTTP và SSE| APP
    MC[Máy chiếu] -->|HTTP và SSE theo quyền| APP
    APP --> DB[(SQLite)]
    APP --> PPT[PowerPoint renderer qua UNO]
    APP --> LLM[llama.cpp trên localhost]
    APP --> AI[Nguồn AI đã cấu hình]
```

| Kỹ thuật | Cách dùng trong dự án |
| --- | --- |
| Node.js ESM và `node:http` | Một tiến trình phục vụ giao diện và API cùng origin. Phản hồi JSON có lỗi tiếng Việt. Cổng được chọn ở launcher hoặc qua biến môi trường. |
| HTML, CSS, ES modules | Giao diện responsive không cần bước build frontend. `public/app.js` dựng màn hình theo vai trò và dùng `fetch`, `EventSource`, DOM. Có vùng bấm tối thiểu 44 px, trạng thái đang xử lý, điều khiển bàn phím và dialog xác nhận. |
| SSE | `prepareBroadcast()` gom dữ liệu từ SQLite và tạo trạng thái riêng cho từng vai trò. `broadcast()` bỏ payload trùng, heartbeat mỗi 20 giây, dọn luồng đóng và ngắt luồng gửi quá chậm. Khi kết nối lại, SSE gửi ngay bản trạng thái mới. |
| SQLite tích hợp `node:sqlite` | `DatabaseSync`, WAL, khóa ngoại, truy vấn có tham số và giao dịch cho các thay đổi liên quan nhiều bản ghi. Các thay đổi schema dùng migration trong mã khởi tạo. |
| Xác thực và phân quyền | Mật khẩu băm bằng scrypt với salt. Cookie ký HMAC có hạn 24 giờ và cấu hình HttpOnly, SameSite=Strict. Server xác minh phiên, chủ sở hữu hoặc thành viên ngay cả khi trình duyệt chỉ yêu cầu xác thực lại ảnh. Giới hạn tần suất đăng nhập, đăng ký, join và thao tác sinh viên. |
| Tạo QR và cache | `qrcode` tạo PNG từ origin và mã phiên. Cache ảnh slide dùng ETag, trả `304` sau khi kiểm tra quyền và áp dụng cache riêng của trình duyệt. |
| Đọc PPTX và kết xuất | `yauzl` đọc ZIP theo luồng, kiểm tra giới hạn mục và byte. `@xmldom/xmldom` đọc phần Open XML. Bộ kết xuất gọi LibreOffice headless qua Python/UNO và named pipe, dùng hồ sơ tạm, không chạy macro. Các lượt kết xuất chạy tuần tự. Khi hủy hoặc đóng máy chủ, NMPM dừng cây tiến trình và dọn thư mục tạm. |
| Tích hợp AI | `ai-client.js` gửi JSON hoặc schema tùy nguồn và phân tích phản hồi có thể bọc trong Markdown. llama.cpp chạy CPU qua loopback, xử lý tuần tự và dừng sau 15 phút rảnh. Model tải về được kiểm tra kích thước và SHA-256. Key nhập qua UI chỉ sống trong bộ nhớ. |
| Windows portable | Trình mở CMD gọi Node.js đi kèm. ZIP chứa thư viện, llama.cpp và thư mục `runtime/powerpoint/` cùng Python, DLL và giấy phép. `scripts/package-windows.js` lấy phiên bản phụ thuộc từ lockfile. |
| Kiểm thử | `node:test` với SQLite trong bộ nhớ hoặc tệp tạm, HTTP trên loopback, fixture PPTX và phản hồi AI mô phỏng. Tiến trình Windows và bộ kết xuất thật được kiểm tra riêng trên ZIP. |

### Bản đồ mã nguồn

| Vị trí | Trách nhiệm chính |
| --- | --- |
| [src/server.js](src/server.js) | Các route, cookie, SSE, QR, media, báo cáo CSV, cache, shutdown. |
| [src/classroom.js](src/classroom.js) | Schema chính, bài giảng, phiên, bộ lọc theo vai trò, lưu ảnh và dọn ảnh mồ côi. |
| [src/teacher-accounts.js](src/teacher-accounts.js), [src/decks.js](src/decks.js) | Tài khoản, phiên đăng nhập, xác nhận tên và mật khẩu, cấu trúc và giới hạn bài giảng. |
| [src/quiz-rounds.js](src/quiz-rounds.js), [src/activities.js](src/activities.js) | Vòng đời quiz, tính kết quả, ngân hàng, câu hỏi, phòng chờ, nhóm và nét vẽ. |
| [src/backup.js](src/backup.js) | Định dạng sao lưu, kiểm tra dữ liệu, khôi phục giao dịch. |
| [src/authoring.js](src/authoring.js), [src/powerpoint-layout.js](src/powerpoint-layout.js), [scripts/render-powerpoint.py](scripts/render-powerpoint.py) | Nhập PPTX, soạn bài AI, điều phối bộ kết xuất và tạo ảnh slide. |
| [src/ai-client.js](src/ai-client.js), [src/ai-settings.js](src/ai-settings.js), [src/llama-portable.js](src/llama-portable.js) | API AI, hồ sơ nguồn theo tài khoản, tải model và vòng đời llama.cpp. |
| [public/app.js](public/app.js), [public/activities.js](public/activities.js), [public/ai-panel.js](public/ai-panel.js), [public/styles.css](public/styles.css) | Giao diện, tương tác trực tiếp và báo cáo. |
| [scripts/start-desktop.js](scripts/start-desktop.js), [scripts/package-windows.js](scripts/package-windows.js), [scripts/package-powerpoint.js](scripts/package-powerpoint.js) | Chọn IP LAN, chạy một lệnh, dựng ZIP và xác minh thành phần Windows. |
| [test/](test/) | Bộ kiểm thử và fixture cục bộ. |

### Dữ liệu và các giới hạn vận hành

- `teachers` và `teacher_sessions` lưu danh tính và phiên. `decks`, `rooms`, `quiz_library` và `slide_media` có chủ sở hữu. `rooms.document` giữ bản chụp bài giảng, `cursor` là slide đang chiếu và `revealed` là mốc xa nhất đã công bố.
- `quiz_rounds` và `quiz_answers` lưu từng lượt quiz và lựa chọn. Bảng cũ `rounds` và `answers` vẫn liên quan tới migration, cần giữ khi xử lý dữ liệu cũ. `exit_tickets` và `exit_answers` lưu phiếu cuối buổi.
- `slide_media` lưu ảnh theo ID và chủ sở hữu. Dọn ảnh không còn tham chiếu sau 30 phút. Khi thiếu dung lượng, hệ thống có thể dọn ảnh nháp quá 2 phút. Ảnh được tham chiếu bởi bài đã lưu hoặc phiên cũ được giữ.
- Số slide mỗi bài tối đa 40. Tệp `.pptx` tối đa 24 MiB khi tải lên. Kho ảnh tối đa 18 MiB và gói sao lưu JSON tối đa 32 MiB. JSON thông thường giới hạn 580.000 byte. Mỗi phiên có tối đa 150 kết nối SSE. Đây là giới hạn hiện tại của mã nguồn, chưa có kết quả kiểm thử tải trên lớp lớn.

### Giao diện API cốt lõi

| Phương thức và đường dẫn | Nội dung |
| --- | --- |
| `POST /api/auth/register`, `GET/POST/DELETE /api/auth` | Đăng ký, đọc trạng thái, đăng nhập, đăng xuất. Đăng ký và đăng nhập gửi `{ "name": ..., "password": ... }`. |
| `GET/POST /api/decks`, `GET/PUT /api/decks/{id}` | Danh sách và lưu bài. Bản cập nhật gửi phiên bản `revision` đã nhận lần đọc trước. |
| `POST /api/import/pptx` | Gửi byte tệp với `Content-Type: application/vnd.openxmlformats-officedocument.presentationml.presentation`. Trả `slides`, `originalLayout` và `layoutReason` khi có fallback. |
| `GET/POST /api/rooms` | Liệt kê phiên hoặc mở phiên với `{ "deckId": ... }` và nhận `code`. Dùng `?ended=1` để xem phiên đã kết thúc. |
| `POST /api/rooms/{code}/join`, `GET .../membership`, `GET .../qr` | Xin tham gia bằng `{ "name": ... }`, kiểm tra phòng chờ và tải QR. |
| `GET /api/rooms/{code}/view?role=...`, `GET .../events?role=...` | Trạng thái ban đầu và cập nhật SSE mang sự kiện `state`. Các vai trò là `host`, `student` và `projector`. |
| `POST /api/rooms/{code}/host`, `POST .../student` | Điều khiển và tương tác bằng trường `action`. Chuyển slide gửi `{ "action": "navigate", "index": 1 }`. Nộp quiz gửi `action: "answer"` cùng `index`, `roundId`, `choice`. |
| `GET /api/media/{id}`, `GET /api/rooms/{code}/media/{id}` | Tải ảnh của tài khoản hoặc ảnh nhìn thấy trong phiên. |
| `GET /api/rooms/{code}/report`, `GET .../report-csv` | Báo cáo JSON và CSV. Chủ phòng phải đăng nhập. |
| `GET /api/backup`, `POST /api/backup/restore` | Tải bản sao lưu JSON từ máy chủ và phục hồi trên cơ sở dữ liệu mới. |
| `GET/PUT /api/ai/settings`, `POST /api/ai/{slides,quiz,rewrite,test}` | Chọn nguồn, tạo nội dung và kiểm tra AI. `/api/ai/llama/*` và `/api/ai/ollama/*` phục vụ danh sách và tải model tại máy chủ. |

## 5. Đóng gói lại và nghiệm thu

Máy tạo ZIP cần Windows x64, Node.js 24 trở lên, các phụ thuộc đã cài qua `npm ci` và giấy phép của đúng bản Node.js đang dùng. `runtime/llama/` phải có `llama-server.exe`, DLL và giấy phép. Trình đóng gói hiện kiểm tra LibreOffice **26.8.2.2 x64** và CAB Microsoft Visual C++ **14.52.37025 x64** theo mã băm trong [package-powerpoint.js](scripts/package-powerpoint.js). Khi đổi runtime, cập nhật mã băm và thông tin nguồn tương ứng rồi kiểm tra lại gói.

```powershell
npm run package:windows -- "<NODE_LICENSE>" "dist\NMPM-Windows-x64-MotLenh-BanTiep.zip"
```

Có thể truyền thêm thư mục nguồn LibreOffice và tệp `cab1.cab` của `vcRuntimeMinimum_amd64` nếu máy đóng gói lưu chúng ngoài vị trí mặc định. Trình đóng gói yêu cầu tên ZIP đầu ra mới. Xem [hướng dẫn đóng gói](README.md#tạo-gói-windows).

Quy trình nghiệm thu cho máy tiếp nhận

- [ ] Chạy `npm ci` và `npm test` từ mã nguồn. Kỳ vọng hiện tại là **20/20**. Bộ test dùng dữ liệu tạm.
- [ ] Giải nén ZIP vào thư mục mới, khởi động `Mo-NMPM.cmd` trên máy Windows x64 chưa cài LibreOffice và nhập một PPTX thật có ảnh, biểu đồ và font dùng trong lớp.
- [ ] Mở phiên và máy chiếu. Quét QR từ điện thoại thật. Xác nhận chuyển slide đúng, màn hình chiếu không có ghi chú riêng và sinh viên chỉ xem được các slide đã công bố.
- [ ] Mở quiz. Xác minh nút kết thúc bị khóa. Mô phỏng mất kết nối lúc nộp, đổi lượt từ máy giảng viên và kiểm tra sinh viên nộp được ở lượt mới. Kiểm tra báo cáo chỉ tính đúng số bài đã ghi.
- [ ] Kết thúc phiên, kiểm tra CMD tự thoát. Mở lại và xem báo cáo. Thử sao lưu rồi khôi phục trên một bản giải nén khác.
- [ ] Nếu dùng AI, chạy **Thử cấu hình đã lưu** bằng model đã chọn. Với API trả phí, thực hiện một ca sau khi cấu hình trên máy tiếp nhận. Bộ kiểm thử tự động dùng phản hồi mô phỏng cho các dịch vụ AI.

## 6. Hướng phát triển tiếp

1. Kiểm thử thực địa với cổng VNPay Sandbox/Production thật, Moodle/Canvas LTI 1.3 thật và Microsoft Entra ID / Google Workspace OIDC.
2. Thử nghiệm quét QR xoay vòng 20 giây trên nhiều thiết bị điện thoại thật trong mạng Wi-Fi giảng đường thực tế.
3. Bổ sung đóng gói tự động trên GitHub Actions (CI chạy `npm test` và xuất gói Windows Portable nhẹ kèm PDF.js + KaTeX).
4. Cân nhắc luồng trình chiếu có hiệu ứng chuyển cảnh hoặc nhúng video nếu cần mở rộng ngoài bố cục slide PDF/PPTX tĩnh.

Khi giao cho người làm tiếp, gửi tài liệu này cùng mã nguồn và hồ sơ phát hành. Dữ liệu lớp học, model và các cấu hình riêng của máy nên chuyển theo nhu cầu triển khai.
