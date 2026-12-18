#pragma once
#include <commctrl.h>

// Enters one exact absolute path into the native open dialog that a catalogued
// Qt command of this process opened, then posts its own Open command. Only the
// receipt manager owns such a dialog here; no other dialog or path is reachable.
static std::wstring fileDialogText(HWND window) {
    const auto length = GetWindowTextLengthW(window);
    if (length < 0 || length > 32767) return {};
    std::wstring text(static_cast<std::size_t>(length) + 1, L'\0');
    text.resize(static_cast<std::size_t>(GetWindowTextW(window, text.data(), length + 1)));
    return text;
}
static std::wstring fileDialogClass(HWND window) {
    wchar_t name[64]{};
    return GetClassNameW(window, name, 64) ? name : L"";
}
static std::wstring withoutMnemonic(std::wstring text) {
    text.erase(std::remove(text.begin(), text.end(), L'&'), text.end());
    return text;
}
static Json qtFileDialogOpen(const Json &request) {
    const auto title = QString::fromUtf8(request.at("expectedTitle").get<std::string>().c_str()).toStdWString();
    const auto ownerTitle = QString::fromUtf8(request.at("expectedOwnerTitle").get<std::string>().c_str());
    const auto owner = reinterpret_cast<HWND>(request.at("expectedOwnerHwnd").get<std::uint64_t>());
    const auto path = QString::fromUtf8(request.value("path", std::string()).c_str()).toStdWString();
    const bool cancel = request.value("cancel", false);
    if (title != L"Öffnen" || ownerTitle != QStringLiteral("BelegManager"))
        return noMutationError("bad-args", "The file dialog request is outside its catalogued bound");
    if (!cancel && (path.size() < 4 || path.size() > 1024
        || path[1] != L':' || path[2] != L'\\' || path.find_first_of(L"\"*?<>|%") != std::wstring::npos
        || std::any_of(path.begin(), path.end(), [](wchar_t c) { return c < 0x20; })))
        return noMutationError("bad-args", "The file dialog request is outside its catalogued bound");
    // The owner must be this process's exact visible receipt manager.
    QPointer<QWidget> manager = QWidget::find(reinterpret_cast<WId>(owner));
    if (!manager || !manager->isWindow() || !manager->isVisible() || manager->windowTitle() != ownerTitle)
        return noMutationError("stale-window", "The receipt manager that owns the file dialog changed");
    struct Search { std::vector<HWND> matches; const std::wstring *title; } search{{}, &title};
    EnumWindows([](HWND window, LPARAM data) -> BOOL {
        auto *state = reinterpret_cast<Search *>(data);
        DWORD pid = 0;
        // Text is read only from GUI-thread windows: a direct call, never a cross-thread wait.
        if (GetWindowThreadProcessId(window, &pid) == GetCurrentThreadId() && pid == GetCurrentProcessId()
            && IsWindowVisible(window) && fileDialogClass(window) == L"#32770"
            && fileDialogText(window) == *state->title) state->matches.push_back(window);
        return TRUE;
    }, reinterpret_cast<LPARAM>(&search));
    if (search.matches.size() != 1)
        return noMutationError(search.matches.empty() ? "dialog-not-found" : "ambiguous", "The exact open dialog is not unique");
    const auto dialog = search.matches.front();
    // Same thread: every message below is a direct call into the dialog's own procedure.
    if (GetWindow(dialog, GW_OWNER) != owner || !IsWindowEnabled(dialog) || IsIconic(dialog))
        return noMutationError("precondition-failed", "The open dialog has another owner or is unavailable");
    // Cleanup after a refused selection: dismiss only this exact dialog, opening nothing.
    if (cancel) {
        const auto cancelButton = GetDlgItem(dialog, IDCANCEL);
        if (!cancelButton || fileDialogClass(cancelButton) != L"Button" || !IsWindowEnabled(cancelButton))
            return noMutationError("dialog-unmapped", "The open dialog has no exact Cancel command");
        if (const auto denial = requireEditMutationPermit(); !denial.is_null()) return denial;
        if (!PostMessageW(dialog, WM_COMMAND, MAKEWPARAM(IDCANCEL, BN_CLICKED), reinterpret_cast<LPARAM>(cancelButton)))
            return error("state-unknown", "The Cancel command could not be posted");
        return {{"ok", true}, {"fileDialogProtocol", 1}, {"dialogHwnd", reinterpret_cast<std::uint64_t>(dialog)},
            {"cancelPosted", true}};
    }
    const auto label = withoutMnemonic(fileDialogText(GetDlgItem(dialog, 1090)));
    const auto combo = GetDlgItem(dialog, 1148);
    const auto open = GetDlgItem(dialog, IDOK);
    if ((label != L"Dateiname:" && label != L"File name:") || !combo || fileDialogClass(combo) != L"ComboBoxEx32"
        || !open || fileDialogClass(open) != L"Button" || !IsWindowVisible(open) || !IsWindowEnabled(open))
        return noMutationError("dialog-unmapped", "The open dialog has no exact file-name field and Open command");
    const auto openText = withoutMnemonic(fileDialogText(open));
    if (openText != L"Öffnen" && openText != L"Open")
        return noMutationError("dialog-unmapped", "The open dialog's default command is not Open");
    const auto edit = reinterpret_cast<HWND>(SendMessageW(combo, CBEM_GETEDITCONTROL, 0, 0));
    if (!edit || fileDialogClass(edit) != L"Edit" || !IsWindowVisible(edit) || !IsWindowEnabled(edit) || !IsChild(combo, edit))
        return noMutationError("dialog-unmapped", "The open dialog's file-name editor is unavailable");
    if (const auto denial = requireEditMutationPermit(); !denial.is_null()) return denial;
    SendMessageW(edit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(path.c_str()));
    const auto shown = fileDialogText(edit);
    Json result = {{"ok", true}, {"fileDialogProtocol", 1}, {"dialogHwnd", reinterpret_cast<std::uint64_t>(dialog)},
        {"pathShown", shown == path}, {"openPosted", false}};
    if (shown != path) {
        // Leave the dialog open for an explicit decision; nothing was opened.
        result["ok"] = false; result["code"] = "postcondition-failed";
        result["error"] = "The file-name editor does not show the exact path";
        return result;
    }
    // Posted as the button's own notification: BM_CLICK may be dropped while the
    // dialog is inactive, which is the normal state without foreground.
    if (!PostMessageW(dialog, WM_COMMAND, MAKEWPARAM(IDOK, BN_CLICKED), reinterpret_cast<LPARAM>(open)))
        return error("state-unknown", "The Open command could not be posted");
    result["openPosted"] = true;
    return result;
}
