# Chỉ mục tài liệu JobRecommend

## Tài liệu hiện hành

- [README dự án](../README.md): kiến trúc, chức năng, giới hạn và khởi chạy.
- [Hợp đồng bàn giao sau bảo vệ](final-contract.md): API, AI, dữ liệu, kiểm duyệt và phạm vi kiểm chứng theo source V28 sau hotfix.
- [AI Service](../ai-service/README.md): parser tiếng Anh, Global-IDF và artifact.
- [Frontend](../frontend/README.md): cấu hình Vite và kiểm thử frontend.
- [Công bố từ vựng kỹ năng](datn/v28-skill-vocabulary-release.md): quy trình đồng bộ catalog, model và snapshot.
- [Giới hạn và điều kiện vận hành](known-limitations.md).
- [Migrations thực thi](../backend/src/main/resources/db/migration/) là nguồn schema; migration mới nhất trong mã là V28.

## Tài liệu lịch sử và tham khảo

Các tài liệu dưới đây giữ lại để truy nguyên thiết kế, API và kết quả tại thời điểm viết. Chúng có thể mô tả hợp đồng song ngữ, công thức cũ, đường dẫn máy local hoặc môi trường không còn tồn tại; không dùng như bằng chứng triển khai hiện tại:

- [API contract lịch sử](api-contract.md), [candidate ranking contract lịch sử](candidate-ranking-contract.md), [V3 migration contract lịch sử](recommendation-ranking-v3-contract.md).
- [Schema lịch sử](database-schema.md); [DBML V28](database-erd.dbml) được dựng từ PostgreSQL cô lập, đối chiếu migration trước khi dùng.
- [Docker core](docker-core.md), [container images](container-images.md), [runbook](runbook.md), [demo runbook](demo-runbook.md).
- [Bằng chứng V28 cô lập](datn/v27-post-review-acceptance.md), [NOVA MOTION V2](NOVA_MOTION_V2_COMPLETION_REPORT.md), [kiểm thử trước đây](final-verification.md).
- [Benchmark Backend lịch sử](backend-performance-baseline.md), [công cụ benchmark](../performance/README.md) và [đánh giá AI](../ai-service/evaluation/README.md).

Trạng thái CI, deployment, backup và chất lượng chỉ được khẳng định cho đúng commit và môi trường có bằng chứng. Không commit ảnh, log hoặc file chứa dữ liệu cá nhân hay bí mật.
