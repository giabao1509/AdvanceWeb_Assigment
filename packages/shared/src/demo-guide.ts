export interface CaseGuide {
  mode: "automatic" | "interactive";
  scenario: string;
  goal: string;
  automatic: string;
  user: string;
}

export const caseGuides: Record<string, CaseGuide> = {
  H0: {
    mode: "automatic",
    scenario:
      "Tạo bản tóm tắt rồi gửi sang thư viện khi mọi dịch vụ hoạt động bình thường.",
    goal: "Thư viện nhận đúng kết quả và chỉ cập nhật một lần.",
    automatic: "Lấy phụ đề, gọi AI, lưu kết quả rồi gửi sang thư viện.",
    user: "Bấm chạy và xem các bước bên dưới. Không cần tắt dịch vụ.",
  },
  F1: {
    mode: "interactive",
    scenario: "Tắt worker khi AI đã trả lời nhưng bản tóm tắt còn đang lưu dở.",
    goal: "Phần lưu dở bị hủy. Bật lại worker thì yêu cầu vẫn hoàn tất được.",
    automatic:
      "Tắt worker 2 để nó không nhận việc thay; cho worker 1 tạm dừng khi đang lưu kết quả.",
    user: "Chờ worker tạm dừng, bấm Kill, xem dữ liệu còn lại rồi bật worker 1.",
  },
  F2: {
    mode: "interactive",
    scenario:
      "Tắt worker sau khi đã lưu xong kết quả, nhưng chưa xác nhận xong yêu cầu với RabbitMQ.",
    goal: "Kết quả đã lưu vẫn còn. Khi nhận lại yêu cầu, worker không tạo thêm sự kiện kết quả.",
    automatic:
      "Tắt worker 2, giữ relay chưa gửi và cho worker 1 tạm dừng sau khi lưu xong.",
    user: "Kill worker 1, xem kết quả vẫn còn, bật lại worker rồi cho relay gửi tiếp.",
  },
  F3: {
    mode: "interactive",
    scenario:
      "Thư viện đã nhận kết quả, nhưng relay bị tắt trước khi lưu xác nhận gửi thành công.",
    goal: "Relay gửi lại cùng kết quả; thư viện không lưu hay cập nhật trùng.",
    automatic: "Cho relay tạm dừng ngay sau khi thư viện trả lời thành công.",
    user: "Kill relay rồi bật lại. So sánh lần gửi cũ, lần gửi lại và inbox.",
  },
  F4: {
    mode: "automatic",
    scenario:
      "Thư viện đã lưu kết quả nhận được, nhưng bên gửi không nhận được phản hồi.",
    goal: "Bên gửi tự thử lại; thư viện vẫn chỉ lưu và cập nhật một lần.",
    automatic:
      "Ngắt phản hồi một lần sau khi thư viện nhận kết quả, rồi để relay tự gửi lại.",
    user: "Bấm chạy rồi xem lỗi kết nối và lần gửi lại. Không cần tắt dịch vụ.",
  },
  F5: {
    mode: "interactive",
    scenario:
      "Thử gửi nội dung bị sửa, chữ ký sai hoặc thời gian gửi không hợp lệ.",
    goal: "Thư viện trả HTTP 401 và không lưu các yêu cầu sai. Yêu cầu đúng vẫn được nhận.",
    automatic:
      "Giữ relay chưa gửi bản hợp lệ để bạn thử các yêu cầu sai trước.",
    user: "Thử bốn nút theo hướng dẫn, xem HTTP và inbox, rồi cho relay gửi bản hợp lệ.",
  },
  F6: {
    mode: "interactive",
    scenario:
      "Gửi cùng một kết quả nhiều lần, sau đó giữ nguyên mã sự kiện nhưng sửa nội dung.",
    goal: "Các bản sao nhận HTTP 202 và dùng một bản ghi inbox. Nội dung khác nhận HTTP 409.",
    automatic: "Tạo và gửi kết quả thật trước khi bạn thử gửi trùng.",
    user: "Gửi 5 bản sao, kiểm tra inbox rồi thử gửi nội dung khác cùng mã sự kiện.",
  },
  F7: {
    mode: "interactive",
    scenario:
      "Tắt worker thư viện khi nó đang cập nhật bản tóm tắt nhưng chưa lưu xong.",
    goal: "Thư viện vẫn giữ bản cũ. Bật lại worker thì kết quả đã nhận được xử lý tiếp.",
    automatic: "Cho worker thư viện tạm dừng giữa lúc cập nhật.",
    user: "Kill worker thư viện, xem inbox và bản cũ, rồi bật lại worker.",
  },
  F8: {
    mode: "interactive",
    scenario:
      "Thư viện liên tục trả HTTP 503 khiến bên gửi dùng hết số lần thử tự động.",
    goal: "Sau 4 lần lỗi, hệ thống dừng gửi. Gỡ lỗi rồi gửi lại thì thành công, không cần gọi AI lại.",
    automatic: "Bật lỗi HTTP 503 và để relay tự gửi cho đến khi hết lượt thử.",
    user: "Chờ trạng thái DEAD, gỡ lỗi HTTP rồi bấm Gửi lại kết quả.",
  },
  F9: {
    mode: "interactive",
    scenario:
      "Tạo hai bản tóm tắt cùng video, rồi gửi bản mới đến thư viện trước bản cũ.",
    goal: "Bản cũ không ghi đè bản mới và không làm tăng thêm số lần cập nhật.",
    automatic: "Gọi AI cho hai yêu cầu và giữ relay chưa gửi kết quả.",
    user: "Gửi bản mới, chờ thư viện cập nhật xong rồi cho bản cũ đi tiếp.",
  },
  F10: {
    mode: "interactive",
    scenario:
      "Thư viện đã nhận kết quả nhưng chưa cập nhật vì worker thư viện đang tắt.",
    goal: "Thấy rõ đã gửi thành công và đã cập nhật thư viện là hai việc khác nhau.",
    automatic: "Tắt worker thư viện; phần nhận webhook vẫn hoạt động.",
    user: "Xem kết quả đã nhận và bản cũ trong thư viện, rồi bật worker thư viện.",
  },
};

export interface GuideAction {
  id: string;
  label: string;
  enabled: boolean;
  reason?: string;
}
export interface GuideStep {
  id: string;
  title: string;
  actor: "Hệ thống" | "Bạn thao tác" | "Quan sát";
  expected: string;
  observed: string;
  observed_at?: string;
  done: boolean;
  target?: string;
  job_id?: string;
  event_id?: string;
  action?: GuideAction;
}

export interface GuideView {
  comparison?: DataComparison;
  process_running?: boolean | null;
  copy_revision?: number;
  run_id: string;
  case_id: string;
  title: string;
  status: "running" | "complete" | "incomplete" | "blocked" | "cancelled";
  message: string;
  current: number;
  steps: GuideStep[];
  read_at: string;
  observation?: RunObservation;
}

export interface DataComparison {
  rows: {
    id: string;
    label: string;
    description?: string;
    target: string;
    job_id?: string;
    version?: number;
  }[];
  columns: ComparisonColumn[];
}
export interface ComparisonColumn {
  id: string;
  title: string;
  at: string;
  current: boolean;
  values: Record<string, string>;
  note?: string;
}

export interface TraceEntry {
  id: string;
  at: string;
  actor: string;
  title: string;
  description: string;
  facts: [string, string][];
  data?: unknown;
  target?: string;
  job_id?: string;
  event_id?: string;
  tone?: "info" | "success" | "warning" | "danger";
}
export interface StateCheckpoint {
  id: string;
  title: string;
  at: string;
  lines: string[];
  transaction?: string[];
}
export interface RunObservation {
  headline: string;
  lines: string[];
  timeline: TraceEntry[];
  checkpoints: StateCheckpoint[];
  recorded_at: string;
}
