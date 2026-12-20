# JOBRECOMMEND V27 — Báo cáo nghiệm thu sau phản biện

**Phạm vi** — triển khai trên `codex/v27-post-review`, xuất phát từ master V27 `319a4c4b9e03e5cbb3a62f758eedcdf125dd34cd`. Demo chạy trong project Docker `sjrs-post-review` với PostgreSQL, AI, Backend và Web riêng. Web dùng localhost 29000, Backend 29080, AI 29800, PostgreSQL 29532. Dữ liệu lưu ở các volume của project này. Master, bản portable V27, backup và AWS không bị thay đổi.

## Kết quả nghiệp vụ

| Hạng mục | Kết quả được xác minh |
|---|---|
| Admin Dashboard | Hai API Admin tổng hợp ở PostgreSQL và tra cứu chi tiết phân trang phía server. Chỉ số hiện tại độc lập với khoảng phát sinh. Khoảng một ngày nhận đúng dòng lúc 00:00 và 23:59:59.999999, loại dòng đầu ngày kế tiếp. Với 131 Job cùng trạng thái và cùng timestamp, hai trang có 100 và 31 dòng, không lặp ID. Các endpoint công khai giữ contract và quyền truy cập. |
| Thời gian | Mã V27 đặt JVM ở `Asia/Ho_Chi_Minh`. Đối chiếu thực tế cho thấy bản ghi Java lưu giờ Việt Nam vào cột `TIMESTAMP`, còn mặc định SQL theo timezone của session PostgreSQL. Đã đặt riêng PostgreSQL demo về múi giờ Việt Nam, xác minh hai đường ghi cùng quy ước, rồi dùng biên ngày địa phương nửa mở. Chrome ở `America/Los_Angeles` vẫn gửi cùng ngày Việt Nam và mở đúng bản ghi. |
| Kỹ năng | Recruiter tìm theo tên, chuyển trang hoặc nhập tên. Backend resolve canonical/alias và tái sử dụng upsert. Nháp rỗng lưu được, cả hai đường gửi thiếu kỹ năng bị chặn. Hai Company tạo cùng tên đồng thời chỉ sinh một dòng catalog. Gửi canonical và alias trùng trong một form bị từ chối và rollback. Tên mới ngoài từ vựng được lưu, hiển thị hạn chế và không cho xuất bản. Job có lịch sử không nhận thêm yêu cầu ngoài từ vựng. |
| Duyệt lai | Cờ mặc định tắt. Pilot chỉ bật cho Company demo ID 1. Luồng nội bộ giữ khóa Company → Job, ghi audit và thông báo cùng giao dịch, gọi AI sau commit. Tin đủ điều kiện đổi sang `ACTIVE`; tin không rõ đi duyệt tay. Test tranh chấp gửi và tranh chấp quyết định kiểm tra chỉ một thao tác thắng. Token vòng cũ hoặc legacy thiếu token ở vòng gửi lại trả 409. |
| Kiểm tra SQL demo | Job 18 có đúng một sự kiện `SYSTEM` và một thông báo, Job 17 vẫn `PENDING_APPROVAL` với `SKILL_VOCABULARY_PENDING` và không có thông báo duyệt. Job 16 có chuỗi số trông như thông tin liên hệ nên được đưa vào duyệt tay. Số khóa kỹ năng trùng, liên kết Job–Skill trùng và liên kết mồ côi đều bằng 0. [Bằng chứng SQL](<D:/workspaces/sjrs-v27-post-review-local/demo-final-sql.txt>) |
| Scoring | CV `READY`, Student Recommendation và Company Candidate Ranking được chạy qua HTTP với AI thật trước và sau migration. Browser kiểm công thức 50:50 cho PRIMARY. Bộ AI và Backend kiểm PRIMARY/FALLBACK, nullable scores, và parity indexed/delta. Các file triển khai scorer, Global IDF, catalog AI và pipeline phân tích CV không có thay đổi. [Điểm đọc lại từ SQL](<D:/workspaces/sjrs-v27-post-review-local/scoring-sql.txt>) |

## API và cơ sở dữ liệu

- Dashboard thêm `GET /api/admin/dashboard` và `GET /api/admin/dashboard/records`. Snapshot hiện tại, thống kê kỳ và chi tiết giữ scope Admin. Dùng 1-based pagination, sort thời điểm giảm dần và ID giảm dần. Hai phần Dashboard và kỹ năng không dùng migration riêng.
- Payload Job bổ sung `skills[].skillName` bên cạnh lựa chọn `skillId`, mỗi phần tử chỉ dùng một loại. Trả `aiSupported` cạnh kỹ năng. Khi submit chưa có kỹ năng trả 400; khi xuất bản còn kỹ năng ngoài từ vựng trả 409.
- V28 thêm duy nhất bảng `job_moderation_events`, FK và index đọc sự kiện mới nhất. Payload trạng thái bổ sung `expectedModerationEventId`. Trả metadata vòng duyệt cho Admin/Company owner. Client cũ còn đường duyệt tay cho vòng đầu. Việc thử lại vòng cũ không tạo thêm audit hoặc thông báo.
- PostgreSQL 17 cô lập nâng V27 → V28 thành công. Hash từng tập gồm 10 Job, 13 kỹ năng, 34 liên kết Job–Skill, 1 CV, 1 đơn, 10 kết quả Recommendation và 1 kết quả Candidate Ranking khớp trước/sau. Checksum Flyway V1–V27 cũng khớp. Hash được lấy trước khi chạy browser làm phát sinh fixture mới. [Trước V28](<D:/workspaces/sjrs-v27-post-review-local/v27-digests.txt>) · [Sau V28](<D:/workspaces/sjrs-v27-post-review-local/v28-before-pilot-digests.txt>)

## Kiểm thử thực tế

| Bộ kiểm thử | Kết quả |
|---|---|
| Backend `clean verify`, JDK 21 và PostgreSQL 17 Testcontainers | **612/612 đạt** gồm 167 unit/fast test và 445 integration test. Có 5 ca tích hợp kiểm duyệt mới, gồm cạnh tranh, stale cycle, thu hồi xác thực qua khóa Company và rollback ở cả audit lẫn thông báo. [Kết quả Backend](<D:/workspaces/sjrs-v27-post-review-local/backend-acceptance.log>) |
| Frontend Vitest | **583/583 đạt** trong 61 file. `npm run build` thành công, ảnh demo dùng bản build container. [Vitest](<D:/workspaces/sjrs-v27-post-review-local/full-frontend.log>) · [Build](<D:/workspaces/sjrs-v27-post-review-local/full-frontend-build.log>). ESLint các tệp UI/TypeScript thay đổi đạt. |
| AI Python 3.11 | **675/675 đạt**, bao gồm parity indexed/delta; `pip check` không có dependency lỗi. [Kết quả AI](<D:/workspaces/sjrs-v27-post-review-local/ai-final.log>) |
| Shadow Mode | **10/10 đạt** gồm 9 fixture có nhãn và 1 kiểm tra cấu hình. Sau đó mới bật pilot trong project Docker cô lập. |
| Playwright, Chrome thật | **8/8 đạt** gồm bốn ca vòng đời kiểm duyệt hiện có và bốn ca post-review. Có duyệt cạnh tranh, thu hồi xác thực, lọc ngày Việt Nam, nhập kỹ năng, hai luồng scoring và kết quả tự duyệt đọc lại từ Admin. [Kết quả browser](<D:/workspaces/sjrs-v27-post-review-local/browser-final.log>) |

Các fixture hồi quy cũ được cập nhật theo contract V27 đã chạy được về prefilter, tối đa một run đang xử lý mỗi Student, xóa file CV sau commit và các trường/route manifest AI. Không đổi riêng logic production CV hoặc AI để làm test đạt.

## Ảnh trước và sau

| Màn hình | Trước | Sau |
|---|---|---|
| Dashboard Admin | [V27](<D:/workspaces/sjrs-v27-post-review-local/before-admin-dashboard.png>) | [Bộ lọc ngày Việt Nam và drill-down](<D:/workspaces/sjrs-v27-post-review-local/after-admin-dashboard.png>) |
| Form Job Recruiter | [V27](<D:/workspaces/sjrs-v27-post-review-local/before-recruiter-skills.png>) | [Tìm kiếm, nhập kỹ năng và thông báo](<D:/workspaces/sjrs-v27-post-review-local/after-recruiter-skills.png>) |
| Quyết định kiểm duyệt | Luồng V27 chỉ có duyệt tay | [Admin đọc quyết định SYSTEM](<D:/workspaces/sjrs-v27-post-review-local/after-admin-moderation.png>) |

## Trình diễn và điểm nghiệm thu

1. Mở [demo cô lập](http://127.0.0.1:29000). Dùng tài khoản seed local `admin@example.com`, `company@example.com`, `student@example.com` với mật khẩu seed hiện hành trong DataSeeder.
2. Admin mở [Dashboard](http://127.0.0.1:29000/admin/dashboard), chọn Từ ngày–Đến ngày, bấm **Tin tạo mới**. Đổi khoảng ngày rồi so nhóm phát sinh với nhóm hiện tại.
3. Recruiter mở [form Job](http://127.0.0.1:29000/recruiter/jobs/create). Tìm Java, thử nhập một tên mới, lưu nháp hoặc gửi duyệt. Admin xem [tin đang chờ từ vựng](http://127.0.0.1:29000/admin/jobs/17/review). API trả 409 nếu cố xuất bản.
4. Mở [tin pilot đã tự duyệt](http://127.0.0.1:29000/admin/jobs/18) và [trang public của tin](http://127.0.0.1:29000/jobs/18). Muốn tạo thêm trong demo, lưu một nháp thực tập đầu tiên, có Java, mô tả và yêu cầu công việc, hạn còn hiệu lực, tiêu đề riêng và nội dung không có liên kết/kênh liên hệ ngoài. Sau đó mở chỉnh sửa và gửi duyệt.
5. Student mở [gợi ý việc làm](http://127.0.0.1:29000/candidate/jobs/recommended) với CV fixture đã phân tích. Recruiter có một đơn tổng hợp trên Job 10 để mở lại kết quả Candidate Ranking.

**Giới hạn còn lại** — Từ vựng thật sự mới cần một lần phát hành catalog được duyệt mới có thể dùng để đăng tin. Kết quả CV cũ không tự được trích lại. Pilot dùng quy tắc sàng lọc và chấp nhận đưa nhiều ca sang duyệt tay. Chuỗi số dài trong tiêu đề là một ví dụ false positive đã được quan sát ở demo. Dashboard ghi ngày theo quy ước Việt Nam đã xác minh trong V27 cô lập; dữ liệu nhập từ nguồn khác cần giữ cùng quy ước lưu. Dashboard có truy vấn chi tiết mới, còn danh sách quản lý Job cũ và trang Analytics vẫn là phạm vi riêng. Demo đang dùng Global-IDF bootstrap; parity indexed/delta được kiểm bằng bộ test, chưa đo tốc độ trên dữ liệu vận hành.

**Điểm nghiệm thu** — **9,3/10 cho bản cô lập**. Dashboard 9,4/10 theo kiểm tra ngày, SQL và quyền. Kỹ năng 9,3/10 theo kiểm tra trùng, rollback và chốt xuất bản. Duyệt lai 9,2/10 theo audit, cạnh tranh, Shadow và browser thật. Phần điểm trừ phản ánh giới hạn đã nêu, đặc biệt là từ vựng tĩnh, tập pilot nhỏ và chưa đo hiệu năng trên dữ liệu vận hành. Không phát hiện lỗi nghiệm thu nghiêm trọng về dữ liệu, quyền hoặc trạng thái trong các ca đã chạy.

## Danh sách tệp thay đổi

Các đường dẫn dưới đây tính từ gốc worktree.

- `ai-service/tests/test_api_cv_parse.py`
- `ai-service/tests/test_request_context.py`
- `backend/src/main/java/com/tttn/jobrecommendation/common/exception/ErrorCode.java`
- `backend/src/main/java/com/tttn/jobrecommendation/infrastructure/ai/skill/SkillCatalogCanonicalizer.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/application/repository/JobApplicationRepository.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/job/dto/request/CreateJobRequest.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/job/dto/request/JobSkillRequest.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/job/dto/request/UpdateJobRequest.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/job/dto/request/UpdateJobStatusRequest.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/job/dto/response/JobDetailResponse.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/job/dto/response/JobResponse.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/job/dto/response/JobSkillResponse.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/job/mapper/JobMapper.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/job/repository/JobModerationAuditRepository.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/job/repository/JobRepository.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/job/repository/JobSkillRepository.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/job/service/JobAutoModerationRules.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/job/service/JobModerationPolicy.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/job/service/JobPersistenceService.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/job/service/JobServiceImpl.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/skill/repository/SkillRepository.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/skill/service/impl/SkillServiceImpl.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/skill/service/SkillCatalogService.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/statistics/controller/AdminDashboardController.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/statistics/repository/AdminDashboardRepository.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/statistics/service/AdminDashboardMetric.java`
- `backend/src/main/java/com/tttn/jobrecommendation/modules/statistics/service/AdminDashboardService.java`
- `backend/src/main/resources/application.yml`
- `backend/src/main/resources/db/migration/V28__create_job_moderation_events.sql`
- `backend/src/test/java/com/tttn/jobrecommendation/integration/AdminDashboardApiIT.java`
- `backend/src/test/java/com/tttn/jobrecommendation/integration/AutomaticNotificationsApiIT.java`
- `backend/src/test/java/com/tttn/jobrecommendation/integration/CvAnalysisRecommendationApiIT.java`
- `backend/src/test/java/com/tttn/jobrecommendation/integration/CvDeleteFailureIT.java`
- `backend/src/test/java/com/tttn/jobrecommendation/integration/DatabaseAiContractV2MigrationIT.java`
- `backend/src/test/java/com/tttn/jobrecommendation/integration/DatabaseMigrationIT.java`
- `backend/src/test/java/com/tttn/jobrecommendation/integration/DatabaseRecommendationRankingV3MigrationIT.java`
- `backend/src/test/java/com/tttn/jobrecommendation/integration/JobAutoModerationApiIT.java`
- `backend/src/test/java/com/tttn/jobrecommendation/integration/JobModerationApiIT.java`
- `backend/src/test/java/com/tttn/jobrecommendation/integration/JobSkillSubmissionApiIT.java`
- `backend/src/test/java/com/tttn/jobrecommendation/integration/RecommendationRunListQueryCountIT.java`
- `backend/src/test/java/com/tttn/jobrecommendation/JobRecommendationApplicationTests.java`
- `backend/src/test/java/com/tttn/jobrecommendation/modules/job/service/JobAutoModerationRulesTest.java`
- `backend/src/test/java/com/tttn/jobrecommendation/modules/job/service/JobServicePreprocessHookTest.java`
- `docs/api-contract.md`
- `docs/database-schema.md`
- `docs/datn/v27-post-review-acceptance.md`
- `e2e/tests/moderation.spec.mjs`
- `e2e/tests/post-review.spec.mjs`
- `frontend/src/pages/admin/AdminDashboardPage.test.tsx`
- `frontend/src/pages/admin/AdminDashboardPage.tsx`
- `frontend/src/pages/admin/AdminJobsPage.tsx`
- `frontend/src/pages/recruiter/RecruiterJobModeration.test.tsx`
- `frontend/src/pages/recruiter/RecruiterJobsPage.tsx`
- `frontend/src/utils/apiErrors.ts`

Dừng tại cổng nghiệm thu của chủ dự án. Demo vẫn đang chạy trên localhost; nhánh chưa merge hoặc triển khai ra hệ thống đang vận hành.
