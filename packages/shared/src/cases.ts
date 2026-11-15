export const labCases = [
  {
    id: "B0",
    mode: "V0",
    kind: "demo",
    title: "Xử lý trực tiếp",
    description: "Đo 5 yêu cầu xử lý trực tiếp bằng API thật.",
    steps: [
      "Chạy pnpm.cmd baseline --allow-paid trong terminal.",
      "Chờ đủ 5 kết quả và xem thời gian phản hồi trong lịch sử.",
    ],
  },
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
      "Gửi 20 công việc cho hai worker, gọi API AI thật. Gửi lại message đã hoàn tất không làm gọi AI thêm.",
  },
  {
    id: "F2",
    mode: "V2",
    kind: "auto",
    title: "Tự thử lại khi dịch vụ bận",
    description:
      "Chèn 429 → 429 trước provider; chờ 1 rồi 3 giây. Lần thứ ba gọi API thật, không tạo câu trả lời giả.",
  },
  {
    id: "F3",
    mode: "V2",
    kind: "auto",
    title: "Dừng ngay khi lỗi vĩnh viễn",
    description:
      "Chèn lỗi đầu vào NO_AUDIO: chỉ thử một lần, không gọi AI, chuyển message sang DLQ. Bằng chứng ghi rõ nguồn lỗi kiểm thử.",
  },
  {
    id: "F4",
    mode: "V2",
    kind: "auto",
    title: "Thử đủ số lần rồi xử lý lại",
    description:
      "Chèn 503 trước provider ở 4 lần thử, chuyển DLQ. Gỡ lỗi và replay đúng message để gọi API thật.",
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
      "Chèn lỗi đầu vào thiếu phụ đề trên V0–V3: báo NO_TRANSCRIPT rõ ràng, không thử lại và không gọi AI.",
  },
  {
    id: "MODE_POLICY",
    mode: "V1",
    kind: "auto",
    title: "Kiểm tra quy tắc từng phiên bản",
    description:
      "Chèn lỗi tạm thời ở V1 để kiểm tra không retry/replay. Yêu cầu V3 bình thường gọi API thật và không tự gây crash.",
  },
  {
    id: "F2_MIXED",
    mode: "V2",
    kind: "auto",
    variant: true,
    title: "Biến thể: bận rồi lỗi dịch vụ",
    description:
      "Chèn 429 → 503 trước provider, sau đó gọi API thật để kiểm tra hai loại lỗi tạm thời.",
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
      "Chạy pnpm.cmd exec tsx tests/demos.ts F1 --allow-paid.",
      "Theo dõi bộ xử lý mất kết nối rồi khởi động lại. Chọn lần chạy trong Lịch sử để xem message được giao lại và số lần gọi AI.",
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
      "Chạy pnpm.cmd exec tsx tests/demos.ts F5 --allow-paid trong terminal.",
      "Quan sát bộ xử lý phục hồi và nhận ra message đã hoàn tất.",
      "Chọn lần chạy trong Lịch sử: vẫn chỉ một bản tóm tắt và một lời gọi AI.",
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
      "Chạy pnpm.cmd exec tsx tests/demos.ts F6 --allow-paid trong terminal.",
      "Theo dõi broker dừng và hoạt động lại; không gửi yêu cầu thật trong lúc demo.",
      "Chọn lần chạy trong Lịch sử để xem 5 message được giữ lại và các yêu cầu chưa gửi được.",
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
      "Chạy pnpm.cmd exec tsx tests/demos.ts F8 --allow-paid trong terminal.",
      "Quan sát lần giao lại sau khi worker dừng.",
      "Chọn lần chạy trong Lịch sử: hai lời gọi AI nhưng chỉ một bản tóm tắt.",
    ],
  },
] as const;
export const defaultCases = labCases
  .filter((c) => c.kind === "auto" && !("variant" in c))
  .map((c) => c.id);

export const minimumRealCalls: Record<string, number> = {
  B0: 5,
  H0: 1,
  H1: 20,
  F1: 1,
  F2: 1,
  F3: 0,
  F4: 1,
  F5: 1,
  F6: 5,
  F7: 2,
  F8: 2,
  NO_TRANSCRIPT: 0,
  MODE_POLICY: 1,
  F2_MIXED: 1,
};
