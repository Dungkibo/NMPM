# Lớp Học Live (NMPM) - Báo cáo kỹ thuật và bàn giao

NMPM là ứng dụng dạy học trong mạng nội bộ. Giảng viên soạn bài và điều khiển buổi học trên máy chủ Windows. Máy chiếu có giao diện riêng. Sinh viên mở liên kết hoặc quét QR để xem slide, làm quiz và tương tác từ trình duyệt điện thoại.

## 1. Phạm vi, kết quả và đối chiếu đề bài

Tài liệu này mô tả mã nguồn tại lần xác minh ngày **31/12/2026**, đối chiếu với [đề bài và tiêu chí demo cuối kỳ](report/Do_an_cuoi_ky_Trinh_chieu_tuong_tac_AI.pdf). [Nhật ký sử dụng AI](../AI_LOG.md) ghi công cụ hỗ trợ lập trình, phạm vi thử và kết quả từng mốc.

| Hạng mục | Kết quả xác minh |
| --- | --- |
| Kiểm thử tự động | Windows x64, Node.js 26.1.0, `npm test` đạt **44/44** ca trong 12 tệp kiểm thử, 0 lỗi, 0 ca bỏ qua. |
| Kiểm thử tải | `npm run benchmark` trên một máy, một phiên và SQLite trong bộ nhớ. 150 lượt vào lớp, 150 luồng SSE, 150 lượt điểm danh và 150 lượt nộp quiz được ghi nhận, 0 lỗi. P95 vào lớp 178,16 ms và P95 đợt nộp quiz 1.756,08 ms trong lần chạy này. |
| PowerPoint | Bài OOP-10 xuất lại đủ **20 slide, tỷ lệ 4:3**. Ca kiểm thử kiểm tra các phần hình ảnh và bố cục gốc, sửa chữ và ghi chú, giữ cỡ chữ của các đoạn liên quan và giữ dữ liệu Section trong bộ mẫu có Section. |
| Video | [MP4](../demo/NMPM-Full-Feature-Demo.mp4) dài 5 phút 15 giây, 2560 × 1440, 30 fps. Luồng dạy học dùng bốn màn hình gồm laptop giảng viên, máy chiếu và hai điện thoại giả lập. Đã giải mã và rà 9.446 khung hình, ghi nhận 0 dải đen, xác minh track âm thanh khớp [Voice.m4a](../demo/Voice.m4a) và đủ 61 mục theo [Voice.srt](../demo/Voice.srt). |

### Ba cách soạn bài

| Yêu cầu trong đề | Triển khai và bằng chứng |
| --- | --- |
| Có nội dung sẵn | Nhập hoặc dán văn bản trong Studio, nhập LaTeX, biên tập bằng AI bằng rút gọn, chia slide hoặc gợi ý ghi chú. Video **00:51–01:13**, **01:26–01:29**. |
| Mới có ý tưởng | Nhập chủ đề, đối tượng và số slide. AI tạo bộ slide nháp để giảng viên chỉnh. Video **01:15–01:26** sử dụng model Qwen qua llama.cpp. |
| Có PowerPoint | Nhập PPTX, sửa từng đoạn chữ và ghi chú, xem bố cục đã dựng và xuất lại. Video **00:39–00:50** minh họa OOP-10. Chế độ giữ PPTX gốc chưa hỗ trợ biên tập chữ bằng AI ngay trong hộp chữ. Có thể biên tập nội dung ở slide soạn trong Studio và dùng slide PPTX đã nhập làm nguồn sinh quiz. |
| Bổ sung PDF | Nhập ảnh bố cục từng trang kèm văn bản trích xuất để soạn quiz. Video **00:33–00:39**. |

### Bốn tiêu chí demo cuối kỳ

| Tiêu chí | Bằng chứng trong video | Kiểm chứng trong mã nguồn |
| --- | --- | --- |
| Đồng bộ đúng | **02:01–02:31** là một phiên trên bốn màn hình. Bình vào muộn thấy slide đang chiếu. Điện thoại A xem slide cũ và bấm **Về bài giảng** để theo lại lớp. | [classroom.test.js](../test/classroom.test.js) kiểm tra trạng thái SSE theo vai trò và giới hạn slide đã công bố. |
| Tách đúng quyền | **02:27** đối chiếu ghi chú riêng trên laptop với máy chiếu và hai điện thoại. **02:55–03:05** cho thấy câu hỏi riêng được giảng viên chọn trước khi chiếu. | [classroom.test.js](../test/classroom.test.js) và [classroom-workflow.test.js](../test/classroom-workflow.test.js) kiểm tra quyền ở API và tách dữ liệu lớp. |
| Thu phản hồi đúng | **02:49–03:05** là biểu cảm, giơ tay và gửi câu hỏi. **03:08–03:38** cho thấy hai lượt nộp, khóa biểu mẫu nộp lại, đóng quiz rồi công bố kết quả. **03:40–03:57** giảng viên dùng kết quả sai ở câu A5 để giải thích và mở câu tương tự về B3. | [classroom.test.js](../test/classroom.test.js) và [activities.test.js](../test/activities.test.js) kiểm tra chống tính trùng, từ chối lượt nộp mới sau khi đóng và công bố đúng pha. |
| AI hỗ trợ thật | **01:19–01:26** nhận bản nháp từ ý tưởng. **01:30–01:35** chọn slide nguồn. **01:52–01:57** kiểm tra, sửa, duyệt quiz rồi dùng trong phiên. | Video dùng llama.cpp cục bộ. [authoring.test.js](../test/authoring.test.js) và [ai-settings.test.js](../test/ai-settings.test.js) kiểm tra nguồn căn cứ, trạng thái chờ duyệt và hành vi theo cấu hình. |

Video dùng hai điện thoại giả lập. Khi trình bày trực tiếp, thực hiện cùng kịch bản với hai điện thoại thật, một laptop và một màn hình chiếu trên mạng nơi tổ chức. Các tính năng lớp học phần, điểm danh QR xoay vòng, chuyên cần CSV, quản trị và tích hợp LMS mở rộng ngoài bốn tiêu chí trên.

## 2. Chạy và chuyển dự án sang máy khác

### Dùng bản phát hành

1. Chép toàn bộ ZIP sang máy chủ Windows x64 và giải nén vào một thư mục có quyền ghi.
2. Chạy `Mo-NMPM.cmd`. Gói tạo bằng script hiện tại mang sẵn Node.js, thư viện và llama.cpp. Khi đã có tệp model, AI cục bộ chạy được ngoại tuyến. Dùng LibreOffice đã cài hoặc bộ kết xuất tương thích nếu cần dựng ảnh bố cục PowerPoint.
3. Đăng ký tài khoản giảng viên đầu tiên trên máy chủ hoặc khôi phục dữ liệu trước khi đăng ký. Sau khi đăng nhập, dùng bài mẫu **Hai người, một chỗ ngồi** để kiểm tra.
4. Cho điện thoại và máy chủ vào cùng mạng nội bộ. Mở một phiên, lấy QR mới và xác nhận URL chứa IP của máy chủ. Nếu có nhiều card mạng, đặt `LAN_IP` trong `.env`. Xem [hướng dẫn vận hành](../HUONG-DAN-CHAY.md).

Khi kết thúc phiên, chế độ `--managed` tự đóng CMD nếu tài khoản chính hoặc giảng viên trên máy chủ đã yêu cầu kết thúc một phiên đang được theo dõi và mọi phiên đang dùng đã kết thúc. Có thể mở lại cùng lệnh để xem báo cáo. NMPM mở lại tab của phiên bản managed đang nghe tại địa chỉ và cổng đã chọn nếu nút được bấm thêm lần nữa.

### Tiếp tục phát triển từ mã nguồn

Chép `src/`, `public/`, `scripts/`, `test/`, `package.json`, `package-lock.json`, `.env.example`, các tệp `Mo-*.cmd` và tài liệu dự án. Kèm tài liệu mẫu OOP-10 nếu cần chạy lại ca hồi quy với tệp thật. Nếu cần thử AI cục bộ hoặc dựng ZIP, chép thêm `runtime/llama/` cùng giấy phép. Có thể tạo lại `node_modules/` bằng lockfile. Thư mục `dist/` chứa bản chạy sau khi đóng gói. Hai ZIP đang có là bản lưu trước loạt sửa PPTX và video hiện tại.

Tại thư mục gốc của dự án, dùng Node.js 24 trở lên.

```powershell
npm ci
npm test
npm start
```

Mở [http://127.0.0.1:3000](http://127.0.0.1:3000). `npm run dev` tự tải lại khi sửa mã. `npm run lan` chạy launcher từ mã nguồn để chọn IPv4 nội mạng. `npm start` phù hợp cho phát triển vì máy chủ tiếp tục chạy khi kết thúc lớp. Máy phát triển có thể dùng LibreOffice đã cài ở vị trí nhận diện được hoặc bộ kết xuất tương thích có sẵn tại `runtime/powerpoint/program/`.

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
| Nhập, sửa và xuất PowerPoint | Studio giữ tệp PPTX gốc nếu đọc được cấu trúc tương thích. Sửa từng đoạn chữ hoặc ghi chú, sau đó xuất bằng cách áp dụng thay đổi vào tệp gốc. Luồng này giữ số và thứ tự slide, kích thước, ảnh, theme và các phần chưa sửa. Ảnh xem trước giữ bố cục tại lúc nhập khi có bộ kết xuất. Nếu không dựng ảnh, Studio có thể hiển thị văn bản trích xuất. Bài tạo mới xuất theo mẫu 16:9. |
| Phiên giảng dạy | Khi mở phiên, máy chủ lưu bản chụp của bài giảng. Giảng viên chuyển slide, bật hoặc ẩn QR, dùng phím mũi tên và mở máy chiếu toàn màn hình. Khi lần đầu công bố các slide, hệ thống đi theo thứ tự. Hết phiên, lưu báo cáo và đóng tương tác. |
| Tham gia và theo dõi | Sinh viên nhận diện theo cookie trình duyệt cho từng phiên. Có thể duyệt lại slide đã công bố, quay lại trực tiếp và tự tải trạng thái hiện tại khi kết nối lại. Phòng chờ hỗ trợ cho vào, từ chối hoặc duyệt tất cả. Khi bật phòng chờ, màn hình chiếu yêu cầu phiên đăng nhập của chủ phòng. |
| Quiz và ngân hàng | Quiz có 2–5 lựa chọn, một hoặc nhiều đáp án đúng, giải thích và slide căn cứ. Quiz AI là nháp. Quiz đã duyệt có thể đưa vào ngân hàng. Một slide có thể mở nhiều lượt. Lượt đang mở khóa chuyển slide và kết thúc phiên. Giảng viên **Mở quiz**, **Đóng quiz** và **Công bố kết quả** bằng ba thao tác riêng. Lớp xem đáp án và tỷ lệ chọn sau khi công bố. |
| Nộp quiz và biên nhận | Mỗi sinh viên có tối đa một lượt nộp trên mỗi `roundId`. Gửi lại cùng mã lượt và lựa chọn đã ghi trả thành công mà không tăng số bài. Gửi lựa chọn khác cho cùng lượt đã ghi trả `409`. Lượt nộp mới sau khi đóng bị từ chối. Giao diện lưu yêu cầu chờ trong `sessionStorage`, hiện nút thử lại và bỏ yêu cầu cũ khi sang lượt khác. |
| Câu hỏi và tương tác | Gửi câu hỏi riêng tới giảng viên, duyệt để lớp bình chọn hoặc chiếu công khai. Có biểu cảm theo slide, giơ tay, vẽ và hoàn tác nét vẽ, chia nhóm có thời hạn, một câu trả lời đại diện mỗi nhóm. |
| Phiếu cuối buổi | Giảng viên mở một câu hỏi và đóng khi cần. Mỗi sinh viên gửi một phản hồi. Báo cáo hiển thị câu trả lời mà không đính kèm tên sinh viên. |
| Báo cáo và xuất dữ liệu | Có tổng số trình duyệt đã tham gia, phản hồi theo slide, kết quả từng lượt quiz, lựa chọn sai thường gặp, câu hỏi còn mở và phiếu cuối buổi. Có CSV báo cáo, bảng chuyên cần lớp học phần và AI tóm tắt phản hồi. Chủ phòng truy cập được đầy đủ danh sách phiên đã kết thúc. |
| Điểm danh và bình chọn | Điểm danh với MSSV và mã QR xoay vòng 20 giây. Giảng viên có thể mở bình chọn nhanh hoặc đám mây từ để thu ý kiến và theo dõi kết quả. |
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

### Quyết định 1 - Đồng bộ ba giao diện qua SSE

Khi giảng viên bắt đầu phiên, máy chủ lưu bản chụp bài giảng vào SQLite. Lệnh chuyển slide đi qua API HTTP và được máy chủ xác thực trước khi cập nhật slide đang chiếu (`cursor`) và mốc đã công bố (`revealed`). Mỗi giao diện giữ một kết nối `EventSource` để nhận trạng thái đã lọc theo vai trò. Khi kết nối lại, máy chủ gửi trạng thái mới nhất để giao diện bắt kịp. Việc sinh viên xem lại slide là trạng thái hiển thị trên thiết bị, trong phạm vi slide máy chủ đã cho phép. Video **02:09–02:31** minh họa vào muộn, chuyển slide, nét vẽ và quay lại bài giảng. [server.js](../src/server.js), [classroom.js](../src/classroom.js), [app.js](../public/app.js).

### Quyết định 2 - Kiểm tra quyền và trạng thái tại máy chủ

API điều khiển kiểm tra cookie giảng viên và quyền chủ phiên trước khi nhận lệnh. API tương tác kiểm tra tư cách thành viên phòng và trạng thái lượt hiện tại. Khi dựng dữ liệu gửi tới máy chiếu hoặc sinh viên, máy chủ lọc ghi chú riêng, slide chưa công bố và kết quả quiz chưa được phép chiếu. Máy chủ dùng `roundId`, pha quiz và bản ghi đã nộp để bảo đảm mỗi sinh viên được tính một lần trong mỗi lượt. Video **02:27**, **02:55–03:05** và **03:08–03:38** minh họa các ràng buộc này. [server.js](../src/server.js), [classroom.js](../src/classroom.js), [quiz-rounds.js](../src/quiz-rounds.js).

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
| Windows portable | Trình mở CMD gọi Node.js đi kèm. Script hiện tại đóng gói llama.cpp, PDF.js và KaTeX theo lockfile. Bộ kết xuất PPTX được phát hiện khi có LibreOffice hoặc runtime tương thích. |
| Kiểm thử | `node:test` với SQLite trong bộ nhớ hoặc tệp tạm, HTTP trên loopback, mẫu PPTX và phản hồi mô phỏng cho dịch vụ bên ngoài. Phiên quay trình duyệt dùng AI local thật và thử tệp PowerPoint OOP-10. |

### Bản đồ mã nguồn

| Vị trí | Trách nhiệm chính |
| --- | --- |
| [src/server.js](../src/server.js) | Các route, cookie, SSE, QR, media, báo cáo CSV, cache, shutdown. |
| [src/classroom.js](../src/classroom.js) | Schema chính, bài giảng, phiên, bộ lọc theo vai trò, lưu ảnh và dọn ảnh mồ côi. |
| [src/teacher-accounts.js](../src/teacher-accounts.js), [src/decks.js](../src/decks.js) | Tài khoản, phiên đăng nhập, xác nhận tên và mật khẩu, cấu trúc và giới hạn bài giảng. |
| [src/quiz-rounds.js](../src/quiz-rounds.js), [src/activities.js](../src/activities.js) | Vòng đời quiz, tính kết quả, ngân hàng, câu hỏi, phòng chờ, nhóm và nét vẽ. |
| [src/backup.js](../src/backup.js) | Định dạng sao lưu, kiểm tra dữ liệu, khôi phục giao dịch. |
| [src/authoring.js](../src/authoring.js), [src/powerpoint-layout.js](../src/powerpoint-layout.js), [scripts/render-powerpoint.py](../scripts/render-powerpoint.py) | Nhập PPTX, soạn bài AI, điều phối bộ kết xuất và tạo ảnh slide. |
| [src/pptx-original.js](../src/pptx-original.js), [src/pptx-basic.js](../src/pptx-basic.js) | Đọc và sửa chữ/ghi chú của tệp PPTX gốc hoặc xuất bài mới theo template. |
| [src/ai-client.js](../src/ai-client.js), [src/ai-settings.js](../src/ai-settings.js), [src/llama-portable.js](../src/llama-portable.js) | API AI, hồ sơ nguồn theo tài khoản, tải model và vòng đời llama.cpp. |
| [public/app.js](../public/app.js), [public/activities.js](../public/activities.js), [public/ai-panel.js](../public/ai-panel.js), [public/styles.css](../public/styles.css) | Giao diện, tương tác trực tiếp và báo cáo. |
| [scripts/start-desktop.js](../scripts/start-desktop.js), [scripts/package-windows.js](../scripts/package-windows.js), [scripts/package-powerpoint.js](../scripts/package-powerpoint.js) | Chọn IP LAN, chạy một lệnh, dựng ZIP và xác minh thành phần Windows. |
| [test/](../test/) | Bộ kiểm thử và fixture cục bộ. |

### Dữ liệu và các giới hạn vận hành

- `teachers` và `teacher_sessions` lưu danh tính và phiên. `decks`, `rooms`, `quiz_library` và `slide_media` có chủ sở hữu. `rooms.document` giữ bản chụp bài giảng, `cursor` là slide đang chiếu và `revealed` là mốc xa nhất đã công bố.
- `quiz_rounds` và `quiz_answers` lưu từng lượt quiz và lựa chọn. Bảng cũ `rounds` và `answers` vẫn liên quan tới migration, cần giữ khi xử lý dữ liệu cũ. `exit_tickets` và `exit_answers` lưu phiếu cuối buổi.
- `slide_media` lưu ảnh theo ID và chủ sở hữu. Dọn ảnh không còn tham chiếu sau 30 phút. Khi thiếu dung lượng, hệ thống có thể dọn ảnh nháp quá 2 phút. Ảnh được tham chiếu bởi bài đã lưu hoặc phiên cũ được giữ.
- Số slide mỗi bài tối đa 40. Tệp `.pptx` tối đa 24 MiB khi tải lên. Gói sao lưu JSON tối đa 32 MiB. Khi chạy máy chủ từ mã nguồn, hạn mức ảnh mặc định 64 MiB mỗi tài khoản (`MEDIA_QUOTA_MB`) và tối đa 300 luồng SSE mỗi phòng (`MAX_ROOM_STREAMS`). Kết quả đo với 150 sinh viên là số liệu của cấu hình thử nghiệm cục bộ tại mục 1.

### Giao diện API cốt lõi

| Phương thức và đường dẫn | Nội dung |
| --- | --- |
| `POST /api/auth/register`, `GET/POST/DELETE /api/auth` | Đăng ký, đọc trạng thái, đăng nhập, đăng xuất. Đăng ký và đăng nhập gửi `{ "name": ..., "password": ... }`. |
| `GET/POST /api/decks`, `GET/PUT /api/decks/{id}` | Danh sách và lưu bài. Bản cập nhật gửi phiên bản `revision` đã nhận lần đọc trước. |
| `POST /api/import/pptx` | Gửi byte tệp với `Content-Type: application/vnd.openxmlformats-officedocument.presentationml.presentation`. Trả `slides`, `originalLayout` và `layoutReason` khi dùng văn bản trích xuất. Có `pptxSource` nếu đã lưu được tệp gốc. |
| `GET /api/pptx-source/{id}/slides/{index}`, `GET /api/decks/{id}/pptx` | Đọc các đoạn chữ có thể chỉnh trong PPTX gốc và tải bản xuất. Server kiểm tra quyền sở hữu. |
| `GET/POST /api/rooms` | Liệt kê phiên hoặc mở phiên với `{ "deckId": ... }` và nhận `code`. Dùng `?ended=1` để xem phiên đã kết thúc. |
| `POST /api/rooms/{code}/join`, `GET .../membership`, `GET .../qr` | Xin tham gia bằng `{ "name": ... }`, kiểm tra phòng chờ và tải QR. |
| `GET /api/rooms/{code}/view?role=...`, `GET .../events?role=...` | Trạng thái ban đầu và cập nhật SSE mang sự kiện `state`. Các vai trò là `host`, `student` và `projector`. |
| `POST /api/rooms/{code}/host`, `POST .../student` | Điều khiển và tương tác bằng trường `action`. Chuyển slide gửi `{ "action": "navigate", "index": 1 }`. Nộp quiz gửi `action: "answer"` cùng `index`, `roundId`, `choice`. |
| `GET /api/media/{id}`, `GET /api/rooms/{code}/media/{id}` | Tải ảnh của tài khoản hoặc ảnh nhìn thấy trong phiên. |
| `GET /api/rooms/{code}/report`, `GET .../report-csv` | Báo cáo JSON và CSV. Chủ phòng phải đăng nhập. |
| `GET /api/backup`, `POST /api/backup/restore` | Tải bản sao lưu JSON từ máy chủ và phục hồi trên cơ sở dữ liệu mới. |
| `GET/PUT /api/ai/settings`, `POST /api/ai/{slides,quiz,rewrite,test}` | Chọn nguồn, tạo nội dung và kiểm tra AI. `/api/ai/llama/*` và `/api/ai/ollama/*` phục vụ danh sách và tải model tại máy chủ. |

## 5. Hồ sơ nộp và nghiệm thu

| Thành phần | Vị trí và trạng thái |
| --- | --- |
| Mã nguồn và phụ thuộc | `src/`, `public/`, `scripts/`, `test/`, `package.json`, `package-lock.json`, `.env.example` và các tệp khởi chạy Windows. Kèm [mẫu OOP-10](../OOP-10-Design%20Patterns.pptx) nếu người chấm cần chạy ca hồi quy trên tệp thật. |
| Tài liệu đồ án | [README](../README.md), báo cáo kỹ thuật này, [nhật ký AI](../AI_LOG.md) và [hướng dẫn chạy Windows](../HUONG-DAN-CHAY.md). PDF tại [docs/report](report/) là đề bài dùng để đối chiếu. |
| Minh chứng demo | [MP4](../demo/NMPM-Full-Feature-Demo.mp4), [Voice.m4a](../demo/Voice.m4a), [Voice.srt](../demo/Voice.srt) và [kịch bản thu âm](../demo/NMPM-Voice-Script-Nam.txt). |
| Gói chạy Windows | Hai ZIP đang có trong `dist/` thuộc mốc trước, thiếu module `pptx-original.js` và phụ đề demo hiện tại. Nếu hình thức nộp yêu cầu ZIP chạy sẵn, dựng ZIP từ mã nguồn hiện tại và nghiệm thu lại trên máy tiếp nhận. |

Nếu chuẩn bị hồ sơ từ Git, chép riêng `demo/Voice.m4a` khi cần nộp bản thu gốc vì tệp này nằm trong `.gitignore`. Kiểm tra gói bàn giao có phụ đề, mẫu OOP-10 và module PPTX gốc theo bảng trên.

### Tạo gói Windows

Máy đóng gói cần Windows x64, Node.js 24 trở lên, thư viện qua `npm ci`, giấy phép của đúng bản Node.js và `runtime/llama/` có executable, DLL và giấy phép. Script từ mã nguồn hiện tại đóng gói phần chạy với Node.js, PDF.js, KaTeX và llama.cpp. Model và hồ sơ đồ án đi riêng với gói chạy.

```powershell
npm run package:windows -- "C:\duong-dan\LICENSE-Node.js.txt" "dist\NMPM-Windows-x64-Nop.zip"
```

Trình đóng gói yêu cầu đường dẫn ZIP đầu ra mới. Xem [hướng dẫn chạy](../HUONG-DAN-CHAY.md).

### Nghiệm thu trên máy tiếp nhận

- Chạy `npm ci`, `npm test` và đối chiếu số liệu ở mục 1.
- Nếu giao gói chạy, giải nén và khởi động `Mo-NMPM.cmd`. Thử nhập PDF hoặc OOP-10 và xác nhận hành vi xem trước phù hợp với bộ kết xuất có trên máy.
- Mở máy chiếu và cho hai điện thoại thật quét QR trên mạng nội bộ. Dùng các mốc tại mục 1 để xác minh bốn tiêu chí.
- Kiểm tra nguồn AI đã chọn. Mở phiên, hoàn thành hai lượt quiz và kết thúc để xem báo cáo.
- Khi bàn giao, để API key, dữ liệu lớp học thật và các bản sao lưu có thông tin tài khoản trong kho riêng của quản trị viên.

## 6. Hướng phát triển tiếp

1. Kiểm thử thực địa với cổng VNPay Sandbox/Production thật, Moodle/Canvas LTI 1.3 thật và Microsoft Entra ID / Google Workspace OIDC.
2. Thử nghiệm quét QR xoay vòng 20 giây trên nhiều thiết bị điện thoại thật trong mạng Wi-Fi giảng đường thực tế.
3. Bổ sung đóng gói tự động trên GitHub Actions (CI chạy `npm test` và xuất gói Windows Portable nhẹ kèm PDF.js + KaTeX).
4. Cân nhắc luồng trình chiếu có hiệu ứng chuyển cảnh hoặc nhúng video nếu cần mở rộng ngoài bố cục slide PDF/PPTX tĩnh.

Khi giao cho người làm tiếp, gửi tài liệu này cùng mã nguồn và hồ sơ phát hành. Dữ liệu lớp học, model và các cấu hình riêng của máy nên chuyển theo nhu cầu triển khai.
