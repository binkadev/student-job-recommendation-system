# Backend — Spring Boot

Backend quản lý JWT/RBAC, ownership, trạng thái tuyển dụng, PostgreSQL/Flyway, điều phối và kiểm tra phản hồi AI, gán thứ hạng và lịch sử. Source cần Java 21; PostgreSQL 17 và Docker cần cho integration test.

## Chạy và cấu hình

Từ gốc repository, cấu hình `.env` theo [.env.example](../.env.example), sau đó chạy `docker compose up -d --build postgres ai-service backend`. Compose yêu cầu `POSTGRES_PASSWORD` và `AI_INTERNAL_API_KEY`; Backend dùng cùng khóa AI nội bộ. CORS và JWT secret phải được thay bằng giá trị riêng phù hợp môi trường. Hướng dẫn tổng thể: [README](../README.md).

Đối với Backend chạy riêng, cấu hình datasource, `APP_JWT_SECRET`, `APP_AI_SERVICE_BASE_URL` và `APP_AI_SERVICE_INTERNAL_API_KEY` theo [application.yml](src/main/resources/application.yml) và profile. Không sử dụng thông tin đăng nhập ví dụ từ tài liệu lịch sử trên môi trường công khai. Profile dev có thể tạo dữ liệu demo; xem cấu hình và seeder trước khi trỏ vào database.

## Kiểm thử

```bash
./mvnw -B -ntp test
./mvnw -B -ntp clean verify
```

Lệnh thứ hai gồm integration lifecycle dùng Testcontainers, cần Docker. Các test cô lập không thay thế xác minh runtime của từng deployment. Windows có `mvnw.cmd`.

## Hợp đồng

Xem [hợp đồng bàn giao](../docs/final-contract.md), [AI README](../ai-service/README.md) và [migrations](src/main/resources/db/migration/). CV parser hiện hỗ trợ tiếng Anh; PRIMARY dùng 50:50 và FALLBACK dùng điểm kỹ năng khi điều kiện tương ứng được thỏa. Backend không chuyển JWT người dùng cho AI. API nội bộ AI được khóa bằng secret, không đưa secret vào log hoặc frontend.

Dashboard Admin có lọc ngày và drill-down; canonical skill search giữ API cũ; kỹ năng ngoài từ vựng bị chặn xuất bản. Tự kiểm duyệt là pilot tắt mặc định. Schema thực thi hiện tới V28; không sửa migration đã phát hành.
