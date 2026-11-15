export const demoSteps: Record<string, { label: string; observe: string }[]> = {
  B0: Array.from({ length: 5 }, (_, i) => ({
    label: `Gửi yêu cầu trực tiếp ${i + 1}/5`,
    observe:
      "Yêu cầu chờ đến khi có bản tóm tắt; không có message trong hàng đợi.",
  })),
  F1: [
    {
      label: "Gửi yêu cầu và giữ trước lời gọi AI",
      observe:
        "Chỉ bộ xử lý 1 hoạt động. Nó nhận message nhưng chưa gọi AI và chưa xác nhận xong.",
    },
    {
      label: "Dừng đột ngột bộ xử lý 1",
      observe:
        "Tiến trình thực sự bị dừng. Message được trả về hàng đợi; chưa có bản tóm tắt.",
    },
    {
      label: "Bật bộ xử lý 2 và quan sát giao lại",
      observe:
        "Bộ xử lý 2 nhận lại việc. Chỉ một lời gọi AI thật và một bản tóm tắt.",
    },
    {
      label: "Khôi phục và kết thúc demo",
      observe:
        "Cả hai bộ xử lý hoạt động trở lại; lưu lại những điều đã quan sát.",
    },
  ],
  F5: [
    {
      label: "Gửi yêu cầu và giữ sau khi lưu kết quả",
      observe:
        "Bản tóm tắt đã được lưu, nhưng lượt giao message chưa được xác nhận với bộ phân phối.",
    },
    {
      label: "Dừng đột ngột bộ xử lý 1",
      observe: "Message quay lại hàng đợi dù công việc đã hoàn thành.",
    },
    {
      label: "Bật bộ xử lý 2 và quan sát giao lại",
      observe: "Bộ xử lý 2 nhận ra công việc đã xong; không gọi AI thêm.",
    },
    {
      label: "Khôi phục và kết thúc demo",
      observe:
        "Vẫn một lời gọi AI và một bản tóm tắt. Cả hai bộ xử lý hoạt động trở lại.",
    },
  ],
  F8: [
    {
      label: "Gửi yêu cầu và giữ sau khi AI trả lời",
      observe:
        "Một lời gọi AI đã thành công nhưng chưa có bản tóm tắt được lưu.",
    },
    {
      label: "Dừng đột ngột bộ xử lý 1",
      observe: "Kết quả chưa lưu bị mất; message quay lại hàng đợi.",
    },
    {
      label: "Bật bộ xử lý 2 và quan sát giao lại",
      observe: "AI có thể bị gọi lần nữa; cuối cùng chỉ lưu một bản tóm tắt.",
    },
    {
      label: "Khôi phục và kết thúc demo",
      observe:
        "Đối chiếu hai lời gọi AI và một bản tóm tắt, giữ lịch sử các lượt xử lý.",
    },
  ],
  F6: [
    {
      label: "Tạm dừng hai bộ xử lý và gửi 5 yêu cầu",
      observe: "Có 5 message chờ trong hàng đợi, chưa gọi AI.",
    },
    {
      label: "Dừng bộ phân phối",
      observe:
        "Bộ phân phối mất kết nối; các message đã gửi được lưu bền vững.",
    },
    {
      label: "Gửi thêm một yêu cầu khi mất kết nối",
      observe:
        "Nhận lỗi 503. Yêu cầu đã lưu nhưng chưa gửi được; giữ lại để đối chiếu.",
    },
    {
      label: "Khởi động lại bộ phân phối",
      observe:
        "Vẫn đủ 5 message cũ, giữ nguyên mã message; hai bộ xử lý vẫn đang dừng.",
    },
    {
      label: "Bật hai bộ xử lý",
      observe:
        "5 yêu cầu đã gửi hoàn tất và tạo đủ 5 bản tóm tắt bằng AI thật.",
    },
    {
      label: "Giữ một yêu cầu mới trước khi gửi message",
      observe: "API đã lưu công việc nhưng chưa đưa message vào hàng đợi.",
    },
    {
      label: "Dừng đột ngột API rồi khởi động lại",
      observe:
        "Trang có thể mất kết nối trong chốc lát. Sau phục hồi, yêu cầu chưa gửi được vẫn còn.",
    },
    {
      label: "Đối chiếu và kết thúc demo",
      observe:
        "Hai yêu cầu chưa gửi được vẫn được giữ, không tự gửi lại; các thành phần hoạt động bình thường.",
    },
  ],
};
export function demoView(row: Record<string, any> | null) {
  if (!row) return null;
  return {
    id: row.id,
    case_id: row.case_id,
    run_id: row.run_id,
    status: row.status,
    step: row.step,
    steps: demoSteps[row.case_id],
    message: row.message || "",
    observations: row.observations || [],
    youtube_url: row.youtube_url,
    max_real_calls: row.max_real_calls,
    created_at: row.created_at,
  };
}
