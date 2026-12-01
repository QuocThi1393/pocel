# Pocel

Game poker cho nhóm bạn (tối đa 6 người một bàn), giao diện giống bảng tính. Luật chơi chi tiết nằm trong tài liệu "Luật chơi Poker" của project.

Code này chạy theo kiểu "tin nhau" trên gói Firebase miễn phí (Spark): bài được chia ngay trong trình duyệt, giao diện không hiện bài của người khác, nhưng ai rành kỹ thuật vẫn có thể đọc dữ liệu.

## Cấu trúc

| Đường dẫn | Nội dung |
| --- | --- |
| `web/index.html`, `web/styles.css`, `web/app.js` | Giao diện và logic trang |
| `web/engine/` | Luật chơi: chia bài, cược, so bài, side pot, phạt Thùng phá sảnh |
| `web/store-firebase.js` | Kết nối Firebase (đăng nhập + Firestore) |
| `web/store-local.js` | Chế độ chạy thử: dữ liệu chỉ nằm trong trình duyệt |
| `web/config.js` | Nơi dán cấu hình Firebase |
| `firestore.rules` | Quy tắc truy cập Firestore |
| `test/` | Test luật chơi (`npm test`) |

## Chạy thử trên máy (không cần Firebase)

1. Để `web/config.js` là `null`.
2. Mở thư mục `web` bằng một web server tĩnh bất kỳ, ví dụ `python3 -m http.server 8000` trong thư mục `web`, rồi vào `http://localhost:8000`.
3. Lần đầu sẽ hiện màn hình "Thiết lập lần đầu" để tạo admin. Mỗi tab trình duyệt là một người, nên mở thêm tab để đăng nhập người khác.

## Tạo Firebase (miễn phí, không cần thẻ)

1. Vào https://console.firebase.google.com, bấm **Create a project**, đặt tên ví dụ `pocel`. Có thể tắt Google Analytics.
2. **Build > Authentication > Get started**. Trong tab **Sign-in method**, bật **Email/Password** và **Anonymous** (Anonymous dùng cho người vào xem).
3. **Build > Firestore Database > Create database**. Chọn vị trí `asia-southeast1` (Singapore) và chế độ **production**.
4. Trong Firestore, mở tab **Rules**, dán nội dung file `firestore.rules` rồi bấm **Publish**.
5. **Project settings** (bánh răng) > **Your apps** > biểu tượng **Web** (`</>`), đặt tên `pocel-web`, không cần chọn Hosting. Firebase hiện một đoạn `firebaseConfig = { ... }`.
6. Mở `web/config.js`, thay `null` bằng đoạn đó, ví dụ:

```js
export const firebaseConfig = {
  apiKey: '...',
  authDomain: 'pocel-xxxx.firebaseapp.com',
  projectId: 'pocel-xxxx',
  storageBucket: 'pocel-xxxx.appspot.com',
  messagingSenderId: '...',
  appId: '...',
};
```

Các giá trị này không phải mật khẩu, để công khai trong code là bình thường.

7. Mở trang, tạo tài khoản admin ở màn hình "Thiết lập lần đầu". Sau đó vào sheet Admin để tạo tài khoản cho các bạn.

## Đưa lên mạng

Chỉ cần đưa thư mục `web` lên một chỗ host trang tĩnh, ví dụ GitHub Pages (repo công khai) hoặc Firebase Hosting (`npx firebase-tools deploy --only hosting`, cần Node.js trên máy).

## Chi phí

Gói Spark miễn phí: 50.000 lượt đọc và 20.000 lượt ghi Firestore mỗi ngày. Một tối khoảng 100 ván với 6 người dùng chừng 25.000 lượt đọc, nằm trong mức miễn phí. Nếu vượt, Firebase chỉ tạm dừng đến hôm sau chứ không tính tiền.
