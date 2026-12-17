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
- **Số % 5 giờ và tuần** là số của tài khoản đang dùng trong cửa sổ đó, lấy từ số app tự lưu (khớp thẻ hạn mức của app) và cập nhật sau mỗi câu trả lời. Số đọc mới nhất luôn được dùng. Qua giờ reset mà chưa có số mới thì hiện 0% của cửa sổ mới.
- **Nút Gần đây / Tốn nhất** đổi cách xếp danh sách task. **Nút ↻** đọc lại log ngay. Trong lúc làm mới, panel hiện màn chờ vài giây.
- Mod tự đọc lại log mỗi phút. Số liệu không đổi thì panel giữ nguyên, không vẽ lại.
- **Status line** dưới ô nhập luôn hiện tóm tắt, ví dụ: `5h: 62% hạn mức · reset 14:30 · tuần: 41% gói · 120M token/5h`.

### Đọc panel

| Chỗ | Ý nghĩa |
|---|---|
| Dòng đầu: email · 5h · tuần + nút **Tài khoản ▾** | Tài khoản của cửa sổ này và hạn mức đã dùng; danh sách tài khoản khác để chuyển sang (xem mục Nhiều tài khoản) |
| Tab **Tài khoản này** / **Phiên các tài khoản** | Tab đầu là số liệu bên dưới; tab sau là danh sách phiên của mọi tài khoản trên máy |
| Thẻ **5 GIỜ** | % cửa sổ 5 giờ đã dùng so với ngưỡng tự đặt. Màu xanh dưới 70%, vàng từ 70%, đỏ từ 90% |
| Thẻ **TUẦN NÀY** | % hạn mức tuần của gói đã dùng |
| Vạch xám trên thanh | **Nhịp đều**: nếu tiêu đều cả cửa sổ thì lúc này nên ở mức đó. Nhãn góc phải báo đang nhanh hay chậm hơn bao nhiêu |
| **THEO MODEL · EFFORT**, ba thanh | Cả thanh là 100% gói; mỗi đoạn màu là một tổ hợp model · effort. Màu theo model (cam = Opus, xanh dương = Sonnet, xanh lá = Haiku, tím = Fable), effort càng cao màu càng đậm |
| **THEO MODEL · EFFORT**, bảng dưới | Mỗi dòng một tổ hợp: % gói 5 giờ (chữ mờ) và % gói tuần (chữ đậm) |
| **THEO TASK** | Số lớn bên phải là % gói tuần task đó đã dùng. Chấm ● đầu tên là task có chạy trong 5 giờ qua. Dòng chữ nhỏ: dự án và tổ hợp model · effort chính (hoặc tỉ lệ các tổ hợp nếu task dùng lẫn) |

### Cảnh báo

Khi cửa sổ 5 giờ chạm 70%, 90% và 100% ngưỡng, Claude Code hiện một thông báo. Mỗi mốc chỉ báo một lần trong mỗi cửa sổ 5 giờ, dù mở nhiều phiên. Khi đã qua 100%, mỗi lần gửi câu lệnh sẽ nhắc thêm một dòng, **nhưng vẫn gửi bình thường**.

## Nhiều tài khoản (macOS, thử nghiệm)

Mỗi tài khoản Claude chạy trong một **hồ sơ** Claude Desktop riêng: thư mục `Claude`, `Claude-Second`, `Claude-3`… trong `~/Library/Application Support`, mở bằng `--user-data-dir=<thư mục hồ sơ>`. Mọi hồ sơ dùng chung kho lịch sử Claude Code `~/.claude/projects`, nên một phiên mở ở tài khoản này vẫn đọc tiếp được ở tài khoản kia.

Cần: macOS, Xcode Command Line Tools có Swift (kiểm tra bằng `swift --version`), và mod cài ở mọi hồ sơ (cài một lần cho tài khoản máy là đủ, mọi hồ sơ cùng đọc plugin trong `~/.claude`).

### Thêm tài khoản

> **Quan trọng:** trước khi đăng nhập tài khoản mới, thoát hết mọi bản Claude Desktop khác đang mở (Cmd+Q từng bản, kể cả các hồ sơ đã đăng nhập). Chỉ để lại cửa sổ của hồ sơ mới.

1. Bấm **Tài khoản ▾** ở đầu panel, rồi **+ Thêm tài khoản**.
2. Mod tạo hồ sơ mới (`Claude-3`, rồi `Claude-4`…) và mở một cửa sổ Claude mới cho hồ sơ đó. Nếu đã có hồ sơ thêm trước mà chưa đăng nhập xong, mod mở lại hồ sơ đó thay vì tạo thêm.
3. Thoát hết các bản Claude khác như lưu ý trên, rồi đăng nhập tài khoản mới trong cửa sổ hồ sơ mới, rồi mở một phiên Code bất kỳ. Lúc đó mod ghi email của tài khoản vào `~/.claude/token-meter/accounts.json`, và các cửa sổ khác bắt đầu hiện tên tài khoản này thay cho mã.

Không cần mở sẵn các hồ sơ: khi chuyển tới một hồ sơ chưa chạy, mod tự mở nó và đợi app sẵn sàng (tối đa khoảng 40 giây).

### Chuyển tài khoản

Bấm **Tài khoản ▾**. Danh sách có mọi tài khoản khác trên máy, xếp tài khoản còn dư nhiều nhất lên đầu và đánh dấu *nên dùng*. Số % 5 giờ và tuần chuyển vàng từ 70%, đỏ từ 90%. Mỗi tài khoản có ba nút:

| Nút | Làm gì |
|---|---|
| **Đổi tài khoản** | Đưa cửa sổ của tài khoản đó lên trước (mở app nếu chưa chạy). Không mở phiên nào |
| **Chuyển phiên** | Mở tiếp phiên đang làm ở cửa sổ của tài khoản đó, đọc tiếp đúng lịch sử |
| **Đóng app** | Thoát app Claude của tài khoản đó như Cmd+Q (app vẫn hỏi xác nhận nếu cần). Không đóng được app đang dùng |

Mọi cửa sổ dùng chung một kiểu đầu panel: email, % 5 giờ / tuần (đỏ / vàng khi sắp hết) và nút **Tài khoản ▾**. Khi tài khoản đang dùng sắp hết, mở **Tài khoản ▾** để xem tài khoản còn dư nhất (được đánh dấu nên dùng).

Trước khi chuyển phiên:

- Đợi lượt hiện tại xong. Trong lúc Claude đang chạy, nút **Chuyển phiên** tạm ẩn để hai cửa sổ không cùng ghi vào một phiên.
- Ngữ cảnh từ 40K token thì danh sách có nút **Thu gọn trước** (chạy `/compact`). Bộ nhớ đệm gắn với từng tài khoản, nên câu đầu ở tài khoản mới phải nạp lại toàn bộ ngữ cảnh.
- Lần đầu macOS có thể hỏi quyền Tự động hóa: chọn cho phép với ứng dụng Claude.

### Mở phiên của tài khoản khác

Tab **Phiên các tài khoản** liệt kê mọi phiên của mọi tài khoản, mới nhất trước, có ô tìm theo tên phiên hoặc mã, ô lọc theo tài khoản và phân trang. Mỗi dòng ghi tên phiên, tài khoản đã dùng phiên đó (chấm màu theo tài khoản) và lần hoạt động cuối. Phiên đang mở ở cửa sổ này có tên màu cam.

Mỗi dòng có nút:

| Nút | Làm gì | Khi nào dùng |
|---|---|---|
| **Sao chép** | Mở phiên đó **trong cửa sổ đang dùng**, với tài khoản của cửa sổ này, giữ nguyên toàn bộ lịch sử | Phiên ngắn, hoặc phiên của chính tài khoản này |
| **Nén** (chỉ có ở phiên của tài khoản khác, vừa hoạt động trong 5 phút gần đây) | Nhờ phiên gốc **nén ở tài khoản cũ** rồi chép sang cửa sổ này. Tài khoản cũ đọc ngữ cảnh từ cache nên rẻ; tài khoản này chỉ phải nạp bản tóm tắt | Phiên dài, đang chạy ở cửa sổ tài khoản kia, muốn đỡ tốn hạn mức tài khoản này |

Cách **Nén** chạy: cửa sổ này ghi yêu cầu vào `~/.claude/token-meter/requests.json`. Phiên gốc phải **đang chạy** ở cửa sổ tài khoản cũ thì mới nhận được (trong vài giây). Nó đợi lượt đang chạy xong, nén (bỏ qua nếu ngữ cảnh dưới 40K token), rồi gửi phiên sang cửa sổ này. Mất khoảng 1–2 phút; xong hoặc lỗi đều có thông báo. Sau khoảng 12 giây không có phiên gốc nào nhận, panel báo phiên gốc không chạy: dùng **Sao chép** rồi `/compact` ở đây, hoặc sang cửa sổ tài khoản cũ gõ `/compact` vào phiên đó rồi mới Sao chép. Mod không tự mở phiên ở tài khoản cũ, vì app chỉ hiện phiên chứ chưa chạy nó cho tới khi có người gõ. Tài khoản cũ đã hết hạn mức thì không nén được ở đó: dùng **Sao chép** rồi `/compact` ở đây (tốn hơn khoảng 5 lần).

Phiên đang chạy trong cửa sổ này vẫn chạy tiếp ở nền khi mở phiên khác. Dòng ghi *có thể đang mở ở cửa sổ kia* là phiên vừa hoạt động ở tài khoản khác trong 5 phút gần đây: kiểm cửa sổ đó trước khi gửi tiếp.

Mod chỉ **đọc** danh sách phiên của app (`claude-code-sessions` trong mỗi hồ sơ), không ghi hay sửa dữ liệu của app.

### Số liệu tính theo tài khoản

Mỗi cửa sổ chỉ hiện số của tài khoản đang dùng:

- **5 giờ / tuần**: lấy từ số app tự lưu cho từng tài khoản (`plan-usage-history.json` trong hồ sơ, khớp thẻ hạn mức của app, có ngay khi mở phiên), cập nhật thêm sau mỗi câu trả lời. App không lưu giờ reset, nên dòng "Reset sau…" hiện sau câu trả lời đầu tiên.
- **Theo model · effort và theo task**: chỉ tính các phiên trong danh sách phiên của tài khoản đó.
- **Phiên dùng nhiều tài khoản** chia theo từng câu trả lời: mỗi lần gửi câu lệnh, mod ghi "phiên này thuộc tài khoản này từ lúc này" vào `~/.claude/token-meter/owners.jsonl`. Câu trả lời tính cho tài khoản đã gửi câu lệnh gần nhất trước nó. Phần trước khi có ghi chép (dùng chung từ trước bản này) tính cho mọi tài khoản đã mở phiên đó.

### File mod tạo trong `~/.claude/token-meter/`

| File | Nội dung |
|---|---|
| `accounts.json` | Mã tài khoản → email, mỗi hồ sơ tự ghi email của mình |
| `limits-<mã tài khoản>.json` | Số 5 giờ / tuần gần nhất của từng tài khoản |
| `requests.json` | Yêu cầu Nén đang chờ / đang làm giữa các cửa sổ (tự xoá sau 20 phút) |
| `owners.jsonl` | Phiên nào thuộc tài khoản nào từ lúc nào (giữ 5.000 dòng gần nhất) |
| `cache.json` | Bản tổng hợp log, đọc tăng dần |

Xoá các file này không làm hỏng gì: mod tạo lại. Riêng `owners.jsonl` mất thì các phiên dùng chung trước đó quay về tính cho mọi tài khoản.

### Giới hạn

- Chỉ chạy trên macOS (mở cửa sổ và gửi lệnh qua Swift). Windows / Linux vẫn dùng được phần theo dõi token, không có phần chuyển tài khoản.
- Mod dựa vào cấu trúc lưu phiên nội bộ của Claude Desktop (không có tài liệu). Bản cập nhật app có thể làm phần chuyển tài khoản ngừng chạy; phần theo dõi token không bị ảnh hưởng.
- Dùng nhiều tài khoản để vượt hạn mức của một gói có thể trái điều khoản sử dụng của Anthropic. Kiểm tra điều khoản trước khi dùng theo cách đó.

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
- Trên macOS, mod còn **đọc** danh sách phiên (`claude-code-sessions`) và số hạn mức app lưu (`plan-usage-history.json`) trong các hồ sơ Claude Desktop, và ghi các file nhỏ ở `~/.claude/token-meter/` (xem mục Nhiều tài khoản). Mod không đụng vào thông tin đăng nhập của app.
- Mod **không gửi** dữ liệu ra mạng. Việc duy nhất mod làm qua mạng là đọc `plugin.json` công khai của repo này trên GitHub (lúc mở phiên và mỗi 6 giờ) để biết có bản mới không.

## Cập nhật

Khi GitHub có bản mới, đầu panel hiện **Có bản mới x.y.z** và nút **Cập nhật**. Bấm là mod chạy `claude plugin marketplace update claude-token-meter` rồi `claude plugin update token-meter@claude-token-meter`. Bản mới chạy từ phiên mở sau đó.

Cập nhật tay:

```bash
claude plugin update token-meter@claude-token-meter
```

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
| Thẻ 5 GIỜ / TUẦN NÀY ghi "–" hoặc "chưa có số" | Trên macOS số lấy từ app nên thường có ngay; nơi khác số hiện sau câu trả lời đầu tiên. Dùng API key thì không có số này |
| Không thấy panel | Gõ `/token-meter` |
| Danh sách task trống | Máy chưa có phiên Claude Code nào trong số ngày đã đặt |
| Danh sách tài khoản ghi "tài khoản 1a2b3c4d" thay cho email | Mở một phiên Code bất kỳ ở cửa sổ của tài khoản đó một lần |
| Bấm chuyển báo "Không chạy được Swift" | Cài Xcode Command Line Tools: `xcode-select --install` |
| Bấm chuyển báo "macOS từ chối quyền Tự động hóa" | Cài đặt hệ thống → Quyền riêng tư & Bảo mật → Tự động hóa: cho phép Claude điều khiển Claude |
| Không thấy nút **Chuyển phiên** | Claude đang chạy lượt hiện tại; nút hiện lại khi lượt xong. Mở phiên khác từ tab Phiên thì không cần đợi |
| Bấm chuyển / thêm tài khoản mà cửa sổ không lên trên | Cửa sổ đã mở nhưng nằm sau (macOS không cho chương trình chạy nền kéo cửa sổ app khác lên). Dùng Cmd+Tab, hoặc bật quyền Trợ năng cho Claude: Cài đặt hệ thống → Quyền riêng tư & Bảo mật → Trợ năng |
| Tài khoản mới không có trong danh sách | Đăng nhập trong cửa sổ hồ sơ mới và mở một phiên Code ở đó; danh sách tự đọc lại mỗi phút |

## Phát triển

```bash
claude plugin validate .
claude plugin test .
```

Mã chính: `hooks/register.tsx` (panel, cảnh báo, status line), `scripts/scan.py` (đọc log và tổng hợp).

## Giấy phép

MIT
