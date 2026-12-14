# BLOCK 05 — BÁO CÁO LỰA CHỌN KỸ THUẬT VÀ KẾT QUẢ TRIỂN KHAI

**Đề tài:** OAuth2 giữa ứng dụng Taxi, Wallet Authorization Server và Wallet Resource API.  
**Ngày đối chiếu:** 29/10/2026. Phần evidence lịch sử vẫn ghi rõ snapshot riêng.<br>
**STT nhóm:** 5.  
**MSSV thành viên:** 23127006, 23127158, 23127179, 23127207, 23127271.

Báo cáo mô tả **cách hệ thống đang chạy**, các quyết định kỹ thuật và kết quả kiểm chứng. Đọc mục 1 để nắm kiến trúc, mục 4 để hiểu luồng sản phẩm, mục 6 để xem bằng chứng và giới hạn. [Bản HTML](Report.html) được sinh từ Markdown, nhúng sơ đồ SVG để xem offline.

## 1. Bài toán và kiến trúc triển khai hiện tại

### 1.1. Sản phẩm và luồng chính

**Đi Cùng** là ứng dụng đặt một chuyến Taxi cho một người: chọn điểm đón/đến và ngày giờ → xem giá → xác nhận → thanh toán bằng Wallet → xem chuyến đã đặt. API tự xây đọc/ghi SQLite thật; điểm, tuyến, giá và ví ban đầu là dữ liệu seed của lab.

| Người dùng thao tác ở đâu? | Kết quả |
| --- | --- |
| Đặt chuyến | Form điểm/ngày/giờ, báo giá giữ 10 phút, xác nhận thanh toán |
| Chuyến của tôi | Đọc chuyến của tài khoản hiện tại, xem trạng thái và thử lại thanh toán chuyến lỗi |
| Ví của tôi | Số dư, liên kết/cấp lại quyền, mở Wallet để gỡ quyền |
| Kiểm thử | Preset điền form, case gửi HTTP thật, reset dữ liệu mode hiện tại |
| Chi tiết kỹ thuật | Request/response, sequence diagram, job và nhật ký thuộc tài khoản hiện tại |

Trang đặt chuyến ưu tiên thông tin sản phẩm. JSON/log/sơ đồ không tự bung ra trong luồng thường; người dùng mở tab kỹ thuật khi muốn kiểm tra.

### 1.2. Chạy trên một máy: supervisor và hai bộ service

`npm.cmd run dev` chạy **một supervisor Node.js và sáu process ứng dụng**. Mỗi mode có ba process riêng; tất cả chỉ bind `127.0.0.1`, browser dùng hostname `localhost`. Đây là triển khai HTTP local, chưa có Docker, gateway, cloud hoặc nhiều host.

```mermaid
flowchart TB
    S["Supervisor — scripts/run.ts"]
    subgraph B["Baseline — dữ liệu và policy riêng"]
        direction LR
        BT["Taxi :4103"] --> BA["Wallet AS :4101"]
        BT --> BW["Wallet API :4102"]
    end
    subgraph F["Full security — dữ liệu và policy riêng"]
        direction LR
        FT["Taxi :5103"] --> FA["Wallet AS :5101"]
        FT --> FW["Wallet API :5102"]
    end
    S -.->|"khởi động / dừng / reset"| B
    S -.->|"khởi động / dừng / reset"| F
```

**Cách đọc:** nét đứt là điều phối process; mũi tên trong từng mode là gọi HTTP. Supervisor không xử lý thanh toán. Khi reset một mode, nó dừng/chờ ba process của mode đó thoát, reset dữ liệu rồi khởi động lại; mode còn lại tiếp tục giữ dữ liệu.

Mặc định mỗi bộ nằm trong `.local/baseline/` hoặc `.local/secure/`, có config/khóa, bốn file SQLite và trạng thái reset riêng. `LAB_DATA_ROOT` và `LAB_PORT_OFFSET` cho phép bộ kiểm thử tạo môi trường riêng. Hai mode dùng chung mã nguồn nhưng không dùng chung ví, session, issuer hoặc khóa.

### 1.3. Bên trong một mode: HTTP, quyền và dữ liệu

```mermaid
%%{init: {"flowchart": {"rankSpacing": 28, "nodeSpacing": 30}}}%%
flowchart TB
    U["Browser"]
    T["Taxi"]
    A["Wallet AS"]
    W["Wallet API"]
    TD[("taxi.sqlite")]
    AD[("as.sqlite")]
    WD[("wallet.sqlite")]
    R[("revocations.sqlite")]
    U -->|"API đặt chuyến"| T
    U -->|"login / consent"| A
    T -->|"token / grant-status"| A
    T -->|"JWT: số dư / charge"| W
    A -.->|"public JWKS"| W
    T --> TD
    A --> AD
    W --> WD
    A -->|"ghi thu hồi do replay"| R
    W -.->|"đọc để chặn grant bị thu hồi"| R
```

**Cách đọc:** browser làm việc với Taxi để đặt chuyến và chuyển sang AS khi cần cấp quyền. Taxi giữ token, gọi Wallet API thay người dùng. Mũi tên JWKS biểu diễn public key từ AS được API lấy về để tự kiểm token; API còn kiểm quyền và số dư. Kết quả UI không quyết định được phép trừ tiền. Revocation store là file dùng chung giữa AS và API trên cùng máy, không phải service mạng riêng.

| Thành phần / dữ liệu | Giữ gì và chịu trách nhiệm gì? | Nguồn chính |
| --- | --- | --- |
| Browser | Cookie session, form/bản nháp và kết quả đã che; không giữ access/refresh token | `public/` |
| Taxi / `taxi.sqlite` | User/session Taxi, token vault mã hóa, tuyến/giá/quote, intent, booking, booking_slots, job và trace | `apps/taxi.ts`, `shared/pricing.ts`, `shared/booking-identity.ts` |
| AS / `as.sqlite` | User Wallet, client, consent, code hash, refresh token/family hash và OAuth trace | `apps/wallet-as.ts` |
| Wallet / `wallet.sqlite` | Số dư và charge; cập nhật ví + insert charge trong transaction | `apps/wallet-api.ts` |
| `revocations.sqlite` | Grant bị thu hồi do code/refresh replay; API đọc sau khi verify JWT | `apps/wallet-as.ts`, `apps/wallet-api.ts` |

Worker là timer **nằm trong process Taxi**, không phải queue server/process thứ tư. Nó đọc job từ SQLite nên có thể thanh toán sau logout; session Taxi và quyền Wallet là hai trạng thái riêng. Các file DB dùng `journal_mode=DELETE`, `synchronous=FULL`; hiện không có Redis, broker hoặc DB server ngoài.

## 2. Vì sao nhóm chọn stack hiện tại?

### 2.1. Node.js + TypeScript + Fastify

**Quyết định.** Nhóm dùng Node.js, TypeScript strict và Fastify cho cả ba ứng dụng. Cùng một ngôn ngữ được dùng cho server, script kiểm thử và phần JavaScript của dashboard, giúp việc đọc luồng và đối chiếu lỗi thuận tiện hơn trong phạm vi bài.

**Triển khai trong hệ thống.** Ba file trong `apps/` dùng chung phần cấu hình, HTTP/session, SQL và crypto ở `shared/`. `scripts/run.ts` khởi động ba process cho mỗi mode. Fastify đăng ký cookie, form parser, security headers, rate limit và error handler chung; các route vẫn tự kiểm các điều kiện nghiệp vụ/OAuth tương ứng. TypeScript kiểm kiểu khi chạy `npm.cmd run build`, còn ứng dụng được chạy bằng `tsx`.

```mermaid
flowchart LR
    S["scripts/run.ts"] --> A["Wallet AS process"]
    S --> W["Wallet API process"]
    S --> T["Taxi process"]
    H["shared/: HTTP, config, SQL, crypto"] --> A
    H --> W
    H --> T
```

| Phương án | Nếu áp dụng vào bài này | Vì sao nhóm không chọn cho bản cuối |
|---|---|---|
| Spring Boot | Ba ứng dụng Java, cấu hình security/persistence và bộ chạy kiểm thử tương ứng | Là phương án khả thi, nhưng phải chuyển toolchain và cách chia sẻ mã sang Java; nhóm giữ một luồng TypeScript thống nhất cho ứng dụng và HTTP tests |
| Express | Giữ Node.js, tự kết hợp middleware cho validation, cookie và xử lý lỗi | Nhóm chọn cách đăng ký plugin/schema và lifecycle của Fastify để thống nhất ba server; không có phép đo kết luận Express chậm hơn |
| NestJS | Tổ chức server theo module, controller và dependency injection | Ba entrypoint hiện còn gọn; nhóm chưa cần thêm lớp tổ chức đó cho phạm vi bài OAuth |

**Đánh đổi.** TypeScript không tự xác thực dữ liệu nhận qua HTTP. Hệ thống vẫn cần parse/validation ở runtime, kiểm token, kiểm quyền và transaction; chọn framework không thay thế những bước này.

### 2.2. Thư viện và phiên bản đã dùng

Các phiên bản dưới đây lấy theo lockfile của bản triển khai. `package.json` mô tả dependency; `package-lock.json` cố định phiên bản để `npm ci` cài lại nhất quán.

| Thành phần | Phiên bản đã ghi nhận | Vai trò |
|---|---|---|
| Node.js / npm | 22.17.1 / 10.9.2 | Runtime và cài dependency trong môi trường kiểm chứng |
| Fastify | 5.12.7 | HTTP server cho ba ứng dụng |
| openid-client | 6.8.8 | OAuth client phía Taxi |
| jose | 6.2.13 | Ký/xác minh JWT và xử lý JWKS |
| argon2 | 0.44.0 | Băm mật khẩu và client secret |
| better-sqlite3 | 12.11.1 | SQLite và transaction |
| TypeScript / tsx | 5.9.3 / 4.23.15 | Kiểm kiểu / chạy TypeScript |
| Playwright | 1.64.1 | Kiểm thử browser bằng Edge headless |

Các plugin Fastify và dependency còn lại được liệt kê đầy đủ trong [package-lock.json](package-lock.json); manifest evidence cũng lưu thông tin phiên bản của lượt chạy.

## 3. Bảy quyết định kỹ thuật cốt lõi

### 3.1. Chọn ES256 và JWKS thay cho secret ký dùng chung

**Vì sao chọn.** Về vai trò, Wallet AS cấp token, còn Wallet API chỉ cần xác minh token. Cặp khóa bất đối xứng cho phép tách hai quyền này: chỉ có public key thì không thể ký token mới. Để có ranh giới bảo mật thực tế, việc phân phối cấu hình cũng phải giữ private key ngoài các service chỉ xác minh.

**Triển khai.** `scripts/setup.ts` sinh cặp khóa ES256/P-256 và `kid` khi khởi tạo lần đầu, lưu cấu hình theo từng mode. AS dùng private key để ký JWT; endpoint `/.well-known/jwks.json` công bố public JWK. Wallet API dùng `jose` để xác minh chữ ký, issuer, audience, thời hạn và các claim bắt buộc trước khi kiểm quyền.

```mermaid
flowchart LR
    K["AS sử dụng private key"] --> A["AS ký JWT: ES256 + kid"]
    A --> J["Access token"]
    P["Public key qua JWKS"] --> W["Wallet API xác minh"]
    J --> W
```

| Lựa chọn | Cách hoạt động trong Taxi/Wallet | Đánh đổi so với bản hiện tại |
|---|---|---|
| ES256 — đã chọn | AS ký; API kiểm bằng public key | Phải quản lý private key, `kid`, JWKS và kế hoạch xoay khóa |
| HS256 | AS và API cùng giữ secret để ký/kiểm HMAC | Cấu hình đơn giản, nhưng bên giữ secret xác minh cũng có thể ký token |
| RS256 | AS giữ private RSA key, API lấy public RSA key | Giữ được ranh giới quyền ký như ES256; khác thuật toán, kích thước khóa/chữ ký và cấu hình |

**Giới hạn.** Bản hiện tại giữ khóa qua các lần restart, nhưng chưa tự động xoay signing key hoặc lưu khóa trong KMS/HSM. Ngoài ra, `scripts/run.ts` đang truyền cùng cấu hình lab qua `LAB_CONFIG` cho cả ba process; cấu hình đó chứa cả private JWK. API thực hiện xác minh bằng public JWKS, nhưng bản chạy local chưa cô lập việc phân phối private key theo service. Khi triển khai thực tế phải tách secret/config theo quyền tối thiểu, không chỉ đổi thuật toán ký. Không có kết quả đo tốc độ để khẳng định ES256 tốt hơn RS256 trong mọi tình huống.

### 3.2. Chọn JWT xác minh tại API, bổ sung revocation store cục bộ

**Vì sao chọn.** Nhóm cần API tự kiểm token, đồng thời vẫn chặn được token đã cấp khi xảy ra code replay hoặc refresh reuse. Chỉ kiểm chữ ký và `exp` sẽ chưa phản ánh các sự kiện thu hồi đó.

**Triển khai.** Wallet API xác minh JWT bằng JWKS, rồi tra `grant_id` trong `revocations.sqlite`. AS ghi grant bị thu hồi vào store này; API mở store ở chế độ đọc. Nếu không đọc được trạng thái thu hồi, API trả 503 thay vì tiếp tục cho phép request.

```mermaid
flowchart LR
    Q["Request + Bearer token"] --> V["Kiểm chữ ký và claims"]
    V --> R["Tra revoked_grants"]
    R --> G["Kiểm scope và principal"]
    G --> B["Xử lý ví / charge"]
```

| Lựa chọn | Cách ghép vào hệ thống | Lý do chưa chọn |
|---|---|---|
| JWT + shared store — đã chọn | API kiểm JWT và đọc store cùng host | Gọn cho lab; đổi lại AS/API phụ thuộc filesystem chung |
| Token introspection | API hỏi AS trạng thái token qua một endpoint được bảo vệ | Thêm lượt gọi mạng và phụ thuộc khả dụng của AS; cần quyết định cache/timeout |
| Revocation event + outbox | AS phát sự kiện, API cập nhật denylist riêng | Phù hợp khi tách host nhưng cần cơ chế phân phối, retry và xử lý độ trễ đồng bộ |

Introspection là cơ chế để resource server hỏi authorization server về trạng thái hoạt động của token; cache kết quả cũng cần cân nhắc độ mới của trạng thái thu hồi. Tham chiếu: [RFC 7662](https://www.rfc-editor.org/rfc/rfc7662).

**Giới hạn.** Đây không phải hệ thống hoàn toàn độc lập với AS: API vẫn cần public key hợp lệ và store thu hồi. Thiết kế shared SQLite chỉ được kiểm chứng trong mô hình một máy.

### 3.3. Tự xây Wallet AS để làm rõ các kiểm tra OAuth

**Vì sao chọn.** Trọng tâm bài là chỉ ra AS phải kiểm điều gì, sai thì trả lỗi nào và các kiểm tra đó chặn tấn công nào. Tự xây phần điều phối OAuth giúp nhóm quan sát trực tiếp sự khác biệt giữa baseline và secure.

**Triển khai.** `apps/wallet-as.ts` xử lý `/authorize`, đăng nhập, consent, `/token` và gỡ quyền. Nhóm tự viết logic client/redirect/scope binding, consume code, quản lý refresh family và transaction. Các thao tác ký JWT, băm mật khẩu và sinh số ngẫu nhiên vẫn dùng thư viện tương ứng, không tự thiết kế thuật toán mật mã.

```mermaid
flowchart LR
    U["Login và consent"] --> A["Logic OAuth của Wallet AS"]
    A --> D[("Code, consent, refresh family")]
    A --> L["jose / argon2 / node:crypto"]
    L --> T["Token hoặc lỗi OAuth"]
```

| Lựa chọn | Nếu sử dụng | Vì sao chưa chọn |
|---|---|---|
| AS tự xây — đã chọn | Nhóm sở hữu từng bước kiểm tra và có thể tạo baseline có chủ đích | Đổi lại phải chịu trách nhiệm về lỗi protocol và policy |
| Keycloak/ORY/provider khác | Cấu hình AS, client và scope; Taxi/API tích hợp với provider | Giảm phần tự viết, nhưng không thể hiện trực tiếp việc nhóm hiện thực từng kiểm tra theo yêu cầu bài |
| OAuth server framework | Framework xử lý engine grant; nhóm viết adapter và policy | Giảm một phần mã lõi nhưng phải hiểu thêm hợp đồng adapter và hành vi framework |

**Giới hạn.** Kết quả kiểm thử local không đủ để xem AS tự xây là một provider đã được kiểm chứng cho hệ thống tiền thật. Khi chuyển mục tiêu sang sản phẩm, nhóm cần đánh giá provider, khả năng vận hành, cập nhật bảo mật và quản lý khóa.

### 3.4. Chọn SQLite riêng cho từng ứng dụng

**Vì sao chọn.** Bài cần persistence, unique constraint và transaction, nhưng ưu tiên người chấm có thể chạy lại bằng ít bước. SQLite tránh yêu cầu dựng thêm database server cho ba ứng dụng local.

**Triển khai.** Mỗi mode có `as.sqlite`, `wallet.sqlite`, `taxi.sqlite` và `revocations.sqlite`. Dữ liệu nghiệp vụ vẫn tách theo ứng dụng. Riêng AS dùng `ATTACH` với revocation DB để cập nhật dữ liệu thu hồi trong transaction liên quan. Các kết nối ghi đặt `journal_mode=DELETE`, `synchronous=FULL`, foreign keys và busy timeout.

```mermaid
flowchart LR
    A["Wallet AS"] --> AD[("as.sqlite")]
    A --> R[("revocations.sqlite")]
    W["Wallet API"] --> WD[("wallet.sqlite")]
    W -->|"Đọc"| R
    T["Taxi"] --> TD[("taxi.sqlite")]
```

| Lựa chọn | Cách triển khai thay thế | Lý do chưa chọn |
|---|---|---|
| SQLite — đã chọn | File DB theo service/mode, SQL trực tiếp | Dễ chạy local; hạn chế khi tăng số process ghi hoặc tách nhiều host |
| PostgreSQL | Database/schema và kết nối riêng cho từng ứng dụng | Cần thêm dịch vụ DB, cấu hình kết nối, backup và migration khi bàn giao |
| PostgreSQL + Redis | PostgreSQL giữ dữ liệu gốc; Redis hỗ trợ session/cache/queue | Tăng số thành phần và bài toán đồng bộ trạng thái; chưa cần cho quy mô lab |

**Đánh đổi quan trọng.** Tính nguyên tử của transaction qua các database `ATTACH` phụ thuộc điều kiện của SQLite; nhóm không xem `ATTACH` là distributed transaction. Cấu hình file DB và rollback journal cần được giữ đúng; không suy diễn kết quả sang WAL hoặc nhiều host. Tham chiếu: [SQLite ATTACH](https://www.sqlite.org/lang_attach.html).

### 3.5. Chọn refresh token rotation và phát hiện reuse

**Vì sao chọn.** Refresh token cho phép Taxi hoạt động khi Alice offline, nhưng cũng là credential có thời gian sống dài hơn access token. Nhóm cần phát hiện khi một refresh token cũ xuất hiện lại sau khi đã được thay thế.

**Triển khai.** AS lưu hash của refresh token và quan hệ family. Ở secure mode, mỗi lần refresh hợp lệ đánh dấu token cũ đã dùng, phát token mới và cập nhật liên kết thay thế trong transaction. Reuse làm thu hồi family và grant. Taxi đưa mọi đường refresh qua cùng khóa theo user, lưu token mới vào vault trước khi nhả khóa.

```mermaid
flowchart LR
    R1["Refresh token R1"] --> F["Refresh hợp lệ"]
    F --> R2["R2 được lưu vào vault"]
    R1 -->|"Dùng lại sau rotation"| X["Thu hồi family / grant"]
    X --> N["Taxi yêu cầu liên kết lại"]
```

| Lựa chọn | Lợi ích | Lý do chưa chọn |
|---|---|---|
| Rotation — đã chọn | Có tín hiệu phát hiện token cũ bị dùng lại | Phải xử lý race và trạng thái không chắc chắn khi mất response |
| Refresh token cố định | Client ít phải cập nhật token | Token bị lộ có thể tiếp tục bị dùng trong thời gian còn hiệu lực |
| Sender-constrained token | Yêu cầu thêm bằng chứng gắn với khóa của client | Cần quản lý key/proof hoặc chứng chỉ và tích hợp DPoP/mTLS; bản hiện tại chưa có |

Rotation và sender-constraining là các hướng bảo vệ refresh token được thảo luận trong [RFC 9700 §4.14](https://www.rfc-editor.org/rfc/rfc9700#section-4.14). Trong bản này, nếu refresh thất bại hoặc kết quả không xác định, Taxi chuyển sang yêu cầu liên kết lại, không gửi lại vô hạn token cũ.

**Giới hạn.** Khóa theo user hiện nằm trong một process Taxi. Crash sau khi AS rotate nhưng trước khi Taxi lưu token mới vẫn có thể làm mất khả năng refresh; nhóm không tuyên bố đã giải quyết transaction xuyên hai hệ thống.

### 3.6. Chọn một worker trong Taxi, đặt idempotency tại Wallet API

**Vì sao chọn.** Người dùng có thể logout trước khi thanh toán chạy. Do đó công việc phải được lưu phía server. Đồng thời, retry do lỗi mạng không được tạo thêm khoản trừ tiền cho cùng request.

**Triển khai.** Taxi lưu job bền vững trong SQLite. Worker lấy job đến hạn, lấy/refresh token khi cần rồi gọi `POST /wallet/charges`. Logout chỉ xóa session; không xóa job hoặc quyền đã cấp. Wallet API ràng buộc key theo user/client, so sánh payload và thực hiện cập nhật số dư cùng insert charge trong transaction. Cùng key/cùng payload trả kết quả duplicate; khác payload trả 409.

```mermaid
flowchart LR
    J[("Job đã lưu trong Taxi DB")] --> W["Worker Taxi"]
    W --> A["AS: refresh nếu token hết hạn"]
    W --> C["Wallet API: charge với key cố định"]
    C --> D["Transaction: số dư + unique charge"]
    D --> R["Retry cùng key: không trừ thêm"]
```

| Lựa chọn | Cách hoạt động | Đánh đổi |
|---|---|---|
| Worker trong Taxi — đã chọn | Một vòng xử lý và khóa refresh theo user | Ít dependency; process dừng thì job chờ khởi động lại |
| Queue + worker độc lập | Taxi ghi job vào broker, worker khác nhận và xử lý | Thuận lợi cho tách tải, nhưng cần broker, coordinator và khóa phân tán |
| Chỉ thanh toán khi online | Thực hiện charge trong thời gian user còn session | Giảm nhu cầu giữ token lâu nhưng không đáp ứng yêu cầu thanh toán sau logout |

**Giới hạn.** Idempotency bảo vệ hiệu ứng charge theo key trong Wallet DB. Nó không bảo đảm mọi job sẽ hoàn tất đúng một lần bất kể crash, mất mạng hoặc nhiều worker. Retry thất bại cũng không được làm mất trạng thái `confirmed` của vé đã thanh toán trước đó.

### 3.7. Chọn một codebase với hai mode tách dữ liệu

**Vì sao chọn.** Nhóm muốn giữ cùng logic nghiệp vụ và chỉ làm khác các kiểm tra AS cần so sánh. Hai codebase độc lập dễ phát sinh chênh lệch do sửa lỗi hoặc thay đổi nghiệp vụ ở một phía.

**Triển khai.** Mode được chọn ở server khi khởi động, không lấy từ tham số browser. Baseline và secure có cổng, issuer, key, database và cookie name riêng. Baseline cố ý thiếu một số kiểm tra OAuth; Wallet API vẫn kiểm JWT/quyền, và charge vẫn idempotent.

```mermaid
flowchart LR
    C["Một codebase"] --> B["Baseline: policy AS được nới"]
    C --> S["Secure: đầy đủ policy đã chọn"]
    B --> BD["4101–4103 / data và khóa riêng"]
    S --> SD["5101–5103 / data và khóa riêng"]
```

| Lựa chọn | Lợi ích | Đánh đổi |
|---|---|---|
| Chung code, hai mode — đã chọn | Giảm lệch nghiệp vụ; dễ chạy lại cùng case | Phải cô lập cấu hình để tránh gọi nhầm mode |
| Hai codebase/commit độc lập | Dễ chỉ ra source trước và sau | Phải quản lý các thay đổi chung và tránh lệch bản |
| Feature flag cho từng kiểm tra | Có thể minh họa tác dụng từng gate | Số tổ hợp tăng; dễ có cấu hình thiếu bảo vệ ngoài dự kiến |

**Ranh giới bằng chứng.** Output baseline/secure hiện chứng minh khác biệt hành vi của hai policy. Nó không tự chứng minh lịch sử đã chạy baseline trước khi viết secure. Muốn chứng minh mốc phát triển cần output hoặc lịch sử thật được lưu từ thời điểm đó.

## 4. Những quyết định triển khai bổ sung cho bản cuối

### 4.1. Dùng OAuth client library, giữ token ở Taxi server

**Lý do.** Nhóm tự xây AS để học và kiểm tra protocol, nhưng không cần tự viết thêm OAuth client cho Taxi. `openid-client` được dùng để tạo/kiểm state, PKCE, đổi code và refresh; `jose` xử lý JWT. Điều này giảm lượng logic giao thức phải tự duy trì ở phía client.

**Cách triển khai.** Browser giữ session ID; session server-side gắn với tài khoản Taxi. Mật khẩu Taxi được kiểm độc lập với mật khẩu Wallet. Code/refresh token tại AS được lưu dưới dạng hash; token cần dùng lại tại Taxi được mã hóa AES-256-GCM, với AAD gắn mode/user/client. Hash phù hợp cho kiểm tra giá trị xuất trình; mã hóa phù hợp cho credential Taxi phải giải mã để gửi lại AS/API.

```mermaid
flowchart LR
    B["Browser: session cookie"] --> T["Taxi xác định user"]
    T --> V["Giải mã token vault"]
    V --> O["openid-client / HTTP server-to-server"]
    O --> A["Wallet AS và Wallet API"]
```

**Phương án khác.** Đưa token vào browser khiến browser phải giữ bearer credential và không giải quyết được job chạy sau logout. Lưu token plaintext tại Taxi làm tăng tác động khi chỉ DB bị đọc. Vault cục bộ được chọn cho lab; nếu cả DB và khóa mã hóa cùng bị lộ thì biện pháp này không đủ bảo vệ token.

### 4.2. Báo giá và đặt chuyến qua API thật

Server tính **giá cơ bản theo tuyến + phụ phí theo giờ hẹn**, lưu quote giữ giá 10 phút. Browser không được tự quyết định số tiền charge. Ví dụ seed Bến Thành → sân bay:

| Giờ đón tại Việt Nam | Cách tính | Tổng |
| --- | --- | --- |
| 12:00, giờ thường | 45.000 + 0 | 45.000đ |
| 08:00, cao điểm | 45.000 + 15.000 | 60.000đ |
| 23:00, ban đêm | 45.000 + 20.000 | 65.000đ |

Đây là giá local từ DB, không phải giá thị trường. Giờ đón theo UTC+7, mốc 30 phút, đặt trước ít nhất 30 phút và trong 7 ngày. Thay điểm/giờ phải lấy quote mới; response quote cũ bị bỏ nếu form đã đổi trong lúc request đang chạy.

```mermaid
flowchart TB
    F["Chọn chuyến → xem giá → xác nhận"] --> E{"Đã có cùng chuyến?"}
    E -->|"có"| OLD["Trả vé cũ — không charge mới"]
    E -->|"chưa"| G{"Quyền ví và quote hợp lệ?"}
    G -->|"chưa"| AGAIN["Cấp quyền / xem giá lại — chưa trừ tiền"]
    G -->|"có"| TX["Transaction: chống trùng, lưu booking + job + slot"]
    TX --> P["Wallet thanh toán → UI nhận trạng thái thật"]
```

**Điểm quan trọng:** chưa có quyền thì không tạo chuyến mới. Quote hết hạn khi đang login/consent không được tự đổi sang giá mới để trừ tiền. Sau khi đã tạo booking, giá/giờ được giữ theo snapshot của chuyến đó, kể cả khi retry hoặc bảng giá thay đổi.

| Bản ghi | Ý nghĩa dễ hiểu | Đã trừ tiền chưa? |
| --- | --- | --- |
| Quote | Giá server hứa giữ trong 10 phút | Chưa |
| Intent | Xác nhận đặt chuyến, gắn tài khoản/session và quote | Chưa |
| Booking + job | Chuyến đã lưu, có công việc thanh toán và key ổn định | Chờ kết quả Wallet |
| `confirmed` | Wallet xác nhận charge thành công | Đã thanh toán |
| `pending_payment` / `payment_failed` / `payment_unknown` | Đang chờ / thất bại xác định / chưa biết kết quả do lỗi mạng | Không được UI tự khẳng định thành công |

### 4.3. Hai lớp chống trừ tiền lặp

Một lớp chặn **đặt trùng chuyến**, một lớp chặn **gửi lại thanh toán**. Chỉ dùng random trip ID làm key chưa đủ: quote/intent mới từng tạo ra trip ID khác cho cùng một chuyến.

```mermaid
flowchart LR
    A["Quote / intent có thể khác nhau"] --> K["Tài khoản + điểm đón + điểm đến + ngày giờ"]
    K --> S["booking_slots: một chuyến chính"]
    S --> J["Một booking / job / trip key"]
    J --> W["Wallet: user + client + idempotency key"]
    W --> R["Gửi lại cùng payload: trả charge cũ"]
```

| Tình huống | Hành vi hiện tại |
| --- | --- |
| Cùng tài khoản, hai điểm và ngày giờ; quote/intent mới | Trả chuyến cũ, không tạo booking/job/charge mới |
| Hai intent khác nhau gửi đồng thời | Kiểm trùng + reserve trong SQLite transaction, chỉ một chuyến chính |
| Chuyến cũ pending/failed | Trả trạng thái cũ; người dùng mở chuyến để xử lý/retry, không tự charge lại |
| Retry cùng chuyến | Giữ ticket/trip/key và giá cũ; Wallet không trừ thêm khi key/payload đã thành công |
| Khác ngày/giờ/điểm hoặc tài khoản | Là chuyến khác, có thể đặt và thanh toán riêng |

Migration không xóa hoặc hoàn tiền lịch sử trùng cũ: chọn bản confirmed rồi bản sớm nhất làm chuyến chính. Worker/retry chặn job trùng lịch sử trước khi gọi Wallet. Ràng buộc ở Taxi nằm trong `shared/booking-identity.ts`; ràng buộc charge nằm ở Wallet API.

### 4.4. Liên kết ví, gỡ quyền và mất kết nối AS

Liên kết một lần; chuyến sau dùng grant còn hiệu lực. **Kiểm trạng thái grant không phải refresh token**: Taxi gọi `/internal/grant-status` có xác thực giữa server; chỉ refresh khi thao tác thực sự cần token mới. Vì vậy polling không làm sai kiểm chứng TTL/offline.

```mermaid
flowchart TB
    C["Taxi kiểm consent / family tại AS"] --> R{"Kết quả?"}
    R -->|"active"| A["Đã liên kết; refresh nếu access token hết hạn"]
    R -->|"revoked / expired"| X["Bỏ vault; yêu cầu liên kết lại"]
    R -->|"không liên lạc được"| U["Chưa xác minh; giữ vault, chặn xác nhận/thanh toán mới 503"]
    U -->|"AS phục hồi"| C
```

UI đồng bộ khi quay lại trang, mở Ví/Đặt chuyến, sau lỗi thao tác và mỗi 5 giây khi trang hiển thị. Intent đã xác nhận trước revoke cũng phải kiểm lại trước tạo booking; worker kiểm trước thanh toán. Revoke không còn phải đợi token hết hạn mới đổi nhãn.

**Hai policy cần tách:** Taxi ngừng dùng liên kết đã biết revoked ở cả hai mode. Wallet API vẫn có thể nhận access token cũ tới exp ban đầu; consent revoke không ghi token đó vào denylist. Direct refresh tại AS bị chặn trong secure, còn baseline cố ý vẫn yếu để so sánh. Không suy ra token bị vô hiệu tức thì từ nhãn UI.

### 4.5. Reset một mode qua supervisor

Nút nằm trong **Kiểm thử → Reset dữ liệu mode này**, cần đăng nhập, CSRF và hộp thoại xác nhận phạm vi Alice/Bob. Khi đang có thanh toán/case/lock xử lý, API từ chối reset.

```mermaid
sequenceDiagram
    actor U as Người dùng
    participant T as Taxi
    participant S as Supervisor
    participant D as DB của mode đang mở
    U->>T: Xác nhận reset
    T-->>U: 202 + operation ID
    T->>S: IPC reset đúng mode
    S->>S: Dừng và chờ 3 process thoát
    S->>D: Reset + seed, giữ config/keys
    S->>S: Khởi động lại, kiểm 3 health endpoint
    U->>T: Poll trạng thái theo operation ID
    T-->>U: Complete hoặc failed
    U->>T: Tải lại app, đăng nhập lại
```

**Vì sao dừng process trước?** SQLite/native addon đang được service mở; xóa ngay khi đang chạy có thể lỗi khóa file hoặc có tác vụ ghi tiếp vào dữ liệu cũ. `scripts/reset-data.ts` được dùng chung cho supervisor và CLI, chỉ reset sau khi service đã dừng.

Reset đưa ví về 1.000.000đ, xóa chuyến/job/quote/slot/liên kết/consent/phiên và seed catalog/giá. Giữ keys/config, evidence và mode bên kia. UI chỉ báo xong sau `complete`; lỗi/timeout không được giả thành thành công. CLI `reset:demo` vẫn reset cả hai mode và yêu cầu dừng service trước.

### 4.6. Tách giao diện sản phẩm và thông tin kỹ thuật

**Lý do.** Người chấm cần hiểu cả request, redirect, consent, lỗi và tác động lên dữ liệu. Nhóm dùng Markdown cho contract/chính sách, còn dashboard cho kết quả thực tế. Chỉ một trang mô tả endpoint chưa thể hiện hết chuỗi OAuth đi qua browser và nhiều server.

**Cách triển khai.** [API_FLOW.md](docs/API_FLOW.md) mô tả endpoint nghiệp vụ và điều kiện tạo vé; [TOKEN_CONTRACT.md](docs/TOKEN_CONTRACT.md) ghi claims/scope; [AS_CHECKLIST.md](docs/AS_CHECKLIST.md) ánh xạ kiểm tra sang lỗi và tấn công. Kết quả sản phẩm nằm ở form/chi tiết chuyến. Tab Chi tiết kỹ thuật mới mở Request / Response, Sequence diagram và popup payload đã che. `/api/diagnostics` chỉ tải khi mở, trả job/trace của tài khoản hiện tại; không forward global logs của người khác. Trace AS được ghi từ request thực tế, nối bằng hash state với intent và booking/job. Correlation hiện tại chưa phải distributed tracing đầy đủ.

```mermaid
flowchart LR
    C["Contract và policy Markdown"] --> R["Người đọc hiểu hành vi mong đợi"]
    H["HTTP thực tế tại AS / Taxi / API"] --> D["Trace đã che credential"]
    D --> U["Tab kỹ thuật: request / response / sequence / payload"]
    D --> E["JSON và báo cáo evidence"]
```

**So với Swagger/OpenAPI.** OpenAPI sẽ hữu ích để mô tả schema, sinh client hoặc tương tác API. Bản hiện tại chưa có OpenAPI/Swagger UI, nên không tuyên bố đã có tài liệu API sinh tự động. Nhóm chấp nhận việc phải cập nhật Markdown khi route thay đổi; nếu mở rộng hệ thống, có thể thêm OpenAPI nhưng vẫn cần trace riêng cho login/consent/redirect.

### 4.7. Audit trong SQLite và giới hạn quan sát

**Lý do.** Bài cần chứng minh sự kiện OAuth và thanh toán, không cần vận hành một cụm tìm kiếm log. Nhóm ưu tiên nhật ký có cấu trúc, dữ liệu đã che và người chấm có thể xem lại ngay khi chạy lab.

**Cách triển khai.** `shared/http.ts` cấu hình logger Fastify/Pino ở mức `warn`, tắt request logging tự động. Nhật ký nghiệp vụ đi qua `audit()` trong `shared/db.ts`, lưu timestamp, service, action, status và detail JSON vào bảng `events`; có cơ chế giới hạn số sự kiện giữ lại. AS còn lưu trace OAuth đã chọn trường. Endpoint nội bộ đọc log/trace yêu cầu xác thực giữa service. Tab kỹ thuật chỉ trả trace/job thuộc user hiện tại; không forward log toàn cục của AS/Wallet cho browser. Bootstrap không thu thập diagnostics.

```mermaid
flowchart LR
    S["Sự kiện login / token / job / charge"] --> A["audit: detail có cấu trúc đã che"]
    A --> DB[("SQLite events / OAuth trace")]
    DB --> UI["Dashboard và evidence"]
    P["Fastify/Pino: warn và lỗi server"] --> C["Console vận hành local"]
```

| Lựa chọn | Cách áp dụng nếu mở rộng | Vì sao chưa dùng |
|---|---|---|
| SQLite audit — đã chọn | Query sự kiện ngay trong lab, xuất JSON/report | Không có full-text search hay kho log phân tán; retention còn đơn giản |
| ELK | Thu thập log sang Elasticsearch, xử lý và xem bằng Kibana | Phải thêm pipeline, lưu trữ, phân quyền và redaction xuyên nhiều thành phần |
| Loki/Grafana | Gửi log có nhãn vào hệ thống quan sát tập trung | Vẫn cần collector và chính sách nhãn/retention; chưa cần ở quy mô hiện tại |

**Giới hạn.** Có cột `trace_id` không đồng nghĩa hệ thống đã có distributed tracing xuyên suốt mọi request. SQLite audit cũng chưa là kho kiểm toán chống chỉnh sửa. Bản cuối không dùng ELK và không ghi mọi request/body vào Pino.

### 4.8. HTTP loopback và setup tự động cho bài local

**Lý do.** Theo phạm vi demo đã chốt, nhóm giữ HTTP localhost để người chạy lại không phải cài chứng chỉ. Lựa chọn này phục vụ khả năng tái hiện trên máy local; không phải khuyến nghị bỏ TLS khi triển khai mạng thực tế.

**Cách triển khai.** Các server chỉ bind loopback. Cookie có HttpOnly/SameSite và kiểm CSRF, nhưng không bật Secure trên HTTP. `setup:local` sinh key/secret/vault key khi chưa có, tạo schema và seed tài khoản. Chạy lại không tự thay key hoặc số dư đã tồn tại. `dev` gọi setup và mở sáu process cho hai mode.

```mermaid
flowchart LR
    N["npm ci"] --> S["setup: sinh khóa và schema nếu thiếu"]
    S --> D["dev: khởi động hai bộ AS / API / Taxi"]
    D --> L["Browser qua HTTP localhost"]
```

**Phương án khác.** HTTPS với CA local cần thêm bước cấp và tin cậy chứng chỉ. Docker Compose có thể đóng gói môi trường, nhưng sẽ thêm yêu cầu Docker và cấu hình volume/network. Nhóm chọn npm + process supervisor cho bản hiện tại. Khi đưa dịch vụ ra ngoài loopback, phải đánh giá lại TLS, cookie, origin, quản lý secret và cấu hình triển khai.

## 5. Contract bảo mật và cách kiểm thử các quyết định

### 5.1. Các kiểm tra quan trọng tại AS

Bảng dưới tóm tắt các kiểm tra của secure mode. Bảng chi tiết ở [AS_CHECKLIST.md](docs/AS_CHECKLIST.md).

| Endpoint / bước | Kiểm tra | Khi sai | Tấn công / lỗi được ngăn |
|---|---|---|---|
| `/authorize` | Client và exact redirect URI | 400 tại AS, không gửi Location sang URI lạ | Code exfiltration / open redirect |
| `/authorize` | Scope allowlist, response/grant phù hợp | Lỗi OAuth tại callback đã tin cậy | Scope escalation / grant confusion |
| `/authorize` | PKCE S256 và challenge hợp lệ | Callback `invalid_request` | Xin code không có ràng buộc PKCE |
| `/login`, `/consent`, revoke | Session, CSRF và origin tương ứng | Từ chối tại AS | Form CSRF / thao tác thiếu phiên hợp lệ |
| `/token` | Form parse và Basic client auth | 400 `invalid_request` / 401 `invalid_client` | Request mơ hồ / mạo danh client |
| Đổi authorization code | Client, redirect, verifier, hạn 60 giây, chưa dùng | 400 `invalid_grant` | Cross-client use, code interception, expiry/replay |
| Refresh | Đúng client, family/token/consent còn hiệu lực | 400 `invalid_grant` | Dùng quyền sau thu hồi hoặc sai chủ token |
| Refresh reuse | Rotate và phát hiện dùng lại token cũ | Thu hồi family/grant, `invalid_grant` | Replay refresh token |
| Refresh scope | Không tăng quyền so với token hiện hành | 400 `invalid_scope` | Scope escalation |
| Client Credentials | Grant/scope của client được phép | Từ chối scope không hợp lệ | Client tự xin quyền người dùng |

Việc API nhận được JWT hợp lệ vẫn chưa đủ để charge: Wallet API còn kiểm scope `wallet:charge`, `principal_type=user` và điều kiện idempotency/số dư. Client Credentials chỉ có `rates:read` không được trừ tiền ví.

### 5.2. Script tấn công gọi API nào?

`scripts/attacks.ts` và HTTP client trong `shared/cases.ts` gửi request tới chính AS/Wallet API đang chạy. Fixture chuẩn bị grant bằng login/consent thật trước khi thử đổi tham số hoặc replay. Route `/testing/cases/:id/runs` chỉ điều khiển các test này từ dashboard; không có implementation giả của thanh toán hay cấp token. API nghiệp vụ không nằm dưới `/demo/*`.

```mermaid
flowchart LR
    T["CLI attacks / dashboard case runner"] --> A["AS thật: authorize, login, consent, token"]
    T --> W["Wallet API thật: balance, charges, rates"]
    A --> R["Status / lỗi / Location quan sát được"]
    W --> R
    R --> E["Assertion và evidence đã che"]
```

Nhóm dùng script HTTP cho lỗi protocol và transaction; dùng Playwright cho điều hướng browser, consent, UI, popup và kiểm token không xuất hiện trong response browser. Mỗi loại kiểm thử quan sát một phần khác nhau của hệ thống.

## 6. Kết quả đã quan sát và giới hạn của bằng chứng

### 6.1. Snapshot evidence được dùng trong báo cáo

Lượt security evidence của refactor: **`2026-10-29T16-02-15-817Z`**, có [REPORT.html](evidence/2026-10-29T16-02-15-817Z/REPORT.html) và [manifest.json](evidence/2026-10-29T16-02-15-817Z/manifest.json). Manifest ghi **PASS**, secret scan **PASS**, source/lockfile giữ nguyên suốt lượt chạy; hash source và artifact đã được đối chiếu lại với file cuối.

| Kiểm chứng đã chạy | Nội dung chính | Bằng chứng / giới hạn |
| --- | --- | --- |
| Typecheck | TypeScript strict | `npm.cmd run build` PASS; không thay thế test runtime |
| API và dữ liệu | Giá/giờ, migration, expired quote, thiếu số dư, session/ownership, 12 nhóm smoke mỗi mode | `npm.cmd test` PASS trên DB/cổng riêng |
| Chống đặt trùng | Hai intent đồng thời, paid/pending/failed, giữ giá cũ, khác ngày/giờ/điểm/tài khoản, lịch sử trùng | Regression HTTP thật; fixture chỉ nằm trong DB kiểm thử |
| AS outage | Dừng/bật AS process thật, UI chưa xác minh rồi phục hồi, không xoay token/xóa vault/charge nhầm | Availability regression PASS |
| Browser hai mode | Form → quote → login/xác nhận → consent → thanh toán, đặt trùng giữ vé/số dư, retry, revoke/relink, reset, mobile | [UI result](evidence/ui-product/result.json) PASS; không JS/CSP error hoặc token leak |
| Security evidence | Code/access-token TTL thật, job sau logout với session=0, refresh/replay/revoke, grant table, concurrency | Manifest snapshot trên PASS, secret scan PASS |

Browser còn kiểm response quote tới muộn khi form đã đổi và response polling tới muộn sau logout. Reset kiểm Hủy không mutation, login/CSRF/confirmation guard, seed lại, phiên cũ vô hiệu, keys/config và mode khác giữ nguyên. Ảnh desktop/mobile, payload và hộp thoại đã được xem trực tiếp. Chưa nghiệm thu người dùng/giảng viên hoặc audit accessibility đầy đủ.

### 6.2. Output so sánh baseline và secure

Output CLI thực nằm tại [baseline stdout](evidence/cli-current/baseline-attacks-stdout.txt) và [secure stdout](evidence/cli-current/secure-attacks-stdout.txt), mỗi mode 9 case gồm code expiry chờ 61 giây thật; [CLI manifest](evidence/cli-current/manifest.json) ghi command, exit code, thời gian và hash. Đây là baseline tái hiện, không phải output lịch sử trước hardening.

Các kết quả sau đọc từ `baseline/attacks.json`, `secure/attacks.json` và `code-expiry.json` của lượt trên. Mã lỗi/status dưới đây là kết quả của bước bị kiểm tra, không phải toàn bộ status của các bước login chuẩn bị grant.

| Case | Baseline quan sát | Secure quan sát |
|---|---|---|
| Callback không đăng ký | Hoàn tất luồng và cấp code tới callback thử nghiệm | 400 tại AS |
| Thiếu PKCE | Vẫn cấp code sau login/consent | Callback `invalid_request` |
| Dùng lại code | Đổi code lần hai còn được chấp nhận | 400; token từ grant cũ bị API từ chối 401 |
| Sai verifier | Token endpoint vẫn chấp nhận | 400 `invalid_grant` |
| Sai client secret | Token endpoint vẫn chấp nhận | 401 `invalid_client` |
| Đổi code bằng client khác | Vẫn chấp nhận | 400 `invalid_grant` |
| Replay refresh token cũ | Token cũ còn được chấp nhận | 400; token mới cùng family cũng bị chặn |
| Refresh bằng client khác | Vẫn chấp nhận | 400; đúng client vẫn refresh được |
| Code hết hạn | Chờ thật 61 giây nhưng vẫn đổi được | 400 `invalid_grant` |

Đây là so sánh hai policy có thể chạy lại. Repo hiện chưa có commit baseline độc lập hay bằng chứng Git cho mốc chạy trước khi harden. Không dùng bảng này để khẳng định đã lưu đầy đủ lịch sử phát triển; nguồn gốc và hạn chế timeline được ghi tại [PROVENANCE.md](docs/PROVENANCE.md).

### 6.3. Redirect trace và log job offline

`link-trace.json` ghi riêng lần liên kết ví với login/consent/redirect/callback và token exchange. Các bước có `started_at`/`recorded_at` thực tế; nhãn `CODE_*` được kiểm tra giống nhau ở consent, callback và token request. `AT_*`/`RT_*` liên kết token response với lần dùng/refresh mà không lộ credential. Nhãn là HMAC theo mode, không phải raw code/token. `happy-path.json` bổ sung luồng đặt chuyến. Không nộp cookie hoặc credential nguyên bản.

`offline-job.json` có audit events kèm thời gian ghi nhận và các bước refresh/charge có nhãn token. Các mốc chính như sau; các số thời gian là Unix timestamp, không phải số đo latency:

| Mode | `exp` access token trước job | Quan sát job hoàn tất | Session Taxi khi job chạy | Counter charge |
|---|---:|---:|---:|---|
| Baseline | 1793289870 | 1793289873 | 0 | 2 → 3 |
| Secure | 1793289870 | 1793289873 | 0 | 2 → 3 |

Worker đã refresh và charge sau khi access token hết hạn thật. Counter tăng đúng một cho job được kiểm; test gửi lại cùng vé cũng kiểm `duplicate=true` và không tăng thêm counter.

### 6.4. Bảng grant điền từ response quan sát

Bảng lấy từ [secure/grants.json](evidence/2026-10-29T16-02-15-817Z/secure/grants.json). Trường `refresh_token` chỉ biểu thị có/không; không lưu credential. Các claim được trích sau khi xác minh JWT trong bộ thu evidence.

| Grant | Có refresh token? | `sub` | `aud` | `scope` | `principal_type` | `expires_in` |
|---|---|---|---|---|---|---:|
| Authorization Code + offline_access | Có | alice | wallet-api | offline_access wallet:charge wallet:read | user | 120 |
| Authorization Code không offline_access | Không | alice | wallet-api | wallet:read | user | 120 |
| Refresh Token | Có | alice | wallet-api | offline_access wallet:charge wallet:read | user | 120 |
| Client Credentials | Không | taxi-m2m | wallet-api | rates:read | client | 120 |

Đây là giá trị đã đo ở lượt chạy nêu trên, không phải dữ liệu giả định. `sub`, `aud`, `principal_type` là contract của hệ thống; không phải mọi trường này đều do RFC 6749 §5.1 bắt buộc. Phần token response tiêu chuẩn và các trường mở rộng cần được phân biệt khi đối chiếu [RFC 6749 §5.1](https://www.rfc-editor.org/rfc/rfc6749#section-5.1).

### 6.5. Policy thu hồi đã chọn

| Sự kiện | Hành vi secure | Tác động tới access token còn hạn |
|---|---|---|
| Alice gỡ consent | Revoke consent và refresh family/token; Taxi kiểm grant-status, chuyển revoked và yêu cầu liên kết lại | Token đã cấp vẫn được API chấp nhận tới `exp` ban đầu nếu chưa có thu hồi grant do replay |
| Authorization code bị replay đúng binding | Thu hồi grant và refresh family liên quan | API từ chối token thuộc grant đó sau khi trạng thái thu hồi được commit |
| Refresh token cũ bị reuse | Thu hồi family và grant | Token liên quan chịu kiểm tra denylist của API |
| API không đọc được revocation store | Trả 503 | Không cho request tiếp tục khi thiếu trạng thái cần kiểm tra |

Evidence mới giữ token trước khi revoke để kiểm trực tiếp Wallet API vẫn 200 khi chưa hết hạn. Direct refresh ở AS trả 400 `invalid_grant` trong secure, baseline vẫn 200 do policy cố ý yếu. Riêng Taxi kiểm consent/family qua `/internal/grant-status`, báo revoked, bỏ vault và trả 409 `wallet_revoked` ở cả hai mode; không tiếp tục thanh toán bằng grant đã biết bị thu hồi. Kiểm trạng thái không cấp/refresh token. AS unavailable thì giữ vault, báo chưa xác minh và chặn xác nhận/thanh toán mới 503. Chi tiết tại [REVOCATION_POLICY.md](docs/REVOCATION_POLICY.md).

### 6.6. Những điều các kết quả trên chưa chứng minh

- Không có benchmark so sánh tốc độ/chi phí Node.js với Spring Boot, ES256 với RS256 hoặc SQLite với PostgreSQL.
- Race checks là HTTP song song với một process mỗi service; chưa chứng minh multi-host, nhiều worker hoặc power-loss consistency.
- Chưa có signing-key rotation tự động, MFA, KMS/HSM, load/soak test hoặc audit bảo mật độc lập.
- Cấu hình lab còn được phân phối chung cho ba process; chưa chứng minh được private key/secret đã được cô lập theo từng service.
- Bản booking có catalog, vé và thanh toán bền vững; chưa có tồn chỗ hay điều phối xe bên ngoài.
- Kết quả local HTTP không thay thế đánh giá cấu hình và vận hành production.

## 7. Chạy lại hệ thống và tạo sản phẩm nộp

Chạy từ thư mục repo với Node.js 22.17+ và npm:

```powershell
npm.cmd ci --include=dev
npm.cmd run setup:local
npm.cmd run dev
```

`dev` cũng tự gọi setup; lệnh setup riêng ở trên giúp người chấm thấy rõ bước sinh khóa/schema. Setup chỉ sinh khóa khi chưa có cấu hình. Không gửi private key hoặc secret đã sinh cùng bài nộp.

| Thành phần | Baseline | Secure |
|---|---|---|
| Wallet AS | http://localhost:4101 | http://localhost:5101 |
| Wallet API | http://localhost:4102 | http://localhost:5102 |
| Taxi | http://localhost:4103 | http://localhost:5103 |

Đăng nhập Taxi bằng `alice / Taxi-alice-2026!`; đăng nhập Wallet AS bằng `alice / Alice-demo-2026!`. Tài khoản Bob tương ứng là `bob / Taxi-bob-2026!` và `bob / Bob-demo-2026!`. Đây là tài khoản seed để tái hiện bài lab, không phải credential của dịch vụ thật.

Trong terminal khác khi dev đang chạy:

```powershell
npm.cmd run build
npm.cmd test
npm.cmd run attacks -- --target baseline --all
npm.cmd run attacks -- --target secure --all
npm.cmd run test:e2e
```

`--all` thêm case chờ code hết hạn thật. Kiểm thử browser cần Edge theo hướng dẫn [README.md](README.md). Bộ evidence đầy đủ tự khởi động hệ thống với data/cổng riêng, không cần dùng data demo đang mở:

```powershell
npm.cmd run evidence:submission
```

Lượt evidence ghi thư mục mới, không ghi đè báo cáo cũ. Chỉ dùng lượt có manifest PASS làm bằng chứng đạt; giữ các lượt FAIL như lịch sử và chỉ rõ nguyên nhân. Chi tiết reset dữ liệu, khóa và cách dừng process ở README.
