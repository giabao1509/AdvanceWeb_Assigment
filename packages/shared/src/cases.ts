export const labCases = [
  {
    id: "H0",
    mode: "V1",
    kind: "auto",
    title: "Gửi một yêu cầu",
    description:
      "API nhận yêu cầu ngay; worker tạo đúng một bản tóm tắt và xác nhận sau khi lưu.",
  },
  {
    id: "H1",
    mode: "V1",
    kind: "auto",
    title: "Xử lý nhiều yêu cầu",
    description:
      "Gửi 20 công việc cho hai worker. Gửi lại message đã hoàn tất không làm gọi AI thêm.",
  },
  {
    id: "F2",
    mode: "V2",
    kind: "auto",
    title: "Tự thử lại khi dịch vụ bận",
    description:
      "AI trả 429 → 429 → 200. Hệ thống chờ 1 rồi 3 giây và hoàn tất ở lần thứ ba.",
  },
  {
    id: "F3",
    mode: "V2",
    kind: "auto",
    title: "Dừng ngay khi lỗi vĩnh viễn",
    description:
      "Video mẫu không có âm thanh: chỉ thử một lần, không gọi AI, chuyển message sang DLQ.",
  },
  {
    id: "F4",
    mode: "V2",
    kind: "auto",
    title: "Thử đủ số lần rồi xử lý lại",
    description:
      "Dịch vụ lỗi liên tục: thử tối đa 4 lần, chuyển DLQ, rồi replay đúng message khi dịch vụ hoạt động lại.",
  },
  {
    id: "F7",
    mode: "V1",
    kind: "auto",
    title: "Giữ bản tóm tắt mới nhất",
    description:
      "Bản mới xử lý xong trước bản cũ. Kết quả hiện tại vẫn phải là bản mới.",
  },
  {
    id: "NO_TRANSCRIPT",
    mode: "V2",
    kind: "auto",
    title: "Thông báo video thiếu phụ đề",
    description:
      "Kiểm tra V0–V3: báo NO_TRANSCRIPT rõ ràng, không thử lại và không gọi AI.",
  },
  {
    id: "MODE_POLICY",
    mode: "V1",
    kind: "auto",
    title: "Kiểm tra quy tắc từng phiên bản",
    description:
      "V1 không retry hoặc replay; yêu cầu V3 thông thường không tự gây crash.",
  },
  {
    id: "F2_MIXED",
    mode: "V2",
    kind: "auto",
    variant: true,
    title: "Biến thể: bận rồi lỗi dịch vụ",
    description:
      "Giữ biến thể 429 → 503 → 200 để kiểm tra hai loại lỗi tạm thời.",
  },
  {
    id: "F1",
    mode: "V3",
    kind: "demo",
    title: "Worker dừng trước khi gọi AI",
    description:
      "Kill worker thật trước lời gọi AI; broker giao lại message, chỉ có một lời gọi thành công.",
    steps: [
      "Mở terminal tại thư mục dự án.",
      "Chạy pnpm.cmd exec tsx tests/demos.ts F1.",
      "Theo dõi worker mất kết nối rồi khởi động lại. Mở bằng chứng để kiểm tra redelivery và số lần gọi AI.",
    ],
  },
  {
    id: "F5",
    mode: "V3",
    kind: "demo",
    title: "Worker dừng sau khi lưu kết quả",
    description:
      "Kill sau commit, trước ACK. Message được giao lại nhưng không tạo thêm tóm tắt hoặc gọi AI.",
    steps: [
      "Chạy pnpm.cmd exec tsx tests/demos.ts F5 trong terminal.",
      "Quan sát worker phục hồi và sự kiện DUPLICATE.",
      "Kiểm tra bằng chứng: một bản tóm tắt, một lời gọi AI.",
    ],
  },
  {
    id: "F6",
    mode: "V3",
    kind: "demo",
    title: "Broker khởi động lại và khoảng trống publish",
    description:
      "Kiểm tra message bền vững qua restart, lỗi 503 và job đã lưu nhưng chưa publish.",
    steps: [
      "Chạy pnpm.cmd exec tsx tests/demos.ts F6 trong terminal.",
      "Theo dõi broker dừng và hoạt động lại; không gửi yêu cầu thật trong lúc demo.",
      "Mở bằng chứng để xem 5 message được giữ lại và job chưa publish.",
    ],
  },
  {
    id: "F8",
    mode: "V3",
    kind: "demo",
    title: "Worker dừng sau khi AI trả lời",
    description:
      "Kill trước commit có thể làm gọi AI lần nữa; cuối cùng vẫn chỉ lưu một bản tóm tắt.",
    steps: [
      "Chạy pnpm.cmd exec tsx tests/demos.ts F8 trong terminal.",
      "Quan sát lần giao lại sau khi worker dừng.",
      "Kiểm tra bằng chứng: hai lời gọi AI và một bản tóm tắt.",
    ],
  },
] as const;
export const defaultCases = labCases
  .filter((c) => c.kind === "auto" && !("variant" in c))
  .map((c) => c.id);
