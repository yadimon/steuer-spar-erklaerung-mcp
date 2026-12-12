#pragma once
#include <cstring>
#include <functional>
#include <QtCore/QBuffer>
#include <QtGui/QImage>

// Preserve Take-Shot's full non-client frame and background rendering. Never
// read desktop pixels: only the session's pinned main HWND may paint this DIB.
static Json captureWindowPng(HWND hwnd, const std::function<bool()> &current) {
    RECT r{};
    if (!current() || !GetWindowRect(hwnd, &r)) return error("stale-window", "Bound window unavailable for capture");
    const auto width = static_cast<std::int64_t>(r.right) - r.left, height = static_cast<std::int64_t>(r.bottom) - r.top;
    if (width <= 0 || height <= 0 || width > 16384 || height > 16384 || width * height > 16777216)
        return error("capture-limit", "Window exceeds the native image bounds");
    const int w = static_cast<int>(width), h = static_cast<int>(height);
    struct Bitmap {
        HDC dc = CreateCompatibleDC(nullptr);
        HBITMAP image = nullptr;
        ~Bitmap() { if (dc) DeleteDC(dc); if (image) DeleteObject(image); }
    } bitmap;
    if (!bitmap.dc) return error("capture-failed", "No drawing context");
    BITMAPINFO info{};
    auto &header = info.bmiHeader;
    header.biSize = sizeof(header); header.biWidth = w; header.biHeight = -h;
    header.biPlanes = 1; header.biBitCount = 32; header.biCompression = BI_RGB;
    void *data = nullptr;
    bitmap.image = CreateDIBSection(bitmap.dc, &info, DIB_RGB_COLORS, &data, nullptr, 0);
    if (!bitmap.image || !data || !SelectObject(bitmap.dc, bitmap.image))
        return error("capture-failed", "No capture surface");
    std::memset(data, 0, static_cast<size_t>(w) * h * 4);
    RECT after{};
    if (!PrintWindow(hwnd, bitmap.dc, 2) || !GdiFlush() || !current()
        || !GetWindowRect(hwnd, &after) || !EqualRect(&r, &after))
        return error("capture-failed", "Window changed or did not render");
    // RGB32 ignores the unspecified alpha byte that GDI writes into a DIB.
    QImage frame(static_cast<const uchar*>(data), w, h, w * 4, QImage::Format_RGB32);
    QBuffer png;
    if (!png.open(QIODevice::WriteOnly) || !frame.save(&png, "PNG") || png.size() < 33 || png.size() > 11 * 1024 * 1024)
        return error("capture-failed", "Native PNG unavailable within the frame bound");
    return {{"ok", true}, {"screenshotProtocol", 1}, {"hwnd", reinterpret_cast<std::uint64_t>(hwnd)}, {"pid", GetCurrentProcessId()},
        {"w", w}, {"h", h}, {"image", png.data().toBase64().toStdString()}};
}
static Json windowPng(QWidget *root, const Json &request) {
    const auto hwnd = reinterpret_cast<HWND>(config.window);
    const auto current = [&] {
        DWORD pid = 0;
        return boundRoot && boundRoot == root && root->internalWinId() == config.window
            && IsWindowVisible(hwnd) && !IsIconic(hwnd)
            && GetWindowThreadProcessId(hwnd, &pid) == GetCurrentThreadId() && pid == GetCurrentProcessId();
    };
    if (request.at("expectedRootHwnd") != config.window || request.at("expectedPid") != GetCurrentProcessId())
        return error("stale-window", "Main window unavailable for capture");
    return captureWindowPng(hwnd, current);
}
