#pragma once
#include <cstring>
#include <QtWidgets/QTextEdit>

// A page's note is written the way the user writes it: through the program's
// own note window. That window belongs to the open page. The program's command
// opens it, its editor takes the text, and its own slot hands the text to the
// model, which then marks the case as changed. No key and no pointer is used,
// and the model itself is only read here.
namespace casenote {
// The visible note window; more than one is not expected and never guessed among.
static bool window(QPointer<QWidget> *dialog, QPointer<QTextEdit> *editor) {
    int seen = 0;
    for (auto *candidate : QApplication::topLevelWidgets()) {
        if (!candidate->isVisible() || std::strcmp(candidate->metaObject()->className(), "PostItDlg") != 0) continue;
        *dialog = candidate;
        ++seen;
    }
    if (seen > 1) return false;
    if (!*dialog) return true;
    const auto editors = (*dialog)->findChildren<QTextEdit *>(QStringLiteral("PostItDlgEditControl"));
    if (editors.size() != 1 || std::strcmp(editors.front()->metaObject()->className(), "SSE_EditControl") != 0
        || (*dialog)->metaObject()->indexOfSlot("sendPostItText()") < 0) return false;
    *editor = editors.front();
    return true;
}
// The program's own entry for commands by name, which its makers drive it with. It belongs to the main window.
static QObject *commands(QWidget *root) {
    QObject *found = nullptr;
    for (auto *candidate : root->findChildren<QObject *>(QStringLiteral("SquishHelper"))) {
        if (std::strcmp(candidate->metaObject()->className(), "SquishHelper") != 0) continue;
        if (found) return nullptr;
        found = candidate;
    }
    return found && found->thread() == QThread::currentThread() && found->metaObject()->indexOfMethod("invokeCommand(QString)") >= 0
        && found->metaObject()->indexOfMethod("getCommandState(QString)") >= 0 ? found : nullptr;
}
}  // namespace casenote

static Json caseNote(QWidget *root, const Json &request, bool change) {
    const auto refuse = [](const char *code, const char *why) { return noMutationError(code, why); };
    if (casemodel::faulted) return refuse("case-model-fault", "The vendor model faulted earlier in this session; restart the program before using it again");
    const auto &named = request.at("path");
    if (!named.is_string() || !casemodel::validPath(named.get<std::string>())) return refuse("bad-args", "Invalid page path");
    const auto path = named.get<std::string>();
    const std::string action = change && request.at("action").is_string() ? request.at("action").get<std::string>() : "";
    if (change && action != "show" && action != "write" && action != "hide") return refuse("bad-args", "Invalid note action");
    std::string text, vendor;
    if (action == "write") {
        const auto &given = request.at("text");
        if (!given.is_string() || given.get<std::string>().size() > 16384 || !casemodel::vendorText(given.get<std::string>(), &vendor, true))
            return refuse("bad-args", "Invalid note text");
        text = given.get<std::string>();
    }
    if (change && (!root->isEnabled() || QApplication::activeModalWidget() || QApplication::activePopupWidget()))
        return refuse("window-obstructed", "The bound window is disabled or blocked");
    auto *model = boundCaseModel(root, request);
    if (!model) return refuse("case-model-stale", "The case window or its navigation model changed");
    // Once a step was dispatched, an error no longer says where the program stands.
    const auto failed = [&](const char *code, const char *why) {
        auto failure = refuse(code, why);
        failure["outcomeUnknown"] = mutationStarted;
        return failure;
    };
    try {
        const auto first = model->index(0, 0);
        const CaseModel caseModel;
        auto state = caseModel.noteState(first, path);
        QPointer<QWidget> dialog;
        QPointer<QTextEdit> editor;
        if (!casenote::window(&dialog, &editor)) return refuse("native-incomplete", "The note window is not uniquely bound");
        state["window"] = !dialog.isNull();
        if (dialog) state["shown"] = utf8(editor->toPlainText());
        if (!change) {
            state.update({{"ok", true}, {"caseNoteProtocol", 1}, {"pid", GetCurrentProcessId()}, {"hwnd", config.window}});
            return state;
        }
        if (!state.at("found").get<bool>()) return refuse("case-model-not-found", "The program does not offer this page");
        if (state.at("current") != path) return refuse("case-model-stale", "Another page is open than the caller observed");
        if (!state.at("possible").get<bool>()) return refuse("note-not-possible", "This page cannot carry a note");
        if (action == "show") {
            if (dialog) return refuse("note-window-open", "The note window is already open");
            auto *entry = casenote::commands(root);
            if (!entry) return refuse("native-unsupported", "The program's command entry is missing");
            // The program itself says whether the command may run now; asking changes nothing.
            const auto command = QStringLiteral("ShowPostIt");
            int available = -1;
            if (!QMetaObject::invokeMethod(entry, "getCommandState", Qt::DirectConnection, Q_RETURN_ARG(int, available), Q_ARG(QString, command))
                || available != 1) return refuse("note-not-possible", "The program does not offer its note command now");
            if (auto refusal = requireEditMutationPermit(); !refusal.is_null()) return refusal;
            int answer = -1;
            if (!QMetaObject::invokeMethod(entry, "invokeCommand", Qt::DirectConnection, Q_RETURN_ARG(int, answer), Q_ARG(QString, command)))
                return failed("native-action", "The note command was not accepted");
            return {{"ok", true}, {"dispatch", "case-note-show"}, {"answer", answer}, {"physicalInputUsed", false}};
        }
        if (!dialog) return refuse("note-window-closed", "The note window is not open");
        if (action == "hide") {
            if (auto refusal = requireEditMutationPermit(); !refusal.is_null()) return refusal;
            dialog->close();
            return {{"ok", true}, {"dispatch", "case-note-hide"}, {"closed", dialog.isNull() || !dialog->isVisible()}, {"physicalInputUsed", false}};
        }
        // The window follows the open page; it must show exactly the note the model holds for it.
        if (state.at("shown") != state.at("text")) return refuse("note-window-unsynced", "The note window does not show this page's note");
        if (auto refusal = requireEditMutationPermit(); !refusal.is_null()) return refusal;
        editor->setPlainText(QString::fromUtf8(text.data(), static_cast<qsizetype>(text.size())));
        if (!dialog || !QMetaObject::invokeMethod(dialog, "sendPostItText", Qt::DirectConnection))
            return failed("native-action", "The note window did not hand over its text");
        const auto after = caseModel.noteState(first, path);
        return {{"ok", true}, {"dispatch", "case-note-write"}, {"present", after.at("present")}, {"text", after.at("text")},
            {"physicalInputUsed", false}};
    } catch (const casemodel::Fault &fault) {
        casemodel::faulted = true;
        auto failure = refuse("case-model-fault", fault.what());
        failure["outcomeUnknown"] = mutationStarted;
        return failure;
    } catch (const std::exception &failure) {
        return failed("case-model-unavailable", failure.what());
    } catch (...) {
        return failed("case-model-unavailable", "The vendor model raised an error");
    }
}
