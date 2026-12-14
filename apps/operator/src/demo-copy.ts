// Copy is kept separate from the recorded data so wording can change without
// rewriting evidence or replaying a job.
export const GUIDE_COPY_REVISION = 6;

export function plainCopy(text: string): string {
  if (text.startsWith("Chưa chạy được case:")) return text;
  const phrases: [string, string][] = [
    ["Dữ liệu đã commit đọc từ kết nối khác", "Dữ liệu trong DB"],
    [
      "Process đã tới điểm giữ",
      "Hệ thống chủ động giữ worker tại điểm thử Kill",
    ],
    ["Worker đã tạm dừng", "Hệ thống chủ động giữ worker tại điểm thử Kill"],
    ["Worker đã commit kết quả", "Worker đã lưu xong kết quả"],
    ["Đã có sự kiện kết quả được commit", "Đã tạo sự kiện kết quả"],
    ["Summary worker 1", "Worker tóm tắt 1"],
    ["Summary worker 2", "Worker tóm tắt 2"],
    ["Library worker", "Worker thư viện"],
    [
      "Các thao tác trên chưa commit; phần trạng thái DB bên ngoài có thể vẫn là dữ liệu cũ.",
      "Các thay đổi này chưa được lưu xong. DB vẫn giữ dữ liệu trước đó.",
    ],
    [
      "Worker đã chạy các thao tác trong transaction, nhưng thay đổi chưa commit. Mở phần so sánh để xem từng thao tác và trạng thái DB bên ngoài.",
      "Worker đang lưu dở. Mở phần trước/sau khi tắt để xem dữ liệu nào đã được lưu.",
    ],
    [
      "Đối chiếu dữ liệu sau crash cho thấy các thay đổi chưa commit không xuất hiện. Đây là kết luận từ trạng thái DB, không phải log ROLLBACK trực tiếp từ PostgreSQL.",
      "Worker bị tắt khi đang lưu nên các thay đổi chưa lưu xong đã bị hủy.",
    ],
    [
      "Bản ghi này đang đọc được từ DB bên ngoài transaction của worker. Thời gian tạo bản ghi có thể sớm hơn lúc commit.",
      "Sự kiện kết quả đã có trong DB và sẵn sàng gửi sang thư viện. Thời gian hiển thị là lúc tạo bản ghi.",
    ],
    [
      "Lượt xử lý này tiếp tục từ kết quả đã chuẩn bị, thay vì tạo lại kết quả AI ở bước này.",
      "Worker dùng kết quả AI còn lưu trong DB để làm tiếp.",
    ],
    [
      "Worker nhận diện kết quả đã commit và dùng lại kết quả đó.",
      "Yêu cầu này đã xong, nên worker dùng lại kết quả đã lưu.",
    ],
    [
      "Summary, trạng thái hoàn tất và sự kiện kết quả đã được lưu.",
      "Đã lưu bản tóm tắt, đánh dấu yêu cầu hoàn tất và tạo sự kiện kết quả.",
    ],
    ["Sau phục hồi", "Sau khi bật lại"],
    ["Tại điểm giữ", "Khi hệ thống chủ động giữ worker"],
    [
      "Đã quan sát đủ các mốc của case.",
      "Các bước kiểm tra đều cho kết quả đúng dự kiến.",
    ],
    ["Chưa quan sát được mốc này.", "Chưa đến bước này."],
    ["event ID/body hash", "mã sự kiện và nội dung"],
    ["event/body", "sự kiện và nội dung"],
    ["bản ghi inbox", "bản ghi trong inbox"],
    ["chưa commit", "chưa lưu xong"],
    ["đã commit", "đã lưu xong"],
    ["sau commit", "sau khi lưu xong"],
    ["trước commit", "trước khi lưu xong"],
    ["Transaction đã commit.", "Đã lưu xong các thay đổi này."],
    ["giao lại message", "giao lại yêu cầu"],
    ["mốc quan sát", "bước kiểm tra"],
    ["mốc kiểm chứng", "bước kiểm tra"],
    ["áp dụng", "cập nhật"],
    ["bằng chứng", "thông tin kiểm tra"],
  ];
  let value = text;
  for (const [before, after] of phrases)
    value = value.split(before).join(after);
  return value
    .replace(/\bsummary\b/gi, "bản tóm tắt")
    .replace(/\bjob\b/gi, "yêu cầu")
    .replace(/\bmessage\b/gi, "yêu cầu")
    .replace(/\bprocess\b/gi, "worker")
    .replace(/\btransaction\b/gi, "lần lưu dữ liệu")
    .replace(/\bprojection\b/gi, "dữ liệu thư viện")
    .replace(/\bpayload\b/gi, "nội dung gửi")
    .replace(/\breceiver\b/gi, "thư viện")
    .replace(/\bsender\b/gi, "bên gửi");
}

export function describeRecorded(key: string, record: any): string {
  if (key.startsWith("probe_") && record.statuses) {
    const before = record.before?.[0],
      after = record.after?.[0];
    const response = `HTTP ${record.statuses.join(", ")}.`;
    if (!record.ok)
      return (
        response +
        " Kết quả chưa đúng dự kiến. Xem dữ liệu trước và sau lần thử này."
      );
    if (!after && record.after)
      return response + " Inbox vẫn chưa có bản ghi cho sự kiện này.";
    if (key === "probe_duplicates" && before && after)
      return `${response} Số bản sao tăng từ ${before.duplicate_count} lên ${after.duplicate_count}; vẫn dùng cùng một bản ghi inbox.`;
    if (key === "probe_conflict")
      return response + " Inbox giữ nguyên nội dung cũ.";
    return (
      response +
      (record.ok
        ? " Kết quả đúng dự kiến."
        : " Kết quả chưa đúng dự kiến; xem chi tiết bên dưới.")
    );
  }
  if (["crash", "recovery"].includes(key) && record.state) {
    return record.state
      .map(
        (j: any) =>
          `Bản v${j.version} ${j.status === "DONE" ? "đã hoàn tất" : "chưa hoàn tất"}. ${j.has_summary ? "Đã có bản tóm tắt" : "Chưa có bản tóm tắt"}; ${j.event_id ? "đã có sự kiện kết quả" : "chưa có sự kiện kết quả"}.`,
      )
      .join(" ");
  }
  if (!record.ok)
    return plainCopy(
      record.text || "Kết quả chưa đúng dự kiến; xem dữ liệu bên dưới.",
    );
  const descriptions: Record<string, string> = {
    dispatch: "RabbitMQ đã nhận yêu cầu.",
    marker:
      "Hệ thống chủ động giữ worker tại đây để bạn bấm Kill và kiểm tra khả năng phục hồi.",
    at_marker: "Đã đọc lại DB khi hệ thống chủ động giữ worker để thử Kill.",
    results: "Đã lưu bản tóm tắt và sự kiện kết quả. Yêu cầu đã hoàn tất.",
    restarted: "Worker đã được bật lại để xử lý tiếp.",
    kill: "Bạn đã bấm Kill: hệ thống cố tình tắt đột ngột worker bằng SIGKILL để thử khả năng phục hồi.",
    received:
      "Thư viện đã nhận sự kiện. Mã sự kiện và nội dung khớp với bên gửi.",
    delivered: "Đã gửi kết quả sang thư viện thành công.",
    applied:
      "Thư viện đã cập nhật bản mới nhất; số lần cập nhật tăng thêm một.",
    unknown:
      "Lần gửi trước chưa được xác nhận. Sau khi bật lại, relay đánh dấu UNKNOWN và gửi lại.",
    connection_retry:
      "Lần gửi đầu bị lỗi kết nối. Lần gửi lại thành công và vẫn dùng cùng một bản ghi inbox.",
    duplicate_recovered:
      "Worker nhận lại yêu cầu đã xong và dùng kết quả cũ, không tạo thêm sự kiện.",
    dead: "Cả 4 lần gửi đều nhận HTTP 503. Hệ thống đã dừng gửi tự động.",
    fault_cleared: "Đã tắt lỗi HTTP 503 được cài cho case này.",
    replayed: "Đã yêu cầu gửi lại kết quả cũ; không tạo yêu cầu tóm tắt mới.",
    replay_done: "Đã gửi lại thành công, giữ nguyên mã sự kiện và nội dung.",
    receiver_waiting:
      "Hệ thống chủ động tắt worker thư viện cho case này: kết quả đã nhận vào inbox nhưng chưa được xử lý.",
    library_started: "Worker thư viện đã được bật để xử lý kết quả đã nhận.",
    relay_resumed: "Relay đã được phép gửi kết quả.",
    newest_sent: "Đã cho gửi bản mới và tiếp tục giữ bản cũ.",
    older_sent: "Đã cho gửi bản cũ.",
  };
  return (
    descriptions[key] || plainCopy(record.text || "Đã kiểm tra xong bước này.")
  );
}

export const stepGoals: Record<string, string> = {
  dispatch: "RabbitMQ nhận được yêu cầu để worker xử lý.",
  results:
    "Yêu cầu hoàn tất phải có bản tóm tắt và sự kiện gửi kết quả được lưu cùng nhau.",
  restarted:
    "Bật lại worker để làm tiếp sau khi đã xem dữ liệu còn lại lúc tắt.",
  received: "Thư viện nhận đúng sự kiện và nội dung đã gửi.",
  delivered: "Bên gửi nhận được phản hồi thành công từ thư viện.",
  applied: "Thư viện giữ bản mới nhất và chỉ cập nhật thêm một lần.",
  duplicate_recovered:
    "Worker dùng kết quả đã lưu khi nhận lại yêu cầu, không tạo thêm sự kiện.",
  unknown:
    "Lần gửi cũ được đánh dấu UNKNOWN; lần gửi lại dùng cùng mã sự kiện.",
  connection_retry:
    "Sau lỗi kết nối, relay tự gửi lại và thư viện không lưu trùng.",
  relay_resumed: "Cho relay gửi kết quả sau khi đã kiểm tra xong bước trước.",
  probe_duplicates:
    "Cả 5 lần gửi nhận HTTP 202; inbox có một bản ghi và số bản sao tăng thêm 5.",
  probe_conflict:
    "Nội dung khác cùng mã sự kiện nhận HTTP 409; inbox giữ nguyên dữ liệu cũ.",
  dead: "Sau 4 lần lỗi HTTP 503, hệ thống dừng gửi tự động và hiện DEAD.",
  fault_cleared: "Thư viện ngừng trả lỗi 503 được cài cho case này.",
  replayed: "Gửi lại kết quả cũ, không tạo yêu cầu mới và không gọi AI lại.",
  replay_done: "Gửi lại thành công, giữ nguyên mã sự kiện và nội dung.",
  newer: "Thư viện cập nhật bản mới trước khi nhận bản cũ.",
  older: "Bản cũ không ghi đè bản mới và không làm tăng thêm số lần cập nhật.",
  receiver_waiting:
    "Hệ thống chủ động tắt worker thư viện cho case này, nên đã nhận kết quả nhưng chưa cập nhật bản mới.",
  library_started:
    "Worker xử lý kết quả đã nhận, không cần gửi lại yêu cầu tóm tắt.",
};
