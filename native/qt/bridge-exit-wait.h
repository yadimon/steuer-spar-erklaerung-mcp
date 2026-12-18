#pragma once
#include <cstddef>
#include <cstdint>
#include <cstring>
#include <initializer_list>

// A young product process delays its exit until a download begun at startup gives up.
// Its own abort flag ends that wait. The flag is found by code shape, never by a fixed address:
// exactly one wait loop must read it, exactly one setter must write it, and no other
// instruction of the program may address it.
namespace exitWait {
struct Span { const std::uint8_t *data = nullptr; std::size_t size = 0; };
static constexpr int ANY = -1;
// cmp [flag],al; jne; xor edx,edx; lea rcx,[rsp+30h]; call [processEvents]; mov ecx,50; call sleep; cmp [rbx+10h],1; je
static constexpr int WAIT_LOOP[] = {0x38, 0x05, ANY, ANY, ANY, ANY, 0x75, ANY, 0x33, 0xD2, 0x48, 0x8D, 0x4C, 0x24, 0x30,
    0xFF, 0x15, ANY, ANY, ANY, ANY, 0xB9, 0x32, 0x00, 0x00, 0x00, 0xE8, ANY, ANY, ANY, ANY, 0x83, 0x7B, 0x10, 0x01, 0x74};
// mov byte ptr [flag],1; ret
static constexpr int SETTER[] = {0xC6, 0x05, ANY, ANY, ANY, ANY, 0x01, 0xC3};

template <std::size_t N> static bool matches(const std::uint8_t *at, const int (&shape)[N]) {
    for (std::size_t i = 0; i < N; ++i) if (shape[i] != ANY && at[i] != shape[i]) return false;
    return true;
}
// The displacement at 'field' is relative to the end of its instruction, 'tail' bytes after the field.
static const std::uint8_t *target(const std::uint8_t *field, std::size_t tail) {
    std::int32_t displacement = 0;
    std::memcpy(&displacement, field, sizeof(displacement));
    return field + sizeof(displacement) + tail + displacement;
}
// Every instruction that addresses the flag relative to its own end, with or without an immediate operand.
static int references(Span code, const std::uint8_t *flag) {
    const auto wanted = reinterpret_cast<std::uintptr_t>(flag);
    int count = 0;
    for (std::size_t i = 0; i + sizeof(std::int32_t) <= code.size; ++i) {
        std::int32_t displacement = 0;
        std::memcpy(&displacement, code.data + i, sizeof(displacement));
        const auto end = reinterpret_cast<std::uintptr_t>(code.data + i) + sizeof(displacement)
            + static_cast<std::uintptr_t>(static_cast<std::intptr_t>(displacement));
        for (const std::uintptr_t immediate : {0u, 1u, 2u, 4u}) if (end + immediate == wanted) ++count;
    }
    return count;
}
static const std::uint8_t *locate(Span code, Span data) {
    const std::uint8_t *flag = nullptr;
    int loops = 0, setters = 0;
    for (std::size_t i = 0; i + sizeof(WAIT_LOOP) / sizeof(int) <= code.size; ++i) {
        if (!matches(code.data + i, WAIT_LOOP)) continue;
        flag = target(code.data + i + 2, 0); ++loops;
    }
    if (loops != 1 || flag < data.data || flag >= data.data + data.size) return nullptr;
    for (std::size_t i = 0; i + sizeof(SETTER) / sizeof(int) <= code.size; ++i)
        if (matches(code.data + i, SETTER) && target(code.data + i + 2, 1) == flag) ++setters;
    // The loop and the setter are the only two; any further reader or writer makes the flag's meaning unknown.
    return setters == 1 && references(code, flag) == 2 ? flag : nullptr;
}
}
