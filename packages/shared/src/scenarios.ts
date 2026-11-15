export type Scenario = {
  goal: string;
  steps: { text: string; assertions: number[] }[];
};
const step = (text: string, ...assertions: number[]) => ({ text, assertions });
export const scenarios: Record<string, Scenario> = {
  H0: {
    goal: "Một yêu cầu được tiếp nhận ngay và tạo đúng một bản tóm tắt.",
    steps: [
      step("Tiếp nhận yêu cầu trước khi công việc hoàn tất.", 0, 1),
      step("Gọi AI một lần và lưu một bản tóm tắt.", 2),
      step("Chỉ xác nhận hoàn tất sau khi kết quả đã lưu.", 3),
    ],
  },
  H1: {
    goal: "Hai bộ xử lý cùng làm 20 công việc; giao lại việc đã xong không tạo thêm kết quả.",
    steps: [
      step("Tiếp nhận và hoàn tất đủ 20 yêu cầu.", 0),
      step("Cả hai bộ xử lý đều nhận việc.", 1),
      step("Mỗi yêu cầu có đúng một bản tóm tắt.", 2),
      step("Nhận lại message đã xong mà không gọi AI thêm.", 3),
    ],
  },
  F2: {
    goal: "Tự thử lại khi gặp lỗi tạm thời, rồi hoàn tất bằng API thật.",
    steps: [
      step("Gặp hai lỗi kiểm thử 429 liên tiếp.", 0, 3),
      step("Chờ khoảng 1 giây rồi 3 giây giữa các lượt.", 1),
      step("Lượt thứ ba gọi AI thật và lưu một bản tóm tắt.", 2),
    ],
  },
  F2_MIXED: {
    goal: "Xử lý hai loại lỗi tạm thời trong cùng một yêu cầu.",
    steps: [
      step("Gặp lỗi kiểm thử 429 rồi 503.", 0, 3),
      step("Chờ khoảng 1 giây rồi 3 giây giữa các lượt.", 1),
      step("Sau đó gọi AI thật và hoàn tất một bản tóm tắt.", 2),
    ],
  },
  F3: {
    goal: "Dừng ngay khi đầu vào có lỗi vĩnh viễn.",
    steps: [
      step(
        "Nhận lỗi kiểm thử: video không có âm thanh; không gọi AI và không tự thử lại.",
        0,
      ),
      step("Giữ message trong danh sách cần xử lý lỗi.", 1),
    ],
  },
  F4: {
    goal: "Dừng khi hết lượt thử; xử lý lại đúng message sau khi gỡ lỗi.",
    steps: [
      step("Gặp lỗi kiểm thử 503 ở cả 4 lượt rồi chuyển vào danh sách lỗi.", 0),
      step("Các lần thử cách nhau khoảng 1, 3 và 9 giây.", 1),
      step("Gỡ lỗi và xử lý lại cùng message, giữ toàn bộ lịch sử.", 2),
      step(
        "Chỉ lấy message đó khỏi danh sách lỗi; các message khác vẫn được giữ.",
        3,
      ),
    ],
  },
  F7: {
    goal: "Kết quả hiện tại luôn là bản mới nhất, dù công việc hoàn tất sai thứ tự.",
    steps: [
      step("Bản số 2 hoàn tất trước bản số 1; cả hai đều gọi AI thật.", 0),
      step("Sau khi bản cũ xong, kết quả hiện tại vẫn là bản số 2.", 1),
    ],
  },
  NO_TRANSCRIPT: {
    goal: "Thiếu phụ đề là lỗi vĩnh viễn: báo rõ lý do và dừng.",
    steps: [
      step("Xử lý trực tiếp: trả lỗi thiếu phụ đề, không đưa qua hàng đợi.", 0),
      step("Phiên bản V1: chỉ xử lý một lượt, không gọi AI.", 1),
      step("Phiên bản V2: không tự thử lại lỗi thiếu phụ đề.", 2),
      step("Phiên bản V3: vẫn giữ quy tắc dừng ngay.", 3),
    ],
  },
  MODE_POLICY: {
    goal: "Mỗi phiên bản tuân thủ đúng quy tắc thử lại và phục hồi.",
    steps: [
      step("V1 dừng sau lỗi kiểm thử đầu tiên, không tự thử lại.", 0),
      step("V1 không cho xử lý lại message lỗi.", 1),
      step(
        "Yêu cầu V3 bình thường gọi AI thật và không tự dừng tiến trình.",
        2,
      ),
    ],
  },
  F1: {
    goal: "Dừng bộ xử lý trước khi gọi AI; công việc vẫn được giao lại và hoàn tất.",
    steps: [
      step("Bộ xử lý đã nhận message nhưng chưa xác nhận xong.", 0),
      step("Dừng tiến trình thật trước lời gọi AI.", 1, 2),
      step("Bộ xử lý còn lại nhận việc và lưu một bản tóm tắt.", 3, 5),
      step("Tổng cộng chỉ gọi AI một lần.", 4),
    ],
  },
  F5: {
    goal: "Đã lưu kết quả thì nhận lại message cũng không làm gọi AI thêm.",
    steps: [
      step("Kết quả đã lưu, nhưng message chưa được xác nhận hoàn tất.", 0, 2),
      step("Dừng tiến trình thật tại thời điểm đó.", 1),
      step("Giao lại message và nhận ra công việc đã xong.", 3, 5),
      step("Vẫn chỉ một lần gọi AI và một bản tóm tắt.", 4),
    ],
  },
  F8: {
    goal: "Làm rõ trường hợp có thể gọi AI lần nữa khi tiến trình dừng trước lúc lưu.",
    steps: [
      step("AI đã trả lời nhưng kết quả chưa được lưu.", 0, 2),
      step("Dừng tiến trình thật tại thời điểm đó.", 1),
      step("Giao lại việc, xử lý và lưu kết quả.", 3, 5),
      step("Ghi nhận hai lời gọi AI, nhưng chỉ một bản tóm tắt.", 4),
    ],
  },
  F6: {
    goal: "Kiểm tra công việc được giữ qua khởi động lại và nhận diện yêu cầu chưa gửi được.",
    steps: [
      step("Khi bộ phân phối dừng, báo lỗi và giữ yêu cầu đã lưu.", 0),
      step("Khởi động lại vẫn giữ đủ 5 message đã tiếp nhận.", 1),
      step("Hai bộ xử lý hoàn tất 5 công việc đó.", 2),
      step("Dừng API thật sau khi lưu yêu cầu nhưng trước lúc gửi.", 3),
      step(
        "Hai yêu cầu chưa gửi được vẫn còn để kiểm tra; không tự gửi lại.",
        4,
      ),
    ],
  },
  B0: {
    goal: "Đo thời gian xử lý trực tiếp, mỗi yêu cầu chờ đến khi tóm tắt xong.",
    steps: [
      step("Cả 5 yêu cầu đều trả về bản tóm tắt hoàn tất."),
      step("Các yêu cầu được xử lý trực tiếp, không có message qua hàng đợi."),
    ],
  },
};
