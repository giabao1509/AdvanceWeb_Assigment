import { demoSteps } from "./demos.js";
export const labCases = [
  {
    id: "B0",
    mode: "SYNC",
    kind: "demo",
    title: "Xử lý trực tiếp",
    description: "Đo 5 yêu cầu xử lý trực tiếp bằng API thật.",
    steps: demoSteps.B0.map((s) => `${s.label}: ${s.observe}`),
  },
  {
    id: "H0",
    mode: "QUEUE",
    kind: "auto",
    title: "Gửi một yêu cầu",
    description:
      "API nhận yêu cầu ngay; worker tạo đúng một bản tóm tắt và xác nhận sau khi lưu.",
  },
  {
    id: "H1",
    mode: "QUEUE",
    kind: "auto",
    title: "Xử lý nhiều yêu cầu",
    description:
      "Gửi 20 công việc cho hai worker, gọi API AI thật. Gửi lại message đã hoàn tất không làm gọi AI thêm.",
  },
  {
    id: "F2",
    mode: "QUEUE",
    kind: "auto",
    title: "Tự thử lại khi dịch vụ bận",
    description:
      "Chèn 429 → 429 trước provider; chờ 1 rồi 3 giây. Lần thứ ba gọi API thật, không tạo câu trả lời giả.",
  },
  {
    id: "F3",
    mode: "QUEUE",
    kind: "auto",
    title: "Dừng ngay khi lỗi vĩnh viễn",
    description:
      "Chèn lỗi đầu vào NO_AUDIO: chỉ thử một lần, không gọi AI, chuyển message sang DLQ. Bằng chứng ghi rõ nguồn lỗi kiểm thử.",
  },
  {
    id: "F4",
    mode: "QUEUE",
    kind: "auto",
    title: "Thử đủ số lần rồi xử lý lại",
    description:
      "Chèn 503 trước provider ở 4 lần thử, chuyển DLQ. Gỡ lỗi và replay đúng message để gọi API thật.",
  },
  {
    id: "F7",
    mode: "QUEUE",
    kind: "auto",
    title: "Giữ bản tóm tắt mới nhất",
    description:
      "Bản mới xử lý xong trước bản cũ. Kết quả hiện tại vẫn phải là bản mới.",
  },
  {
    id: "NO_TRANSCRIPT",
    mode: "QUEUE",
    kind: "auto",
    title: "Thông báo video thiếu phụ đề",
    description:
      "Kiểm tra lỗi thiếu phụ đề ở Đồng bộ và Qua hàng đợi: không thử lại và không gọi AI.",
  },
  {
    id: "MODE_POLICY",
    mode: "QUEUE",
    kind: "auto",
    title: "Kiểm tra chính sách hàng đợi",
    description:
      "Kiểm tra bốn lượt xử lý và ba lần retry, rồi gỡ lỗi và xử lý lại đúng message.",
  },
  {
    id: "F2_MIXED",
    mode: "QUEUE",
    kind: "auto",
    variant: true,
    title: "Biến thể: bận rồi lỗi dịch vụ",
    description:
      "Chèn 429 → 503 trước provider, sau đó gọi API thật để kiểm tra hai loại lỗi tạm thời.",
  },
  {
    id: "F1",
    mode: "QUEUE",
    kind: "demo",
    title: "Worker dừng trước khi gọi AI",
    description:
      "Kill worker thật trước lời gọi AI; broker giao lại message, chỉ có một lời gọi thành công.",
    steps: demoSteps.F1.map((s) => `${s.label}: ${s.observe}`),
  },
  {
    id: "F5",
    mode: "QUEUE",
    kind: "demo",
    title: "Worker dừng sau khi lưu kết quả",
    description:
      "Kill sau commit, trước ACK. Message được giao lại nhưng không tạo thêm tóm tắt hoặc gọi AI.",
    steps: demoSteps.F5.map((s) => `${s.label}: ${s.observe}`),
  },
  {
    id: "F6",
    mode: "QUEUE",
    kind: "demo",
    title: "Broker khởi động lại và khoảng trống publish",
    description:
      "Kiểm tra message bền vững qua restart, lỗi 503 và job đã lưu nhưng chưa publish.",
    steps: demoSteps.F6.map((s) => `${s.label}: ${s.observe}`),
  },
  {
    id: "F8",
    mode: "QUEUE",
    kind: "demo",
    title: "Worker dừng sau khi AI trả lời",
    description:
      "Kill trước commit có thể làm gọi AI lần nữa; cuối cùng vẫn chỉ lưu một bản tóm tắt.",
    steps: demoSteps.F8.map((s) => `${s.label}: ${s.observe}`),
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
