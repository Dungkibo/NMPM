# NMPM chạy sẵn trên Windows 64-bit

Giải nén toàn bộ ZIP vào một thư mục bạn có quyền ghi. Chạy `.\Mo-NMPM.cmd` hoặc bấm đúp **Mo-NMPM.cmd**. Nút mở một cửa sổ CMD riêng, chọn địa chỉ LAN nếu có và mở trang web.

Lần đầu, đăng ký tài khoản trên máy chạy NMPM rồi đăng nhập. Soạn bài và mở phiên tại trang quản lý. Báo cáo và Cài đặt AI nằm trong menu tài khoản. Điện thoại cùng mạng có thể quét QR khi giảng viên mở phiên.

Trong **Công cụ soạn bài**, chọn **Nhập PDF** để giữ nguyên bố cục từng trang slide (xuất từ PowerPoint, Google Slides hoặc Canva sang PDF, tối đa 40 trang) mà không cần cài PowerPoint hay LibreOffice. Ngoài ra vẫn có thể chọn **Nhập PowerPoint** (`.pptx`) để nhập văn bản, ảnh, biểu đồ dạng chỉnh sửa (và tự tận dụng LibreOffice nếu máy có cài sẵn). Chọn **Lưu bài** hoặc **Bắt đầu phiên** khi đã thấy slide trong phần xem trước.

Bấm **Kết thúc phiên** để lưu dữ liệu. Khi tài khoản chính hoặc giảng viên trên máy chủ kết thúc phiên, máy chủ và CMD của NMPM tự đóng sau khi các phiên đang dùng đều kết thúc. Mở lại cùng lệnh để xem báo cáo hoặc bắt đầu buổi mới. Các chế độ cùng dùng thư mục `data`.

Trên máy chủ, mở menu tài khoản chính và chọn **Sao lưu dữ liệu**. Để chuyển sang máy khác, giải nén một bản NMPM mới, mở `Mo-NMPM.cmd` rồi chọn **Khôi phục bản sao lưu** trước khi đăng ký tài khoản. Tệp chứa dữ liệu lớp học và thông tin đăng nhập đã băm. Lưu tệp ở nơi chỉ người quản trị truy cập.

Trong giờ học, dùng phím mũi tên trái/phải trên màn hình giảng viên. Nút **Toàn màn hình** nằm trên cửa sổ máy chiếu. Giảng viên mở **Phiếu cuối buổi** trong mục **Tương tác** và xem phản hồi trong báo cáo. Nếu điện thoại mất mạng khi nộp quiz, chờ kết nối lại rồi bấm **Thử lại** nếu biên nhận còn chờ.

Gói có sẵn Node.js, thư viện (gồm PDF.js để dựng slide PDF ngoại tuyến) và llama.cpp Windows x64, không cần đính kèm LibreOffice. Với mạng quản lý bởi trường hoặc cơ quan, điện thoại và máy giảng viên cần được phép truy cập lẫn nhau.

Trong **Cài đặt AI**, chọn **llama.cpp portable**. Bản Qwen 1.5B tải khoảng 1,12 GB và là lựa chọn mặc định khi đủ RAM. Bản 0.5B tải khoảng 491 MB. NMPM kiểm tra checksum và lưu model trong `data/models`. Từ lần sau AI local dùng được offline. 

Các nguồn trả phí gồm Ollama Cloud, OpenAI và OpenRouter. API key nhập trong giao diện chỉ dùng trong lần chạy máy chủ hiện tại. Nếu đã có Ollama riêng, có thể chọn nguồn đó trong cùng màn hình.
