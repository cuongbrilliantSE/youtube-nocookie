# youtube-nocookie

Ứng dụng web & Capacitor (iOS/Android) xem YouTube không cookie, có thể **sửa code trực tiếp trên iPhone** qua Cloud và **auto-deploy real-time lên Netlify**.

## Mở nhanh trên iPhone (1 chạm)

- **Code + Live Preview tức thì (GitHub Codespaces):**  
  [![Open in GitHub Codespaces](https://github.com/codespaces/badge.svg)](https://github.com/codespaces/new?hide_repo_select=true&ref=main&repo=cuongbrilliantSE/youtube-nocookie)
- **Sửa nhanh file & commit (không cần khởi động server):**  
  https://github.dev/cuongbrilliantSE/youtube-nocookie
- **Web production (Netlify):**  
  https://jolly-mousse-2aec3a.netlify.app

---

## Quy trình sửa code trên iPhone & xem thay đổi real-time

### Cách 1: Full IDE + Live Reload tức thì (GitHub Codespaces)
1. Mở link **Open in GitHub Codespaces** ở trên bằng **Safari** trên iPhone.
   - *Mẹo:* Vào **Share → Add to Home Screen** (Thêm vào màn hình chính) trang `https://github.com/codespaces` để mở toàn màn hình như app native.
2. Khi Codespace khởi động xong, server dev trên cổng `3000` đã **tự động chạy sẵn** (`.devcontainer/start-dev.sh`).
3. Vào tab **Ports** → mở link cổng `3000` (`Live Preview (Auto-Reload)`) ở một tab Safari khác.
4. Sửa bất kỳ file nào trong `public/` (HTML/CSS/JS) hoặc `server.js`:
   - Auto-save tự lưu sau `0.8s`.
   - Tab preview tự động reload ngay lập tức (không bị cache cũ trên Safari).
5. Khi ưng ý, mở icon **Source Control** (nhánh Git) → nhập commit message → bấm **Commit & Sync** → Netlify tự build & cập nhật web thật sau ~15–30 giây.

### Cách 2: Sửa nhanh trong 10 giây (github.dev / app GitHub iOS)
1. Mở https://github.dev/cuongbrilliantSE/youtube-nocookie trên Safari (hoặc sửa trực tiếp trên app **GitHub iOS**).
2. Sửa file → Commit lên `main`.
3. GitHub Actions tự kiểm tra cú pháp (`npm run check`) và web tự động deploy lên Netlify.

---

## Kích hoạt Auto-Deploy Netlify (chỉ cần làm 1 lần)

Chọn **1 trong 2 cách** dưới đây (khuyên dùng **Cách A** vì nhanh nhất và không cần quản lý token):

### Cách A: Liên kết trực tiếp trên Netlify (Khuyên dùng)
1. Đăng nhập https://app.netlify.com → mở site `jolly-mousse-2aec3a`.
2. Vào **Project configuration (hoặc Site configuration) → Build & deploy → Continuous deployment → Link repository**.
3. Chọn GitHub → `cuongbrilliantSE/youtube-nocookie` → nhánh `main`.
4. Netlify sẽ tự đọc cấu hình từ `netlify.toml` (`command = "node scripts/check.js"`, `publish = "public"`, `functions = "netlify/functions"`). Từ đó mọi lần commit/push lên `main` từ iPhone đều tự deploy trong ~15–30s.

### Cách B: Deploy bằng GitHub Actions (đã cấu hình sẵn trong `.github/workflows/deploy-netlify.yml`)
1. Vào GitHub Repo → **Settings → Secrets and variables → Actions → New repository secret**.
2. Thêm 2 secret:
   - `NETLIFY_AUTH_TOKEN`: tạo tại Netlify → **User settings → Applications → Personal access tokens**.
   - `NETLIFY_SITE_ID`: lấy **Project ID / Site ID** trong Netlify → **Site configuration → General**.

---

## Chạy local trên máy tính

```bash
npm install
npm run dev    # http://localhost:3000 (bật live-reload)
npm run check  # Kiểm tra cú pháp toàn bộ JS
```
