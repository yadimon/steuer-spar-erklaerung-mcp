#pragma once
#include <commctrl.h>

// Enters one exact absolute path into the native dialog that a catalogued Qt
// command of this process opened, then posts its own default command. Only three
// dialogs are reachable: the receipt manager's open dialog, the CSV export's
// folder dialog, which the bound main window owns while the export window waits,
// and the bound main window's own Save As dialog.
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
// The folder dialog binds its folder editor and command by their native control IDs.
static Json fileDialogSelectFolder(HWND dialog, const std::wstring &path) {
    const auto label = withoutMnemonic(fileDialogText(GetDlgItem(dialog, 1090)));
    const auto edit = GetDlgItem(dialog, 1152);
    const auto select = GetDlgItem(dialog, IDOK);
    if ((label != L"Ordner:" && label != L"Folder:") || !edit || fileDialogClass(edit) != L"Edit"
        || !IsWindowVisible(edit) || !IsWindowEnabled(edit) || GetParent(edit) != dialog
        || !select || fileDialogClass(select) != L"Button" || !IsWindowVisible(select) || !IsWindowEnabled(select))
        return noMutationError("dialog-unmapped", "The folder dialog has no exact folder field and select command");
    const auto selectText = withoutMnemonic(fileDialogText(select));
    if (selectText != L"Ordner auswählen" && selectText != L"Select Folder")
        return noMutationError("dialog-unmapped", "The folder dialog's default command is not Select Folder");
    if (const auto denial = requireEditMutationPermit(); !denial.is_null()) return denial;
    SendMessageW(edit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(path.c_str()));
    const auto shown = fileDialogText(edit);
    Json result = {{"ok", true}, {"fileDialogProtocol", 1}, {"dialogHwnd", reinterpret_cast<std::uint64_t>(dialog)},
        {"pathShown", shown == path}, {"openPosted", false}};
    if (shown != path) {
        result["ok"] = false; result["code"] = "postcondition-failed";
        result["error"] = "The folder editor does not show the exact path";
        return result;
    }
    // With focus in the editor the dialog treats its default command like Enter and
    // opens the typed folder; focused on the command it selects it, as a click does.
    SendMessageW(dialog, WM_NEXTDLGCTL, reinterpret_cast<WPARAM>(select), TRUE);
    if (GetFocus() != select) {
        result["ok"] = false; result["code"] = "postcondition-failed";
        result["error"] = "The Select Folder command could not take the focus";
        return result;
    }
    if (!PostMessageW(dialog, WM_COMMAND, MAKEWPARAM(IDOK, BN_CLICKED), reinterpret_cast<LPARAM>(select)))
        return error("state-unknown", "The Select Folder command could not be posted");
    result["openPosted"] = true;
    return result;
}
// Save As keeps its file-name editor in a combo box of the item dialog, not under a dialog control ID.
static Json fileDialogSaveAs(HWND dialog, const std::wstring &path) {
    std::vector<HWND> editors;
    EnumChildWindows(dialog, [](HWND child, LPARAM data) -> BOOL {
        if (GetDlgCtrlID(child) == 1001 && fileDialogClass(child) == L"Edit" && fileDialogClass(GetParent(child)) == L"ComboBox")
            reinterpret_cast<std::vector<HWND> *>(data)->push_back(child);
        return TRUE;
    }, reinterpret_cast<LPARAM>(&editors));
    const auto save = GetDlgItem(dialog, IDOK);
    if (editors.size() != 1 || !IsWindowVisible(editors.front()) || !IsWindowEnabled(editors.front())
        || GetWindowThreadProcessId(editors.front(), nullptr) != GetCurrentThreadId()
        || !save || fileDialogClass(save) != L"Button" || !IsWindowVisible(save) || !IsWindowEnabled(save))
        return noMutationError("dialog-unmapped", "The Save As dialog has no exact file-name field and Save command");
    const auto saveText = withoutMnemonic(fileDialogText(save));
    if (saveText != L"Speichern" && saveText != L"Save")
        return noMutationError("dialog-unmapped", "The Save As dialog's default command is not Save");
    if (const auto denial = requireEditMutationPermit(); !denial.is_null()) return denial;
    const auto edit = editors.front();
    SendMessageW(edit, WM_SETTEXT, 0, reinterpret_cast<LPARAM>(path.c_str()));
    const auto shown = fileDialogText(edit);
    Json result = {{"ok", true}, {"fileDialogProtocol", 1}, {"dialogHwnd", reinterpret_cast<std::uint64_t>(dialog)},
        {"pathShown", shown == path}, {"openPosted", false}};
    if (shown != path) {
        // Leave the dialog open for an explicit decision; nothing was saved.
        result["ok"] = false; result["code"] = "postcondition-failed";
        result["error"] = "The file-name editor does not show the exact path";
        return result;
    }
    if (!PostMessageW(dialog, WM_COMMAND, MAKEWPARAM(IDOK, BN_CLICKED), reinterpret_cast<LPARAM>(save)))
        return error("state-unknown", "The Save command could not be posted");
    result["openPosted"] = true;
    return result;
}
static const wchar_t *const kExportFolderTitle = L"Ausgabe-Verzeichnis wählen";
// "<kind of case> speichern", e.g. "Gewinnermittlung speichern".
static bool saveAsTitle(const std::wstring &title) {
    static const std::wstring suffix = L" speichern";
    return title.size() > suffix.size() && title.size() <= 64
        && title.compare(title.size() - suffix.size(), suffix.size(), suffix) == 0;
}
static Json qtFileDialogOpen(QWidget *root, const Json &request) {
    const auto title = QString::fromUtf8(request.at("expectedTitle").get<std::string>().c_str()).toStdWString();
    const auto ownerTitle = QString::fromUtf8(request.at("expectedOwnerTitle").get<std::string>().c_str());
    const auto owner = reinterpret_cast<HWND>(request.at("expectedOwnerHwnd").get<std::uint64_t>());
    const auto path = QString::fromUtf8(request.value("path", std::string()).c_str()).toStdWString();
    const bool cancel = request.value("cancel", false);
    const bool folder = title == kExportFolderTitle;
    const bool saveAs = !folder && request.value("saveAs", false) && saveAsTitle(title);
    if (!folder && !saveAs && (title != L"Öffnen" || ownerTitle != QStringLiteral("BelegManager")))
        return noMutationError("bad-args", "The file dialog request is outside its catalogued bound");
    if (!cancel && (path.size() < 4 || path.size() > 1024
        || path[1] != L':' || path[2] != L'\\' || path.find_first_of(L"\"*?<>|%") != std::wstring::npos
        || std::any_of(path.begin(), path.end(), [](wchar_t c) { return c < 0x20; })))
        return noMutationError("bad-args", "The file dialog request is outside its catalogued bound");
    // The owner must be this process's exact visible receipt manager, for the
    // folder dialog the bound main window below one visible CSV export window,
    // and for Save As the bound main window itself.
    QPointer<QWidget> manager = QWidget::find(reinterpret_cast<WId>(owner));
    if (!manager || !manager->isWindow() || !manager->isVisible() || manager->windowTitle() != ownerTitle
        || ((folder || saveAs) && manager != root))
        return noMutationError("stale-window", "The window that owns the file dialog changed");
    if (folder) {
        QPointer<QWidget> requester = QWidget::find(static_cast<WId>(request.value("expectedRequesterHwnd", std::uint64_t{0})));
        if (!requester || requester == manager || !requester->isWindow() || !requester->isVisible()
            || !requester->windowTitle().startsWith(QStringLiteral("Export für das Finanzamt (*.csv)")))
            return noMutationError("stale-window", "The CSV export window that requested the folder changed");
    }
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
    if (folder) return fileDialogSelectFolder(dialog, path);
    if (saveAs) return fileDialogSaveAs(dialog, path);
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
