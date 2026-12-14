import { caseGuides } from "./demo-guide.js";

export const block09Cases = [
  {
    id: "H0",
    title: "Giao kết quả bình thường",
    expected:
      "Summary từ LLM thật, event DELIVERED, inbox PROCESSED; thư viện áp dụng phiên bản mới một lần.",
    steps:
      "Dùng link có sẵn hoặc dán link khác, bấm chạy rồi xem lời gọi AI, Outbox, Webhook và Inbox.",
  },
  {
    id: "F1",
    title: "Worker dừng khi đang lưu kết quả",
    marker: "after_job_update_before_outbox",
    side: "sender",
    expected:
      "Sau kill: chưa DONE, không summary/event mới. Khởi động lại thì hoàn tất.",
    steps:
      "Chờ AI trả kết quả và worker 1 tới marker → kill Summary worker 1 → xem rollback → bật lại. Hệ thống chủ động tắt worker 2 để worker 1 xử lý một mình, dễ quan sát.",
  },
  {
    id: "F2",
    title: "Worker dừng sau khi đã lưu kết quả",
    marker: "after_sender_commit_before_response",
    side: "sender",
    expected: "DONE và outbox vẫn còn sau kill. Không tạo event thứ hai.",
    steps:
      "Relay được giữ. Chờ AI và marker → kill Summary worker 1 → xem DONE/outbox vẫn còn → bật worker và cho relay gửi tiếp.",
  },
  {
    id: "F3",
    title: "Relay bị tắt sau khi thư viện đã nhận kết quả",
    marker: "after_http_2xx_before_delivery_commit",
    side: "sender",
    expected:
      "Attempt STARTED thành UNKNOWN sau restart; gửi lại cùng event, một inbox.",
    steps: "Chờ marker → kill Webhook relay → bật lại → so attempts và inbox.",
  },
  {
    id: "F4",
    title: "Thư viện đã nhận nhưng mất phản hồi",
    side: "receiver",
    expected: "Retry thành công; chỉ một inbox, áp dụng một lần.",
    steps:
      "Tạo summary thật; receiver tự đóng socket một lần sau commit inbox. Quan sát HTTP retry.",
  },
  {
    id: "F5",
    title: "Sai chữ ký hoặc thời gian gửi",
    side: "sender",
    expected: "Các request sai trả 401, không tạo inbox mới.",
    steps:
      "Relay được giữ để inbox chưa nhận event. Chờ summary thật và event, rồi dùng nút sửa payload, chữ ký hoặc timestamp. Sau đó cho relay gửi tiếp.",
  },
  {
    id: "F6",
    title: "Gửi trùng và gửi nội dung khác cùng ID",
    expected: "5 request 202, một inbox; cùng ID khác payload trả 409.",
    steps: "Sau khi có event, gửi 5 bản sao rồi kiểm tra body xung đột.",
  },
  {
    id: "F7",
    title: "Worker thư viện dừng khi đang cập nhật",
    marker: "after_projection_write_before_commit",
    side: "receiver",
    expected:
      "Sau kill inbox vẫn RECEIVED, projection rollback; bật worker để xử lý.",
    steps: "Chờ marker → kill Library worker → xem Inbox → bật lại.",
  },
  {
    id: "F8",
    title: "Gửi lỗi 503 nhiều lần rồi gửi lại",
    side: "receiver",
    expected:
      "4 lượt 503 → DEAD; gỡ lỗi và replay giữ event/body, vòng mới thành công.",
    steps: "Mẫu bật lỗi 503 → chờ DEAD → gỡ lỗi → Gửi lại kết quả.",
  },
  {
    id: "F9",
    title: "Phiên bản mới đến trước",
    expected:
      "Cả hai job gọi LLM thật; phiên bản cao hơn được áp dụng trước, bản thấp hơn không ghi đè hoặc tăng thêm applied_count.",
    steps:
      "Case tạo hai job thật cho cùng link và giữ relay. Khi có đủ hai event, gửi bản mới trước, chờ PROCESSED rồi cho bản cũ đi tiếp.",
  },
  {
    id: "F10",
    title: "Đã nhận nhưng chưa xử lý",
    expected:
      "DELIVERED + RECEIVED; thư viện giữ dữ liệu trước lượt chạy (hoặc 404 nếu chưa có). Bật worker mới áp dụng phiên bản mới.",
    steps:
      "Hệ thống chủ động tắt worker thư viện trước khi gửi job. Chờ summary thật và inbox RECEIVED, rồi bật Library worker.",
  },
].map((c) => ({
  ...c,
  guide: caseGuides[c.id],
  default_url:
    process.env.LAB_VIDEO_URL || "https://www.youtube.com/watch?v=JnfBXjWm7hc",
}));
