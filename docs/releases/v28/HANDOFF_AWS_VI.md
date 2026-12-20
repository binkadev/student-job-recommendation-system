# Bàn giao AWS JobRecommend V28 cho Bao

**Trạng thái:** bộ lệnh bàn giao, chờ Bao xác nhận máy AWS và quyền triển khai. Giao diện đã khóa theo RC. Thao tác staging, backup AWS, chuyển image, seed và nghiệm thu AWS chưa chạy từ workspace này.

## 1. Chốt nguồn và hạ tầng thực tế

- [PR #112](https://github.com/binkadev/student-job-recommendation-system/pull/112) đã merge. SHA phát hành là `89c2980b40a38726fa1f1c8e9642827083385dbe`. Mốc rollback GitHub V27 là `319a4c4b9e03e5cbb3a62f758eedcdf125dd34cd`. Bao xác minh digest và phiên bản V27 thật trên AWS trước khi dùng mốc rollback.
- [GitHub Release v28.0.0](https://github.com/binkadev/student-job-recommendation-system/releases/tag/v28.0.0) trỏ về SHA hợp nhất. Dùng GHCR Backend và AI theo digest đã kiểm nhãn revision của SHA này. Frontend và trainer build từ cùng SHA. Chờ CI trên master và xác nhận artifact trước khi đưa sang staging.
- Bao xác nhận URL TLS, Region/instance, cách truy cập được cấp phép, `LIVE_ROOT`, tên project Compose đang chạy, tệp env thực tế và override hiện hành. Dùng đúng Docker context đang phục vụ; tuyệt đối tránh tạo project khác rồi coi đó là môi trường đang chạy. Token, JWT, giấy tờ CV và tệp env phải nằm trong kênh riêng do Bao quản lý.
- Repo có `docker-compose.yml` + `docker-compose.prod.yml`, nginx HTTP/TLS, cron backup và AI bundle refresh. Overlay prod dự kiến cho host 2 vCPU/8 GB RAM. Giới hạn thường trực tổng khoảng 6.125 GiB (PostgreSQL, Backend, AI, frontend), thêm trainer 1.5 GiB nếu chạy trùng. Không suy từ các giới hạn này ra tài nguyên AWS thực tế. Đo CPU/RAM, filesystem chứa Docker, dung lượng image cũ+mới, snapshot/dump, headroom, tiến trình trainer/cron. Dừng triển khai nếu thiếu chỗ để giữ cả rollback và các volume hiện hành.

Trên máy Bao đã xác nhận và copy các script tới một đường dẫn riêng:

```bash
umask 077
export LIVE_ROOT=/duong/dan/compose-dang-chay
export PROJECT=TEN_COMPOSE_DANG_CHAY
export ENV_FILE=/duong/dan/env-do-bao-quan-ly
export AWS_URL=https://TEN-MIEN-DA-XAC-NHAN
# Nếu live có override thứ ba, chỉ định đúng tệp:
# export SITE_COMPOSE_FILE=/duong/dan/override.yml
bash aws-ops.sh preflight > preflight-private.txt
```

Preflight chỉ đọc: Git SHA nếu deploy bằng checkout, image ID/digest, volume, dung lượng, CPU/RAM, migration, tên biến cấu hình, hash model và public API. Xác minh log nginx tại một request công khai và ghi nhận URL trước khi gọi đó là AWS. Cấu hình phải giữ JWT của phiên hiện có, CORS đúng hostname, liên kết secret AI giữa Backend và AI, TLS, chỉ public nginx, đường dẫn CV/verification và model bundle đúng volume.

### Múi giờ và dữ liệu có trước

Dashboard đọc cột `timestamp without time zone` với biên giờ tường Việt Nam. Backend đặt múi giờ JVM trong entry point, nhưng điều này không chứng minh các bản ghi PostgreSQL mặc định `CURRENT_TIMESTAMP`, các importer hoặc dữ liệu AWS cũ đều dùng giờ Việt Nam. Hai Compose mặc định chưa đặt timezone PostgreSQL rõ ràng. Bao phải so mẫu audit hoặc log HTTP UTC có giờ tuyệt đối với bản ghi đã biết, gồm quanh 00:00 giờ Việt Nam. Kiểm đồng thời dữ liệu sinh từ Java và SQL. Nếu thấy UTC hoặc quy ước lẫn nhau, giữ cổng triển khai đóng và lập lộ trình sửa có phạm vi, dry-run trên bản restore. Không đổi giờ của toàn bộ dữ liệu lịch sử dựa trên một phép suy đoán.

## 2. Bản sao và diễn tập hoàn nguyên

Chạy trong khung bảo trì được Bao duyệt, tạm dừng thao tác ghi ứng dụng và trainer/import trong lúc chụp cùng mốc PostgreSQL và file. Không dừng PostgreSQL trước `pg_dump`. Dùng kho khôi phục riêng của AWS có phân quyền, mã hóa, TTL phù hợp và phiên bản đối tượng. Không tải về Desktop đang thiếu dung lượng.

```bash
export OPERATOR_APPROVED_CAPTURE="$PROJECT"
export AWS_RECOVERY_DIR=/kho-phuc-hoi-rieng/v28-YYYYMMDD-HHMM
bash aws-ops.sh capture
# Đẩy bộ bốn archive, checksum và manifest rollback lên bucket riêng đã duyệt.
# Kiểm từng S3 object bằng head-object và ghi VersionId, kích cỡ, retention.
export RESTORE_POSTGRES_IMAGE=postgres@sha256:DIGEST_PG_DA_GHI_NHAN
export PROOF_INSTANCE=sjrs-v28-restore-20261222
bash aws-restore-proof.sh > restore-private.txt
```

Script thử restore tạo một container PostgreSQL không có mạng công khai và named volume mới. So số dòng và fingerprint dữ liệu với mốc chụp, sau đó dựng staging riêng để giải nén file CV/giấy tờ và model bundle vào **volume staging**, giữ đúng chủ sở hữu và quyền đọc cần thiết. Thử đăng nhập bằng tài khoản do Bao quản lý, tải file CV bằng chủ sở hữu, từ chối truy cập chéo, kiểm digest model và chạy một gợi ý thật. Ghi mã snapshot/VersionId, điểm phục hồi, thời gian restore, image ID và người nghiệm thu vào bằng chứng riêng. Bản dump nhất quán của PostgreSQL không bao gồm volume file. Nếu dùng EBS snapshot, chờ trạng thái hoàn tất và kiểm phục hồi volume mới. [PostgreSQL pg_dump](https://www.postgresql.org/docs/17/app-pgdump.html) · [AWS EBS snapshots](https://docs.aws.amazon.com/ebs/latest/userguide/ebs-creating-snapshot.html)

## 3. Triển khai V28 sau khi được Bao cho phép

1. Xác minh image backend GHCR theo **digest immutable** và nhãn revision đúng SHA hợp nhất. Build frontend từ cùng SHA trong checkout sạch với `VITE_API_BASE_URL=/api`, đính nhãn `org.opencontainers.image.revision`. Giữ bốn image cũ theo digest. **Không tái dùng bundle V27** cho từ vựng Claude/Gitleaks. Build AI và trainer từ đúng release SHA rồi sinh bundle Global-IDF với quy trình hiện hữu trên volume mới, dùng corpus/chính sách bootstrap đã xác nhận. Chạy dry-run trên compose staging riêng, kiểm model hash, catalog hash, trainer và `indexVersion` từ `/health`. Giữ volume cũ cho rollback. Không chạy profile trainer trong cửa sổ chuyển phiên bản.
2. Trên bản restore staging từ V27, chạy V28, bắt Flyway áp dụng V28 đúng một lần. Đối chiếu checksum V1–V27, số bản ghi và fingerprint trước/sau. Kiểm backend role guards, trạng thái audit, tải CV, gợi ý/xếp hạng và Dashboard. Xác thực cả cấu hình prod và timezone.
3. Với chứng cứ restore đã ký và giờ bảo trì, nạp image đã xác minh, đặt biến dưới đây, mở script với exact project identity và volume cũ. Reload nginx bằng cách tái tạo container frontend, giữ bind mount chứng chỉ và config phù hợp. Pilot mặc định tắt. Không chạy `down --volumes`, `flyway clean`, sửa Flyway history, tái tạo DB hoặc phục hồi cơ sở dữ liệu demo cục bộ vào AWS.

```bash
export MERGED_SHA=SHA_40_KY_TU_TU_GITHUB
export OPERATOR_APPROVED_RELEASE="$MERGED_SHA"
export RESTORE_EVIDENCE=/kho-rieng/bien-ban-restore-da-ky
export V28_BACKEND_IMAGE=ghcr.io/binkadev/student-job-recommendation-system-backend@sha256:DIGEST_DA_XAC_MINH
export V28_FRONTEND_IMAGE=student-job-recommendation-frontend:v28-SHA_DA_XAC_MINH
export V28_AI_IMAGE=ghcr.io/binkadev/student-job-recommendation-system-ai-service@sha256:DIGEST_DA_XAC_MINH
export V28_TRAINER_IMAGE=student-job-recommendation-ai-trainer:v28-SHA_DA_XAC_MINH
export V28_MODEL_VOLUME=VOLUME_RIENG_DA_BUILD_DUNG_TU_VUNG
export V28_INDEX_VERSION=INDEX_VERSION_DA_XAC_NHAN_O_STAGING
export V28_IMAGE_OVERRIDE=/duong/tuyet/doi/aws-v28-pins.example.yml
bash aws-ops.sh deploy
```

Pin SHA từng container, kiểm digest sau chuyển, thử liên kết đúng volume và truyền journal trước/sau vào biên bản AWS. Bộ lệnh cần Bash, Python 3, curl và Compose v2. Script chuyển AI và kiểm index staged trước khi vào Backend/frontend, `--no-deps --no-build --pull never`. PostgreSQL và volume CV không bị tạo mới bởi thao tác này. Model volume mới được chỉ định rõ. [Docker Compose production](https://docs.docker.com/compose/how-tos/production/) · [Options của docker compose up](https://docs.docker.com/reference/cli/docker/compose/up/)

### Rollback

Nếu V28 chưa chạy Flyway, đổi override về các image đã chụp, chạy Compose theo cùng project và kiểm lại public/role/CV. Nếu Flyway đã lên V28, **không mặc định** image V27 sẽ chạy với schema mới. Ưu tiên thử tương thích trên bản clone riêng; nếu chưa chứng minh được, khôi phục DB và file cùng mốc vào volume mới, chạy stack V27 cô lập, xác minh rồi mới chuyển lưu lượng dưới quyền Bao. Giữ EBS/DB V28 để phân tích và xử lý các ghi sau mốc theo RPO do chủ dự án chấp nhận. Không rollback bằng cách xóa bảng audit, ghi đè dữ liệu hiện tại hoặc xóa V28 khỏi Flyway history.

## 4. Dữ liệu bảo vệ, chỉ bổ sung namespace mới

1. Chạy `node seed-defense.mjs plan` để kiểm danh sách 26 tin tháng 7–12. Tạo CV tiếng Anh giả lập bằng `python make-test-cv.py`. Dùng đúng tài khoản Admin AWS đã có phép; không chỉnh tài khoản đang dùng. Kiểm dữ liệu đã có theo nhóm chức năng để giữ kịch bản đã duyệt và chỉ bổ sung phần thiếu. Dùng một namespace đã được Bao xác nhận cùng tệp journal trên kho riêng.
2. Chạy ở staging trước. Mỗi lệnh ghi có khóa và journal. Nếu ghi timeout hoặc tiến trình chết giữa chừng, script dừng tại khóa thao tác. Dò bản ghi theo đối tượng, namespace và actor trong môi trường đích, đối chiếu ID và xác nhận journal dưới quyền Bao rồi mới chạy tiếp. Không thử lại POST khi chưa rõ kết quả. Không tạo trùng quản trị viên, dùng ID thật từ API.
3. Nhóm tháng 12/23 05:30 bị bỏ qua cho đến khi qua đủ một giờ thực. Chạy tiếp cùng journal lúc 06:30 trở đi nếu cửa sổ vận hành cho phép. Các chức năng hiện hành gồm công ty chờ/xác thực, vòng đời tin đủ trạng thái, kỹ năng hỗ trợ/không hỗ trợ, CV tiếng Anh READY, lưu tin/tìm kiếm, lưu ứng viên, đơn và trạng thái, phỏng vấn/lời mời, hội thoại và thông báo. Gợi ý và xếp hạng chạy qua pipeline thật. Nếu corpus live chặn một tin demo khỏi giới hạn trả về, tìm lịch sử đã lưu và cấu hình kịch bản trình diễn bằng bản ghi đủ điều kiện; không chỉnh điểm.
4. `make-demo-history.mjs` chuyển manifest an toàn thành transaction giới hạn theo ID, tên tin, công ty và trạng thái audit. Chỉ định đúng database và dry-run trước. Công ty và hai nhóm timestamp tin/audit thuộc namespace được chiếu về ngày lịch sử; kết quả AI, CV snapshot, thông báo/đơn thực tạo qua API giữ mốc phát sinh. Chỉ bật commit khi Bao duyệt diff preview và có điểm restore đã kiểm. Bản ghi đang hoạt động bên ngoài namespace giữ nguyên.
5. Bật pilot riêng cho công ty tổng hợp bằng override và chạy `pilot` với chủ công ty đúng ID từ manifest. Script xác nhận `AUTO_APPROVED_V1` và đúng một thông báo. Tắt pilot ngay sau nghiệm thu, hoặc chỉ bật trong khung trình diễn đã thống nhất với Bao.

```bash
node seed-defense.mjs plan
python make-test-cv.py
export DEFENSE_BASE_URL="$AWS_URL"
export DEFENSE_NAMESPACE=v28-defense-202612
export DEFENSE_OPERATOR_APPROVAL=TEN-MIEN-DA-XAC-NHAN/v28-defense-202612
export DEFENSE_JOURNAL=/kho-rieng/v28-defense.json
export DEFENSE_ENGLISH_CV="$PWD/synthetic-english-cv.pdf"
# DEFENSE_ADMIN_EMAIL và DEFENSE_ADMIN_PASSWORD lấy từ kho secret của Bao
node seed-defense.mjs seed
node make-demo-history.mjs "$DEFENSE_JOURNAL.public.json" > demo-history.sql
# Trên target PostgreSQL, dry-run mặc định rollback:
psql -X -v expected_db="$POSTGRES_DB" -f demo-history.sql
# Sau phê duyệt của Bao và so kết quả dry-run:
psql -X -v expected_db="$POSTGRES_DB" -v apply_history=true -f demo-history.sql
```

## 5. Nghiệm thu trên AWS và kịch bản 07:00 ngày 23/12/2026

- Qua Chrome tại HTTPS URL thật, dùng Guest kiểm tin công khai và chặn CV riêng. Student tải CV, kiểm READY, PRIMARY 50:50 và FALLBACK kỹ năng/điểm văn bản rỗng, ứng tuyển và xem thông báo. Recruiter tìm Claude và Gitleaks, tạo thủ công nếu chưa có trong PostgreSQL, lưu tin, tìm lại cùng skill ID rồi gửi duyệt. Admin duyệt và Guest đọc tin đã xuất bản. Không xóa danh mục có sẵn để dựng lại tình huống. Nếu đã có kỹ năng, dùng bước tái sử dụng trên AWS và dùng ảnh/nhật ký cô lập để trình bày lần tạo mới. Dùng CV tiếng Anh có cụm Claude Code và Gitleaks để kiểm PRIMARY/FALLBACK và xếp hạng. Admin kiểm khoảng ngày Vietnam, drill-down/phân trang, duyệt thường và pilot đúng quyền. Kết quả được ghi với SHA runtime, UTC timestamp, request ID và URL đã xác thực; không ghi token.
- Chạy oracle read-only khi không có ghi đồng thời, dùng ngày hệ thống của JVM AWS đúng với public API:
  `psql -X -v from_date=2026-07-01 -v to_date=2026-12-23 -v public_today=2026-12-23 -v page=1 -v size=20 -f aws-dashboard-oracle.sql`.
  So JSON theo metric, ID, thứ tự, số bản ghi, đồ thị và ACTIVE/public. Xác minh trạng thái và bản ghi ít nhất hai trang; dùng 01/07, ngày rỗng, ngày giao tháng và 23/12. Kỳ tới ngày 23/12 chỉ hợp lệ khi đã đến ngày đó ở Việt Nam.
- Thử tải nhẹ với truy cập đọc public/dashboard, ghi số mẫu, p50/p95, lỗi HTTP, CPU/RAM và free bytes. Chạy gợi ý/xếp hạng riêng để đo model cold/warm, rồi chạy lại health. Không lấy kết quả local làm kết quả AWS hay bắn load trên phiên người dùng ngoài cửa sổ Bao duyệt.
- 07:00 ICT = 00:00 UTC ngày 23/12. Trước bảo vệ: kiểm health, NTP/timezone, dung lượng và background trainer; chốt tệp bản ghi từ manifest; ưu tiên mở Dashboard, tin pending theo kỹ năng, pilot an toàn và gợi ý/ranking. Không đặt đồng hồ AWS production. Nếu cần diễn tập đồng hồ, chỉ làm trên staging.
- Bảng bàn giao riêng của Bao cần ghi **URL chính thức**, tên tài khoản Guest/Student/Company/Admin (không ghi mật khẩu trên PR), ID CV, ID hai tin PRIMARY/FALLBACK, ID tin chờ duyệt có skill chưa hỗ trợ, ID tin pilot, ID đơn/candidate run, ID lịch phỏng vấn và URL drill-down. Lấy ID từ manifest/API AWS. Chưa dùng số ID local làm ID AWS.

Xem [quy trình công bố từ vựng trong PR #112](https://github.com/binkadev/student-job-recommendation-system/blob/codex/v27-post-review/docs/datn/v28-skill-vocabulary-release.md) cho ca Claude/Gitleaks và đợt công bố tên tiếp theo.

## Bổ sung cho release v28.0.0

- [Manifest demo 07:00 ICT](https://github.com/binkadev/student-job-recommendation-system/releases/download/v28.0.0/manifest-0700.json) là kế hoạch giả lập, gồm 96 sinh viên, 80 CV tiếng Anh, 20 công ty, 176 tin và 324 lượt ứng tuyển. Chỉ đưa sự kiện đến hạn vào quy trình staging. Đối chiếu phần hiện có trên AWS và giữ nguyên dữ liệu ngoài namespace. Seeder lát cắt 26 tin đã bàn giao. Ánh xạ lịch sử cho toàn bộ đồ thị phải được chứng minh trên staging trước khi nhập AWS.
- Áp dụng Flyway V28 đúng một lần trên bản restore staging. So checksum V1–V27, audit mới, dữ liệu trước/sau, quyền, múi giờ và bundle Global-IDF/index của đúng image phát hành. Giữ image và bundle V27 cùng PostgreSQL/uploads ở cùng mốc phục hồi.
- Khi cần rollback sau Flyway, chỉ chạy V27 trên schema mới nếu staging đã chứng minh tương thích. Nếu chưa, phục hồi PostgreSQL, uploads và AI vào volume mới, chạy V27 cô lập và kiểm trước khi chuyển lưu lượng. Giữ dữ liệu V28 để đối chiếu.
- AWS chờ quyền truy cập do người vận hành cấp, bản sao có bằng chứng restore và nghiệm thu staging. Việc merge và gắn tag chưa cấp quyền deploy hoặc ghi dữ liệu AWS.