# JobRecommend — Hệ thống gợi ý việc làm cho sinh viên CNTT

JobRecommend kết nối sinh viên, doanh nghiệp và quản trị viên trong một quy trình tuyển dụng có kiểm duyệt. Hệ thống hỗ trợ quản lý CV, tìm việc, ứng tuyển và đối sánh dựa trên nội dung, với kết quả có thể giải thích bằng kỹ năng phù hợp và còn thiếu.

Đây là dự án tốt nghiệp. Tài liệu này mô tả mã trên nhánh `master` tại thời điểm bàn giao, không khẳng định mọi bản triển khai đang chạy cùng phiên bản hoặc đã sẵn sàng vận hành thương mại. [Bản phát hành V28.0.0](https://github.com/binkadev/student-job-recommendation-system/releases/tag/v28.0.0) có trước các hotfix Analytics và chọn kỹ năng canonical được hợp nhất sau đó.

## Chức năng

- **Khách:** xem và tìm kiếm tin, thông tin doanh nghiệp và thống kê công khai.
- **Sinh viên:** quản lý hồ sơ và kỹ năng; tải PDF/DOCX, phân tích CV; nhận gợi ý và xem lịch sử; lưu việc/tìm kiếm; ứng tuyển, theo dõi trạng thái, tin nhắn, lời mời, phỏng vấn và thông báo.
- **Doanh nghiệp:** quản lý hồ sơ và tài liệu xác minh; tạo, sửa nháp, gửi duyệt và quản lý tin; chọn hoặc nhập kỹ năng; quản lý đơn và CV, chạy xếp hạng ứng viên, lưu ứng viên, mời ứng tuyển và đặt lịch phỏng vấn.
- **Quản trị viên:** quản lý người dùng, xác minh doanh nghiệp, duyệt tin, xem đơn và thống kê. Dashboard hỗ trợ khoảng ngày Việt Nam, số liệu theo kỳ, trạng thái hiện tại và xem bản ghi chi tiết.

### Ba yêu cầu mở rộng

1. Dashboard Admin dùng `Asia/Ho_Chi_Minh` cho khoảng ngày. Tổng hiện trạng và số phát sinh theo kỳ được tách biệt; thống kê và danh sách chi tiết dùng cùng điều kiện. Tin `ACTIVE` không nhất thiết công khai: doanh nghiệp cũng phải được xác minh và tin chưa quá hạn.
2. Recruiter tìm theo tên hoặc alias, chọn kỹ năng canonical và nhập kỹ năng mới. Nháp có thể chưa có kỹ năng; gửi duyệt yêu cầu ít nhất một kỹ năng. Kỹ năng ngoài từ vựng AI được lưu nhưng chặn xuất bản cho đến khi danh mục và artifact tương thích được công bố. [Quy trình công bố](docs/datn/v28-skill-vocabulary-release.md).
3. Kiểm duyệt kết hợp có luật xác định và audit. Pilot tự duyệt **tắt mặc định**, chỉ áp dụng cho doanh nghiệp trong danh sách cấu hình và tin vượt các điều kiện; trường hợp rủi ro, không chắc chắn hoặc ngoài pilot chuyển duyệt tay. Không xem xác minh doanh nghiệp là bằng chứng duy nhất về an toàn.

## Kiến trúc

```mermaid
flowchart LR
    U[Khách / Sinh viên / Doanh nghiệp / Admin] --> F[React + TypeScript]
    F -->|HTTPS, REST, JWT| B[Spring Boot Backend]
    B -->|JPA, Flyway| P[(PostgreSQL 17)]
    B -->|API nội bộ, khóa dịch vụ| A[FastAPI AI Service]
    B --> C[(CV và tài liệu xác minh)]
    A --> M[(spaCy, Global-IDF, catalog)]
    T[Offline trainer] --> P
    T --> M
```

Backend là nguồn sự thật cho quyền, vòng đời nghiệp vụ, điều phối AI, kiểm tra kết quả, thứ hạng và lưu trữ. AI runtime tính toán không nhận JWT người dùng và không truy cập database trực tiếp. Offline trainer là tiến trình riêng tùy chọn; bản chạy và trainer có artifact và quyền khác nhau. Cấu hình Compose production bổ sung Nginx/frontend; file Compose cơ sở chạy PostgreSQL, Backend và AI.

| Thành phần | Công nghệ trong repository |
|---|---|
| Frontend | React 18, TypeScript 5.6, Vite 6, Tailwind CSS, React Router; Node 24 trong CI |
| Backend | Java 21, Spring Boot 3.5.16, Spring Security/JWT, JPA, Flyway, Maven |
| AI | Python 3.11.9, FastAPI, spaCy, scikit-learn, pdfplumber, python-docx |
| Lưu trữ | PostgreSQL 17, volume cho CV, tài liệu xác minh và model |
| Triển khai | Docker Compose; overlay production có Nginx, TLS cấu hình riêng |

## Quy trình tuyển dụng

Doanh nghiệp đăng ký → Admin xác minh → doanh nghiệp tạo nháp và gửi duyệt → Admin duyệt, hoặc pilot tự duyệt khi đủ điều kiện → sinh viên tìm việc, phân tích CV và ứng tuyển → doanh nghiệp xem đơn và xếp hạng. Quyền theo vai trò và sở hữu được Backend kiểm tra; thông báo và thay đổi trạng thái theo giao dịch nghiệp vụ. Đơn đang hoạt động không được nộp trùng; nộp lại chỉ được phép theo quy tắc trạng thái hiện hành.

## CV và đối sánh AI

CV được trích văn bản PDF/DOCX, kiểm tra ngôn ngữ, làm sạch và phân tích bằng pipeline spaCy cùng catalog kỹ năng/alias. Backend lưu snapshot phân tích `READY` gồm văn bản đã xử lý, kỹ năng, ngôn ngữ, độ tin cậy và phiên bản. AI dùng snapshot này khi chấm điểm; không tự phân tích lại CV trong lúc xếp hạng.

**Giới hạn hiện tại:** pipeline CV chấp nhận tiếng Anh với độ tin cậy ít nhất `0,65`; không mô tả phiên bản này là parser CV song ngữ. Tin không đủ điều kiện so sánh tiếng Anh có thể được đối sánh theo kỹ năng. Không có OCR cho CV scan chỉ chứa ảnh.

Global-IDF dùng TF-IDF và cosine similarity cho nội dung. Artifact bootstrap được dựng từ dữ liệu mẫu có trong repository; trainer tùy chọn cập nhật artifact theo corpus. Artifact được build lại hoặc corpus khác có thể làm điểm mới thay đổi; không suy ra điểm lịch sử thay đổi. Kỹ năng được canonical hóa trước khi tính độ phủ; kết quả trả kỹ năng khớp và thiếu.

- **PRIMARY:** CV và tin đủ điều kiện so sánh tiếng Anh. Khi tin có kỹ năng, `overallScore = 0,50 × textScore + 0,50 × skillScore`; nếu tin không khai báo kỹ năng, dùng điểm nội dung.
- **FALLBACK:** không đủ điều kiện so sánh nội dung tiếng Anh; `rankingScore = skillScore`, còn `textScore` và `overallScore` là `null`. Không so sánh trực tiếp điểm hai nhóm như cùng thang đo.
- **Gợi ý sinh viên:** Backend lọc tin hợp lệ, sinh một lượt cho CV đã chọn, ưu tiên PRIMARY trước FALLBACK trong giới hạn kết quả chung và lưu kết quả.
- **Xếp hạng doanh nghiệp:** chỉ xét đơn đủ điều kiện của tin thuộc doanh nghiệp, dùng CV gắn với đơn; Backend lưu kết quả và xếp hạng hai nhóm độc lập. Điểm là thông tin hỗ trợ, không phải quyết định tuyển dụng.

Trên phiên bản CV tiếng Anh hiện tại, các CV READY hợp lệ thường cùng đi vào một nhóm đối với một tin; không hứa có cả PRIMARY và FALLBACK trong mọi tin. [Chi tiết AI và artifact](ai-service/README.md).

## Cơ sở dữ liệu và bảo mật

Flyway migrations trong mã hiện tới **V28**; phiên bản triển khai thực tế phải đối chiếu `flyway_schema_history`. V28 thêm audit kiểm duyệt. [Sơ đồ DBML](docs/database-erd.dbml) mô tả 25 bảng và 42 quan hệ trong PostgreSQL cô lập sau V28; migration là nguồn có thẩm quyền cho constraint, index và khôi phục schema.

Backend dùng JWT, RBAC, kiểm tra sở hữu doanh nghiệp/sinh viên, validation, khóa và transaction cho các luồng liên quan. CV và tài liệu xác minh được giữ trong volume riêng. API trả `ApiResponse<T>` và phân trang 1-based; file CV được stream sau khi kiểm tra quyền. Không đưa mật khẩu, JWT, khóa API hay dữ liệu cá nhân vào Git.

## Chạy cục bộ

Yêu cầu Docker Engine/Desktop và Compose, Node 24 + npm cho frontend, Java 21/Maven Wrapper cho test Backend, Python 3.11 cho test AI. Các cổng mặc định phải còn trống. Dùng môi trường cô lập, không trỏ vào database hoặc volume production.

```bash
git clone https://github.com/binkadev/student-job-recommendation-system.git
cd student-job-recommendation-system
cp .env.example .env
# Chỉnh POSTGRES_PASSWORD, APP_JWT_SECRET và AI_INTERNAL_API_KEY thành giá trị local riêng.
docker compose up -d --build postgres ai-service backend
docker compose ps
cd frontend
npm ci
npm run dev
```

Trên PowerShell, dùng `Copy-Item .env.example .env` và `npm.cmd` nếu chính sách shell chặn `npm.ps1`. Frontend mặc định ở `http://localhost:5173`, proxy `/api` tới Backend `127.0.0.1:8080`; xem [frontend/.env.example](frontend/.env.example). Backend Swagger: `http://localhost:8080/swagger-ui.html`; AI health: `http://localhost:8000/health`. Kiểm tra health trước khi dùng. Không chạy trainer, xóa volume hoặc áp overlay production chỉ để khởi động demo.

Các biến quan trọng được liệt kê trong [.env.example](.env.example): `POSTGRES_*`, `APP_JWT_SECRET`, `AI_INTERNAL_API_KEY`, `APP_CORS_ALLOWED_ORIGINS`, cổng và giới hạn upload. Backend và AI phải dùng cùng khóa nội bộ; ví dụ trong template không được dùng làm bí mật production. Bộ seed và dữ liệu mẫu không thay thế dữ liệu vận hành hoặc bản sao lưu.

**Chỉ dùng profile `dev` trên máy cô lập:** profile này chạy `DataSeeder` và tạo tài khoản demo với mật khẩu cố định được ghi trong source. Không mở stack dev ra mạng công cộng hoặc dùng tài khoản seed trong production. Overlay production phải được cấu hình secret, CORS, TLS và xác minh độc lập.

## Kiểm thử và bằng chứng

```bash
cd frontend && npm ci && npm run test:run && npm run lint && npm run build
cd ../backend && ./mvnw -B -ntp clean verify
cd ../ai-service && python -m pip install --require-hashes -r requirements.lock && python -m pytest
```

Backend integration cần Docker/Testcontainers; chạy migration và E2E trên database cô lập. Các kết quả cần ghi kèm commit, thời gian, môi trường và phạm vi; không coi một bản build thành công là nghiệm thu toàn bộ production.

GitHub Actions trên merge commit `59d2d6d1` ghi nhận Backend CI, Frontend CI, Core Smoke CI và Container Images thành công ngày 22/12/2026. Đây là **bằng chứng lịch sử của commit đó**, không phải kết quả của mọi bản build sau này. [Lịch sử Actions](https://github.com/binkadev/student-job-recommendation-system/actions). Báo cáo V27/V28 có thể chứa đường dẫn tuyệt đối tới máy tác giả và không tự chứng minh các tệp đó còn sẵn.

Lượt bàn giao ngày 24/12/2026 trên worktree dựa trên `59d2d6d1` và bản cập nhật dependency frontend: frontend **590/590** test, lint và build đạt; Backend **169** test nhanh + **447** integration đạt trên Java 21/PostgreSQL 17 Testcontainers; AI **677** test đạt trong image Linux Python 3.11.9 dựng từ clone sạch. `npm audit` lúc kiểm tra báo 0 lỗ hổng. Các kết quả này không thay thế CI của commit release, E2E toàn bộ hay xác nhận AWS.

[Benchmark Backend lịch sử](docs/backend-performance-baseline.md) chạy ba lượt với 10 VU và 10.000 request cho mỗi endpoint trên máy i7-12700H; không phải benchmark của AWS hiện tại hoặc SLA. Chưa có đánh giá chất lượng xếp hạng chính thức trên tập dữ liệu đại diện được gán nhãn độc lập.

## Cấu trúc và tài liệu

```text
frontend/       React UI                 backend/       Spring Boot, Flyway
ai-service/     NLP, scoring, trainer    e2e/           Kiểm thử trình duyệt
docs/           Hợp đồng và lịch sử      performance/   Công cụ benchmark
deploy/         Cấu hình triển khai       scripts/       Công cụ vận hành/import
```

- [Chỉ mục tài liệu](docs/README.md) và [giới hạn](docs/known-limitations.md).
- [API](docs/api-contract.md), [schema](docs/database-schema.md), [ERD V28](docs/database-erd.dbml).
- [Hướng dẫn AI](ai-service/README.md), [công bố từ vựng](docs/datn/v28-skill-vocabulary-release.md), [Docker](docs/docker-core.md).
- [Bằng chứng V28 cô lập](docs/datn/v27-post-review-acceptance.md) và [báo cáo giao diện lịch sử](docs/NOVA_MOTION_V2_COMPLETION_REPORT.md).

Các báo cáo lịch sử giữ bối cảnh thời điểm viết; không mặc định mọi số liệu, tài khoản demo hoặc trạng thái triển khai trong đó còn hiệu lực. Phần việc tương lai gồm OCR, đánh giá bằng dữ liệu được phép và có nhãn, mở rộng ngôn ngữ và từ vựng theo hợp đồng đã review, quan sát vận hành và phục hồi có kiểm chứng.

## Người đóng góp

Git ghi nhận các tài khoản đóng góp **binkadev**, **Mar6-Dthi** và **bao2004pctnittt**. Lịch sử commit không đủ căn cứ để phân công đầy đủ trách nhiệm từng người; xem [contributors](https://github.com/binkadev/student-job-recommendation-system/graphs/contributors) để biết lịch sử đóng góp.
