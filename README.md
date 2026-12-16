# token-meter: theo dõi token và % gói Claude ngay trong Claude Code

Mod cho Claude Code. Panel nằm cạnh khung chat cho biết:

- **Hạn mức 5 giờ và hạn mức tuần**: % đã dùng do chính Anthropic báo về, giờ reset, và đang tiêu nhanh hay chậm so với nhịp đều.
- **Theo model · effort**: từng tổ hợp như "Opus 5.5 · xhigh", "Sonnet 5.5 · medium" đã ăn bao nhiêu % gói trong 5 giờ, hôm nay và tuần này.
- **Theo task**: 10 task (phiên làm việc) tốn nhiều nhất hoặc gần đây nhất, mỗi task chiếm bao nhiêu % gói tuần, dùng model nào, effort nào.
- **Cảnh báo mềm**: hiện thông báo khi cửa sổ 5 giờ chạm 70%, 90% và 100% ngưỡng anh/chị tự đặt. Chỉ cảnh báo, **không chặn**.

Mọi số liệu tính trên máy của anh/chị, không gửi đi đâu.

## Cần có

- **Claude Code** bản mới: app desktop (tab Code), CLI trong terminal, hoặc extension VS Code.
- Đăng nhập bằng **gói Pro / Max / Team** của claude.ai. Nếu dùng API key thì không có số % hạn mức; panel chỉ hiện số token.
- **Python 3** trên máy. macOS và đa số máy Linux có sẵn. Kiểm tra bằng:

```bash
python3 --version
```

**Windows:** cài Python 3 từ python.org hoặc Microsoft Store, rồi kiểm tra bằng `python --version` hoặc `py -3 --version`. Mod tự dò lần lượt `python3`, `python`, `py -3`, và bỏ qua lối tắt `python3` của Microsoft Store nếu nó chưa cài Python thật. Thư mục dữ liệu lấy từ `USERPROFILE` (`C:\Users\<tên>\.claude`) khi máy không có biến `HOME`.

## Cài đặt

**Cách 1: trong app desktop (tab Code)**

1. Bấm dấu **+** cạnh ô nhập, chọn **Plugins**.
2. Bấm **Add marketplace**, nhập `Duyhieu1017/claude-token-meter`.
3. Bấm **Add plugin**, chọn **token-meter**.

**Cách 2: trong phiên Claude Code chạy ở terminal**, gõ vào ô nhập:

```
/plugin install token-meter --marketplace Duyhieu1017/claude-token-meter
```

Trả lời `y` để thêm marketplace, rồi Enter để chọn phạm vi cài (mặc định là cho tài khoản của mình).

**Cách 3: từ shell**

```bash
claude plugin install token-meter --marketplace Duyhieu1017/claude-token-meter
```

Lúc cài, Claude Code hỏi hai tuỳ chọn (xem mục Cấu hình). Muốn dùng mặc định thì cứ Enter.

## Sử dụng

- Mở một phiên mới: panel **Token & hạn mức** tự mở cạnh khung chat. Lỡ đóng thì gõ `/token-meter` để mở lại.
- **Số % 5 giờ và tuần** dùng chung cho mọi phiên trên máy (file `~/.claude/token-meter/limits.json`). Phiên nào nhận câu trả lời thì panel ở mọi phiên cập nhật theo trong vòng một phút. Phiên rảnh mở lại không làm số tụt về số cũ: hai số cùng cửa sổ thì lấy số lớn hơn, khác cửa sổ thì lấy cửa sổ mới hơn. Qua giờ reset mà chưa có câu trả lời mới thì hiện 0% của cửa sổ mới.
- **Nút Gần đây / Tốn nhất** đổi cách xếp danh sách task. **Nút ↻** đọc lại log ngay. Trong lúc làm mới, panel hiện màn chờ vài giây.
- Mod tự đọc lại log mỗi phút. Số liệu không đổi thì panel giữ nguyên, không vẽ lại.
- **Status line** dưới ô nhập luôn hiện tóm tắt, ví dụ: `5h: 62% hạn mức · reset 14:30 · tuần: 41% gói · 120M token/5h`.

### Đọc panel

| Chỗ | Ý nghĩa |
|---|---|
| Thẻ **5 GIỜ** | % cửa sổ 5 giờ đã dùng so với ngưỡng tự đặt. Màu xanh dưới 70%, vàng từ 70%, đỏ từ 90% |
| Thẻ **TUẦN NÀY** | % hạn mức tuần của gói đã dùng |
| Vạch xám trên thanh | **Nhịp đều**: nếu tiêu đều cả cửa sổ thì lúc này nên ở mức đó. Nhãn góc phải báo đang nhanh hay chậm hơn bao nhiêu |
| **THEO MODEL · EFFORT**, ba thanh | Cả thanh là 100% gói; mỗi đoạn màu là một tổ hợp model · effort. Màu theo model (cam = Opus, xanh dương = Sonnet, xanh lá = Haiku, tím = Fable), effort càng cao màu càng đậm |
| **THEO MODEL · EFFORT**, bảng dưới | Mỗi dòng một tổ hợp: % gói 5 giờ (chữ mờ) và % gói tuần (chữ đậm) |
| **THEO TASK** | Số lớn bên phải là % gói tuần task đó đã dùng. Chấm ● đầu tên là task có chạy trong 5 giờ qua. Dòng chữ nhỏ: dự án và tổ hợp model · effort chính (hoặc tỉ lệ các tổ hợp nếu task dùng lẫn) |

### Cảnh báo

Khi cửa sổ 5 giờ chạm 70%, 90% và 100% ngưỡng, Claude Code hiện một thông báo. Mỗi mốc chỉ báo một lần trong mỗi cửa sổ 5 giờ, dù mở nhiều phiên. Khi đã qua 100%, mỗi lần gửi câu lệnh sẽ nhắc thêm một dòng, **nhưng vẫn gửi bình thường**.

## Cấu hình

| Tuỳ chọn | Mặc định | Ý nghĩa |
|---|---|---|
| `limitPercent`, Ngưỡng 5 giờ (%) | `100` | Bao nhiêu % cửa sổ 5 giờ **thật** thì coi là hết hạn mức tự đặt |
| `days`, Số ngày giữ lịch sử | `7` | Số ngày log được tổng hợp vào bảng (1–30) |

Ví dụ: đang dùng **Max 20x** mà muốn tự giới hạn ở mức **Max 5x** thì đặt `limitPercent` = `25`, vì 5x bằng 1/4 của 20x.

Đổi tuỳ chọn sau khi cài: trong terminal gõ `/config`, tìm hai dòng của token-meter. Đổi xong mod tự nạp lại.

## % gói được tính thế nào

1. **% 5 giờ và % tuần** là số thật Anthropic gửi kèm mỗi câu trả lời, giống số trong trang Usage của claude.ai.
2. Mod đọc log phiên của Claude Code trên máy (`~/.claude/projects/**/*.jsonl`) để biết mỗi câu trả lời thuộc task nào, model nào, effort nào, bao nhiêu token. Effort lấy theo mức đang áp dụng cho từng câu (kể cả khi đổi giữa phiên).
3. Token được quy ra **chi phí tương đương theo giá API**: Opus nặng gấp đôi Sonnet, token đọc từ cache chỉ khoảng 5% giá token thường. Sau đó **% thật** được chia cho từng model và task theo tỉ lệ chi phí đó.

Lưu ý:

- Phần chia cho model và task là **ước tính**. Anthropic không công bố cách quy đổi chính xác.
- Mod chỉ thấy log **trên máy này**. Nếu cùng tài khoản dùng ở máy khác hoặc chat trên claude.ai trong cùng tuần, phần đó vẫn nằm trong % thật nhưng bị chia cho các task trên máy này.
- Số token hiển thị **gồm cả token đọc từ cache**, nên trông rất lớn (hàng trăm triệu). Muốn biết task tốn thật bao nhiêu thì xem % gói, đừng xem số token.
- Effort cao tốn hơn vì model nghĩ nhiều hơn, tức sinh nhiều token output hơn. Phần này đã nằm sẵn trong chi phí tương đương, không cần trọng số riêng cho effort.

## Dữ liệu và quyền riêng tư

- Mod **chỉ đọc** log phiên trong `~/.claude/projects/`, không đọc nội dung câu hỏi hay câu trả lời, chỉ đọc tên task, thư mục dự án, model, effort và số token.
- Mod ghi một file tổng hợp ở `~/.claude/token-meter/cache.json`, mỗi lần chỉ đọc phần log mới. Xoá file này cũng không sao; lần sau mod đọc lại từ đầu (vài giây). Khi lên bản mới có đổi cách lưu, mod cũng tự đọc lại từ đầu một lần.
- Mod **không gửi** dữ liệu ra mạng.

## Gỡ cài đặt

```bash
claude plugin uninstall token-meter
```

Xoá luôn file tổng hợp nếu muốn:

```bash
rm -rf ~/.claude/token-meter
```

## Sửa lỗi thường gặp

| Hiện tượng | Cách xử lý |
|---|---|
| Panel ghi "Không tìm thấy Python 3" | Cài Python 3 (Windows: python.org hoặc Microsoft Store), mở lại phiên rồi bấm ↻ |
| Thẻ 5 GIỜ / TUẦN NÀY ghi "–" hoặc "chưa có số" | Gửi một câu cho Claude trong phiên; số hiện sau câu trả lời đầu tiên. Dùng API key thì không có số này |
| Không thấy panel | Gõ `/token-meter` |
| Danh sách task trống | Máy chưa có phiên Claude Code nào trong số ngày đã đặt |

## Phát triển

```bash
claude plugin validate .
claude plugin test .
```

Mã chính: `hooks/register.tsx` (panel, cảnh báo, status line), `scripts/scan.py` (đọc log và tổng hợp).

## Giấy phép

MIT
