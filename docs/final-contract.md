# Hợp đồng bàn giao: V28 sau hotfix

Phạm vi: source `master` sau PR #112, #113 và #114; đối chiếu code khi phiên bản thay đổi. Trang này không khẳng định trạng thái AWS hay kiểm thử trên một môi trường cụ thể. Source, migration và test là chuẩn cuối cùng khi có khác biệt.

## AI và thứ hạng

AI runtime cung cấp `GET /health` và các API nội bộ `POST /internal/cv/parse`, `/internal/recommendations`, `/internal/recommendations/indexed`, `/internal/candidate-rankings`; API nội bộ cần khóa dịch vụ. Backend không chuyển JWT người dùng cho AI. Metadata source: `tfidf-cosine-hybrid`, `english-global-idf-recommendation-v2`, `english-global-idf-candidate-ranking-v2`, `english-spacy-v2-skills-v1`. CV parser hỗ trợ tiếng Anh, độ tin cậy tối thiểu 0,65.

PRIMARY có kỹ năng: `0,5 × textScore + 0,5 × skillScore`; không có kỹ năng: điểm nội dung. FALLBACK: điểm kỹ năng, `textScore`/`overallScore` null. Backend kiểm tra kết quả và gán thứ hạng. Student dùng một giới hạn chung, PRIMARY trước FALLBACK; Company dùng giới hạn và hạng riêng cho hai nhóm. Không so sánh điểm giữa nhóm như một thang đo chung.

Global-IDF được trainer xây từ corpus; runtime dùng artifact đã xuất bản. Thay đổi corpus hoặc từ vựng có thể thay đổi kết quả mới. Không viết đè lịch sử hoặc tự làm mới snapshot CV khi tính điểm. Kỹ năng khớp/thiếu phản ánh giao và hiệu giữa kỹ năng canonical của CV với yêu cầu tin.

## Public Backend API

- `POST /api/auth/login`; API bảo vệ dùng Bearer JWT.
- `POST /api/students/me/recommendations/generate`, `GET /api/students/me/recommendation-runs`, `GET /api/students/me/recommendation-runs/{id}`, `GET /api/students/me/recommendation-results/latest`.
- `POST /api/jobs/{jobId}/apply`; `GET /api/students/me/applications` và các API ứng tuyển của công ty kiểm tra sở hữu.
- `POST` / `GET /api/companies/me/jobs/{jobId}/candidate-ranking-runs`, `GET .../{runId}`: nguồn ứng viên là đơn đủ điều kiện của tin và CV gắn với đơn, không phải toàn bộ hồ sơ.
- `GET /api/admin/dashboard` và `/api/admin/dashboard/records`: chỉ Admin; `fromDate`, `toDate`, metric, phân trang 1-based. Snapshot hiện trạng tách khỏi chỉ số theo thời gian; khoảng ngày dùng Việt Nam. `JOBS_PUBLIC` đòi hỏi tin ACTIVE, công ty VERIFIED và hạn phù hợp.
- `GET /api/skills` giữ tương thích; `GET /api/skills/canonical` cho tìm theo tên/alias và nhóm canonical trước phân trang. ID có thể null nếu canonical chỉ có trong catalog. Recruiter nhập kỹ năng trong payload tin; gửi duyệt cần ít nhất một kỹ năng. Kỹ năng chưa công bố không được dùng để xuất bản.

JSON API dùng `ApiResponse<T>`, danh sách phân trang public 1-based. Xem controller và DTO cho input, output và quyền chính xác. [API contract cũ](api-contract.md) có thông tin lịch sử; không áp các đoạn tiếng Việt NLP, endpoint nội bộ versioned hoặc 65/35 của bản cũ vào bản này.

## Moderation và dữ liệu

Company phải VERIFIED để gửi duyệt; trạng thái và quyền được Backend kiểm tra. Tự duyệt pilot tắt mặc định (`APP_JOB_MODERATION_ENABLED`), giới hạn theo `APP_JOB_MODERATION_PILOT_COMPANY_IDS`; rule rủi ro hoặc điều kiện không rõ chuyển duyệt tay. `expectedModerationEventId` bảo vệ vòng duyệt khỏi quyết định cũ. V28 thêm `job_moderation_events` với actor, lý do, trạng thái và thời gian.

Migrations V26 bổ sung snapshot NLP Job, V27 bổ sung `skills_hash` và index, V28 bổ sung moderation audit. Không sửa migration đã phát hành. DBML chụp schema PostgreSQL V28, còn tài liệu schema cũ là lịch sử; không tài liệu nào thay thế migration để khôi phục. Snapshot Dashboard tính trạng thái hiện thời; chỉ số theo kỳ dùng cột thời gian tương ứng như `created_at`, `published_at` hoặc `applied_at`.

## Khởi động và kiểm chứng

Làm theo [README](../README.md), [frontend README](../frontend/README.md) và [AI README](../ai-service/README.md); chạy trên database, volume và cổng riêng. Không dựa vào mật khẩu ví dụ trong tài liệu lịch sử. `docker-compose.yml` không chứa frontend service; overlay production bổ sung frontend/Nginx và điều chỉnh port. Kiểm tra `.env.example`, cấu hình runtime, secret và health của môi trường cụ thể trước khi sử dụng.

Kiểm thử có ý nghĩa phải nêu commit, công cụ, môi trường, số ca và kết quả. Báo cáo/benchmark cũ chỉ mô tả lần chạy của chúng. Khôi phục hoàn chỉnh cần database, upload, artifact AI và cấu hình bí mật được bảo vệ, không chỉ Git clone.
