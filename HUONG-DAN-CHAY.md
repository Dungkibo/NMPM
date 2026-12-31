# Hướng dẫn chạy NMPM trên Windows x64

## Khởi động

1. Giải nén toàn bộ gói Windows vào thư mục có quyền ghi rồi chạy `Mo-NMPM.cmd`. Gói dùng Node.js đi kèm. Nếu chạy từ mã nguồn, cài Node.js 24 trở lên, chạy `npm ci` rồi dùng cùng tệp CMD hoặc `npm run lan`.
2. Trên máy chạy NMPM, đăng ký tài khoản giảng viên đầu tiên rồi đăng nhập. Dùng bài mẫu **Hai người, một chỗ ngồi** để thử trước khi tải bài của mình.
3. Kết nối laptop và hai điện thoại vào cùng mạng nội bộ. Sau khi bấm **Bắt đầu phiên**, chọn **Mở màn hình chiếu** rồi đưa tab đó sang màn hình riêng. Quét QR vào phiên trên hai điện thoại hoặc mở liên kết tham gia trực tiếp.
4. Nếu QR chứa `localhost` hoặc `127.0.0.1`, mở lại NMPM ở chế độ LAN để dùng địa chỉ IPv4 của máy chủ. Nếu có nhiều card mạng, đặt `LAN_IP` trong `.env` cạnh tệp CMD. Mạng cần cho phép điện thoại kết nối tới IP và cổng của NMPM trên laptop.

## Chuẩn bị bài giảng và AI

- Trong **Công cụ soạn bài**, chọn **Nhập PDF** để giữ bố cục từng trang qua PDF.js. Giới hạn là 24 MiB và 40 trang.
- Với **Nhập PowerPoint**, Studio có thể lưu tệp gốc và cho sửa văn bản, ghi chú rồi chọn **Xuất PowerPoint (.pptx)**. Ảnh bố cục xem trước là ảnh tại thời điểm nhập. Bộ kết xuất dùng LibreOffice nếu tìm thấy bản cài đặt hoặc runtime tương thích. Gói tạo từ script hiện tại chứa Node.js, llama.cpp, PDF.js và KaTeX. Với máy chưa có bộ kết xuất PowerPoint, có thể chiếu bằng bản PDF.
- Trong **Cài đặt AI**, chọn **llama.cpp portable** và dùng model đã cài hoặc tải một lần khi có Internet. Model Qwen 1.5B khoảng 1,12 GB và bản 0.5B khoảng 491 MB. NMPM kiểm tra tệp và lưu trong `data/models/`. Model đã tải có thể dùng ngoại tuyến. Chọn **Thử cấu hình đã lưu** trước buổi demo.
- Các nguồn khác gồm Ollama đã cài riêng, Ollama Cloud, OpenAI, OpenRouter và cấu hình do máy chủ cung cấp. API key nhập trong giao diện chỉ dùng trong lần chạy máy chủ hiện tại.
- Nhập chủ đề, đối tượng và số slide để AI tạo bản nháp. Chọn một hoặc nhiều slide làm nguồn quiz, kiểm tra câu hỏi, đáp án và lời giải, rồi bấm **Duyệt quiz** và **Lưu bài**.

## Trình bày và lưu kết quả

1. Chuyển slide trên laptop, rồi cho một điện thoại xem lại slide cũ và bấm **Về bài giảng**. Đối chiếu ghi chú riêng trên laptop với màn hình chiếu và điện thoại.
2. Mở quiz, nộp từ hai điện thoại, đóng quiz rồi công bố kết quả. Nếu điện thoại mất mạng khi gửi, chờ kết nối lại và bấm **Thử lại** khi biên nhận còn chờ. Giảng viên có thể dùng phần trăm chọn sai để giảng lại và mở câu hỏi tương tự.
3. Mở **Phiếu cuối buổi** trong mục **Tương tác lớp học** nếu cần. Bấm **Kết thúc phiên** để lưu báo cáo. Khi dùng lệnh Windows ở chế độ quản lý, máy chủ và CMD chỉ tự đóng sau phiên cuối theo điều kiện của launcher. Mở lại lệnh để xem báo cáo hoặc bắt đầu buổi mới.

## Chuyển dữ liệu

Từ menu của tài khoản chính trên máy chủ, chọn **Sao lưu dữ liệu**. Tại máy mới, mở NMPM với cơ sở dữ liệu trống và chọn **Khôi phục bản sao lưu** trước khi đăng ký tài khoản. Bản sao lưu có dữ liệu lớp học và mật khẩu đã băm, nên lưu ở nơi quản trị viên được phép truy cập. Chép riêng model GGUF nếu muốn dùng lại trên máy mới và cấu hình lại API key nếu dùng nguồn trả phí.
