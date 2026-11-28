# Tiến độ dự án

> File này là nguồn sự thật để tiếp tục công việc sau khi context bị làm mới. Cập nhật cuối mỗi phiên.

## Phiên 1 — 2026-10-24 — Foundation + Product Master + Inventory Core

### Môi trường đã dựng
* Repo trống → monorepo pnpm: `apps/api` (NestJS 11, Prisma 6.19, PostgreSQL 16, Redis), `apps/web` (React 18, Vite, AntD 5), `packages/shared` (permission catalogue, enums, build CJS).
* Máy dev: PostgreSQL 16 cài qua Homebrew (role `erp`/`erp`, DB `retail_erp` + `retail_erp_test`), Redis có sẵn, **không có Docker** → `docker-compose.yml`, Dockerfile, nginx, backup service, CI workflow đã viết nhưng **chưa chạy thử**.
* Migration đầu tiên: `apps/api/prisma/migrations/20261024042757_init` (33 bảng). Seed: `pnpm --filter @erp/api prisma:seed` → tenant `demo` (admin/thukho/thungan – `Admin@123`), 5 sản phẩm / 7 biến thể, 2 chi nhánh, 2 kho. Sau seed đã tạo thêm qua API thật: phiếu nhập NK000001 (7 dòng, 43.800.000đ) và phiếu xuất hủy XK000001.

### Đã code (backend)
| Khu vực | Nội dung |
|---|---|
| Infra | Prisma tenant-scope extension (`infra/prisma/tenant-extension.ts`), CLS request context, `AuditService`, `NumberingService` (sequence `FOR UPDATE`, reset NEVER/YEARLY/MONTHLY), `IdempotencyInterceptor` (`Idempotency-Key`, replay + header `Idempotent-Replayed`), `OutboxService` (ghi trong transaction, poller `SKIP LOCKED`, backoff, FAILED sau 10 lần), `AccessService` (chi nhánh/kho), Redis client, global exception filter với mã lỗi nghiệp vụ, Swagger `/api/docs` |
| Auth | `register-tenant` (tenant + settings + chi nhánh + kho + 4 role mặc định + owner), `login` (bcrypt, login_history), `refresh` (xoay vòng, phát hiện tái sử dụng → thu hồi cả họ token), `logout`, `me`, `change-password`; guard JWT + guard permission; throttling (tắt khi NODE_ENV=test) |
| Tổ chức | Branches, Warehouses (kho mặc định, chặn ngừng kho còn tồn), Users (role/chi nhánh/kho, khóa, reset mật khẩu, bảo vệ owner/self), Roles (catalogue permission theo nhóm, role hệ thống read-only), Settings (validate theo key) + Sequences, Audit logs + Login history |
| Hàng hóa | Categories (cây, chống vòng), Brands, Units, **Uploads** (`POST /uploads/images` nhiều ảnh, kiểm tra chữ ký tệp, lưu `UPLOAD_DIR/products/<tenant>/`, phục vụ tĩnh `/uploads`, xóa theo tenant), Products (nhiều ảnh có thứ tự, ảnh đầu là đại diện, mã tự động, biến thể từ thuộc tính, đơn vị quy đổi, combo, lô, tồn đầu kỳ → phiếu nhập OPENING, lọc tồn low/out/in/over bằng field reference, tìm nhanh, tra barcode kể cả barcode đơn vị, ẩn giá vốn theo quyền, xóa cứng chỉ khi chưa dùng), Excel export/import/template (exceljs), Price books (CRUD + items) |
| Kho | `StockEngineService.apply()` – nơi duy nhất đổi tồn: khóa variant → khóa/khởi tạo balance → kiểm tra âm kho → cập nhật balance → movement (balance_after) → cost ledger (AVG) → cập nhật `cost_price`/`on_hand_total`; Documents RECEIPT/ISSUE/ADJUSTMENT (nháp → ghi sổ → hủy bằng REVERSAL; optimistic `version`; ADJUSTMENT tính chênh lệch theo tồn tại thời điểm ghi sổ), balances/summary/movements/reservations/reconcile, dashboard overview |

### Đã test (kết quả thực tế)
Lệnh: `pnpm --filter @erp/api test` (2026-10-24, lần cuối sau khi thêm upload ảnh) → **10 suites, 63 tests pass** (13 unit + 50 integration trên PostgreSQL thật, ~12 giây). Typecheck và ESLint API/web: 0 lỗi.
Các kịch bản bắt buộc trong đề bài đã có test pass:
* Hai nhân viên cùng bán sản phẩm cuối cùng → đúng 1 thành công (T-024, thêm 20 request song song / 10 tồn).
* Nhập hàng gửi request trùng → 1 chứng từ, lần 2 replay (T-025); cùng key khác payload → 409 (T-026).
* Phiếu nhập bị hủy → movements đảo, tồn & giá vốn về cũ, không hủy lần 2, chặn khi hàng đã xuất bớt (T-027, T-028).
* Kiểm kho trong khi vẫn bán → điều chỉnh dùng tồn hệ thống tại lúc ghi sổ (T-031).
* Giới hạn quyền chi nhánh → 403 `BRANCH_ACCESS_DENIED`, danh sách lọc theo chi nhánh (T-006).
* Phục hồi sau transaction thất bại → dòng lỗi làm rollback toàn phiếu, không có balance/movement lẻ (T-022, T-030).
* Cô lập tenant (T-004), RBAC (T-005), refresh token (T-002), đối soát ledger (T-033), giữ tồn (T-034), audit + outbox (T-040/041).
Chưa có test: trả hàng nhiều lần, thanh toán nhiều lần, công nợ, đổi bảng giá sau khi bán (các module chưa triển khai).


### Review độc lập & các lỗi đã vá trong phiên (test hồi quy T-070..T-078)
Một agent review đọc toàn bộ `apps/api` sau khi test xanh và tìm ra các lỗi mà bộ test ban đầu chưa phủ; tất cả đã được sửa và có test:
| Mức | Lỗi | Sửa |
|---|---|---|
| HIGH | Tham số `warehouseId`/`branchId` của người dùng ghi đè điều kiện phạm vi (spread cùng key) → user bị giới hạn chi nhánh xem được tồn/phiếu của chi nhánh khác | Ghép phạm vi bằng `AND` ở mọi API danh sách/tổng hợp; `products?warehouseId` và dashboard cũng kiểm tra quyền |
| HIGH | Phiếu điều chỉnh đọc "tồn hệ thống" trước khi khóa hàng → bán chen ngang làm tồn cuối ≠ số đếm | `lockedOnHand()` đọc sau khi giữ khóa variant → balance, cùng thứ tự với `apply()` |
| MED | Giữ tồn nhận `batchId` bất kỳ (kể cả tenant khác), tạo dòng balance "ma"; giải phóng không kiểm tra quyền kho | Dùng chung `lockAndValidateVariant()` với engine; `release` gọi `assertWarehouse` |
| MED | Ghi sổ/hủy/xóa phiếu chỉ kiểm tra chi nhánh, bỏ qua giới hạn kho của người dùng | `lockDoc` kiểm tra cả kho (trong transaction) |
| MED | Idempotency: lỗi lưu phản hồi sau khi handler đã commit làm xóa khóa → retry ghi sổ 2 lần; khóa không hết hạn; khóa dùng chung giữa người dùng | Chỉ xóa khóa khi handler lỗi; khóa theo (tenant, user, route); dọn khóa hết hạn trước khi chèn |
| MED | Xuất kho/đảo phiếu không xét `reserved` → giữ tồn vô nghĩa | Kiểm tra `on_hand − reserved` (BR-25 cập nhật) |
| MED | Refresh token xoay vòng không nguyên tử (2 request đồng thời đều thành công); tenant bị tạm ngưng vẫn refresh được; chấp nhận token qua query string | `updateMany … WHERE revoked_at IS NULL` phải trả 1 dòng, nếu không thu hồi cả họ; kiểm tra trạng thái tenant; bỏ token qua query |
| MED | Bảng giá nhận `branchIds` của tenant khác (nested create không qua extension) | Đếm chi nhánh trong tenant trước khi ghi |
| LOW | Nhiều trường ngày/enum/số không validate → 500; số âm, `1e5`, thuế 999, combo SL 0, padding 99; Excel import bỏ qua validator; barcode không trim; `localeCompare` khi sắp thứ tự khóa | Decorator `IsDecimalStr` (min/max/positive), `IsISO8601`, `IsIn(MOVEMENT_TYPES)`, trim, validate DTO khi import, so sánh chuỗi thuần |
Chưa sửa (ghi nhận): `apply()` vẫn cho nhập/xuất hàng đã ngừng kinh doanh (chủ ý: để xả tồn); SKU phân biệt hoa/thường; chưa có job dọn `idempotency_keys` hết hạn (hiện dọn theo key khi dùng lại).

### Frontend (`apps/web`, 32 file, ~2.200 dòng) — typecheck ✅ · lint ✅ · build ✅ (antd chunk 1,3 MB / 414 kB gzip)
Giao diện theo bố cục KiotViet: header xanh với menu ngang (Tổng quan · Hàng hóa · Giao dịch · Đối tác · Nhân viên · Sổ quỹ · Báo cáo; mục chưa có hiển thị "Sắp ra mắt"), chọn chi nhánh, nút "Bán hàng" (chờ POS), menu người dùng; trang danh sách có panel lọc bên trái, bảng có checkbox, phân trang, dòng mở rộng với tab chi tiết.
| Màn hình | Route | Đã kiểm tra trên trình duyệt (2026-10-24) |
|---|---|---|
| Đăng nhập + đăng ký gian hàng, đổi mật khẩu | `/login` | ✅ login demo/admin, thungan; refresh token tự động khi 401 |
| Tổng quan | `/` | ✅ số liệu thật từ `/dashboard/overview` (5 hàng, 7/7 SKU, 208 đơn vị, 42,6 triệu), biểu đồ phiếu 7 ngày, phiếu & biến động gần đây |
| Hàng hóa (lọc nhóm/thương hiệu/loại/trạng thái/tồn, tab Thông tin / Thẻ kho / Tồn kho, Cập nhật / Ngừng KD / Xóa, Import/Export Excel) | `/products` | ✅ tạo SP000006 qua modal (barcode, tồn min, tồn đầu kỳ → NK000002), sửa qua PATCH |
| Phiếu kho: danh sách + chi tiết (Ghi sổ / Hủy / Sửa / Xóa / In) | `/inventory/documents` | ✅ NK000003 ghi sổ từ editor, chi tiết hiện dòng + bút toán |
| Editor phiếu nhập/xuất/điều chỉnh (tìm hàng, quét barcode Enter, lô, F3/F9/F10, highlight dòng thiếu tồn) | `/inventory/documents/new` | ✅ luồng RECEIPT end-to-end; ISSUE/ADJUSTMENT và sửa nháp đã code nhưng **chưa bấm thử trên UI** |
| Báo cáo tồn kho (summary + bảng theo kho/lô) | `/inventory/balances` | ✅ SP000006 = 20, giá trị 1,6 triệu |
| Thẻ kho / lịch sử biến động | `/inventory/movements` | ✅ NK000003/NK000002/XK000001/NK000001 với tồn sau GD |
| Thiết lập: chi nhánh, kho, người dùng, vai trò (nhóm quyền), cấu hình + mã chứng từ, nhật ký, lịch sử đăng nhập | `/settings` | ✅ hiển thị dữ liệu thật; chưa thử tạo người dùng mới từ UI |
| Bảng giá | `/price-books` | ✅ trang hiển thị (trạng thái trống) |
| Phân quyền hiển thị | — | ✅ đăng nhập `thungan`: ẩn Thêm mới/Import/Xuất, ẩn cột giá vốn, ẩn tab Thẻ kho, `/settings` báo "Không có quyền" |
Chưa có: unit/E2E test tự động cho FE (Playwright), cảnh báo deprecation của AntD trong console. Upload nhiều ảnh đã có trong modal hàng hóa (component `ImageUploader`: thêm/xóa/xem/đặt ảnh đại diện) và gallery trong tab Thông tin; đã kiểm tra trên trình duyệt: SP000001 gắn 3 ảnh qua API, thumbnail cột đầu bảng + gallery (ảnh đại diện 120px, ảnh phụ 56px) hiển thị đúng; khu vực "Hình ảnh" xuất hiện đầu form Thêm hàng hóa. Việc chọn tệp từ hộp thoại hệ thống chưa tự động hóa được nên đường upload từ UI được xác minh qua integration test của endpoint.


### Rà soát toàn bộ thao tác UI (sau phản hồi "nhiều tính năng chưa sử dụng được")
Một agent đã bấm thử **mọi** màn hình/thao tác trên trình duyệt với API thật (admin, thukho, thungan, tenant mới), đối chiếu phản hồi mạng. Kết quả: tất cả thao tác hoạt động sau khi sửa 6 lỗi giao diện sau (không có lỗi backend):
| # | Lỗi | Sửa |
|---|---|---|
| 1 | Form hàng hóa: thêm một thuộc tính có tên nhưng chưa nhập giá trị → API từ chối mọi biến thể ("thiếu thuộc tính") | `attributeNames` chỉ lấy thuộc tính có giá trị; thêm gợi ý nhập |
| 2 | Tìm hàng trong phiếu kho: sau khi quét mã vạch Enter, dropdown tìm kiếm cũ vẫn bật lại; mã vạch không tồn tại thì im lặng | Hủy debounce khi đã chọn; báo "Không tìm thấy hàng hóa có mã vạch…" |
| 3 | Thêm nhanh thương hiệu: nút OK chiếm focus, gửi tên rỗng → 400 tiếng Anh | Focus vào ô nhập, kiểm tra rỗng, thông báo tiếng Việt |
| 4 | Nút "In" phiếu dùng `window.open` → không làm gì khi trình duyệt chặn pop-up | In qua iframe ẩn |
| 5 | Xóa phiếu nháp xong vẫn gọi lại chi tiết → 404 trong console | Gỡ query thay vì refetch |
| 6 | Modal "Thêm lô mới" không nhận focus (gõ vào ô tìm hàng) | Focus bằng ref sau khi mở |
Các mục menu đang **tắt có chủ đích** ("Sắp ra mắt") vì thuộc module chưa triển khai theo thứ tự phụ thuộc: Giao dịch (Hóa đơn, Đặt hàng, Trả hàng, Nhập hàng, Chuyển hàng), Đối tác (Khách hàng, Nhà cung cấp), Sổ quỹ (Phiếu thu, Phiếu chi), Báo cáo (Doanh thu, Lợi nhuận), Hàng hóa → Kiểm kho, nút "Bán hàng" (POS).
Dữ liệu thử nghiệm agent để lại trong tenant demo: hàng SP000007–SP000012, chi nhánh CN03, kho KHO-AUD, người dùng `audituser` (đã khóa), bảng giá BG-AUDIT; tenant thử `audit-7k2q`.

### Chưa hoàn thành / hạn chế đã biết
* Chuyển kho, kiểm kho (snapshot/duyệt), serial, webhook/API key, job đối soát định kỳ, thông báo tồn thấp, SSE realtime, resize/thumbnail ảnh và lưu trữ S3.
* Docker Compose / CI chưa được chạy thực tế trên máy này (không có Docker). Cần chạy `docker compose up --build` trên máy có Docker và sửa nếu lỗi.
* Bảng giá mới ở mức CRUD; chưa áp dụng khi bán (chưa có bán hàng).
* `OutboxService` phát sự kiện nội bộ; chưa có consumer ngoài (webhook).
* Giả định nghiệp vụ cần xác nhận: xem `business-rules.md` mục G (giá vốn bình quân toàn tenant, mặc định không cho âm kho, hủy = ghi đảo).

### Lỗi chưa xử lý
* Không có lỗi test nào đang mở. Cảnh báo ts-jest `isolatedModules` deprecated và cảnh báo deprecation AntD trong console (vô hại).
* Panel lọc bên trái của trang Hàng hóa thu thành nút "Bộ lọc" khi viewport ≤ 1024px (đúng thiết kế responsive; trên màn hình desktop rộng hơn thì hiển thị cố định).

### Bước tiếp theo (phiên 2)
1. Chạy Docker Compose + CI trên môi trường có Docker; sửa Dockerfile nếu cần.
2. Module 04 Mua hàng: suppliers, PO, phiếu nhập (nhập từng phần, chiết khấu, thuế, chi phí phân bổ → engine `type: PURCHASE` cập nhật `last_purchase_price`), trả hàng nhập, công nợ NCC (ledger + allocations).
3. Module 05 POS: hóa đơn, giữ đơn, thanh toán nhiều phương thức, ca bán hàng, in hóa đơn; dùng `ReservationsService` cho đơn đặt.
4. Bước 8: chuyển kho (in-transit) và kiểm kho (snapshot + duyệt) trên nền `StockEngineService`.
5. Bổ sung test: trả hàng nhiều lần, thanh toán một phần, đổi bảng giá sau khi bán.

## Phiên 2 — 2026-10-24 — Hình ảnh sản phẩm, rà soát UI, Module 04 Mua hàng

### Đã code
| Khu vực | Nội dung |
|---|---|
| Ảnh sản phẩm | `POST /uploads/images` (nhiều ảnh, kiểm tra chữ ký tệp, thư mục theo tenant, phục vụ tĩnh `/uploads`), `images[]` trên hàng hóa, `ImageUploader` + gallery trên UI |
| Rà soát UI | 6 lỗi giao diện được sửa (xem phiên 1, mục rà soát) |
| Finance core (dùng chung cho Module 08) | `LedgerService` (party_ledger_entries + party_balances khóa dòng, reverseDocument, reconcile), `PaymentsService` (phiếu thu PT / phiếu chi PC, allocations, trả trước, hủy), API `/payments` |
| Mua hàng | Suppliers (mã NCC, nhóm, công nợ đầu kỳ, lịch sử, sổ công nợ), Purchase orders (PDN: nháp/xác nhận/nhập một phần/đủ/hủy, `applyReceived` dưới khóa), Purchase receipts (PN: chiết khấu dòng + phiếu, thuế, chi phí nhập phân bổ BY_VALUE/BY_QUANTITY, `payToSupplier`, thuế vào giá vốn theo cấu hình `purchasing.includeTaxInCost`, ghi kho `PURCHASE` theo giá vốn phân bổ, `last_purchase_price`, bút toán công nợ, thanh toán ngay, hủy bằng đảo kho + đảo ledger), Purchase returns (THN: nhiều lần, kiểm tra dưới khóa phiếu nhập, xuất `PURCHASE_RETURN` theo giá vốn BQ, hoàn tiền ngay), báo cáo mua hàng theo kỳ/NCC/top hàng, báo cáo công nợ NCC; script `prisma:sync-roles` đồng bộ quyền mới cho vai trò mặc định của tenant cũ |
| Schema | +12 bảng: suppliers, party_balances, party_ledger_entries, payments, payment_allocations, purchase_orders(+lines), purchase_receipts(+lines, +costs), purchase_returns(+lines); migrations `purchasing`, `purchasing_relations` |
| Permissions | 20 mã quyền mới (nhóm Nhà cung cấp, Mua hàng, Sổ quỹ); vai trò WAREHOUSE được nhập/trả hàng, MANAGER đủ quyền |

### Đã test (kết quả thực tế)
`pnpm --filter @erp/api test` → **13 suites, 86 tests pass** (17 unit + 69 integration, ~18 giây). Mới: T-090 (công thức phiếu nhập), T-100..T-112 (mua hàng, xem `test-matrix.md`), T-080..T-082 (ảnh).
Kịch bản bắt buộc của đề bài đã phủ thêm: nhập hàng request trùng (T-105), phiếu nhập bị hủy (T-106), trả hàng nhiều lần (T-107, T-108 đồng thời), thanh toán nhiều lần / một phần (T-103), công nợ ledger khớp số dư (T-112).


### Review độc lập Module 04 & các lỗi đã vá (test T-120..T-125)
| Mức | Lỗi | Sửa |
|---|---|---|
| HIGH | "Thanh toán ngay"/"hoàn tiền ngay" kèm phiếu nhập/trả tạo phiếu thu/chi mà không cần `payment.create` (thủ kho lập được PT/PC) | Kiểm tra quyền trong `PaymentsService.createInTx`; thiếu quyền → 403 và rollback cả phiếu |
| HIGH | Đơn giá trả hàng không bị chặn trần → có thể tạo công nợ/hoàn tiền tùy ý; giá mặc định chưa trừ CK phiếu và thuế | Giá trả ≤ tiền thực trả/đơn vị (CK phiếu phân bổ + thuế), Σ phiếu trả ≤ tổng phiếu nhập (`RETURN_AMOUNT_EXCEEDED`) |
| MED | Deadlock tiềm ẩn: hủy phiếu nhập khóa kho trước đơn đặt hàng (ngược với ghi sổ); thanh toán ngay lấy mã PC sau khi khóa party_balance (ngược với phiếu chi độc lập); phân bổ khóa theo thứ tự client gửi | Thứ tự khóa thống nhất (chứng từ → đơn → sequence → kho → party_balance); mã PT/PC lấy ngay sau khi khóa chứng từ; phân bổ sắp theo id và gộp trùng |
| MED | Phiếu chi phân bổ được vào chứng từ chi nhánh khác; `branchId` phiếu chi không kiểm tra tồn tại (UUID lạ → 500, chi nhánh tenant khác được lưu) | `assertBranch` cho từng chứng từ phân bổ (tạo và hủy); kiểm tra chi nhánh trong tenant → 404 |
| MED | `orderLineId` nhận mà không có `orderId` → FK 500 / dữ liệu rác | Từ chối 400 ở tạo và sửa |
| LOW | Chi phí nhập mất khỏi giá vốn khi mọi dòng giá 0; raw SQL thiếu `tenant_id`; không khôi phục giá nhập gần nhất khi hủy; mã NCC tự sinh trùng mã nhập tay → 500; lý do hủy rỗng; dòng trùng `orderLineId`; sổ công nợ không lọc chi nhánh; chưa có endpoint đối soát công nợ | Phân bổ theo SL khi tổng giá trị = 0; thêm `tenant_id`; khôi phục từ phiếu nhập gần nhất còn lại; tăng sequence khi trùng + bắt P2002; `MinLength(1)`; cộng dồn; lọc `branchId` cho user giới hạn chi nhánh; `POST /payments/reconcile`; thêm CHECK constraints DB (migration `purchasing_checks`) |
Chưa sửa (ghi nhận): `openingBalance` chỉ cần `supplier.manage`; danh sách `unpaid=true` lọc trong bộ nhớ; thanh toán cho NCC ngừng giao dịch vẫn cho phép (để tất toán nợ).

### Frontend mua hàng (`apps/web`, +13 route) — typecheck ✅ · lint ✅ · build ✅
Màn hình: Nhà cung cấp (lọc, tab Thông tin / Lịch sử mua hàng / Công nợ, thêm/sửa, thanh toán), Đặt hàng nhập (danh sách + editor, xác nhận, "Nhập hàng từ đơn"), Nhập hàng (danh sách + editor kiểu KiotViet với chiết khấu dòng/phiếu, thuế, chi phí nhập, lô, thanh toán ngay; chi tiết với tab Thanh toán / Bút toán kho / Trả hàng), Trả hàng nhập (editor từ phiếu nhập, hoàn tiền ngay), Phiếu thu / Phiếu chi (danh sách, lập phiếu với tự phân bổ vào phiếu nợ cũ nhất), Báo cáo mua hàng, Công nợ NCC, chỉ số "Mua hàng 30 ngày" trên Tổng quan. Menu đã mở: Giao dịch → Nhập hàng / Đặt hàng nhập / Trả hàng nhập; Đối tác → Nhà cung cấp; Sổ quỹ → Phiếu thu / Phiếu chi; Báo cáo → Mua hàng / Công nợ NCC.
Đã kiểm tra trên trình duyệt (admin, 2026-10-24): NCC000001 (nợ đầu kỳ 2.000.000) → PO000001 xác nhận → nhập 6/10 + 4/4 từ đơn với CK dòng 50.000, thuế 10%, chi phí 100.000, trả ngay 1.000.000 → PN000001 (cần trả 1.870.000, còn nợ 870.000; đơn "Nhập một phần") → thanh toán 870.000 từ trang NCC (PC000002) → trả 2 đơn vị kèm hoàn 200.000 (THN000001, PT000001) → báo cáo mua hàng/công nợ, sổ công nợ 6 bút toán, thẻ kho có PURCHASE/PURCHASE_RETURN; nháp PN000002 lưu rồi xóa; `thukho` không thấy công nợ/thanh toán.
Sau review backend, giao diện trả hàng được đồng bộ: đơn giá trả mặc định và mức tối đa lấy từ API (`returnUnitPrice` = số tiền thực trả NCC mỗi đơn vị). Ghi chú: tenant demo đang in mã `PO…` thay vì `PDN…` vì một lần kiểm thử trước đã lưu tiền tố PO trong cấu hình mã chứng từ (tenant mới dùng `PDN`); dev server web đang chạy ở cổng 5174 vì 5173 được dùng cho chương trình khác.


### Giả định mới cần xác nhận
A6 thuế mua hàng tính vào giá vốn (mặc định bật), A7 chi phí nhập mặc định trả cho NCC, A8 trả hàng xuất kho theo giá vốn bình quân — xem `business-rules.md` mục H.

### Bước tiếp theo (sau phiên 3)
1. Module 08 Thanh toán & công nợ: sổ quỹ (thu/chi tổng hợp theo quỹ tiền mặt/ngân hàng), bàn giao ca, cấn trừ công nợ, hoàn tiền khách, nhật ký thanh toán — trên nền `payments` + `party_ledger_entries` đã có.
2. Module 07 Trả hàng / đổi hàng bán (tham chiếu hóa đơn, nhiều lần, hàng hỏng vs nhập lại kho) và điểm tích lũy.
3. Bước 8 Chuyển kho & kiểm kho; Module 06 Đặt hàng & giao hàng (dùng `ReservationsService`).

## Phiên 3 — 2026-10-24 — Module 05 Bán hàng POS (backend)

### Đã code
| Khu vực | Nội dung |
|---|---|
| Schema | +4 bảng: customers, shifts, invoices, invoice_lines; `payments.shift_id`; migration `sales_pos` |
| Khách hàng (nền Module 07) | CRUD, mã KH tự sinh, nhóm, hạn mức nợ, công nợ đầu kỳ qua ledger, tìm nhanh cho POS, lịch sử mua, sổ công nợ, báo cáo công nợ KH |
| Hóa đơn | Giữ đơn (DRAFT, không giữ tồn), sửa có optimistic lock, `checkout` (tạo + hoàn thành) và `complete`; giải giá niêm yết: bảng giá → đơn vị quy đổi → giá hàng; đổi giá / giảm giá / đổi NV bán cần quyền riêng; thuế gộp trong giá hoặc cộng thêm; xuất kho `SALE` theo giá vốn bình quân, bung combo thành thành phần, dịch vụ không xuất kho; COGS theo dòng và hóa đơn; bán nợ với hạn mức; nhiều phương thức thanh toán → mỗi phương thức một phiếu thu `PT` phân bổ vào hóa đơn, gắn ca; hủy hóa đơn hủy luôn phiếu thu riêng, đảo kho và ledger |
| Ca bán hàng | Mở/đóng ca, một ca mở mỗi thu ngân/chi nhánh, tiền mặt dự kiến từ phiếu thu/chi trong ca, chênh lệch, `pos.requireOpenShift` |
| Thanh toán | `PaymentsService` hỗ trợ khách hàng, khách lẻ (không đối tác), phân bổ `INVOICE`, `shiftId`, `cancelInTx` dùng chung cho hủy hóa đơn |
| Báo cáo | `GET /sales/reports/summary`: doanh thu, giá vốn, lợi nhuận gộp, theo kỳ / NV / chi nhánh / sản phẩm / phương thức; dashboard có "doanh thu hôm nay" |
| Quyền | 15 mã mới (Khách hàng, Bán hàng); vai trò CASHIER được bán, giữ đơn, giảm giá, mở/đóng ca; `prisma:sync-roles` đã chạy cho tenant demo |

### Đã test
`pnpm --filter @erp/api test` → **16 suites, 108 tests pass** (20 unit + 88 integration, ~26 giây; một lần chạy bị treo 15 phút do máy tạm dừng, chạy lại xanh). Mới: T-130..T-142 (xem `test-matrix.md`), gồm kịch bản bắt buộc "hai nhân viên cùng bán sản phẩm cuối cùng" (T-138), thanh toán nhiều lần/một phần (T-133), hủy giao dịch (T-139), ca & đối soát (T-140).

### Frontend POS (`apps/web`) — typecheck ✅ · lint ✅ · build ✅
Màn hình: `/pos` toàn màn hình kiểu KiotViet (thanh tìm hàng + quét barcode, nhiều tab hóa đơn lưu cục bộ, chỉ báo ca và mở ca, giỏ hàng với ĐVT/SL/đơn giá/giảm giá, panel phải: NV bán, khách hàng tìm nhanh + tạo nhanh, bảng giá, giảm giá hóa đơn, thuế, thanh toán tiền mặt/chuyển khoản/thẻ/ví/kết hợp với tiền khách đưa và tiền thừa, bán nợ, F2/F3/F4/F6/F7/F9), xem trước và in hóa đơn 80mm, ngăn "Đơn đang giữ"; `/invoices` (lọc, chi tiết, thanh toán, thu nợ, bút toán kho, hủy, in); `/customers` (hồ sơ, lịch sử, công nợ, thu nợ) và `/reports/customer-debt`; `/shifts` (mở/đóng ca, đối soát theo phương thức); `/reports/sales`; dashboard "Doanh thu hôm nay"; Cấu hình có công tắc POS và trần giảm giá.
Đã kiểm tra trên trình duyệt (2026-10-24, tenant demo): HD000003 thanh toán kết hợp 500.000 tiền mặt + 213.000 chuyển khoản (PT000005, PT000006); KH000002 tạo nhanh từ POS, bán nợ HD000004 còn 89.000 rồi thu nợ PT000009; giữ đơn HD000005 → mở lại → hoàn thành → hủy; đóng ca CA000001 chênh lệch −5.000; báo cáo doanh thu 4 hóa đơn; thu ngân `thungan` bán HD000006 ở giá niêm yết, không sửa được giá, không có Hủy/giá vốn/báo cáo. Lỗi giao diện đã sửa trong lúc kiểm tra: gửi `version` khi hoàn thành đơn giữ; thông báo tiếng Việt cho các mã lỗi mới; tab đơn giữ không đóng sau khi hoàn thành; tên khách không điền sẵn khi tạo nhanh; thiếu ô trần giảm giá trong Cấu hình.
Chưa có: test tự động cho FE; `/settings` mặc định mở tab Chi nhánh.


### Review độc lập Module 05 & các lỗi đã vá (test T-150..T-156)
| Mức | Lỗi | Sửa |
|---|---|---|
| HIGH | Hủy hóa đơn hủy luôn phiếu thu có phần trả trước → mất tiền trả trước của khách | Chỉ hủy theo phiếu thu phân bổ trọn vẹn; ngược lại `PAYMENT_SHARED` (kiểm tra trước khi đụng kho) |
| HIGH | Thứ tự khóa hủy hóa đơn (party_balance trước kho) ngược với thanh toán → deadlock 500 | Hủy: kho → phiếu thu → ledger; `P2034` → 409 `TRANSACTION_CONFLICT` |
| HIGH | Đối soát ca: phiếu thu/chi lập ngoài POS không gắn ca; đóng ca có race với thanh toán đang chạy | `POST /payments` gắn ca đang mở; `openShiftId` khóa `FOR SHARE` → đóng ca chờ thanh toán xong |
| HIGH (phát hiện khi test) | Deadlock giữa tạo dòng chứng từ (KEY SHARE khóa ngoại tới hàng hóa) và `FOR UPDATE` của engine kho khi hai giao dịch chen nhau | `lockVariant` dùng `FOR NO KEY UPDATE` (vẫn tuần tự hóa, không xung đột KEY SHARE); stress T-151 xanh |
| MED | `complete` không kiểm tra phiên bản; sửa đơn giữ bắt thu ngân chịu 403 vì giá do quản lý đặt; combo chứa dịch vụ/hàng theo lô; bảng giá & giảm giá không có trần; DTO `customerId`/`priceBookId` null không validate → 500; số quá lớn → 500; thu ngân xem được ca người khác qua `?userId=`; giữ đơn nhận `payments` rồi bỏ qua | `version` tùy chọn khi hoàn thành; giữ nguyên dòng không gửi lại & giá cũ không tính là đổi giá; cấm thành phần không phải GOODS/hàng lô khi tạo combo và khi bán; `pos.maxDiscountPercent` + quyền `invoice.pricebook.select`; `@IsUUID` có điều kiện; giới hạn 13 chữ số nguyên + map `P2020/P2023` → 400; lọc `userId` chỉ cho `shift.manage`; từ chối `payments` khi giữ đơn |
| LOW | `price()` không kiểm tra bảng giá/hàng ngừng bán; báo cáo theo sản phẩm chưa trừ CK hóa đơn; đơn vị `isDirectSale=false` vẫn bán được | Đã sửa cả ba |
Chưa sửa (ghi nhận, quyết định thiết kế): `hasDebt`/`creditLimit` lộ với `customer.view`; `invoiceDate` tự do; quản lý hoàn thành đơn giữ của thu ngân thì hóa đơn gắn ca của quản lý.


### Giả định mới cần xác nhận
A9 giữ đơn không giữ tồn; A10 tiền thừa không ghi nhận; A11 COGS bình quân tại lúc bán — xem `business-rules.md` mục I.

## Phiên 4 — 2026-10-24 — Module 07 Trả hàng / đổi hàng bán (backend) + yêu cầu mới

### Yêu cầu mới của người dùng (đã ghi nhận)
1. **Giao diện mobile là giao diện chính** → một agent đang làm đợt responsive toàn bộ màn hình hiện có (POS, shell, danh sách, editor); mọi màn hình mới phải mobile-first.
2. **Mục "Hướng dẫn sử dụng" trong ứng dụng** theo từng chức năng, có ảnh chụp thật và các bước → sẽ làm ngay sau đợt responsive (route `/help`, ảnh trong `apps/web/public/guide/`, script chụp ảnh lặp lại được).
3. **Di chuyển dữ liệu từ KiotViet** khi hệ thống hoàn thiện → lên kế hoạch ở Module 13: bộ nhập Excel xuất từ KiotViet + client KiotViet Public API (người dùng tự nhập thông tin kết nối trong Thiết lập), báo cáo đối soát sau nhập.
4. Sau Module 07, **tự đi tiếp các module còn lại** không cần hỏi.

### Đã code
| Khu vực | Nội dung |
|---|---|
| Schema | `sales_returns`, `sales_return_lines` (tình trạng RESTOCK/DAMAGED, giá vốn gốc), phương thức thanh toán `OFFSET`, CHECK constraints; migrations `sales_returns`, `sales_returns_checks` |
| Trả hàng | Nháp → hoàn thành → hủy; dòng còn trả được + giá hoàn mặc định (`GET /sales-returns/returnable/:invoiceId`); kiểm tra SL dưới khóa hóa đơn; nhập lại kho theo đúng bút toán bán gốc (combo → thành phần) với giá vốn lúc bán; hàng hỏng ghi `damaged_value`; phí trả hàng; bút toán `SALE_RETURN` ghi có KH; hoàn tiền phiếu chi gắn ca hoặc để lại công nợ; khách lẻ phải hoàn đủ; hạn trả hàng `sales.returnMaxDays` |
| Đổi hàng | `POST /sales-returns/exchange`: trả + hóa đơn mới trong một transaction, cấn trừ bằng cặp phiếu `OFFSET`, khách trả thêm hoặc được hoàn chênh lệch; mọi mã chứng từ lấy trước khi khóa kho |
| Thanh toán | Phân bổ `SALES_RETURN` (phiếu chi), `OFFSET` chỉ hệ thống tạo, hủy phiếu hoàn lại `refunded_amount` |
| Báo cáo | Doanh thu ròng = doanh thu − tiền hoàn; giá trị hàng hỏng; lịch sử KH có phiếu trả; chi tiết hóa đơn liệt kê phiếu trả |

### Đã test
`pnpm --filter @erp/api test` → **17 suites, 115 tests pass** (T-160..T-166 mới). Kịch bản bắt buộc "trả hàng nhiều lần" (T-161), "phục hồi sau transaction thất bại" (đổi hàng lỗi → rollback cả phiếu trả, T-164).

### Frontend trả hàng / đổi hàng
Đang xây ở Phiên 5 (xem bên dưới).

### Review độc lập (đã vá ở Phiên 5)
| Mức | Phát hiện | Cách vá | Test |
|---|---|---|---|
| H1 | Hủy hóa đơn đổi hàng để lại phiếu chi OFFSET → khách mất phần tín dụng đã cấn | `InvoicesService.cancel` hủy luôn OFFSET OUT của các phiếu trả gắn `exchangeInvoiceId` | T-167 |
| H2 | `exchange` lấy sequence trước khi khóa hóa đơn gốc → có thể deadlock với phiếu thu phân bổ | khóa hóa đơn gốc ngay sau khi tạo phiếu trả, trước mọi sequence | T-180 |
| M1 | Khách lẻ đổi hàng có thể hoàn thiếu phần chênh lệch | bắt buộc `refund.amount == refundDue` với khách lẻ | T-168 |
| M2 | Làm tròn nửa lên giá hoàn/đơn vị → trả hết bị `RETURN_AMOUNT_EXCEEDED` | làm tròn xuống + bù tròn dòng trả hết | T-169 |
| M3 | Body đổi hàng thiếu `return`/`newInvoice` → 500 | `@IsDefined @IsNotEmptyObject` | T-168 |
| M4 | Hủy riêng lẻ phiếu OFFSET qua API công khai phá cặp | `PAYMENT_IS_OFFSET` ở đường công khai | T-167 |
| M5 | Hoàn tiền mặt không cần ca dù `pos.requireOpenShift` | kiểm tra `SHIFT_REQUIRED` khi hoàn tiền / đổi hàng | T-179 |
| L1 | Nhập lại kho pro-rata lệch ±0,001 mỗi lần trả | làm tròn lũy kế (telescoping) | T-178 |
| L2 | Danh sách phiếu trả lộ giá vốn cho thu ngân | ẩn `restockValue/damagedValue` khi thiếu `sales.report.view` | T-168 |
| L3 | Dòng trả SL 0 được chấp nhận | chặn SL 0 sau làm tròn | T-168 |
| L5/L6 | Giữ giá theo invoiceLineId; gọi hàm private bằng bracket | giữ giá theo chỉ số dòng; `createInTx/completeInTx` public, bỏ `checkoutInTx` chết | — |

## Phiên 5 — 2026-10-24 — Module 08 Sổ quỹ (backend) · vá review Module 07 · responsive · FE 07/08

### Đã code
| Khu vực | Nội dung |
|---|---|
| Schema | `cash_accounts` (CASH/BANK/EWALLET, theo chi nhánh hoặc dùng chung, số dư), `payment_categories`, `cash_transfers`, `cash_reconciliations`; `payments` thêm `shift_id`, `cash_account_id`, `category_id`, `transfer_id`; phương thức `TRANSFER`; migration `cashbook`; két mặc định khi đăng ký tenant / tạo chi nhánh; `pnpm prisma:sync-roles` tạo két cho chi nhánh cũ |
| Thanh toán | Quỹ suy ra theo phương thức hoặc chọn rõ; số dư quỹ cập nhật trong transaction (khóa `FOR NO KEY UPDATE`); thu/chi khác theo loại (`payment.other`); `OFFSET`/`TRANSFER` chỉ hệ thống tạo và không hủy riêng lẻ |
| Sổ quỹ | `CashbookService`: quỹ (CRUD, mặc định, ngừng), loại thu chi, chuyển quỹ (cặp TRANSFER, khóa quỹ theo id, không âm), hủy chuyển quỹ, kiểm quỹ, sổ quỹ với tồn quỹ chạy (window SUM), tổng hợp theo quỹ/loại, cấn trừ KH ↔ NCC + hủy theo cặp; 13 endpoint `/cash/*` |
| Ca bán hàng | Đóng ca kèm bàn giao (`handoverAmount`, `handoverToAccountId`) → phiếu chuyển quỹ gắn ca; tiền mặt dự kiến loại trừ TRANSFER/OFFSET |
| Hạ tầng | Deadlock Postgres trong khóa thô (`40P01`) → 409 `TRANSACTION_CONFLICT` (trước đây 500) |
| Web shell | Route + menu: Trả hàng, Sổ quỹ tổng hợp, Quỹ tiền, Chuyển quỹ / Bàn giao ca, Hướng dẫn sử dụng (`/help`) |

### Đã test
`pnpm --filter @erp/api test` → **18 suites, 129 tests pass** sau khi vá (T-167..T-180 mới; T-151 chạy lặp 6 lần sau khi sửa khóa quỹ — xem ghi chú). Stress mới: chuyển quỹ đồng thời (T-176), đổi hàng ‖ thu nợ ‖ hoàn thành phiếu trả trên cùng hóa đơn (T-180).

### Responsive mobile (agent, đã kiểm tra trên 375×812 và 768×1024)
Viewport/meta mobile; `useIsMobile/useIsCompact`; shell: menu dạng drawer + thanh tab dưới (Tổng quan · Hàng hóa · Bán hàng · Hóa đơn · Thêm); POS xếp dọc với giỏ dạng thẻ, thanh "Khách cần trả / THANH TOÁN" dính đáy, bảng thanh toán dạng bottom-sheet; danh sách cuộn trong khung, bộ lọc dạng drawer, chi tiết mở rộng xếp nhãn/giá trị; editor nhập kho / nhập hàng dùng thẻ dòng + nút dính đáy; modal toàn màn hình. Sửa lỗi lớp `.pos` trùng tên gây khoảng trắng lớn ở chi tiết hóa đơn desktop. Còn vướng: editor đặt hàng nhập / trả hàng nhập vẫn bảng cuộn ngang; bảng con trong chi tiết cuộn ngang; biểu đồ dashboard hẹp.

### Bước 8 — Chuyển kho & kiểm kho (backend, cùng phiên)
| Khu vực | Nội dung |
|---|---|
| Schema | `stock_transfers(_lines)`, `stocktakes(_lines)`; migrations `stock_transfers_stocktakes`, `transfers_stocktake_checks`; quyền `transfer.*`, `stocktake.*` (Thủ kho có đủ) |
| Chuyển kho | `TransfersService`: nháp/sửa/xóa, xuất (`TRANSFER_OUT` giá bình quân + `incoming` kho đích), nhận (`TRANSFER_IN` giá đã gửi, thiếu → thất thoát hoặc trả về nguồn), hủy khi đang chuyển (REVERSAL), liên chi nhánh với quyền theo chi nhánh gửi/nhận, `direction=in|out` |
| Kiểm kho | `StocktakesService`: snapshot theo dòng, `scope=ALL`, nhập đếm upsert (nhiều người), làm mới snapshot, cân bằng theo `đếm − snapshot` (giao dịch trong lúc kiểm không bị tính hai lần), `uncountedAs`, hủy đảo bút toán, ẩn giá vốn |
| Test | T-181..T-188 (8 test) ✅ — tổng **19 suites, 137 tests** |

### Frontend Module 07 (agent, đã kiểm tra trên trình duyệt 375×812 và desktop)
`/sales-returns` (danh sách, lọc, thẻ/bảng, chi tiết mở rộng, hoàn thành nháp, hoàn tiền còn lại, hủy), `/sales-returns/new` (chọn hóa đơn → dòng trả được, tình trạng, giá hoàn theo quyền, phí, hoàn tiền / ghi có công nợ, **đổi hàng** với bảng quyết toán), `/sales-returns/:id`; hóa đơn có nút "Trả hàng" + tab trả hàng; lịch sử KH; POS có nút "Trả hàng". Đã chạy thật: TH000001–TH000005, HD000009/10, PC000003/4. Sửa kèm: popup ProductSearch tràn màn hình điện thoại.

### Frontend Module 08 (agent, đã kiểm tra trên trình duyệt)
`/cash` (thẻ đầu kỳ/thu/chi/cuối kỳ, chọn quỹ, sổ quỹ tồn chạy, lập phiếu thu/chi khác với loại thu chi tạo nhanh, cấn trừ công nợ, tổng hợp theo quỹ), `/cash/accounts` (quỹ + loại thu chi, kiểm quỹ), `/cash/transfers` (chuyển quỹ, hủy), `/payments` thêm lọc quỹ/loại/phương thức và gợi ý hủy theo chứng từ gốc, `/shifts` đóng ca kèm **bàn giao ca**. Đã chạy thật: QT0001 (ngân hàng), PC000008, CQ000001–CQ000004, PT000019+PC000014 (cấn trừ rồi hủy). Ghi nhận từ agent (đã/đang xử lý ở backend): phiếu chi không chặn âm quỹ → thêm thiết lập `cash.allowNegativeBalance`; `cash_transfers.kind` để nhận diện bàn giao ca; `GET /shifts/:id` trả kèm phiếu bàn giao.

### Bước 9 — Giá & khuyến mãi (backend, cùng phiên)
| Khu vực | Nội dung |
|---|---|
| Schema | `promotions`, `promotion_branches`, `promotion_vouchers`, `invoice_promotions`; `invoices.promotion_discount/voucher_code`; `invoice_lines.promotion_discount/promotion_id/is_gift`; `price_books.customer_groups`; migration `promotions`; quyền `promotion.view/manage` |
| Engine | `promotion-engine.ts` thuần (26 kiểm tra đơn vị): 5 loại khuyến mãi, ưu tiên / cộng dồn, hàng tặng, voucher, điều kiện thời gian/chi nhánh/nhóm/lượt |
| Dịch vụ | `PromotionsService`: CRUD + kiểm tra cấu hình theo loại, phát hành/tra cứu/khóa voucher, `evaluate`, `consume` (trừ lượt dưới khóa khi hoàn thành), `release` (hủy hóa đơn), báo cáo |
| Hóa đơn | Áp dụng ở preview / giữ đơn / checkout / sửa đơn giữ; `POST /invoices/preview`; dòng hàng tặng; trả hàng và báo cáo tính cả `promotion_discount`; bảng giá theo nhóm khách + `GET /invoices/price-books` |
| Test | T-190..T-197 (8 test tích hợp) + U-09 ✅ — tổng **20 suites, 145 test tích hợp + unit** |

### Frontend Module 09
_(agent đang xây: màn hình khuyến mãi, voucher, báo cáo; POS: preview tổng tiền, khối khuyến mãi, voucher, gợi ý quà tặng — cập nhật khi báo cáo)_

### Frontend chuyển kho / kiểm kho (agent, đã kiểm tra trên trình duyệt 375×812 và desktop)
`/transfers` (Gửi đi / Nhận về / Tất cả, thẻ/bảng, chi tiết, xuất/hủy), `/transfers/new` & `/transfers/:id` (lập phiếu với tồn kho nguồn, lô, "Xuất chuyển ngay"; màn nhận hàng với SL nhận, thiếu, xử lý thiếu; xem), `/stocktakes` và màn **đếm kho** trên điện thoại (quét mã, lọc chưa đếm/lệch, "+1 mỗi lần quét", lưu từng dòng tự động, cân bằng kho với SKIP/ZERO, làm mới snapshot). Đã chạy thật: CH000001 (nhận thiếu WRITE_OFF), CH000002 (hủy khi đang chuyển), KK000001 (ALL, cân bằng rồi hủy), KK000002. Backend đã sửa theo ghi nhận của agent: `direction=in|out` dùng chi nhánh được chọn khi người dùng thấy mọi chi nhánh; `GET /warehouses?scope=all` cho kho đích; xóa được ghi chú phiếu chuyển.

### Bước 6 — Đặt hàng & giao hàng (backend, cùng phiên)
| Khu vực | Nội dung |
|---|---|
| Schema | `sales_orders(_lines)`, `deliveries`, `delivery_events`; phân bổ phiếu thu `SALES_ORDER`; quyền `order.*`, `delivery.*` (thu ngân có); mã `DH`, `GH`; migration `sales_orders_delivery` |
| Đơn đặt hàng | `OrdersService`: tạo (xác nhận ngay + cọc + vận đơn), sửa (dòng khi DRAFT), xác nhận/hủy xác nhận (giữ tồn qua `stock_reservations`, combo tách thành phần), nhận cọc, hoàn tất → hóa đơn (giá đã chốt `trustedPrices`, cọc chuyển phân bổ sang hóa đơn, `prepaid`), hủy (REFUND/CREDIT) |
| Vận đơn | `DeliveriesService`: tạo theo đơn/hóa đơn (COD mặc định = còn thu + phí), máy trạng thái có lịch sử, thu hộ khi giao hoặc đối soát sau (phiếu thu hóa đơn + phí giao hàng là thu khác), chặn hủy hóa đơn/đơn khi đang giao |
| Test | T-200..T-206 (7 test) ✅ |

### Frontend đặt hàng / giao hàng (agent, đã kiểm tra trên trình duyệt 375×812 và desktop)
`/orders` (lọc, thẻ/bảng, chi tiết với cọc, giữ tồn, vận đơn, hành động theo trạng thái), `/orders/new` & `/orders/:id` (khách + bảng giá theo nhóm, dòng hàng, cọc, công tắc giao hàng với COD tự tính, lưu tạm / xác nhận), `/deliveries` (lọc COD chưa thu, drawer chi tiết với dòng thời gian và nút chuyển trạng thái theo `allowedNext`, thu COD, tạo vận đơn từ hóa đơn), hóa đơn hiện đơn đặt hàng / vận đơn và nút "Tạo vận đơn". Đã chạy thật: DH000001 → HD000015, GH000001 (giao + thu COD), DH000002 (hủy hoàn cọc), GH000002. Backend bổ sung theo ghi nhận: `cashAccountId` cho từng khoản thanh toán hóa đơn / tiền cọc.

### Bước 10 — Báo cáo (backend, cùng phiên)
| Khu vực | Nội dung |
|---|---|
| `ReportsModule` | NXT từ sổ kho, hàng tồn lâu, hàng bán chạy/chậm, lãi lỗ (P&L) với thu/chi khác, thất thoát, chi phí giao hàng; giá trị tồn theo nhóm/kho/thương hiệu; xuất Excel 9 loại báo cáo (`/reports/export`); quyền `report.profit.view` |
| Test | T-210..T-214 (5 test) ✅ |

### Frontend báo cáo
_(chưa làm — route `/reports/inventory-nxt`, `/reports/slow-movers`, `/reports/products`, `/reports/profit`, `/reports/valuation` đã nối sẵn)_

### Frontend Module 09 (agent, đã kiểm tra trên trình duyệt)
`/promotions` (danh sách, trạng thái Đang chạy/Sắp diễn ra/Hết hạn/Ngừng, báo cáo), trình soạn khuyến mãi toàn màn hình theo 5 loại, phát hành/khóa voucher; **POS**: tổng tiền từ `POST /invoices/preview` (debounce), giảm giá khuyến mãi từng dòng, khối "Khuyến mãi" (bỏ/áp lại/tắt tự động), ô voucher với tra cứu, gợi ý **quà tặng** thêm dòng 0 đ, bảng giá theo nhóm khách tự chọn; hóa đơn & phiếu in hiển thị khuyến mãi/voucher/hàng tặng. Đã chạy thật: KM0001–KM0004, HD000011–HD000014.

### Bước 13 — Chuyển dữ liệu từ KiotViet (backend, cùng phiên)
| Khu vực | Nội dung |
|---|---|
| Schema | `import_jobs`, `integration_connections`; `invoices.external_ref/imported`; quyền `integration.view/manage`; migration `integrations_import` |
| Nhập Excel | `import-parsers.ts` (đọc xlsx, chuẩn hóa tiêu đề tiếng Việt, từ điển cột cho 4 loại dữ liệu, số/ngày kiểu Việt Nam) + `ImportService` (xem trước → xác nhận; hàng hóa + nhóm nhiều cấp + thương hiệu + ảnh + đơn vị quy đổi + tồn kho qua phiếu điều chỉnh; KH/NCC + công nợ đầu kỳ / đồng bộ; lịch sử hóa đơn không ảnh hưởng sổ sách; đối soát) |
| KiotViet API | `KiotVietClient` (OAuth2 client credentials, phân trang, Retailer header, URL ghi đè được) + `IntegrationsService` (lưu kết nối mã hóa AES-GCM, kiểm tra, kéo 4 loại dữ liệu → cùng pipeline với Excel, ánh xạ chi nhánh KiotViet → kho) |
| Test | T-220..T-224 (5 test, gồm mock server KiotViet) ✅ |

### Frontend tích hợp / chuyển dữ liệu (agent, đã kiểm tra trên trình duyệt 375×812 và 1280×800)
`/integrations/:tab` (excel | kiotviet | reconcile | jobs). **Excel**: chọn loại dữ liệu (kèm hướng dẫn xuất từ KiotViet) → tải .xlsx → tùy chọn (kho mặc định, nhập tồn, cập nhật hàng đã có, công nợ, chi nhánh/ngày hóa đơn) → xem trước: ánh xạ cột (chọn lại được), cột tồn kho → kho, mẫu dữ liệu, cảnh báo (tải .csv) → nhập → kết quả (tạo/cập nhật/bỏ qua/lỗi, tải lỗi .csv). **KiotViet**: hướng dẫn lấy Retailer / Client ID / Client Secret (người dùng tự nhập, secret không hiển thị lại), kiểm tra kết nối → danh sách chi nhánh KiotViet ↔ kho, lưu ánh xạ, kéo dữ liệu theo loại với hộp xác nhận và kết quả từng loại. **Đối soát**: thẻ số liệu để so với KiotViet + việc nhập gần đây. **Lịch sử**: danh sách phiên nhập, chi tiết (tổng, ánh xạ đã dùng, lỗi). Đã chạy thật: nhập 3 hàng hóa KVTEST001–003 (2 dòng tồn, 1 phiếu điều chỉnh), 2 khách hàng; kiểm tra kết nối với thông tin giả → 409 `KIOTVIET_AUTH_FAILED` hiển thị đúng. Chưa bấm thử trên UI: file có nhiều cột tồn theo chi nhánh, nhập lịch sử hóa đơn, nhập KiotViet thật (chưa có thông tin đăng nhập). Backend đã sửa theo ghi nhận: `PUT /integrations/kiotviet` cho lưu từng phần (chỉ `branchMap` / chỉ retailer), file Excel hỏng → 400 thay vì 500 (T-224, T-225).

### Bước 11 — Điểm tích lũy & CRM (backend, cùng phiên)
| Khu vực | Nội dung |
|---|---|
| Schema | `customer_point_entries`, `customers.points`, `invoices.points_*`, phương thức `POINTS`; 6 thiết lập `loyalty.*`; quyền `loyalty.manage`; migration `loyalty` |
| Logic | `LoyaltyService`: cấu hình, tích điểm khi hoàn thành hóa đơn (theo tiền trả), tiêu điểm như một khoản thanh toán `POINTS` với trần số dư / % hóa đơn và kiểm tra lại dưới khóa, đảo khi hủy, thu hồi theo tỷ lệ khi trả hàng, điều chỉnh tay, sổ điểm; sinh nhật; báo cáo giá trị khách hàng (`/reports/customers`) |
| Test | T-230..T-233 (4 test) ✅ |

### Frontend báo cáo (agent, đã kiểm tra trên trình duyệt 375×812 và 1366×900)
5 màn hình `/reports/inventory-nxt`, `/reports/slow-movers`, `/reports/products`, `/reports/profit`, `/reports/valuation` (thẻ chỉ số, bộ lọc, thẻ/bảng, biểu đồ HTML/SVG tự vẽ, xuất Excel). Backend bổ sung theo ghi nhận: `/reports/export` nhận thêm `order`, `search`, `hideEmpty`, `groupBy`; tổng SKU của giá trị tồn đếm không trùng.

### Bước 11/12/14 — Nhân viên, thuế, SaaS (backend, cùng phiên)
| Khu vực | Nội dung |
|---|---|
| Nhân viên | `commission_rules`, `attendances`, hồ sơ nhân viên trên `users`; `EmployeesService`: quy tắc hoa hồng (cụ thể nhất thắng, ngưỡng doanh thu, 3 cơ sở tính), báo cáo hoa hồng, chấm công vào/ra + sửa/bổ sung, hiệu suất nhân viên; quyền `employee.manage`, `attendance.view`, `commission.view` |
| Thuế | `GET /reports/tax` (đầu ra theo thuế suất, đầu vào, phải nộp tham khảo) |
| SaaS | `PLANS` (FREE/BASIC/PRO/ENTERPRISE) + `PlanService.assertLimit` khi tạo chi nhánh/kho/người dùng/hàng hóa; `tenants.trial_ends_at/plan_expires_at`; hết hạn → chỉ đọc (guard JWT); `GET /subscription`; `/platform/tenants` với `PLATFORM_ADMIN_KEY`; quyền `subscription.view` |
| Test | T-240..T-245 (6 test) ✅ |

### Việc còn lại của phiên
_(toàn bộ danh sách này đã hoàn thành trong cùng phiên — xem các mục bên dưới)_

### Frontend nhân viên · tích điểm · gói dịch vụ · thuế (agent, đã kiểm tra trên trình duyệt 375×812 và 1366×900)
`/employees` (danh sách, hồ sơ dùng chung ngăn kéo người dùng với chức vụ / ngày vào làm / lương cơ bản / ghi chú), `/employees/attendance` (vào ca – ra ca có đồng hồ, tab quản lý, sửa / bổ sung giờ), `/employees/commissions` (quy tắc hoa hồng, hoa hồng theo kỳ của nhóm và của tôi theo từng quy tắc), `/employees/performance` (xếp hạng doanh thu / LN gộp / ca / chênh lệch tiền mặt / giờ công / hoa hồng, biểu đồ top 5). Thiết lập: tab **Tích điểm** (bật/tắt, tỷ lệ tích, giá trị điểm, trần dùng điểm) và **Gói dịch vụ** (gói hiện tại, thanh mức dùng, thẻ các gói); menu thiết lập trên điện thoại chuyển thành dãy chip cuộn ngang (sửa lỗi cũ). Khách hàng: cột / thẻ điểm, tab **Điểm tích lũy** với sổ điểm và điều chỉnh tay. POS: khối điểm (số dư, dùng tối đa, "Thanh toán bằng điểm −X", "Sẽ tích +N"), tiền khách cần trả trừ điểm, giữ đơn khôi phục điểm, hóa đơn in ghi điểm. `/reports/tax` (đầu ra theo thuế suất, đầu vào, phải nộp tham khảo). `PlanBanner` (hết hạn dùng thử / gói → chỉ đọc; còn ≤ 7 ngày dùng thử) đã gắn dưới header. Đã chạy thật: HD000016 (+17 điểm), HD000017 (dùng 17 điểm, còn trả 28.000), HD000018 (đơn giữ dùng 45 điểm, trả 0), điều chỉnh +50, quy tắc "2% doanh thu", chấm công vào/ra + sửa giờ, hồ sơ "Thủ kho" lương 8.000.000. Backend đã sửa theo ghi nhận: `GET /users` trả hồ sơ nhân viên (lương chỉ khi có `employee.manage`), `PATCH /users` nhận `hiredAt: null`, danh sách quy tắc hoa hồng kèm tên nhóm hàng / SKU; CSS dòng mở rộng trên điện thoại hết tràn 20 px.

### Hướng dẫn sử dụng trong ứng dụng (agent, đã kiểm tra trên trình duyệt 375×812 và 1280×800)
`/help` và `/help/:slug`: 75 bài trong 11 chuyên mục (Bắt đầu 10 · Hàng hóa 10 · Kho 9 · Mua hàng 5 · Bán hàng 11 · Khách hàng 4 · Sổ quỹ 6 · Nhân viên 4 · Báo cáo 10 · Chuyển dữ liệu từ KiotViet 5 · Gói dịch vụ 1). Mỗi bài: dùng khi nào, quyền cần có, các bước đánh số kèm ảnh chụp thật (điện thoại mặc định trên màn hẹp, máy tính trên màn rộng, bấm để phóng to), "Lưu ý" lấy từ quy tắc nghiệp vụ, "Xem thêm", bài trước / sau, mục lục dính bên trái ≥ 992 px; trang danh mục có tìm kiếm không dấu và chip chuyên mục; slug lạ → trang gợi ý. Ảnh: `scripts/capture-guide.mjs` viết lại — 98 màn × 2 cỡ (JPEG q80, ~13 MB), `--check` báo lỗi nếu bài tham chiếu ảnh không tồn tại, `--only` chụp lại từng màn; danh mục slug trong `docs/user-guide.md`. Điểm agent phát hiện trong UI thật và đã sửa ngay: menu Hàng hóa còn mục "Kiểm kho (Sắp ra mắt)" thừa; nút giữ đơn POS ghi "Lưu tạm" lệch với gợi ý "F7 Giữ đơn"; báo cáo Doanh thu, Công nợ KH/NCC và Sổ quỹ tổng hợp chưa có nút Xuất Excel dù API có (đã thêm; Thuế GTGT vẫn chưa có xuất).

### Tổng kết cuối Phiên 5
| Hạng mục | Kết quả |
|---|---|
| Backend | 14/14 module có code chạy; 181 đường dẫn OpenAPI (`docs/openapi.json`) |
| Test API | 20 suite / **154 test tích hợp** + **26 test đơn vị** xanh (2 lần chạy liên tiếp); lint sạch |
| Web | typecheck, lint, build production xanh; mobile-first toàn bộ màn hình; `/help` 75 bài, 196 ảnh |
| Đã vá cuối phiên | Làm mới token hai tab (BR-05b, kể cả bước xoay vòng nguyên tử); `PUT /integrations/kiotviet` lưu từng phần; file Excel hỏng → 400; `/users` trả hồ sơ nhân viên, `hiredAt: null`; quy tắc hoa hồng kèm tên nhóm/SKU; banner gói dịch vụ; dòng mở rộng trên điện thoại |
| Chưa làm (ghi ở modules.md) | Xuất PDF / báo cáo theo lịch; API key, webhook, sàn TMĐT, máy in nhiệt, QR; hóa đơn điện tử; thanh toán gói online + dashboard nền tảng; nhắc nợ; job đối soát định kỳ |
| Chưa chạy | Nhập KiotViet thật (cần người dùng tự nhập Retailer / Client ID / Client Secret ở `/integrations/kiotviet`); CI trên GitHub; backup qua Docker |
| Git | Chưa commit theo yêu cầu người dùng |

## Phiên 6 — 2026-10-24 (tối) — Trang chủ mobile · triển khai Ubuntu

Người dùng đã tự commit toàn bộ mã nguồn (`60e1a78 update`, 537 tệp) và đẩy lên `github.com/Dinofx1999/Pos_Kiosviet` (nhánh `master`); nhận xét giao diện Tổng quan trên điện thoại "trông chán".

### Trang chủ mới (mobile-first, kiểu KiotViet)
| Khu vực | Nội dung |
|---|---|
| API | `GET /dashboard/home?branchId?` (`DashboardHomeService`): kết quả bán hàng hôm nay / hôm qua / 7 ngày / 7 ngày trước / tháng / tháng trước, doanh thu theo giờ (hôm nay) và theo ngày (30 ngày), top 5 hàng bán 7 ngày, 8 hóa đơn gần nhất, chưa thu đủ, trả hàng hôm nay, việc cần xử lý (đơn giữ, đơn đặt đã xác nhận, đang giao, chuyển kho chờ nhận, sinh nhật), tồn kho + 5 phiếu kho, ca đang mở của tôi (số HĐ, doanh thu, tiền mặt ròng). Ngày theo múi giờ gian hàng; mọi truy vấn gắn tenant + phạm vi chi nhánh; không có `sales.report.view` → chỉ số liệu `seller_id = tôi`; lợi nhuận / giá trị tồn theo quyền xem giá vốn. Test T-250 ✅ |
| Web | `DashboardPage` viết lại + `dashboard.css` (`.dh-*`): hero xanh nối liền header với thẻ trắng (chọn kỳ Hôm nay / 7 ngày / Tháng này, doanh thu lớn, % so kỳ trước, Đơn / Khách / LN gộp), 8 lối tắt màu theo quyền, khối Cần xử lý (ẩn mục = 0, liên kết tới màn hình đã lọc: `/invoices?status=DRAFT`, `/invoices?unpaid=1`, `/products?stock=low`, `/transfers?tab=in`…), biểu đồ cột chạm để xem chi tiết, Hàng bán chạy có thanh tỷ lệ, Hoạt động gần đây dạng feed (avatar chữ cái, "x phút trước"), Tồn kho 2×2 + phiếu kho. Desktop: lưới 2 cột (biểu đồ / bán chạy / tồn kho bên trái, cần xử lý / hoạt động bên phải). Đã kiểm tra trên 375×812 và 1280×800 |
| Sửa kèm | `ProductsPage` nhận `?stock=low`, `InvoicesPage` nhận `?unpaid=1`; hướng dẫn mới "Đọc trang Tổng quan" trong `/help` |

### Triển khai lên VPS Ubuntu 22.04 (180.93.241.253, 1 vCPU / 1,25 GB)
`docs/deploy-ubuntu.md` + `scripts/deploy/{setup-ubuntu.sh, deploy.sh, erp-api.service, nginx-erp.conf}`: cài không Docker (swap 2 GB, Node 22 + pnpm qua corepack, PostgreSQL 16, Redis, nginx, user `erp`, `.env` tự sinh khóa, systemd, ufw, pg_dump hằng đêm, deploy key GitHub); `deploy.sh` clone / pull → install → build → migrate + sync-roles → rsync web → restart → kiểm tra API. Chưa chạy thử trên máy chủ thật (cần người dùng đăng nhập SSH).

### Triển khai thật (24/10/2026, 22:40–23:10)
Người dùng cấp quyền SSH bằng khóa (`ssh-copy-id`). `setup-ubuntu.sh` chạy sạch; `deploy.sh` lần 1 lỗi build API vì GitHub thiếu `apps/api/src/modules/uploads` (bị `.gitignore` `uploads/` nuốt) → sửa `.gitignore`, push `f5e0783`, deploy lần 2 thành công: API active, web lên tại http://baoancosmetic.com.vn (tên miền tenten đã trỏ A/CNAME về 180.93.241.253), ảnh hướng dẫn và API đều 200 qua domain. Đã bật `erp-autodeploy.timer`. HTTPS bật 23:15 (người dùng đồng ý điều khoản Let's Encrypt; chứng chỉ tới 22/01/2027, tự gia hạn, HTTP → HTTPS). Gian hàng thật `baoantamky` (Bảo Ân Tam Kỳ) do người dùng đăng ký 23:22, đã nâng ACTIVE / ENTERPRISE không hết hạn qua `/platform/tenants/:id`. Bước kế tiếp khi người dùng sẵn sàng: nhập dữ liệu từ KiotViet vào gian hàng này.

### Web app trên điện thoại (24/10/2026, 23:50)
Người dùng báo trang Thiết lập bị tràn ngang (header trôi theo) và muốn dùng như ứng dụng thật. Sửa: `.kv-settings` trên điện thoại `align-items: stretch` + `.kv-settings-body { width: 100% }` (cột flex với `flex-start` làm bảng không bị giới hạn chiều rộng), lưới "Cấu hình" bỏ inline 320px → `.kv-kv-wide` xếp dọc trên điện thoại, `.kv-page { overflow-x: clip }` làm lưới an toàn để nội dung rộng không kéo giãn trang (clip giữ được sticky). PWA: viewport `maximum-scale=1, user-scalable=no`, `touch-action: manipulation`, `overscroll-behavior-y: none`, `manifest.webmanifest` (standalone, portrait, màu xanh), icon 192/512/maskable/apple-touch sinh bằng `scripts/make-icons.mjs` (Playwright), meta Apple standalone + thanh trạng thái trong suốt; tiêu đề "Bảo Ân Cosmetic". Deploy: `deploy.sh` chỉ build phần thay đổi, timer 1 phút.

### Khung ứng dụng trên điện thoại (25/10/2026)
Trên iPhone chạy toàn màn hình: thanh trạng thái đè menu trượt (đã chừa `env(safe-area-inset-top)` cho drawer / modal / message / image preview) và thanh tab bị "đẩy lên" sau khi bàn phím đóng (lỗi viewport của iOS với phần tử `position: fixed`). Sửa tận gốc ở ≤ 767px: `.kv-shell` cao `100dvh`, flex cột — header, PlanBanner, thanh tab là phần tử tĩnh; `.kv-page` là vùng cuộn duy nhất (`overflow-y: auto`, `overscroll-behavior: contain`); các thanh sticky trong trang đổi mốc (`.hp-back`/`.tk-sticky` top 0, `.kv-doc-actions`/`.em-sticky` bottom 0); cuộn về đầu khi đổi trang; `focusout` / `visualViewport.resize` → `window.scrollTo(0,0)` (cửa sổ không bao giờ cuộn trong khung nên vô hại) để kéo viewport về chỗ cũ nếu iOS để lệch. Máy tính / tablet giữ nguyên cuộn theo cửa sổ.

### iPhone web app – bản sửa iOS 26 (25/10/2026, 10:15)
Nhật ký nginx xác nhận iPhone đã chạy bản khung ứng dụng mà thanh tab vẫn hở: khoảng hở bằng đúng chiều cao thanh trạng thái → lỗi iOS 26 ở chế độ standalone (`black-translucent`): `innerHeight` / `100vh` / `100dvh` và vùng `position: fixed` ngắn hơn màn hình. `src/iosViewport.ts` (chỉ khi `navigator.standalone`) đo `screen` để đặt `--app-h` (chiều cao thật) và `--ios-gap` (phần thiếu, giới hạn ≤ 100px để không nhầm với bàn phím), gắn lớp `ios-standalone` vào `<html>`; khung `.kv-shell` / `.pos-app` cố định từ mép trên cao `--app-h`; drawer, modal, xem ảnh, thanh nút ghim đáy trừ `--ios-gap`. Số đo được gửi về `/?_diag=…` (ghi trong nhật ký nginx, không dữ liệu cá nhân) để kiểm chứng trên máy thật; gỡ khi đã ổn định. Kèm: `src/updateWatcher.ts` tự tải bản mới khi mở / quay lại ứng dụng, nginx `Cache-Control: no-cache` cho trang.

## Phiên 7 — 25/10/2026 — SePay · chuyển toàn bộ dữ liệu KiotViet · danh sách dạng thẻ trên điện thoại

### SePay (thanh toán chuyển khoản tự động)
Backend: `BankGatewayConfig` / `BankTransferRequest` / `BankTransaction` (migration `bank_transfers_sepay`), `BankTransfersService` (cấu hình, khóa webhook chỉ lưu hash, yêu cầu VietQR theo mã BA + 8 số, webhook chống trùng theo id SePay, khớp mã, tự lập phiếu thu cho hóa đơn / cọc đơn, POS dùng `bankRequestId`, gắn tay / bỏ qua giao dịch chưa khớp, `GET /bank-transfers/status`), test T-260..T-266. Web: tab Tích hợp → SePay, `BankQrModal`, POS "QR chuyển khoản", "Thu qua QR" ở hóa đơn, "Cọc qua QR" ở đơn đặt hàng, `/cash/bank-transactions`, hướng dẫn `sepay-cai-dat`, `thu-tien-qr`. Gian hàng thật chưa cấu hình SePay (chủ cửa hàng tự tạo tài khoản SePay, nhập webhook `https://baoancosmetic.com.vn/api/v1/webhooks/sepay` và khóa sinh trong Tích hợp → SePay).

### Chuyển dữ liệu KiotViet → gian hàng `baoantamky` (máy chủ thật)
Xuất file trong Chrome của chủ cửa hàng (KiotViet "MỸ PHẨM BẢO ÂN"), nhập trên máy chủ bằng `import-file` (BR-177):
- Hàng hóa: 7.638 hàng / 9.460 mã (đang kinh doanh + ngừng kinh doanh, 2 kho Kho bán hàng / Kho tổng Bảo Ân); 31 dòng tồn âm ở KiotViet nhập 0, cần kiểm kho; 1 combo ngừng KD không có thành phần (HH000010) bỏ qua.
- Nhà cung cấp 265, nợ 34.929.291.589 — khớp KiotViet. Khách hàng 36.480, điểm đồng bộ cho 29.639 khách, công nợ ròng 237.452.688 (KiotViet 237.452.689, lệch 1 đồng làm tròn).
- Lịch sử hóa đơn: KiotViet chỉ cho xuất chi tiết ≤ 4.000 hóa đơn mỗi lần và xử lý từng file một (yêu cầu gửi khi đang xử lý bị bỏ qua) → xuất theo tháng, tháng vượt 4.000 (01/2022, 01/2025) chia đôi, mỗi file kiểm lại khoảng ngày. 83 tháng 15/12/2019 → 25/10/2026 13:47: 201.163 hóa đơn khác nhau trong file; đã nhập 201.163 (465.847 dòng hàng) hóa đơn, doanh thu 90.590.609.431 đ, 1.648 hàng giữ chỗ cho mã cũ, lỗi 0. Hóa đơn đã hủy không có trong danh sách xuất mặc định của KiotViet nên không nhập. Hóa đơn bán sau 13:47 ngày 25/10 cần nhập bổ sung khi chuyển hẳn sang hệ thống mới (chạy lại sẽ bỏ qua hóa đơn đã có).
- Hóa đơn nhập không tính "chưa thu đủ" (BR-178, test T-251).

### Danh sách dạng thẻ trên điện thoại
`components/ResponsiveTable` thay `Table` của antd ở 60 màn (trừ giỏ hàng POS đã có giao diện riêng): máy tính giữ nguyên bảng; điện thoại (≤ 767px) mỗi dòng là một thẻ dựng từ chính các cột — tiêu đề (cặp "Mã …"/"Tên …" thì tên làm tiêu đề, mã làm dòng phụ), số tiền bên phải, nhãn trạng thái, ảnh, lưới nhãn/giá trị 3 cột (ẩn ô rỗng), nút thao tác cuối thẻ; chạm thẻ mở chi tiết ngay trong thẻ; phân trang gọn. Cột chỉnh được bằng `mobile` ('title' | 'subtitle' | 'right' | 'badge' | 'image' | 'full' | 'actions' | 'hide') và `mobileRender`. Đã tinh chỉnh Hàng hóa, Hóa đơn, Phiếu kho; kiểm tra trên trình duyệt 375×812 các màn khách hàng, nhập hàng, tồn kho, phiếu thu/chi, người dùng, bảng giá, ca, khuyến mãi, NCC, báo cáo.

## Phiên 8 — 07/11/2026 — Bán online: web bán hàng + Flash Sale

### Web bán hàng cho khách (`/shop`)
Gói riêng `apps/web/src/shop/*` (React + react-router, **không** antd): `main.tsx` chọn gói theo đường dẫn, `/shop…` chỉ tải khoảng 86 KB (đã nén), phần quản lý giữ nguyên. Trang chủ (ảnh bìa, dải FLASH SALE có đồng hồ đếm ngược theo giờ máy chủ, nhóm hàng, sắp xếp, tìm kiếm, xem thêm), chi tiết hàng (ảnh vuốt, biến thể, còn hàng, Flash Sale), giỏ hàng (ước tính giá Flash Sale theo suất / tối đa mỗi đơn), đặt hàng (họ tên, SĐT, địa chỉ, ghi chú, ô chống bot, chống gửi trùng), trang đặt thành công / tra cứu đơn, nút gọi / Zalo nổi. Thiết kế cho điện thoại trước, 3–5 cột trên máy tính.

### Quản trị (menu Bán online)
`/online/settings` – mở / đóng web, đường dẫn + QR, công tắc hiển thị giá / Flash Sale / nhận đơn / số lượng còn / ẩn hàng hết / chỉ hàng có ảnh (lưu ngay), thông tin cửa hàng, logo, ảnh bìa, màu, chi nhánh + kho nhận đơn, nhóm hàng ẩn. `/online/flash-sales` – danh sách (lọc trạng thái, công tắc bật / tắt từng chương trình), trình sửa (thêm hàng bằng tìm kiếm / quét mã, giá hoặc %, số suất, tối đa / đơn, giảm đồng loạt). "Đơn đặt trên web" = `/orders?source=ONLINE`, có số đơn chờ trên menu. Quyền mới `online.manage`.

### Backend
Module `online` (`ShopSettingsService`, `FlashSalesService`, `StorefrontService`, `OnlineController`, `StorefrontController` công khai). Migration `online_shop_flash_sale`. `OrdersService` trả suất Flash Sale khi hủy / xóa đơn. BR-180..BR-186, test T-270..T-276. Sửa test T-242 (ngày chấm công ghi cứng 23–24/10 rơi khỏi khoảng 7 ngày).

### Còn hàng trên web cộng tồn nhiều kho (07/11/2026)
Theo yêu cầu chủ cửa hàng: web tính còn / hết hàng bằng tổng tồn các kho (`stockWarehouseIds`, mặc định mọi kho đang hoạt động) thay vì một kho; đơn web tự gắn vào kho cùng chi nhánh đủ hàng. Trên máy chủ: hàng còn bán trên web tăng từ 1.540 (chỉ Kho bán hàng) lên số cộng cả Kho tổng Bảo Ân. Test T-277.

### Giao diện điện thoại theo app KiotViet (09/11/2026)
Nhân viên chuyển từ KiotViet sang nên bố cục điện thoại làm giống app KiotViet: thanh tiêu đề trắng (tên cửa hàng xanh, chuông thông báo gom đơn web chờ + tiền về chưa khớp, tài khoản), thanh tab Tổng quan · Hàng hóa · Bán hàng · Hóa đơn · Khác (menu đầy đủ, bỏ nút ☰). Tổng quan (`.dk-*`): hai nút chọn kỳ / chi nhánh, thẻ "N hóa đơn – doanh thu to" + "Lợi nhuận" ẩn bằng *** (nút mắt, nhớ trong máy), dòng trả hàng / chưa thu đủ, hàng icon lối tắt, khối Doanh thu có trục tiền (3Tr/2Tr/1Tr) và nút đổi cột ↔ tròn (tỷ trọng hàng bán chạy). Hàng hóa (`ProductsMobile`, `.pm-*`): tiêu đề + tìm / sắp xếp / …, chip lọc (phễu mở ngăn Bộ lọc dùng chung `ProductFilters`, Loại hàng, Giá bán / Giá vốn, Tồn kho), dòng "Tổng tồn / N hàng hóa", dòng hàng ảnh – tên – mã | giá – "Tồn: x ĐVT", cuộn vô hạn, nút + nổi, chi tiết mở dạng tấm trượt từ dưới. Máy tính giữ nguyên (chỉ thêm nút cột / tròn ở biểu đồ). `FilterPanel` nhận `open` / `hideToggle`.


### Bán hàng & tab Khác trên điện thoại theo app KiotViet (10/11/2026)
Màn Bán hàng điện thoại tách thành `PosMobile` (`pages/pos/PosMobile.tsx`, `pos-mobile.css`, tiền tố `.ps-`); `PosPage` giữ toàn bộ logic giỏ / khuyến mãi / điểm / QR / ca và truyền xuống qua `PosMobileCtx`, máy tính không đổi. Danh mục: tiêu đề "Bán hàng" + nút Đơn tạm, ô tìm (Enter / quét camera → thêm thẳng theo mã vạch), nút + thêm hàng hóa mới, hàng "Khách lẻ · Bảng giá chung · phễu lọc nhóm hàng", dòng "Kho bán hàng ›" (đổi kho), danh sách hàng của kho (ảnh, tên, mã, tồn đỏ khi 0, giá xanh) bấm để thêm vào giỏ (badge số lượng trên ảnh; nhiều phiên bản → tấm chọn phiên bản), cuộn vô hạn. Giỏ trống: viên tròn Đặt hàng / Bán hàng / ⋯ (chế độ nhớ trong máy); có hàng: thanh "Tổng tiền hàng" → giỏ hàng. Giỏ: × / tiêu đề đổi chế độ / thông tin đơn (ghi chú, nhân viên, kho, hóa đơn đang mở), tìm hàng, hàng Khách lẻ ›, Bảng giá ›, dòng hàng ảnh – tên – giá | − SL + (viền đỏ, bấm − ở 1 = bỏ dòng; bấm tên mở tấm chi tiết: đơn vị, lô, đơn giá, giảm giá dòng, ghi chú, xóa), chân trang Tổng tiền hàng (N) / Giảm giá / Khách cần trả, nút Lưu tạm (giữ đơn) + Thanh toán (mở tấm thanh toán cũ). Chế độ Đặt hàng: Lưu tạm = đơn nháp, Đặt hàng = `POST /orders` confirm (giữ tồn), bỏ dòng hàng tặng (BR-100). Menu ⋯: Xử lý đặt hàng, Lập phiếu thu (`/payments?direction=IN&new=IN` mở form ngay), Trả hàng, Mở / Đóng ca, Danh sách ca, Hóa đơn mới. `addHit` cộng số lượng khi bấm nhanh hai lần (kiểm tra trên giỏ mới nhất). Tab Khác → trang `/more` (`pages/more/MorePage.tsx`, `.mr-`): thẻ cửa hàng (tên, chi nhánh ▾ đổi nhanh, bút → Thiết lập), lưới 2 cột theo nhóm Giao dịch / Hàng hoá / Bán online (badge đơn web) / Đối tác / Giao hàng / Nhân viên / Sổ quỹ (badge chuyển khoản chưa khớp) / Báo cáo, Cài đặt chung, Hướng dẫn, Đăng xuất; ẩn thanh tiêu đề chung trên trang này. Thanh tab dưới tách thành `MobileTabBar` (dùng cả ở POS); bỏ ngăn kéo menu trái. Hướng dẫn (batDau, banHang) và `scripts/capture-guide.mjs` cập nhật theo bố cục mới.

### Hóa đơn, chi tiết hóa đơn, trả hàng và màn Thanh toán trên điện thoại theo app KiotViet (10/11/2026)
- **Danh sách Hóa đơn** (`pages/sales/InvoicesMobile.tsx`, `sales-mobile.css`): tiêu đề + tìm / sắp xếp; chip Bộ lọc · Tháng này ▾ (Hôm nay / Hôm qua / Tuần này / Tháng này / Tháng trước / Toàn thời gian / Tùy chọn) · Tất cả chi nhánh ▾; dòng tổng "Tổng tiền hàng ▾" (đổi được sang Khách cần trả / Khách đã trả / Còn nợ) + số hóa đơn, tính trên toàn bộ kết quả lọc; danh sách nhóm theo ngày (HÔM NAY / HÔM QUA / THỨ …): tên khách, tổng, giờ · mã, hình thức thanh toán (Tiền mặt / Chuyển khoản / Kết hợp / Nợ … / Giữ đơn / Đã hủy), mặt hàng đầu tiên xN, "+N mặt hàng khác"; cuộn vô hạn; nút + mở Bán hàng. Liên kết `?search=` / `?unpaid=` chuyển sang toàn thời gian. Máy tính giữ bảng cũ (`InvoicesDesktop`).
- **API `GET /invoices`**: mỗi dòng thêm `firstLine {name, quantity, unitName}` và `paymentMethods[]` (phiếu thu POSTED của trang, 1 truy vấn); phản hồi thêm `summary {count, subtotal, total, paid, discount, due}` trên toàn bộ điều kiện lọc (bỏ hóa đơn hủy trừ khi lọc đúng trạng thái). `GET /invoices/:id` và `returnable/:invoiceId` trả thêm `imageUrl` của phiên bản / hàng hóa; `salesOrder.source` cho "Kênh bán".
- **Chi tiết hóa đơn** `/invoices/:id` (`InvoiceDetailPage.tsx`): điện thoại = trang toàn màn hình như KiotViet (‹, mã + sao chép, trạng thái, khách, dòng hàng có ảnh, Tổng tiền hàng (N) / Giảm giá / Khuyến mại / Voucher / Thuế / Khách cần trả / Khách đã trả ⌄ hình thức → từng phiếu thu / Còn nợ / Đã trả hàng / Giá vốn – lợi nhuận, ghi chú, lưới Bảng giá · Kênh bán · Người bán · Ca · Chi nhánh · Kho · Vận đơn · Phiếu trả); thanh dưới In · Trả hàng · Thu nợ (giữ đơn: Mở ở Bán hàng · Xóa); menu ⋯: Trả hàng, In, Chia sẻ (Web Share / sao chép), Thu nợ, QR thu tiền, Tạo vận đơn, Huỷ hoá đơn. Máy tính: thẻ `InvoiceDetail` cũ + nút quay lại. Thao tác dùng chung ở `InvoiceShared.tsx` (`useInvoiceActions`, `paymentLabel`, `Thumb`).
- **Khung điện thoại**: `components/layout/layoutStore.ts` – `useFullscreenPage()` ẩn thanh tiêu đề cửa hàng và thanh tab dưới cho các trang có thanh tiêu đề riêng (`kv-shell-nohead` + `kv-shell-full`).
- **Trả hàng hóa đơn** (`SalesReturnMobile.tsx`, logic vẫn ở `ReturnEditor`): ‹ "Trả hàng hóa đơn" + mã · ngày, biểu tượng phiếu → tấm Thông tin (lý do, ngày, phí trả hàng, ghi chú, tóm tắt tiền hoàn); dòng Khách / Lý do › / Kho; "Hàng trả" với ảnh, tên, giá hoàn xanh, − SL/còn trả được + (bấm tên → tấm sửa SL, tình trạng Nhập lại kho / Hàng hỏng, giá hoàn nếu có quyền, ghi chú); "Thêm hàng mua" chuyển sang Đổi hàng (tìm / quét hàng mua, − SL +, tấm sửa lô / giá / giảm / bỏ); chân trang Lưu nháp, Tổng trả (N), Tiền hàng mua, Khách cần trả thêm / Hoàn lại khách, nút Thanh toán (ReturnCompleteModal) hoặc Hoàn tất đổi hàng (tấm thu thêm / hoàn lại / ghi có công nợ). `RLine`/`XLine` có `imageUrl`.
- **Màn Thanh toán của Bán hàng** (`PosMobile` view `pay`, thay cho ngăn kéo cũ): ‹ Thanh toán; thẻ "Xem hàng trong đơn (N) ›" (tấm Hàng hoá trong đơn); KHÁCH HÀNG; GIAO HÀNG – "Nhập thông tin giao hàng" (tên, SĐT, địa chỉ, ĐVVC, phí ship, ghi chú → lưu vào `CartTab.delivery`, `submitSale` tạo vận đơn `POST /deliveries` ngay sau khi hóa đơn xong); thẻ tổng: Tổng tiền hàng (N), Giảm giá (VND/%) ô gạch chân (bấm nhãn đổi chế độ), Khuyến mãi, Thuế, Điểm, Khách cần trả (xanh), Khách thanh toán (ô gạch chân = tiền khách đưa / số tiền thẻ-ví), mệnh giá gợi ý, Tiền thừa, Tham chiếu, dòng Kết hợp, Còn nợ; dải Tiền mặt · Chuyển khoản · Thẻ · Ví (gạch xanh dưới mục chọn) + ••• (Kết hợp / Khác); thẻ Khuyến mãi (promoBlock), Điểm (loyaltyBlock), GHI CHÚ; nút Thanh toán / Tạo mã QR. `PosMobileCtx` nhận `pay {mode, cashGiven, single, mixed, paid, due, change, sepayReady, qrBusy, checkout, startQr, reopenQr, suggest, methods}`, `setDiscountMode`, `promoBlock`, `loyaltyBlock`.
- **Nút Đơn tạm**: biểu tượng tờ phiếu có đồng hồ (SVG riêng `HeldIcon`) với số đơn DRAFT của chi nhánh (`useInvoices({status:'DRAFT', pageSize:1}).meta.total`).
- Hướng dẫn (`banHang.ts`: pos-thanh-toan, giu-don, hoa-don, tra-hang-doi-hang) và `scripts/capture-guide.mjs` (shot `pos-pay`, `invoice-detail` / `pos-mixed` / `pos-qr` trên điện thoại) cập nhật. Test API bán hàng (sales, sales-returns, sales-hardening) 32/32 xanh. Đã thử trên khung 375px: danh sách → chi tiết → ⋯ → Trả hàng / Đổi hàng; POS → giỏ → Thanh toán (Thẻ, Kết hợp, mệnh giá, giao hàng) → hóa đơn HD000026 + vận đơn GH000003 trên CSDL demo cục bộ.

### Bảng giá từ KiotViet (10/11/2026)
- Loại nhập mới **PRICEBOOKS** (`import-parsers.ts` FIELDS.PRICEBOOKS, `import.service.ts` `importPriceBooks`): mỗi cột giá không khớp trường chuẩn (Mã hàng, Tên hàng, Giá bán/Bảng giá chung, Giá vốn, Giá nhập cuối) = một bảng giá, tiêu đề cột = tên; mã hàng → biến thể theo sku hoặc mã hàng hóa (hàng 1 biến thể); mã ĐVT quy đổi / alias KiotViet bỏ qua (`unitCodes`), mã lạ báo lỗi (`unknownCodes`). Chạy lại = thay toàn bộ giá của bảng cùng tên (snapshot – bảng "tự tính theo %" của KiotViet lưu thành giá cụ thể). Tùy chọn `priceBookMeta` (status / startsAt / endsAt / customerGroups / priority theo tên), `updateBasePrice` (cập nhật giá bán chung), `priceBookColumns`. CLI `import-file.js --type PRICEBOOKS --file x.json` nhận `{headers, rows, meta}` (meta → priceBookMeta). Web: loại "Bảng giá" ở Nhập từ Excel KiotViet (tùy chọn Cập nhật bảng giá đã có / Cập nhật giá bán chung; ô kết quả Bảng giá · Dòng giá · Mã ĐVT bỏ qua). Test T-228. Qua Public API chưa hỗ trợ (báo lỗi hướng dẫn dùng file).
- **Lấy dữ liệu từ KiotViet (không cần Public API)**: trong tab KiotViet đã đăng nhập (`https://baoancosmetics.kiotviet.vn/man/#/PriceBook`), dùng `$http` của AngularJS (`angular.element(document.body).injector().get('$http')`) gọi API nội bộ `https://api-man1.kiotviet.vn/api/pricebook` (danh sách bảng giá: Id, Name, IsActive, StartDate, EndDate, ForAllCusGroup, PriceBookCustomerGroups…) và `POST /api/pricebook/getlistitems?PriceBookIds=0,<id>,…` (body `{}` → trả **toàn bộ** mặt hàng: Code, Name, Price (bảng giá chung), `Pb2..PbN` = giá theo vị trí id trong PriceBookIds, `HasAutoCalcN` = tự tính). Ghép thành `{headers, rows, meta}`, sao chép ra clipboard bằng `document.execCommand('copy')` (textarea; `navigator.clipboard` treo), lưu bằng `LC_ALL=en_US.UTF-8 pbpaste` (pbpaste mặc định ra Mac Roman làm hỏng tiếng Việt), scp lên `/root/kiotviet-import/pricebooks/` (700/600).
- Cửa hàng có 12 bảng giá (11 + chung): Bảng giá CTV, BẢNG GIÁ MAKE UP ARTIS -10% và MAKEUP ARTIST - 13% (tự tính theo %), Bảng giá sỉ 10, checkin10 (05–19/11/2026), GIÁ SỈ 8%, GÍA SỈ CẤP 2 (6.5%), SỈ CẤP 1-5.5%, SỈ CẤP 2 11% – mỗi bảng 5.825 giá (checkin10 5.781) trên 5.831 mã; KM 20/10 FLOWER KNOWS (ngừng) và MUA LẺ GIÁ SỈ (hết hạn 20/10) không có giá → không tạo. Tất cả áp dụng mọi khách / mọi chi nhánh (ForAllCusGroup).

### Chấm công theo GPS tại chi nhánh & chống chấm công hộ (10/11/2026)
- **Schema** (migration `20261110035838_attendance_gps_devices`): `branches.latitude/longitude/radius_meters`; `attendances` thêm `accuracy, distance_meters, out_latitude/out_longitude/out_distance_meters, device_id, ip, user_agent, flags[]`; bảng mới `attendance_devices` (tenant, user, device_id duy nhất theo gian hàng, name, status TRUSTED/PENDING/BLOCKED, first/last_seen, approved_by).
- **Cấu hình** (Thiết lập → Chính sách): `attendance.gpsRequired` (phải đứng tại chi nhánh), `attendance.radiusMeters` (mặc định 150), `attendance.maxAccuracyMeters` (từ chối sai số lớn, mặc định 150), `attendance.deviceLock` (mỗi nhân viên một thiết bị tin cậy). Tọa độ + bán kính riêng đặt ở tab Chi nhánh (nút "Lấy vị trí hiện tại" dùng GPS của máy, link mở Google Maps; danh sách hiện tag GPS).
- **API** `employees.service.ts`: `checkIn` → `geoCheck` (haversine; khi bắt buộc: thiếu GPS → `ATTENDANCE_GPS_REQUIRED`, sai số > max → `ATTENDANCE_GPS_INACCURATE`, khoảng cách − min(sai số, 50) > bán kính → `ATTENDANCE_OUT_OF_RANGE`; không bắt buộc → chỉ gắn cờ) và `deviceCheck` (thiết bị lần đầu → TRUSTED; thiết bị thứ hai khi khóa → PENDING + `ATTENDANCE_DEVICE_UNTRUSTED`; thiết bị của người khác → `ATTENDANCE_DEVICE_SHARED` khi khóa, cờ `DEVICE_SHARED` khi không; BLOCKED → `ATTENDANCE_DEVICE_BLOCKED`); lưu ip / user agent / cờ. `checkOut` nhận vị trí, chỉ gắn cờ (`OUT_NO_GPS`, `OUT_OUT_OF_RANGE`, `DEVICE_CHANGED`). `GET attendance/current?deviceId=` trả `policy`, `device` (status, OTHER_USER nếu của người khác), `branches` (hasGeo, radius). `GET/PATCH/DELETE attendance/devices` (attendance.view / employee.manage). Test T-246.
- **Web**: Chấm công → Của tôi: mã thiết bị sinh một lần (`localStorage att.deviceId`) + tên thiết bị từ user agent; dòng chính sách (bán kính chi nhánh, trạng thái thiết bị); nút "ĐANG LẤY VỊ TRÍ…" (enableHighAccuracy, 15 s khi bắt buộc) và thông báo "cách cửa hàng … m"; lỗi thân thiện theo mã. Toàn bộ nhân viên: cột/ô "Vị trí" (khoảng cách, tag Nghi vấn với tooltip cờ), nút "Thiết bị" mở ngăn kéo duyệt / khóa / xóa thiết bị. Guide cham-cong cập nhật.

### Lịch sử trả hàng từ KiotViet & màn Trả hàng điện thoại (11/11/2026)
- Loại nhập mới **RETURNS** (`import-parsers.ts` FIELDS.RETURNS, `import.service.ts` `importReturns`): một dòng = một mặt hàng trả; phiếu gắn vào hóa đơn gốc theo mã KiotViet (`external_ref` của hóa đơn đã nhập, mã `KV-…` hoặc mã hệ thống); dòng khớp dòng hóa đơn theo biến thể → cùng hàng hóa → giá bán (đơn giá hoặc thành tiền / SL) còn số lượng chưa trả → hóa đơn một dòng; mã hàng tra qua `resolveLineCodes` (tách từ nhập hóa đơn: sku / mã hàng / mã ĐVT / alias). Phiếu hoàn thành cộng `returned_quantity` dòng và `returned_amount` hóa đơn (không vượt tổng – ràng buộc `invoices_returned_range`); không ghi kho, sổ quỹ, công nợ; phương thức KiotViet lưu trong ghi chú. Mã phiếu `KV-<mã>`, chạy lại bỏ qua mã đã có; thiếu hóa đơn gốc → lỗi + ô `missingInvoices`. Đối soát thêm `importedReturns`. Web: loại "Trả hàng" ở Nhập từ Excel KiotViet (chi nhánh mặc định, bỏ qua trước ngày), ô "Thiếu hóa đơn gốc", thẻ "Trả hàng lịch sử" ở Đối soát, hướng dẫn xuất file. CLI nhận `.json {headers, rows}`. Test T-229.
- API `GET /sales-returns` trả thêm `summary {count, subtotal, refund, refunded, due}` (bỏ phiếu hủy trừ khi lọc đúng trạng thái), `firstLine`, `paymentMethods` (phiếu chi đã ghi sổ phân bổ vào phiếu trả).
- `SalesReturnsMobile.tsx`: màn Trả hàng điện thoại theo app KiotViet (nút quay lại, tìm / sắp xếp, chip bộ lọc – kỳ – chi nhánh, tổng theo chỉ tiêu chọn, "N phiếu", nhóm theo ngày, dòng = khách · tiền · giờ • mã · phương thức / còn hoàn / Cấn trừ · mặt hàng đầu + "+N mặt hàng khác", nút + tạo phiếu); chip kỳ dùng chung `periodRange/dayLabel` xuất từ `InvoicesMobile.tsx`.
- **Máy chủ thật**: dữ liệu lấy từ tab KiotViet đang đăng nhập (`GET api-man1 /api/returns?$top=200&$skip=…&Includes=Invoice,Payments,ReturnDetails,Customer`, bảng Id → mã hàng từ `/api/products` 9.669 mã, mã hàng đã xóa lấy qua `/api/returns/{id}` dạng `…{DEL}` → safeCode `…DEL` khớp hàng giữ chỗ) → `/root/kiotviet-import/returns/returns-20261111.json` → `sync-step.sh … RETURNS`. KiotViet có 2.463 phiếu: 250 phiếu **không gắn hóa đơn** (2019–2025, 85,7 triệu) không nhập được (mô hình bắt buộc hóa đơn gốc); 2.212 phiếu gắn hóa đơn → đã nhập **2.202** (2.187 hoàn thành 849,5 triệu + 15 hủy), còn 10 phiếu thiếu hóa đơn gốc (3 phiếu 09–10/11 chờ đồng bộ hóa đơn sau 06/11, 7 phiếu của hóa đơn đã hủy / không có trong lịch sử). Tháng 11: 6 phiếu 5.272.900 + 3 phiếu chờ = 6.743.900 đúng bằng KiotViet.


### Đồng bộ KiotViet lần 4 & rà soát dữ liệu còn thiếu (11/11/2026)
- Xuất từ tab KiotViet đã đăng nhập (Chrome, tab mới): hóa đơn chi tiết 06–11/11 (312 hóa đơn), hàng hóa (5.837 dòng), khách hàng (36.671), NCC (266) → `/root/kiotviet-import/sync-1111/`; chạy `sync-all.sh … s1111` (hàng hóa 135 s, NCC 3 s, khách 1.113 s, hóa đơn 10 s) rồi `post-1111.sh` (RETURNS 4 s, PRICEBOOKS 6 s). Bảng giá lấy lại bằng `getlistitems` (5.837 mã, 11 bảng) → `pricebooks/pricebooks-20261111.json`.
- Kết quả: hàng hóa +33 biến thể / 5.751 cập nhật, 52 ĐVT, 430 dòng tồn (3 phiếu), **54 mã tồn âm bên KiotViet → ghi 0 (cần kiểm kho)**, 1 lỗi `SP3337876321` (combo DALBA SET 3 TUÝP KCN không có thành phần → không tạo, bảng giá cũng bỏ mã này); NCC +1, 9 điều chỉnh nợ; khách +48, 28 nợ, 167 điểm; hóa đơn +267 (45 trùng bỏ qua) → **202.175 hóa đơn, mới nhất 11/11 18:16**; trả hàng +3 (TH002359/61/62) → 2.205, còn 7 phiếu thuộc hóa đơn đã hủy; bảng giá 9 bảng / 51.922 giá.
- Đối chiếu với KiotViet: tháng 11 có 589 hóa đơn (khớp), 9 phiếu trả 6.743.900 (khớp); nợ khách 200.411.289 và nợ NCC 35.214.217.112 khớp đến đồng; khách 36.670 (KiotViet 36.671, 1 dòng bỏ qua), NCC 266.
- **Còn nằm trên KiotViet, chưa chuyển** (đếm qua API nội bộ 11/11): đặt hàng 30.957; nhập hàng 6.441 phiếu (58,9 tỷ, 2019–2026); trả hàng nhập 8; kiểm kho 8.425; xuất hủy 5; sổ quỹ ≈ 203.000 phiếu thu/chi; hóa đơn đã hủy ≈ 1.760; 250 phiếu trả không hóa đơn; 18 tài khoản nhân viên (6 đang hoạt động: baoancosmetics, yennhungkho, nhiphan123, thaoly11, ca11, nhungcod) – hệ thống mới chỉ có 1 tài khoản; chi nhánh thứ 2 "MỸ PHẨM BẢO ÂN 2"; 12 đối tác giao hàng; 1 đợt voucher (2023); 8.743 ảnh vẫn trỏ CDN KiotViet.
- Máy chủ: đã có sao lưu `pg_dump` hằng đêm 02:00 (`/etc/cron.d/erp-backup` → `/var/backups/erp`, giữ 14 ngày, ~80 MB/bản, 1,1 GB) nhưng chỉ nằm trên cùng VPS; đĩa 14/16 GB (còn 1,8 GB), journal 1 GB.

### Chuẩn bị chuyển đổi & lịch sử nhập hàng KiotViet (11/11/2026, tối)
- **Tài khoản nhân viên** (máy chủ thật): tạo 5 tài khoản theo danh sách đang hoạt động trên KiotViet – yennhungkho (Thủ kho: WAREHOUSE + CASHIER), nhiphan123, thaoly11, ca11, nhungcod (CASHIER), tất cả chi nhánh, mật khẩu ngẫu nhiên không lưu → chủ cửa hàng đặt lại ở Thiết lập → Người dùng trước khi giao. Chi nhánh CN01 đổi tên "Chi nhánh trung tâm" → "MỸ PHẨM BẢO ÂN", địa chỉ 156 Hùng Vương, Tp Tam Kỳ (KiotViet có chi nhánh 2 "MỸ PHẨM BẢO ÂN 2" cùng địa chỉ = kho "Kho tổng Bảo Ân" ở đây, không tạo thêm chi nhánh).
- **Số dư quỹ đầu kỳ** lấy theo Sổ quỹ KiotViet 11/11 19:40: Két tiền mặt QT0001 31.428.201.286; tạo QT0002 Tài khoản ngân hàng (BANK) 56.149.935.044 (= Tổng quỹ 87.585.241.330 − tiền mặt − ví); QT0003 Ví điện tử (EWALLET) 7.105.000. Đây là số KiotViet đang ghi (chưa từng kiểm quỹ) – cần Kiểm quỹ theo số đếm thực tế vào ngày chuyển đổi.
- **Kiểm kho KK000002** (nháp, Kho bán hàng, 54 dòng): các mã KiotViet báo tồn âm khi đồng bộ (hệ thống ghi 0) – đếm thực tế rồi cân bằng.
- **Nhập hàng lịch sử – loại nhập PURCHASES** (`import-parsers.ts` FIELDS.PURCHASES theo file "Mua hàng → Nhập hàng → Xuất file → File chi tiết": Mã nhập hàng, Thời gian, Mã/Tên NCC, Người nhập, Tổng tiền hàng, Giảm giá phiếu nhập, Chi phí nhập trả NCC, Cần trả NCC, Tiền đã trả NCC, Chi phí nhập khác, Số hóa đơn đầu vào, Trạng thái, dòng: Mã hàng, ĐVT, Đơn giá, Giảm giá, Giá nhập, Thành tiền, Số lượng; `import.service.ts` `importPurchases`): "Đã nhập hàng" → POSTED chỉ là lịch sử (không ghi kho, giá vốn, công nợ NCC, sổ quỹ), "Phiếu tạm" → DRAFT (hoàn tất sau sẽ nhập kho như thường), "Đã hủy" → CANCELLED; chi phí nhập thành `purchase_receipt_costs`; dòng theo mã ĐVT quy đổi quy về đơn vị gốc; mã không còn trong danh mục → hàng giữ chỗ (`createPlaceholderProducts` dùng chung với hóa đơn); NCC chưa có → tạo theo mã/tên; chạy lại bỏ qua mã đã có, phiếu DRAFT mà KiotViet đã nhập/hủy thì đổi trạng thái. Mã phiếu KV-PN…; `paid` chặn ≤ total (ràng buộc `purchase_receipts_paid_range`). Đối soát thêm "Nhập hàng lịch sử"; web: loại "Nhập hàng" ở Nhập từ Excel, ô "NCC tạo mới" / "Hàng giữ chỗ"; hướng dẫn; CLI; test T-230 (23/23 xanh).
- **Chạy trên máy chủ thật**: KiotViet xuất được cả 6.441 phiếu (2019–2026, 39.536 dòng) trong một file 6,4 MB nhưng CLI hết bộ nhớ (heap 900 MB) → tách 8 file ~5.000 dòng theo ranh giới phiếu (`NhapHang-part01..08.xlsx`, `purchases-1111.sh`), mỗi file 10–13 s. Kết quả: 6.441 phiếu (6.422 POSTED 58.744.548.843 + 19 DRAFT 140.468.832 = **58.885.017.675 đúng tổng "Cần trả NCC" trên KiotViet**), 39.536 dòng, 33 hàng giữ chỗ, 1 NCC tạo mới, 0 lỗi; nợ NCC vẫn 35.214.217.112 (không đổi). Chưa chuyển: trả hàng nhập (8 phiếu), đặt hàng, kiểm kho, sổ quỹ, hóa đơn đã hủy.

### Lịch sử đặt hàng & sổ quỹ KiotViet (11/11/2026, tối muộn)
- **Loại nhập ORDERS** (`FIELDS.ORDERS` theo file "Đơn hàng → Đặt hàng → Xuất file → File chi tiết", 52 cột; `importOrders`): "Hoàn thành" → COMPLETED gắn `invoiceId` = hóa đơn KV-<Mã hóa đơn> (mỗi hóa đơn một đơn), "Đã hủy" → CANCELLED, "Phiếu tạm" → DRAFT, "Đang xử lý/giao" → CONFIRMED không giữ tồn; cọc = "Khách đã trả" ghi `depositAmount` (không tạo phiếu thu); người nhận / ĐVVC / mã vận đơn / kênh bán ghi vào ghi chú; `source` theo kênh (Bán trực tiếp → POS, FACE BOOK → FACEBOOK, Shopee, Lazada/TikTok/online → ONLINE, còn lại OTHER – "KÊNH SỈ", "J&T", "Gửi Xe"…); dòng theo mã ĐVT quy đổi như hóa đơn; chạy lại bỏ qua mã đã có, đơn mở mà KiotViet đã hoàn thành/hủy thì đóng. Test T-231.
- **Loại nhập CASHBOOK** (`FIELDS.CASHBOOK`; `importCashBook`, ghi theo lô `createManyAndReturn` 500 phiếu): chiều theo loại phiếu / dấu tiền; Cash → quỹ CASH, Transfer/Card → BANK, ví → EWALLET của chi nhánh; mã phiếu TTHD…/TTHDD_TH… → hóa đơn, TTTH… → phiếu trả, TTDH… → đơn đặt, PCPN… → phiếu nhập: gắn `payment_allocations` + đối tác từ chứng từ (hoặc theo "Mã đối tác"); phiếu không gắn chứng từ → danh mục thu/chi theo "Loại thu chi" (tự tạo); "Đã hủy" → CANCELLED; không ghi sổ công nợ, không cộng `cash_accounts.balance` → sau khi nhập đặt quỹ đầu kỳ = tồn quỹ KiotViet − Σ phiếu đã nhập. Test T-232. Đối soát thêm "Đặt hàng lịch sử" / "Sổ quỹ lịch sử".
- **Dữ liệu KiotViet**: file chi tiết đặt hàng bị giới hạn 50.000 dòng/lần → xuất 4 khoảng (26/06/2024–nay 11.683 đơn; 2019–2021 6.228; 2022–6/2023 7.147; 7/2023–25/6/2024 5.474), tách 31 file ~5.000 dòng (`DatHang-*.xlsx`, `orders-1111.sh`). File Sổ quỹ của KiotViet chỉ có 5 cột (không có phương thức, trạng thái, đối tác) → lấy qua API nội bộ `GET /api/cashflow?$top=1000&$skip=…&$orderby=Id` (Code, TransDate, CashGroup, PartnerName/Code/Type, Amount (chi âm), Method Cash/Transfer/Card, StatusValue, Description, BranchId, UserId, Origin) chạy nền trong tab, ghép `{headers, rows}` 13 cột, chép từng khối 40.000 dòng qua clipboard (`cf-chunk.sh`).
- **Kết quả đặt hàng trên máy chủ thật**: 30.532 đơn (148.961 dòng, 0 lỗi) – 30.413 hoàn thành 36,93 tỷ (29.985 gắn hóa đơn), 119 phiếu tạm còn mở 208,5 triệu, 2 hàng giữ chỗ; mỗi file ~18 s. KiotViet đếm 30.533 (lệch 1) và 424 đơn đã hủy không xuất ra.
- **Kết quả sổ quỹ trên máy chủ thật (11/11 21:52)**: lấy 201.641/201.647 phiếu qua API nội bộ (6 phiếu phát sinh sau lúc bắt đầu sẽ vào ở lần đồng bộ sau; tab đầu bị treo khi chép khối 10 MB → kéo lại trên tab mới với 4–5 luồng, chép 21 khối 10.000 dòng dạng mảng ~1,4 MB vì `execCommand('copy')` trả false với khối ≥ 3 MB và `navigator.clipboard` treo), nhập 21 file `cashbook-<i>.json` (~8 s/file, `cash-1111.sh`): 201.641 phiếu, 0 lỗi, 172.029 phiếu gắn chứng từ (hóa đơn / phiếu trả / đơn đặt / phiếu nhập), 155.630 có đối tác, 76 loại thu chi tạo mới từ KiotViet (Lương, đổ xăng, phí ship…); theo quỹ: tiền mặt 117.151 thu 33,13 tỷ / 5.491 chi 1,78 tỷ, ngân hàng 77.080 thu 56,90 tỷ / 1.901 chi 0,75 tỷ, ví 18 thu 7,1 triệu. Chạy `cash-balance.sql -v cash=31428236286 -v bank=56152856544 -v wallet=7105000` (tồn quỹ KiotViet 21:50; ngân hàng = Tổng quỹ 87.588.197.830 − tiền mặt − ví) → quỹ đầu kỳ tiền mặt 80.261.739 (số dư ban đầu của KiotViet năm 2019), ngân hàng 0,27, ví 0; số dư tính từ phiếu = số dư cột `balance` = tồn quỹ KiotViet cho cả 3 quỹ.
- Còn trên KiotViet, chưa chuyển: kiểm kho (8.425), trả hàng nhập (8), xuất hủy (5), hóa đơn đã hủy (≈1.760), 424 đơn đặt đã hủy, 250 phiếu trả không hóa đơn.

### Lịch sử kiểm kho KiotViet (11/11/2026, 22:19)
- **Loại nhập STOCKTAKES** (`FIELDS.STOCKTAKES`; `importStocktakes`): "Đã cân bằng" → COMPLETED với tồn hệ thống / thực tế / lệch / giá vốn đúng như KiotViet lúc đó, không ghi `stock_movements` (tồn đã lấy theo số hiện tại); "Phiếu tạm" → DRAFT với tồn hệ thống = tồn hiện tại ở kho để đếm tiếp và cân bằng ở đây; "Đã hủy" → CANCELLED. Kho theo `warehouseMap` (tên chi nhánh KiotViet → kho: "MỸ PHẨM BẢO ÂN" → Kho bán hàng, "MỸ PHẨM BẢO ÂN 2" → Kho tổng Bảo Ân), rồi kho cùng tên, rồi kho mặc định của chi nhánh. Dòng theo mã hàng (mã ĐVT quy đổi quy về đơn vị gốc, gộp dòng cùng biến thể); mã đã xóa bên KiotViet → hàng giữ chỗ; số thực tế âm (KiotViet cho phép) → ghi 0, số gốc trong ghi chú dòng (ràng buộc `stocktake_lines_counted_nonneg`). Chạy lại bỏ qua mã đã có, phiếu nháp mà KiotViet đã cân bằng/hủy thì đổi trạng thái. Đối soát "Kiểm kho lịch sử"; web, hướng dẫn, CLI; test T-233 (14/14 xanh).
- **Dữ liệu**: API nội bộ `GET /api/stocktakes?$top=200&$skip=…&$orderby=Id&Includes=StockTakeDetails` (8.425 phiếu, 23.936 dòng; Status 0 phiếu tạm / 1 đã cân bằng / 2 đã hủy; dòng có ProductId, SystemCount, ActualCount, AdjustmentValue, Cost) + bảng Id→Code từ `/api/products` (9.669) + `GET /api/stocktakes/{id}` (StockTakeItems có ProductCode, kể cả `{DEL}`) cho 1.898 phiếu có hàng đã xóa; 56 phiếu dùng tên tự đặt làm mã ("Chăm sóc tóc"…). Ghép JSON 13 cột, chép 3 khối 8.000 dòng, gộp lại trên máy chủ thành `stocktakes-1111.json` (phải gộp vì một phiếu không được nằm ở hai file) rồi `sync-step.sh … STOCKTAKES … '{"warehouseMap":{…}}'` (79 s + 9 s chạy lại cho 6 phiếu lỗi).
- **Kết quả máy chủ thật**: 8.425/8.425 phiếu – 8.370 đã cân bằng (23.027 dòng; Kho bán hàng 8.275, Kho tổng 90), 37 đã hủy, 18 phiếu tạm còn mở (160 dòng, ở Kiểm kho → Phiếu tạm); 104 hàng giữ chỗ tạo thêm; 0 biến động kho; tồn kho không đổi.
- Còn trên KiotViet: trả hàng nhập (8), xuất hủy (5), hóa đơn/đơn đã hủy, 250 phiếu trả không hóa đơn.

### Lịch sử trả hàng nhập & xuất hủy KiotViet (11/11/2026, 22:40)
- **Loại nhập PURCHASE_RETURNS** (`importPurchaseReturns`): phiếu trả gắn phiếu nhập gốc KV-<Mã nhập hàng> (bắt buộc), dòng khớp dòng phiếu nhập theo biến thể; "Đã trả hàng" → POSTED và cộng `returned_quantity` / `returned_amount` của phiếu nhập (chặn theo ràng buộc), "Đã hủy" → CANCELLED; không ghi kho, công nợ, sổ quỹ; thiếu phiếu nhập → `missingReceipts`. **Loại nhập DAMAGES** (`importDamages`): phiếu xuất kho `ISSUE` lý do `DAMAGE`, kho theo `warehouseMap` / tên / chi nhánh, "Đã xuất hủy" → POSTED không ghi biến động kho, lý do từng dòng vào ghi chú dòng, mã đã xóa → hàng giữ chỗ. Đối soát "Trả hàng nhập & xuất hủy lịch sử"; web, hướng dẫn, CLI; test T-234 (15/15 xanh).
- **Dữ liệu**: API nội bộ `GET /api/purchasereturns?Includes=PurchaseReturnDetails,PurchaseOrder` (8 phiếu; Status 1 đã trả / 3 đã hủy; mã nhập hàng từ `PurchaseOrder.Code`, mã NCC từ `/api/suppliers`) và `GET /api/damageitems?Includes=DamageDetails` (5 phiếu, Status 2 = đã xuất hủy; dòng có ProductId, Quantity, ProductCost, Description); mã hàng đã xóa tra qua `GET /api/purchaseorders/{id}` (PurchaseOrderDetails.ProductCode `{DEL}`), một mã (19257639) không tra được → giữ chỗ `KVID19257639`. Dữ liệu nhỏ nên ghép JSON tay (`purchase-returns-1111.json`, `damages-1111.json`).
- **Kết quả máy chủ thật**: trả hàng nhập 7/8 (6 đã trả 6.676.500 + 1 đã hủy; THN000001 năm 2021 không gắn phiếu nhập nào bên KiotViet nên không nhập được), phiếu nhập gốc đã cộng số đã trả; xuất hủy 5/5 (59 đơn vị, 5.541.000 giá vốn), 0 biến động kho, nợ NCC vẫn 35.214.217.112.
- **Đã chuyển hết các loại lịch sử KiotViet** có thể chuyển: hàng hóa, khách, NCC, hóa đơn, trả hàng, nhập hàng, đặt hàng, sổ quỹ, kiểm kho, trả hàng nhập, xuất hủy, bảng giá. Còn lại không chuyển được theo mô hình: hóa đơn/đơn đặt đã hủy (KiotViet không xuất), 250 phiếu trả không hóa đơn, 1 phiếu trả hàng nhập không có phiếu nhập.

### Web bán hàng: làm lại giao diện (13/11/2026)
- **Giao diện** (`apps/web/src/shop/*`): phông Be Vietnam Pro (tải riêng cho /shop), dải thông tin trên cùng (thanh toán khi nhận hàng, gọi xác nhận, hotline), đầu trang trắng với ô tìm kiếm bo tròn, thanh danh mục trên máy tính; trang chủ có hero (hoặc banner nếu cửa hàng đặt), 3 ô cam kết, danh mục dạng ảnh tròn (ảnh lấy từ hàng bán chạy của danh mục), Flash Sale, dải "Bán chạy" và "Hàng mới về", "Tất cả sản phẩm" có chip danh mục + sắp xếp; trang danh mục có đường dẫn và chip danh mục con. Thẻ hàng: ảnh nền nhạt, thương hiệu nhỏ phía trên, tên bỏ VIẾT HOA TOÀN BỘ (`format.ts`: `splitName` / `smartCase` / `catName`, mở rộng KCN, SRM, TTBC, NTT, BTT, NH, NHC), giá "từ …" cho hàng nhiều loại, giá 0 → "Liên hệ", số phân loại. Trang chi tiết: đường dẫn, ảnh nhỏ (máy tính), khung giá, phân loại có ảnh, ô chính sách mua hàng, mô tả thu gọn, "Sản phẩm cùng danh mục", thanh mua hàng dưới có nút Zalo. Giỏ hàng, đơn hàng, tra cứu, chân trang 3 cột làm lại.
- **API** (`storefront.service.ts`): sắp xếp `best` (số bán 90 ngày từ hóa đơn hoàn thành), "Nổi bật" = còn hàng → có ảnh → bán chạy → mới; tham số `ready=1` (còn hàng + có ảnh) và `exclude`; danh mục trả `imageUrl` (đệm 5 phút); thẻ hàng có `brand`; giá thấp nhất bỏ qua giá 0; **tìm kiếm không dấu theo đầu từ** trên tên / mã / thương hiệu / phân loại (chỉ mục đệm 60 giây) và hiểu chữ viết tắt ("kem chống nắng" ↔ KCN…): "kem chong nang" từ 2 lên 166 kết quả. Test T-278 (online 9/9 xanh).
- Đã xem thử trên khung 375px và 1280px với dữ liệu thật (Vite proxy tạm tới API thật, chỉ đọc; không gửi đơn) và kiểm tra trang thật sau deploy (6814777).
- **13/11 (chiều)**: máy tính hiện 5 sản phẩm mỗi hàng (dải hàng 2 hàng = 10 sản phẩm, lưới 5 cột từ 1100px), khối Flash Sale đưa lên ngay dưới phần giới thiệu, thanh suất dễ đọc hơn (ac4764e). Tạo **Flash Sale mẫu "Flash Sale cuối tuần"** trên máy chủ thật theo yêu cầu "demo thêm các sản phẩm flashsale" (SQL trực tiếp, có ghi audit `flashsale.create`): 12 hàng bán chạy 90 ngày, 1 phân loại, còn hàng, có ảnh – giảm 20% làm tròn nghìn, giá Flash Sale ≥ 110% giá vốn, suất = min(10, tồn), tối đa 2/đơn, từ 13/11 14:19 đến 23:59 15/11. Sửa / tắt ở Bán online → Flash Sale.

### Web bán hàng: danh mục tự chọn + tách giá Flash Sale (13/11/2026, tối)
- **Yêu cầu**: tự thêm ảnh đại diện cho danh mục, tùy chỉnh danh mục hiển thị; tách bật / tắt giá Flash Sale khỏi giá hàng hóa.
- **Cấu hình** (`shop-config.ts`): `showFlashPrice` (cấu hình cũ chưa có thì theo `showPrice`, giữ cách hiện cũ), `webCategories` [{id, imageUrl, name}] + `customCategoryOrder`. API mới `GET /online/settings/categories` (mọi danh mục cấp 1 kể cả đang ẩn, số hàng, ảnh tự động). Menu danh mục do máy chủ sắp xếp (tự sắp xếp / nhiều hàng trước), trả `ownImage` để web hiện ảnh tràn khung tròn.
- **Màn Thiết lập**: nút "Hiển thị giá hàng hóa" và "Hiển thị giá Flash Sale" riêng; thẻ mới "Danh mục trên web" (`WebCategoriesCard.tsx`): ↑ ↓ sắp xếp, Tự động / Tự sắp xếp, bấm ảnh để tải ảnh riêng, tên trên web, công tắc Hiện, ô "Ẩn nhóm hàng con" (chuyển từ thẻ Thông tin), Lưu / Hoàn tác.
- **Web**: thanh danh mục + ô danh mục theo thứ tự máy chủ; ≤ 8 danh mục trên điện thoại hiện lưới 4 cột theo hàng; giá Flash Sale ẩn → "Giá sốc · Liên hệ"; giỏ hàng ước tính theo từng nút giá; đơn web ẩn giá từng dòng theo nút tương ứng.
- Kiểm thử: T-279 (online 10/10). Hướng dẫn "Mở web bán hàng…" cập nhật.

### Chấm công: bắt buộc trong bán kính + ca làm việc (13/11/2026, đêm)
- **Yêu cầu**: chỉ chấm công vào trong bán kính cho phép; chấm trước ca vẫn tính đúng giờ vào ca, chấm ra sau ca (VD hết ca 22h, ra 23h) chỉ tính đến 22h.
- **Bán kính**: đã có sẵn (BR-151) nhưng cửa hàng chưa bật `attendance.gpsRequired` (lượt 13 km chỉ bị gắn cờ Nghi vấn) → bật trên máy chủ thật; thêm công tắc ngay ở Chấm công → "Ca làm & bán kính" (kèm bán kính / thiếu tọa độ từng chi nhánh).
- **Ca làm việc** (BR-187): bảng `work_shifts`, cột `work_shift_id` / `shift_start_at` / `shift_end_at` trên `attendances` (migration `20261113160203_work_shifts`); `work-shift.util.ts` (khung ca theo múi giờ cửa hàng, tự nhận ca, ca qua đêm, giờ công = phần giao với khung ca). API `GET/POST/PATCH/DELETE /employees/attendance/shifts`, chấm vào nhận `workShiftId`, `current` trả ca + ca gợi ý theo chi nhánh, sửa / thêm lượt chọn ca.
- **Giao diện**: chọn ca khi chấm vào (gợi ý sẵn), màn đang trong ca hiện "Tính công … → tối đa …", lịch sử có cột Ca + Giờ công (kèm "có mặt …" khi khác), hộp Sửa giờ / Thêm lượt có ô Ca làm việc, ngăn kéo "Ca làm & bán kính".
- Sửa kèm: `AttendanceDevice` chưa nằm trong danh sách bảng theo cửa hàng (tenant-extension) → thêm vào.
- Kiểm thử: T-280; toàn bộ 214 test API đạt.

### Chấm công: tab "Thiết lập ca làm", chọn ca khi chấm vào, phạt đi trễ (13/11/2026, đêm muộn)
- **Yêu cầu**: tab thiết lập ca cạnh "Toàn bộ nhân viên"; bấm chấm công vào thì hiện các ca để nhân viên tự chọn; cấu hình phạt đi trễ. Kèm sửa bảng lịch sử tràn trang trên màn ~900 px (máy gập) – commit 1f11ff2.
- **Phạt đi trễ** (BR-188): cột `late_minutes`, `late_penalty` (migration `attendance_late_penalty`), `LatePolicy` trong `work-shift.util.ts` (cho phép trễ, theo mức / theo phút), API `GET/PUT /employees/attendance/late-policy`; chấm vào / thêm lượt tính trễ + phạt; sửa lượt tính lại hoặc đặt phạt (0 = miễn); tổng hợp số lần trễ + tiền phạt (danh sách, `current`).
- **Giao diện**: tab "Thiết lập ca làm" (thẻ Ca làm việc, Phạt đi trễ có ví dụ tính sẵn, Chấm công tại cửa hàng) thay ngăn kéo "Ca làm & bán kính"; bấm CHẤM CÔNG VÀO → hộp "Chọn ca làm" (Gợi ý, Đúng giờ / Trễ … · phạt … / Vào ca lúc … / Đã hết ca, Chấm ngoài ca); cột / nhãn Đi trễ, thẻ "Đi trễ tháng này", "Đi trễ" ở Toàn bộ nhân viên; ô Tiền phạt trong Sửa giờ.
- Kiểm thử: T-281; xem trên 375 px và 900 px (không tràn).

### Combo: bán theo bộ với giá riêng hoặc theo giá lẻ, mục Combo riêng ở Bán hàng (14/11/2026)
- **Yêu cầu**: gom nhiều hàng thành một combo bán như hàng lẻ; giá tự đặt trong combo, không đặt thì lấy giá hiện tại; bán được ở Bán hàng và có danh mục riêng (vd "Combo Makeup mùa hè").
- **Đã có từ trước**: loại hàng `COMBO` (thành phần, bán bung thành phần khi xuất kho, giá vốn, trả hàng, giữ tồn đơn hàng). Bổ sung:
- **Giá theo giá lẻ** (BR-189): cột `products.auto_price` (migration `combo_auto_price`), `catalog/combo-price.ts` cập nhật `sell_price` combo bằng một câu SQL; gọi khi tạo / sửa combo, sửa giá hàng thường, nhập bảng giá KiotViet. Sản phẩm trả `autoPrice`, `comboRetailPrice`, giá vốn combo = Σ thành phần; tồn combo theo kho ở danh sách, tìm nhanh, quét mã. Xóa hàng kiểm thêm dòng hóa đơn / đơn hàng.
- **Giao diện**: màn **Hàng hóa → Combo** (`CombosPage.tsx`, menu máy tính + tab Khác điện thoại): chip theo nhóm, tìm không dấu, thẻ combo (món, giá, tiết kiệm, còn bao nhiêu combo), ngừng bán / bán lại / xóa. **Biểu mẫu combo** (`ComboFormModal.tsx`, cũng mở khi chọn Loại hàng = Combo hoặc sửa hàng combo): tên, nhóm (thêm nhóm mới ngay trong ô chọn), tìm món + số lượng, ô Giá combo để trống = theo giá lẻ, báo tiết kiệm / lãi. **Bán hàng**: dải "Combo" đầu danh sách (điện thoại) và nút Combo (máy tính) mở `PosComboPicker` theo nhóm; dòng giỏ có nút "Xem món" (14/11 chiều: thay dòng "Gồm: …" theo yêu cầu, xổ danh sách từng món × số lượng). **Web**: trang sản phẩm có "Combo gồm …" + tiết kiệm so với mua lẻ; combo chưa có ảnh dùng ảnh món.
- Hướng dẫn mới `combo` (3 ảnh: combos, combo-new, pos-combo). Lớp CSS dùng tiền tố `cmb-` (tránh trùng `cb-` của Sổ quỹ).
- Kiểm thử: T-282; toàn bộ test API đạt.
- **14/11 (trưa)**: theo phản hồi "web online không thấy hiển thị combo" (combo đã có trên web nhưng chỉ nằm trong nhóm con, cả 3 món đang tồn 0): web thêm khối "Combo ưu đãi" ở trang chủ (ngay dưới Flash Sale), ô Combo đầu mục Danh mục, mục Combo trên thanh danh mục máy tính, trang `/?combo=1` lọc theo nhóm combo, nhãn "Combo -x%" trên thẻ (T-283). Bán hàng: ô tìm hàng hiện ảnh sản phẩm.
- **14/11 (chiều)**: ô Combo trên web đổi sang biểu tượng hộp quà (nền nhạt theo màu web như các ô danh mục); thẻ "Combo trên web" ở Bán online → Thiết lập (`ComboWebCard.tsx`): ẩn / hiện mục Combo, tiêu đề khối, tên ô, ảnh ô (`showCombos`, `comboTitle`, `comboLabel`, `comboImageUrl`).
- **14/11 (chiều)**: theo lựa chọn "Chỉ combo" — cửa hàng bật cho phép bán âm thì combo luôn đặt được trên web (`availability` trả 999 cho combo), hàng thường vẫn theo tồn. T-283 bổ sung; toàn bộ 217 test API đạt.

### Web bán hàng: giao diện "quầy mỹ phẩm" (28/11/2026)
- **Yêu cầu**: thiết kế web bán hàng theo video mẫu (web mỹ phẩm tương tác: kệ vòm, băng chuyền sản phẩm trên khay bạc, giỏ lưới, máy tính tiền, chi tiết hai khung, hóa đơn in).
- **Trang chủ** (`shop/counter.tsx`): khối quầy — kệ vòm phát sáng dựng bằng CSS (hoặc ảnh nền quầy = ảnh bìa cửa hàng), tiêu đề "Rạng rỡ hơn mỗi ngày.", băng chuyền 16 món bán chạy tự trượt (dừng khi chạm / rê chuột, nút ← ❚❚ →, tôn trọng giảm chuyển động), thẻ tên + giá kiểu nhãn kệ, nút + / kéo thả vào giỏ (ảnh bay vào giỏ), giỏ lưới SVG hiện món trong giỏ, quầy thu ngân màn hình LCD tổng đơn + Thanh toán. Ô danh mục hình vòm, thẻ hàng có khay bạc, Flash Sale hộp tím mận.
- **Chi tiết**: hai khung kính (ảnh trên khay bạc + nhãn, thông tin với phân loại dạng ô chọn tròn); **giỏ**: phiếu thanh toán giấy răng cưa; **đơn đặt xong**: hóa đơn in từ máy (hiệu ứng in, In / lưu PDF chỉ in tờ hóa đơn).
- Phông: Inter Tight (tiêu đề), Be Vietnam Pro (chữ), Space Mono (nhãn) — đều có tiếng Việt. Màu tím mận / hồng phấn pha từ màu chủ đạo cửa hàng.
- Kiểm tra: 375 / 900 / 1280 px với dữ liệu thật (Vite proxy chỉ đọc, không đặt đơn); đặt đơn thử trên cửa hàng demo máy dev để xem hóa đơn.
- **28/11 (tối)**: hóa đơn in nhanh hơn (~1 giây); kéo món vào giỏ chạy trên điện thoại / iPad (chạm giữ ~0,3 giây, ô "Thả vào giỏ" nổi cuối màn hình), hướng dẫn lần đầu trên băng chuyền, nhãn số món dưới giỏ.

### Web bán hàng: tùy chỉnh băng chuyền trang chủ (28/11/2026)
- **Yêu cầu**: tự chọn sản phẩm trên băng chuyền; sản phẩm đang sale hiện rõ; hoặc chỉ đưa sản phẩm đang trong chương trình sale lên.
- **API** (BR-190): `online.shop` thêm `beltMode` (`best` / `sale` / `manual`), `beltProductIds` (≤ 40), `beltSaleFirst`; `GET /shop/:store/belt` (web) và `GET /online/settings/belt` (quản trị: trạng thái từng món tự chọn, số món Flash Sale, băng chuyền đang hiện). "Sale" trên web = Flash Sale (chương trình khuyến mãi tại quầy không áp dụng web). Chỉ món còn hàng + có ảnh; trống → tạm hiện bán chạy (`fallback`).
- **Giao diện**: thẻ "Băng chuyền trang chủ" (`BeltWebCard.tsx`) ở Bán online → Thiết lập: chọn kiểu, công tắc "Món đang Flash Sale lên đầu", tìm thêm món, ↑ ↓ ×, nhãn Đang Flash Sale / Không hiện: lý do, dải ảnh băng chuyền đang hiện. Web lấy món từ `/belt`.
- Ảnh danh mục / ô Combo ở màn thiết lập xem trước theo khung vòm; gợi ý ảnh dọc ~4:5.
- Kiểm thử: T-284; toàn bộ 218 test API đạt (189 tích hợp + 29 đơn vị). Xem thẻ ở 375 px và 1280 px, web theo đúng danh sách tự chọn và chế độ Flash Sale tạm hiện bán chạy.

### Ảnh sản phẩm tách nền + giữ ảnh khi đồng bộ KiotViet (28/11/2026)
- **Ảnh**: tách nền ảnh gốc của cửa hàng bằng Vision (macOS) cho 33 ảnh đang hiện ở trang chủ; duyệt từng ảnh, đưa lên 17 ảnh sạch chắc chắn đúng sản phẩm (WebP nền trong suốt ở `/uploads/products/<tenant>/`, đứng đầu bộ ảnh, ảnh gốc giữ ở vị trí 2). 16 ảnh không làm (tay cầm, chữ đè, bảng màu, mất vỏ hộp). Sao lưu + `rollback.sql` ở `/root/image-backup-2026-11-28/` trên máy chủ.
- **Đồng bộ KiotViet giữ ảnh tự tải** (BR-191, `import.service.ts`): ảnh `/uploads/…` không bị ảnh KiotViet ghi đè khi nhập lại hàng hóa (Excel hoặc API); ảnh phân loại tự tải giữ nguyên. Kiểm thử T-285.
- **Máy chủ**: đĩa đầy 100% (sao lưu hỏng từ 21/11) → dọn (sao lưu hỏng / cũ, nhật ký, bộ nhớ đệm apt, swap thừa) còn 3,8 GB trống; sao lưu mới qua `/usr/local/bin/erp-backup.sh` (file tạm, kiểm tra `gzip -t`, luôn giữ 14 bản tốt) — `scripts/deploy/setup-ubuntu.sh` cập nhật theo.

