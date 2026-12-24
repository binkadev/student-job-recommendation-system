# Giới hạn đã xác minh từ source

- Parser CV hiện xử lý tiếng Anh; CV không đủ điều kiện tiếng Anh bị từ chối phân tích. FALLBACK là đối sánh kỹ năng khi cặp CV/tin không đủ điều kiện so sánh tiếng Anh, không phải bằng chứng parser tiếng Việt đã được triển khai.
- Kỹ năng nhập tay ngoài catalog được lưu nhưng chặn xuất bản cho đến khi catalog và artifact được công bố đồng bộ. Snapshot CV cũ không tự có kỹ năng mới. Xem [quy trình](datn/v28-skill-vocabulary-release.md).
- PRIMARY và FALLBACK không có cùng thang đo. Trên pipeline tiếng Anh hiện tại, không bảo đảm cùng một tin có cả hai nhóm ứng viên.
- Không có OCR cho tài liệu scan chỉ chứa ảnh. Chất lượng extraction phụ thuộc văn bản và catalog.
- Kết quả điểm phụ thuộc corpus và model Global-IDF đang sử dụng; dữ liệu có nhãn đại diện và đánh giá chất lượng độc lập cần được chuẩn bị trước khi công bố chất lượng khuyến nghị.
- Tự kiểm duyệt là pilot tắt mặc định, chỉ áp dụng phạm vi cấu hình; rule không chứng minh một tin an toàn tuyệt đối.
- [DBML](database-erd.dbml) và một số tài liệu cũ là lịch sử, chưa phải biểu diễn đầy đủ migrations V1–V28. Xem [hợp đồng bàn giao](final-contract.md).
- Việc khôi phục CV, tài liệu xác minh, PostgreSQL và artifact trainer cần backup riêng; source Git không chứa dữ liệu vận hành. Không có bằng chứng khôi phục tại môi trường đích đồng nghĩa chưa xác nhận sẵn sàng decommission.
- Bằng chứng benchmark lịch sử không phải SLA hoặc kết quả hiệu năng AWS hiện tại. Quyền, tính riêng tư, cấu hình secret, monitoring và khả năng rollback cần được kiểm tra tại từng môi trường.
