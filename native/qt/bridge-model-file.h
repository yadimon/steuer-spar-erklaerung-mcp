#pragma once
#include <cstring>
#include <filesystem>
#include <new>
#include <optional>

// The open case's file name as the vendor model holds it, unlike the window
// title, which SSE may abbreviate. The loader pins Dm and DMBasicServices; every
// call is an exported const accessor. Never keep an object or expose a pointer.
class ModelCaseFile {
    using Getter = const void *(*)(const void *);
    using ByValue = void *(*)(const void *, void *);
    using Destroy = void (*)(void *);
    const HMODULE dm = GetModuleHandleW(L"Dm.dll");
    const HMODULE basic = GetModuleHandleW(L"DMBasicServices.dll");

    template <class T> static T method(HMODULE module, const char *symbol) {
        const auto address = module ? GetProcAddress(module, symbol) : nullptr;
        if (!address) throw std::runtime_error("The model file name is unavailable");
        return reinterpret_cast<T>(address);
    }

    const Getter model = method<Getter>(dm, "?getModel@DMNavigationModelElement@DMNavigation@@QEBAAEBVDMNavigationModel@2@XZ");
    const Getter context = method<Getter>(dm, "?getSchemaContext@DMNavigationModel@DMNavigation@@QEBAAEAVDMSchemaContext@@XZ");
    const Getter dataFile = method<Getter>(dm, "?getDataFile@DMSchemaContext@@QEBAAEBVDataFile@@XZ");
    const ByValue fileName = method<ByValue>(dm, "?getDataFileName@DataFile@@QEBA?AVDMFileName@@XZ");
    const ByValue fileSystemPath = method<ByValue>(basic, "?asFileSystemPath@DMFileName@@QEBA?AVpath@filesystem@std@@XZ");
    const Destroy destroyName = method<Destroy>(basic, "??1DMFileName@@QEAA@XZ");

public:
    // Any element of the bound navigation model shares the one schema context.
    std::wstring read(const QModelIndex &index) const {
        const auto value = index.data(Qt::UserRole + 1);
        const auto *name = value.metaType().name();
        const void *node = nullptr;
        if (!value.isValid() || !name || std::strcmp(name, "DMNavigation::DMNavigationModelElement*") != 0
            || !value.metaType().flags().testFlag(QMetaType::IsPointer) || value.metaType().sizeOf() != sizeof(node))
            throw std::runtime_error("Unexpected navigation element type");
        std::memcpy(&node, value.constData(), sizeof(node));
        if (!node) throw std::runtime_error("Navigation element is missing");
        const void *file = dataFile(context(model(node)));
        if (!file) throw std::runtime_error("The model has no data file");
        // DMFileName is returned by value into caller storage. Its layout is
        // private; a generous, aligned, sentinel-filled buffer proves the bound.
        alignas(16) unsigned char storage[1024];
        std::memset(storage, 0xA5, sizeof storage);
        if (fileName(file, storage) != storage) throw std::runtime_error("Unexpected model file-name return");
        struct NameGuard { Destroy destroy; void *name; ~NameGuard() { destroy(name); } } guard{destroyName, storage};
        for (std::size_t i = 512; i < sizeof storage; ++i)
            if (storage[i] != 0xA5) throw std::runtime_error("The model file name exceeds its bound");
        alignas(std::filesystem::path) unsigned char raw[sizeof(std::filesystem::path)];
        if (fileSystemPath(storage, raw) != raw) throw std::runtime_error("Unexpected model path return");
        auto *path = std::launder(reinterpret_cast<std::filesystem::path *>(raw));
        std::wstring result;
        try { result = path->native(); } catch (...) { path->~path(); throw; }
        path->~path();
        if (result.empty() || result.size() > 32767) throw std::runtime_error("The model file name is empty or too long");
        return result;
    }
};
