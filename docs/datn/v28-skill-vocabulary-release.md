# V28 · Công bố kỹ năng do nhà tuyển dụng nhập

## Quy trình nghiệp vụ

Trong form tuyển dụng, tìm theo tên kỹ năng. Khi không có mục phù hợp, chọn **Thêm tên nhập tay** và lưu nháp hoặc gửi duyệt. Tên được ghi cùng tin trong PostgreSQL và có thể tìm lại ở tin tiếp theo. Nháp có thể để trống. Tin gửi duyệt cần ít nhất một kỹ năng.

Kỹ năng chưa được nhận diện làm tin chuyển vào hàng chờ. API giữ chốt xuất bản và màn hình kiểm duyệt nêu kỹ năng còn thiếu. Sau khi từ vựng đã công bố và AI có đủ artifact tương thích, Admin có thể duyệt ngay **chính tin đang chờ**. ID tin, ID kỹ năng, liên kết và các audit cũ vẫn dùng được. Thao tác này không cần nhập lại hoặc thay kỹ năng để đi qua chốt.

Đợt V28 bổ sung **Claude** và **Gitleaks**. Tên nhập trực tiếp Claude và các alias Claude Code, Claude AI, Anthropic Claude quy về `claude`. Trong văn bản, extractor nhận tên sản phẩm có ngữ cảnh như Claude Code, Claude AI hoặc Anthropic Claude. Tên người Claude đứng riêng không tạo bằng chứng kỹ năng. Gitleaks nhận diện theo tên sản phẩm.

## Công bố từ vựng tiếp theo

1. Xác nhận tên là kỹ năng có nghĩa, điều tra alias và từ dễ trùng trong CV. Kiểm tra tên chuẩn/alias đã tồn tại trong từ vựng hoặc nhiều dòng PostgreSQL. Dùng cùng tên chuẩn của kỹ năng đã lưu khi phù hợp để giữ ID. Nếu gặp nhiều dòng lịch sử cùng nghĩa, xem xét riêng trước khi công bố alias. Không ghép hay xóa skill ID tự động.
2. Bổ sung mục vào `ai-service/resources/skill_catalog.v1.json` rồi sao chép nguyên byte vào `backend/src/main/resources/ai/skill_catalog.v1.json`. Bài kiểm `packagedCatalogIsByteAndSemanticParityWithAiCatalog` khóa hai bản. Bổ sung ca dương tính và trường hợp dễ nhận diện sai. Bao review danh mục và bản build NLP.
3. Dùng cùng release source để build AI runtime, trainer và Backend. Danh mục mới đổi hash của spaCy, TF-IDF và index. Thuật toán Global-IDF, công thức 50:50, tier/rank và cách ghi snapshot giữ nguyên. Fit artifact bằng pipeline hiện hành có thể làm điểm lượt sinh mới thay đổi theo corpus hoặc từ vựng. Không tái xử lý CV trong lúc chấm điểm hoặc ghi đè kết quả đã lưu.
4. Tạo bundle trong volume mới trên staging, dùng corpus và chính sách bootstrap đã duyệt. Xác minh `current.json`, `nlpModelHash`, `skillCatalogHash`, `tfidfModelVersion`, index và các ca indexed/delta với cùng vectorizer. Không sửa hash của bundle cũ để vượt kiểm tra. Nếu dùng backfill, mặc định chỉ bổ sung snapshot Job thiếu. Không chạy cập nhật toàn bộ CV hoặc Job trong đợt này.
5. Sau phê duyệt AWS, tạm giữ thao tác ghi/duyệt, dừng trainer cũ. Khởi động AI với bundle mới và xác minh health/index, rồi mới đưa Backend cùng từ vựng vào phục vụ. Giữ bundle và image cũ cho rollback. Kiểm khớp name/ID trên job đang chờ, duyệt thử và đọc lại qua endpoint công khai bằng dữ liệu demo.

CV READY được lưu trước đợt công bố không tự có nhãn kỹ năng mới. Khi cần lấy bằng chứng mới, dùng chức năng phân tích CV theo yêu cầu hoặc tải bản CV mới. Kỹ năng khác chưa xuất bản từ vựng tiếp tục được lưu và chờ rà soát. Việc nhận diện mọi tên tự do ngay sau khi nhập sẽ cần một hợp đồng từ vựng động và kế hoạch quản lý phiên bản snapshot riêng.
