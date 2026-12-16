#pragma once
#include <cstring>
#include <optional>

// The loader pins both Dm and SSE. Only the bound NavigationViewModel supplies
// nodes. Never cache a node, expose a pointer or read the note/explanation text.
namespace DMNavigation { class DMNavigationModelElement; }

class NavigationStatus {
    using Node = DMNavigation::DMNavigationModelElement;
    using Flag = bool (*)(const Node *);
    using Data = bool (*)(const Node *, bool);
    const HMODULE module = GetModuleHandleW(L"Dm.dll");

    template <class T> T method(const char *symbol) const {
        const auto address = module ? GetProcAddress(module, symbol) : nullptr;
        if (!address) throw std::runtime_error("Navigation status is unavailable");
        return reinterpret_cast<T>(address);
    }

    const Data data = method<Data>("?hasData@DMNavigationModelElement@DMNavigation@@QEBA_N_N@Z");
    const Flag ready = method<Flag>("?isMarkedAsReady@DMNavigationModelElement@DMNavigation@@QEBA_NXZ");
    const Flag unready = method<Flag>("?isMarkedAsUnready@DMNavigationModelElement@DMNavigation@@QEBA_NXZ");
    const Flag visited = method<Flag>("?getSectionVisited@DMNavigationModelElement@DMNavigation@@QEBA_NXZ");
    const Flag note = method<Flag>("?hasNote@DMNavigationModelElement@DMNavigation@@QEBA_NXZ");
    const Flag explanation = method<Flag>("?hasExplanation@DMNavigationModelElement@DMNavigation@@QEBA_NXZ");

public:
    template <class Guard> Json read(const QModelIndex &index, const Guard &stable) const {
        const auto role = [&](int offset, const char *expected) {
            const auto value = index.data(Qt::UserRole + offset);
            stable();
            const auto *name = value.metaType().name();
            if (!value.isValid() || !name || std::strcmp(name, expected) != 0)
                throw std::runtime_error("Unexpected navigation role type");
            return value;
        };
        stable();
        role(2, "DMNavigation::DisplayStateData");
        role(3, "DMNavigation::DisplayStateReady");
        const auto value = role(1, "DMNavigation::DMNavigationModelElement*");
        const Node *node = nullptr;
        const auto type = value.metaType();
        if (!type.flags().testFlag(QMetaType::IsPointer) || type.sizeOf() != sizeof(node) || value.isNull())
            throw std::runtime_error("Navigation element is unavailable");
        std::memcpy(&node, value.constData(), sizeof(node));
        if (!node) throw std::runtime_error("Navigation element is missing");
        const auto get = [&](auto fn, auto... args) {
            const bool flag = fn(node, args...);
            stable();
            return flag;
        };
        const bool direct = get(data, false), branch = get(data, true);
        const bool done = get(ready), pending = get(unready);
        if ((direct && !branch) || (done && pending))
            throw std::runtime_error("Inconsistent navigation status");
        return {{"hasData", direct}, {"hasDataInBranch", branch},
            {"marked", done ? "ready" : pending ? "unready" : "unmarked"}, {"visited", get(visited)},
            {"hasNote", get(note)}, {"hasExplanation", get(explanation)}};
    }
};
