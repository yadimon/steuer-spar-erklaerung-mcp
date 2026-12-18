#include <algorithm>
#include <cstring>
#include <iostream>
#include <stdexcept>
#include <vector>
#include "../bridge-exit-wait.h"

static void require(bool condition, const char *message) {
    if (!condition) throw std::runtime_error(message);
}

static constexpr std::size_t CODE = 512, DATA = 64, FLAG = CODE + 40;
static void place(std::vector<std::uint8_t> &image, std::size_t at, std::size_t field, std::size_t tail, std::size_t flag,
    const std::vector<std::uint8_t> &bytes) {
    std::copy(bytes.begin(), bytes.end(), image.begin() + static_cast<std::ptrdiff_t>(at));
    const auto displacement = static_cast<std::int32_t>(static_cast<std::ptrdiff_t>(flag) - static_cast<std::ptrdiff_t>(at + field + 4 + tail));
    std::memcpy(image.data() + at + field, &displacement, sizeof(displacement));
}
static void loop(std::vector<std::uint8_t> &image, std::size_t at, std::size_t flag) {
    place(image, at, 2, 0, flag, {0x38, 0x05, 0, 0, 0, 0, 0x75, 0x1D, 0x33, 0xD2, 0x48, 0x8D, 0x4C, 0x24, 0x30, 0xFF, 0x15, 1, 2, 3, 4,
        0xB9, 0x32, 0x00, 0x00, 0x00, 0xE8, 5, 6, 7, 8, 0x83, 0x7B, 0x10, 0x01, 0x74});
}
static void setter(std::vector<std::uint8_t> &image, std::size_t at, std::size_t flag) {
    place(image, at, 2, 1, flag, {0xC6, 0x05, 0, 0, 0, 0, 0x01, 0xC3});
}
static const std::uint8_t *found(const std::vector<std::uint8_t> &image) {
    return exitWait::locate({image.data(), CODE}, {image.data() + CODE, DATA});
}

int main() {
    try {
        std::vector<std::uint8_t> exact(CODE + DATA, 0xCC);
        loop(exact, 100, FLAG); setter(exact, 20, FLAG);
        require(found(exact) == exact.data() + FLAG, "One loop with its one setter must yield the flag");

        auto atEnd = exact;
        std::fill(atEnd.begin(), atEnd.begin() + CODE, std::uint8_t{0xCC});
        // Another flag byte: the loop's own "mov ecx,50" would otherwise count as a reference from this position.
        loop(atEnd, CODE - 36, CODE + 10); setter(atEnd, 0, CODE + 10);
        require(found(atEnd) == atEnd.data() + CODE + 10, "Shapes touching both code borders must be read");

        // An operand that happens to equal the flag's distance is indistinguishable from a reference and declines.
        auto coincidence = exact;
        std::fill(coincidence.begin(), coincidence.begin() + CODE, std::uint8_t{0xCC});
        loop(coincidence, CODE - 36, FLAG); setter(coincidence, 0, FLAG);
        require(!found(coincidence), "A coincidental operand counts as a further reference");

        auto twoLoops = exact; loop(twoLoops, 200, FLAG);
        require(!found(twoLoops), "Two wait loops are ambiguous");

        auto noSetter = exact; setter(noSetter, 20, FLAG + 1);
        require(!found(noSetter), "A setter for another byte proves nothing");

        auto twoSetters = exact; setter(twoSetters, 300, FLAG);
        require(!found(twoSetters), "Two setters are ambiguous");

        // cmp byte ptr [flag],0 elsewhere: another reader, so setting the flag could change more than the wait.
        auto otherReader = exact; place(otherReader, 300, 2, 1, FLAG, {0x80, 0x3D, 0, 0, 0, 0, 0x00});
        require(!found(otherReader), "A further instruction that reads the flag is rejected");

        // mov dword ptr [flag],imm32 elsewhere: another writer.
        auto otherWriter = exact; place(otherWriter, 300, 2, 4, FLAG, {0xC7, 0x05, 0, 0, 0, 0, 0x00, 0x00, 0x00, 0x00});
        require(!found(otherWriter), "A further instruction that writes the flag is rejected");

        std::vector<std::uint8_t> outside(CODE + DATA, 0xCC);
        loop(outside, 100, CODE - 8); setter(outside, 20, CODE - 8);
        require(!found(outside), "A flag outside the data section is rejected");

        std::vector<std::uint8_t> beyond(CODE + DATA, 0xCC);
        loop(beyond, 100, CODE + DATA - 1); setter(beyond, 20, CODE + DATA - 1);
        require(!exitWait::locate({beyond.data(), CODE}, {beyond.data() + CODE, DATA - 1}), "A flag behind the data section is rejected");

        require(!found(std::vector<std::uint8_t>(CODE + DATA, 0xCC)), "Code without the loop yields nothing");
        require(!exitWait::locate({exact.data(), 10}, {exact.data() + CODE, DATA}), "Code shorter than the shapes yields nothing");
    } catch (const std::exception &error) {
        std::cerr << error.what() << "\n";
        return 1;
    }
    return 0;
}
