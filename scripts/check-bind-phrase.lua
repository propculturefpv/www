--[[
Checks the ELRS bind phrase tool in public/elrs/ELRSBIND.lua.

The script runs on a radio, so the only way to test it here is to be the
radio: this file stubs the EdgeTX Lua environment (lcd, getTime,
crossfireTelemetryPush and Pop, the non-standard io, the EVT_ constants)
and drives the tool through it.

What that buys is the two things nobody can eyeball. One is the bytes on
the wire. A bind phrase goes out as one MSP over CRSF frame whose length
field counts the subcommand, and a frame with the length off by one is
accepted by nothing and reported by nobody; the expected frames below are
written out by hand from ExpressLRS's own RxTxEndpoint.cpp, so the check
compares the tool against the firmware rather than against itself. The
other is the settings file, where the failure is not a crash but a radio
that comes up on the wrong bind phrase and flies into something.

Four behaviours are asserted because they are silent when wrong rather
than loud:

  - "Both" writes the receiver before the transmitter. The write reboots
    the RX onto the new phrase, so it has to be told over the link it is
    still on; the other order leaves a receiver that is unreachable and
    looks bricked.
  - The read loop gives up. Pre-4.1 firmware never answers, and a tool
    that retries for ever says "reading" until the pack goes flat.
  - The slot order is stable. A phrase that gets used is not promoted to
    the front, because "slot 2" has to still be slot 2 tomorrow.
  - A settings file that cannot be parsed leaves the defaults standing and
    the tool opens anyway. A tool that will not start because its JSON has
    a typo in it is worse than one that forgets a phrase.

Run it with: lua scripts/check-bind-phrase.lua
]]

local SCRIPT = "public/elrs/ELRSBIND.lua"
local CONFIG = "/SCRIPTS/TOOLS/elrsbind.json"

local passed, failed = 0, 0

local function ok(what, detail)
    passed = passed + 1
    print("  ok   " .. what .. (detail and ("  (" .. detail .. ")") or ""))
end

local function bad(what, detail)
    failed = failed + 1
    print(" FAIL  " .. what .. (detail and ("  (" .. detail .. ")") or ""))
end

local function show(t)
    if type(t) ~= "table" then
        return string.gsub(tostring(t), "\n", "\\n")
    end
    local out = {}
    for i = 1, #t do
        out[i] = tostring(t[i])
    end
    return "{" .. table.concat(out, ",") .. "}"
end

local function same(what, got, want)
    if type(got) ~= "table" or type(want) ~= "table" then
        if got == want then
            ok(what)
        else
            bad(what, "got " .. show(got) .. ", wanted " .. show(want))
        end
        return
    end
    if #got ~= #want then
        bad(what, "got " .. show(got) .. ", wanted " .. show(want))
        return
    end
    for i = 1, #want do
        if got[i] ~= want[i] then
            bad(what, "got " .. show(got) .. ", wanted " .. show(want))
            return
        end
    end
    ok(what)
end

---------------------------------------------------------------------------
-- The radio
---------------------------------------------------------------------------

local radio = {}

-- Enough bit32 for the three tests the tool makes on an MSP status byte.
local bit32 = {
    band = function(a, b)
        local result, bitv = 0, 1
        while bitv <= a and bitv <= b do
            if (a % (bitv + bitv)) >= bitv and (b % (bitv + bitv)) >= bitv then
                result = result + bitv
            end
            bitv = bitv + bitv
        end
        return result
    end,
}
bit32.btest = function(a, b)
    return bit32.band(a, b) ~= 0
end

--- A fake SD card behind EdgeTX's io, which is io.read(file, length) and
--- io.write(file, text) rather than the standard library's methods.
local function makeIo(files)
    return {
        open = function(path, mode)
            if mode == "w" then
                files[path] = ""
                return { path = path, mode = mode }
            end
            if files[path] == nil then
                return nil
            end
            return { path = path, mode = "r", pos = 1 }
        end,
        read = function(f, len)
            local data = files[f.path] or ""
            local chunk = string.sub(data, f.pos, f.pos + len - 1)
            f.pos = f.pos + #chunk
            return chunk
        end,
        write = function(f, text)
            files[f.path] = (files[f.path] or "") .. text
        end,
        close = function() end,
    }
end

--- Loads a fresh copy of the tool with a fresh environment. Colour radios
--- and black and white radios take different drawing paths and the tool
--- decides which on load, so that is chosen here too.
function radio.load(opts)
    opts = opts or {}
    local env = {
        pushed = {},
        queue = {},
        files = opts.files or {},
        now = 1000,
        rqly = opts.rqly or 0,
        -- Rows: 1 target, 2 name, 3 phrase, 4 slot, 5 set. The selection
        -- cannot be read back from outside, so the harness counts presses
        -- the way a person counts them. The tool opens on the phrase, or on
        -- the slot row when the file gave it a list to choose from, so a
        -- test that seeds phrases says how many with `slots`.
        row = ((opts.slots or 0) >= 2) and 4 or 3,
    }

    local globals = {}
    for k, v in pairs(_G) do
        globals[k] = v
    end
    globals.bit32 = bit32

    globals.LCD_W = opts.colour and 480 or 128
    globals.LCD_H = opts.colour and 272 or 64
    local lcd = {
        clear = function() end,
        drawText = function() end,
        drawLine = function() end,
        drawRectangle = function() end,
        drawFilledRectangle = function() end,
    }
    if opts.colour then
        lcd.RGB = function(r, g, b)
            return r * 65536 + g * 256 + b
        end
    end
    globals.lcd = lcd

    globals.SMLSIZE, globals.INVERS, globals.SOLID, globals.FORCE = 1, 2, 4, 8
    globals.EVT_VIRTUAL_NEXT = 100
    globals.EVT_VIRTUAL_PREV = 101
    globals.EVT_VIRTUAL_ENTER = 102
    globals.EVT_VIRTUAL_ENTER_LONG = 103
    globals.EVT_VIRTUAL_EXIT = 104
    globals.killEvents = function() end

    globals.getTime = function()
        return env.now
    end
    globals.getFieldInfo = function(name)
        if name == "RQly" then
            return { id = 1 }
        end
        return nil
    end
    globals.getValue = function()
        return env.rqly
    end
    globals.crossfireTelemetryPush = function(command, payload)
        local copy = {}
        for i = 1, #payload do
            copy[i] = payload[i]
        end
        env.pushed[#env.pushed + 1] = { command = command, payload = copy }
        return true
    end
    globals.crossfireTelemetryPop = function()
        local frame = env.queue[1]
        if frame == nil then
            return nil
        end
        for i = 1, #env.queue - 1 do
            env.queue[i] = env.queue[i + 1]
        end
        env.queue[#env.queue] = nil
        return frame.command, frame.data
    end
    globals.io = makeIo(env.files)

    local chunk = assert(loadfile(SCRIPT, "t", globals))
    env.tool = chunk()
    env.globals = globals

    function env.run(event)
        return env.tool.run(event, nil)
    end

    --- init() schedules the first read one tick out rather than sending it,
    --- because a push before run()'s first drain is answered into nothing.
    --- So opening the tool is init, a frame, a tick, a frame.
    function env.open()
        env.tool.init()
        env.run(0)
        env.now = env.now + 2
        return env.run(0)
    end

    --- One key, then one idle frame, which is how a radio delivers them.
    function env.key(event)
        local result = env.run(event)
        if result == 2 then
            return 2
        end
        return env.run(0)
    end

    function env.tick(ticks)
        env.now = env.now + ticks
        return env.run(0)
    end

    function env.lastPush()
        return env.pushed[#env.pushed]
    end

    function env.clearPushes()
        env.pushed = {}
    end

    function env.config()
        return env.files[CONFIG]
    end

    --- Queues an MSP response carrying a UID, as the firmware builds it: to
    --- the handset, from the device, status 0x30, length 7 (the subcommand
    --- plus six UID bytes).
    function env.answerUid(from, uid)
        local data = { 0xEA, from, 0x30, 7, 0x2D, 0x00 }
        for i = 1, 6 do
            data[6 + i] = uid[i]
        end
        env.queue[#env.queue + 1] = { command = 0x7B, data = data }
    end

    function env.moveTo(row)
        while env.row < row do
            env.key(env.globals.EVT_VIRTUAL_NEXT)
            env.row = env.row + 1
        end
        while env.row > row do
            env.key(env.globals.EVT_VIRTUAL_PREV)
            env.row = env.row - 1
        end
    end

    function env.send()
        env.moveTo(5)
        env.key(env.globals.EVT_VIRTUAL_ENTER)
    end

    --- Types into the phrase field. `existing` is how many characters are
    --- already in it, which is the selected slot's phrase: they are deleted
    --- first, because the field is a view of the slot and not a blank line.
    function env.typePhrase(text, existing)
        return env.typeInto(3, text, existing)
    end

    --- The same keys, pointed at the name field one row up.
    function env.typeName(text, existing)
        return env.typeInto(2, text, existing)
    end

    function env.typeInto(row, text, existing)
        local CHARS = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-_.,:! "
        env.moveTo(row)
        env.key(env.globals.EVT_VIRTUAL_ENTER) -- open the field
        for _ = 1, (existing or 0) do
            env.key(env.globals.EVT_VIRTUAL_EXIT) -- backspace
        end
        for i = 1, #text do
            local c = string.sub(text, i, i)
            local want = string.find(CHARS, c, 1, true)
            assert(want, "character not in the tool's set: " .. c)
            for _ = 1, want do
                env.key(env.globals.EVT_VIRTUAL_NEXT)
            end
            if i < #text then
                env.key(env.globals.EVT_VIRTUAL_ENTER)
            end
        end
        env.key(env.globals.EVT_VIRTUAL_ENTER_LONG)
    end

    --- Walks the slot list from `from` to `to`. Picking is its own mode,
    --- opened and closed with ENTER, so a scroll on that row still moves to
    --- the next row like every other row.
    function env.pickSlot(from, to)
        env.moveTo(4)
        env.key(env.globals.EVT_VIRTUAL_ENTER) -- open the list
        local step = (to > from) and env.globals.EVT_VIRTUAL_NEXT or env.globals.EVT_VIRTUAL_PREV
        for _ = 1, math.abs(to - from) do
            env.key(step)
        end
        env.key(env.globals.EVT_VIRTUAL_ENTER) -- close it
    end

    function env.cycleTargetTo(steps)
        env.moveTo(1)
        for _ = 1, steps do
            env.key(env.globals.EVT_VIRTUAL_ENTER)
        end
    end

    return env
end

local function phraseFrame(dest, text)
    local want = { dest, 0xEA, 0x30, #text + 1, 0x2D, 0x01 }
    for i = 1, #text do
        want[#want + 1] = string.byte(text, i)
    end
    return want
end

---------------------------------------------------------------------------

print("The tool loads on both kinds of radio")
do
    same("black and white radio opens", radio.load({}).open(), 0)
    same("colour radio opens", radio.load({ colour = true }).open(), 0)
end

print("\nIt asks the module for its UID on the way in")
do
    local env = radio.load({})
    env.open()
    local frame = env.lastPush()
    same("the frame is an MSP request", frame.command, 0x7A)
    -- to the TX, from the handset, MSP v1 + start of frame, length 1 (the
    -- subcommand alone), function 0x2D, subcommand 0x00
    same("the payload reads the UID", frame.payload, { 0xEE, 0xEA, 0x30, 1, 0x2D, 0x00 })
end

print("\nA phrase goes out as text for the device to hash")
do
    local env = radio.load({})
    env.open()
    env.typePhrase("test")
    env.clearPushes()
    env.send()
    local frame = env.lastPush()
    same("the frame is an MSP write", frame.command, 0x7C)
    -- length 5 is four characters plus the subcommand: the firmware takes
    -- one off it to get the phrase length, so an off-by-one here is a
    -- phrase that hashes to the wrong UID or to nothing
    same("the payload carries the phrase and its length", frame.payload, phraseFrame(0xEE, "test"))
end

print("\nFour to six numbers are a raw UID instead")
do
    local env = radio.load({})
    env.open()
    env.typePhrase("1,2,3,4")
    env.clearPushes()
    env.send()
    local frame = env.lastPush()
    -- subcommand 0x00, and the four bytes left padded to six
    same("the payload carries the UID", frame.payload, { 0xEE, 0xEA, 0x30, 7, 0x2D, 0x00, 0, 0, 1, 2, 3, 4 })
end

print("\nA phrase that only looks like a UID is still a phrase")
do
    local env = radio.load({})
    env.open()
    env.typePhrase("1,2,300")
    env.clearPushes()
    env.send()
    same("300 is not a byte, so it goes as a phrase", env.lastPush().payload[6], 0x01)
end

print("\nAn answer stops the asking")
do
    local env = radio.load({})
    env.open()
    env.answerUid(0xEE, { 1, 2, 3, 4, 5, 6 })
    env.run(0)
    env.clearPushes()
    env.tick(200)
    same("nothing more is sent once the UID is known", #env.pushed, 0)
end

print("\nSilence is given up on rather than retried for ever")
do
    local env = radio.load({})
    env.open()
    for _ = 1, 20 do
        env.tick(60)
    end
    -- twelve attempts is six seconds, which outlasts a module reboot
    same("it stops after twelve attempts", #env.pushed, 12)
    env.clearPushes()
    env.tick(600)
    same("and stays stopped", #env.pushed, 0)
end

print("\nBoth writes the receiver first")
do
    local env = radio.load({ rqly = 90 })
    env.open()
    env.typePhrase("abc")
    env.cycleTargetTo(2) -- transmitter to receiver to both
    env.clearPushes()
    env.send()
    local first = env.lastPush()
    same("the first write goes to the receiver", first.payload[1], 0xEC)
    same("and it is a write", first.command, 0x7C)
    env.clearPushes()
    env.tick(130) -- after the reboot window
    local second = env.lastPush()
    same("the second write goes to the transmitter", second.payload[1], 0xEE)
    same("and it is a write", second.command, 0x7C)
end

print("\nNothing is sent to a receiver that is not connected")
do
    local env = radio.load({ rqly = 0 })
    env.open()
    env.typePhrase("abc")
    env.cycleTargetTo(1) -- transmitter to receiver
    env.clearPushes()
    env.send()
    same("nothing is sent", #env.pushed, 0)
end

print("\nAn empty phrase is not sent, because that is what unbinds a device")
do
    local env = radio.load({})
    env.open()
    env.clearPushes()
    env.send()
    same("nothing is sent", #env.pushed, 0)
end

print("\nThe settings file is written as JSON")
do
    local env = radio.load({})
    env.open()
    env.typePhrase("test")
    env.send()
    env.tick(130)
    same(
        "a send writes the target, the slot and the phrase",
        env.config(),
        '{\n  "target": "tx",\n  "selected": 1,\n  "phrases": [\n    "test"\n  ]\n}\n'
    )
end

print("\nThe radio comes up on the phrase it went off on")
do
    -- The example this was built for: the radio is on bind phrase 2 and gets
    -- powered down, so it starts on 2.
    local files = { [CONFIG] = '{"target":"rx","selected":2,"phrases":["one","two","three"]}' }
    local env = radio.load({ files = files, rqly = 90, slots = 3 })
    env.open()
    env.clearPushes()
    env.send()
    local frame = env.lastPush()
    same("the field holds slot 2, not slot 1", frame.payload, phraseFrame(0xEC, "two"))
    same("and the target came back too", frame.payload[1], 0xEC)
    same(
        "the order is unchanged: using slot 2 does not promote it",
        env.config(),
        '{\n  "target": "rx",\n  "selected": 2,\n  "phrases": [\n    "one",\n    "two",\n    "three"\n  ]\n}\n'
    )
end

print("\nPicking a slot shows that slot's phrase")
do
    local files = { [CONFIG] = '{"target":"tx","selected":1,"phrases":["one","two","three"]}' }
    local env = radio.load({ files = files, slots = 3 })
    env.open()
    env.pickSlot(1, 3)
    env.clearPushes()
    env.send()
    same("slot 3 is what gets sent", env.lastPush().payload, phraseFrame(0xEE, "three"))
    env.tick(130)
    same("and the file remembers the slot", string.find(env.config(), '"selected": 3', 1, true) ~= nil, true)
end

print("\nEditing a slot changes that slot and does not add one")
do
    local files = { [CONFIG] = '{"target":"tx","selected":2,"phrases":["one","two"]}' }
    local env = radio.load({ files = files, slots = 2 })
    env.open()
    env.typePhrase("xyz", 3) -- "two" is in the field
    env.send()
    env.tick(130)
    same(
        "slot 2 holds the new phrase and there are still two",
        env.config(),
        '{\n  "target": "tx",\n  "selected": 2,\n  "phrases": [\n    "one",\n    "xyz"\n  ]\n}\n'
    )
end

print("\nThe empty slot at the end is how a phrase is added")
do
    local files = { [CONFIG] = '{"target":"tx","selected":1,"phrases":["one"]}' }
    local env = radio.load({ files = files })
    env.open()
    env.pickSlot(1, 2) -- the empty slot
    env.typePhrase("two") -- nothing to delete: an empty slot
    env.send()
    env.tick(130)
    same(
        "the phrase is appended and selected",
        env.config(),
        '{\n  "target": "tx",\n  "selected": 2,\n  "phrases": [\n    "one",\n    "two"\n  ]\n}\n'
    )
end

print("\nEight slots is the limit")
do
    local list = {}
    for i = 1, 8 do
        list[i] = '"p' .. i .. '"'
    end
    local files = { [CONFIG] = '{"target":"tx","selected":1,"phrases":[' .. table.concat(list, ",") .. "]}" }
    local env = radio.load({ files = files, slots = 8 })
    env.open()
    -- There is no empty slot to reach when the list is full, so walking to
    -- the end lands on slot 8 and editing replaces it
    env.pickSlot(1, 8)
    env.typePhrase("last", 2) -- "p8" is in the field
    env.send()
    env.tick(130)
    local count = 0
    for _ in string.gmatch(env.config(), '"p%d"') do
        count = count + 1
    end
    same("seven of the eight are untouched", count, 7)
    same("and the eighth was replaced, not added", string.find(env.config(), '"last"', 1, true) ~= nil, true)
end

print("\nThe target alone is saved on the way out")
do
    local env = radio.load({})
    env.open()
    env.cycleTargetTo(2) -- to both
    same("EXIT closes the tool", env.run(env.globals.EVT_VIRTUAL_EXIT), 2)
    same("and wrote the target", string.find(env.config(), '"target": "both"', 1, true) ~= nil, true)
end

print("\nA file nobody can parse leaves the defaults standing")
do
    local broken = {
        "not json at all",
        "{",
        '{"target":}',
        '{"phrases":["unterminated]}',
        '{"selected":"two","phrases":["one"]}',
        "",
        "[]",
        '{"target":"tx","phrases":[1,2,3]}',
    }
    local allOpened = true
    for _, text in ipairs(broken) do
        local env = radio.load({ files = { [CONFIG] = text } })
        local okCall, result = pcall(env.open)
        if not okCall or result ~= 0 then
            allOpened = false
            bad("the tool opens with a broken file", "file: " .. show(text))
        end
    end
    if allOpened then
        ok("the tool opens on every kind of broken file", #broken .. " of them")
    end

    -- And an unparseable file does not take a phrase with it: the tool opens
    -- empty rather than opening on half a phrase somebody cannot see
    local env = radio.load({ files = { [CONFIG] = '{"phrases":["unterminated]}' } })
    env.open()
    env.clearPushes()
    env.send()
    same("nothing is sent, because there is no phrase", #env.pushed, 0)
end

print("\nKeys it does not know are stepped over, not tripped on")
do
    local files = {
        [CONFIG] = '{ "note": "mine", "nested": {"a":[1,2,{"b":"}"}]}, "target" : "both",\n'
            .. '  "selected": 2, "phrases": ["one", "two"], "trailing": true }',
    }
    local env = radio.load({ files = files, rqly = 90, slots = 2 })
    env.open()
    env.clearPushes()
    env.send()
    -- Both, so the receiver goes first
    same("the target was read past the unknown keys", env.lastPush().payload[1], 0xEC)
    same("and so was the phrase", env.lastPush().payload, phraseFrame(0xEC, "two"))
end

print("\nA hand edited file cannot push a bad frame onto the wire")
do
    local long = ""
    for _ = 1, 80 do
        long = long .. "a"
    end
    local files = { [CONFIG] = '{"selected":1,"phrases":["' .. long .. '","b\\tc"]}' }
    local env = radio.load({ files = files, slots = 2 })
    env.open()
    env.clearPushes()
    env.send()
    local frame = env.lastPush()
    -- 52 characters plus the subcommand, under the five byte header
    same("an 80 character phrase is cut to the cap", frame.payload[4], 53)
    same("so the frame is 58 bytes: 2 addresses, 3 header, 53 arguments", #frame.payload, 58)

    -- A tab cannot be typed here and cannot be seen in the field, so it is
    -- dropped on the way in rather than hashed into a UID nobody could
    -- reproduce from what the screen showed
    env.pickSlot(1, 2)
    env.clearPushes()
    env.send()
    same("an unprintable character is dropped", env.lastPush().payload, phraseFrame(0xEE, "bc"))
end

print("\nAn index past the end lands on the empty slot, not on a guess")
do
    -- Clamping onto the last phrase would mean a typo in the file picks a
    -- bind phrase for somebody, which is the failure this file exists to
    -- catch. So it lands on the empty slot and sends nothing until asked.
    local files = { [CONFIG] = '{"selected":9,"phrases":["one","two"]}' }
    local env = radio.load({ files = files, slots = 2 })
    env.open()
    env.clearPushes()
    env.send()
    same("nothing is sent", #env.pushed, 0)
    env.pickSlot(3, 2)
    env.clearPushes()
    env.send()
    same("and the saved phrases are still reachable", env.lastPush().payload, phraseFrame(0xEE, "two"))
end

print("\nA phrase can carry a friendly name")
do
    -- An entry is either a bare phrase or an object with a name beside it,
    -- so a file written before names existed still reads.
    local files = {
        [CONFIG] = '{"target":"tx","selected":1,"phrases":['
            .. '{"name":"Fleet","phrase":"prop culture"},"bare one"]}',
    }
    local env = radio.load({ files = files, slots = 2 })
    env.open()
    env.clearPushes()
    env.send()
    same("the named slot sends its phrase, not its name", env.lastPush().payload, phraseFrame(0xEE, "prop culture"))
    env.tick(130)
    -- The named one keeps its object; the unnamed one stays a bare string,
    -- so a file nobody has named anything in looks as it always did
    same(
        "the file keeps the name and leaves the bare entry bare",
        env.config(),
        '{\n  "target": "tx",\n  "selected": 1,\n  "phrases": ['
            .. '\n    { "name": "Fleet", "phrase": "prop culture" },'
            .. '\n    "bare one"\n  ]\n}\n'
    )
end

print("\nA slot can be named on the radio")
do
    local files = { [CONFIG] = '{"target":"tx","selected":1,"phrases":["one"]}' }
    local env = radio.load({ files = files })
    env.open()
    env.typeName("kiln")
    env.send()
    env.tick(130)
    same(
        "the name is written beside the phrase it belongs to",
        env.config(),
        '{\n  "target": "tx",\n  "selected": 1,\n  "phrases": ['
            .. '\n    { "name": "kiln", "phrase": "one" }\n  ]\n}\n'
    )
end

print("\nA name is carried with its slot, not with the screen")
do
    local files = {
        [CONFIG] = '{"selected":1,"phrases":[{"name":"one","phrase":"aaa"},{"name":"two","phrase":"bbb"}]}',
    }
    local env = radio.load({ files = files, slots = 2 })
    env.open()
    env.pickSlot(1, 2)
    env.clearPushes()
    env.send()
    same("slot 2's phrase goes out", env.lastPush().payload, phraseFrame(0xEE, "bbb"))
    env.tick(130)
    -- Both names still sit against their own phrases: picking a slot must
    -- not drag the name from the one before it
    same(
        "and both names stayed where they were",
        env.config(),
        '{\n  "target": "tx",\n  "selected": 2,\n  "phrases": ['
            .. '\n    { "name": "one", "phrase": "aaa" },'
            .. '\n    { "name": "two", "phrase": "bbb" }\n  ]\n}\n'
    )
end

print("\nA name with no phrase yet is kept rather than dropped")
do
    -- Naming a slot on a computer and typing the phrase on the radio later
    -- is the point of the file, so a nameless phrase and a phraseless name
    -- are not the same thing: the second one is a slot waiting to be filled.
    local files = { [CONFIG] = '{"selected":1,"phrases":[{"name":"Nicholas","phrase":""}]}' }
    local env = radio.load({ files = files })
    env.open()
    env.clearPushes()
    env.send()
    same("nothing is sent while the phrase is empty", #env.pushed, 0)
    env.typePhrase("filled in")
    env.clearPushes()
    env.send()
    -- Before the tick: the settle timer fires a UID read, which would
    -- otherwise be the last thing pushed
    same("the phrase goes out once typed", env.lastPush().payload, phraseFrame(0xEE, "filled in"))
    env.tick(130)
    same(
        "and the name that was waiting for it is still there",
        env.config(),
        '{\n  "target": "tx",\n  "selected": 1,\n  "phrases": ['
            .. '\n    { "name": "Nicholas", "phrase": "filled in" }\n  ]\n}\n'
    )
end

print("\nSlot objects are read defensively too")
do
    -- An entry with neither a name nor a phrase is nothing, an over-long
    -- name is cut to 16, and keys inside the object that the tool does not
    -- know are stepped over like anywhere else.
    local files = {
        [CONFIG] = '{"selected":1,"phrases":[{},{"note":{"a":"}"},"name":"0123456789abcdefghij",'
            .. '"phrase":"kept","extra":7}]}',
    }
    local env = radio.load({ files = files })
    env.open()
    env.clearPushes()
    env.send()
    same("the empty object was skipped, so slot 1 is the real one", env.lastPush().payload, phraseFrame(0xEE, "kept"))
    env.tick(130)
    same(
        "and the name was cut to sixteen characters",
        env.config(),
        '{\n  "target": "tx",\n  "selected": 1,\n  "phrases": ['
            .. '\n    { "name": "0123456789abcdef", "phrase": "kept" }\n  ]\n}\n'
    )
end

print("\nQuotes and backslashes survive a round trip")
do
    -- The editor cannot type either one, but a file edited on a computer
    -- can hold them, and writing them back out unescaped would produce a
    -- file the tool could not read next time.
    local files = { [CONFIG] = '{"selected":1,"phrases":["a\\"b\\\\c"]}' }
    local env = radio.load({ files = files })
    env.open()
    env.send()
    env.tick(130)
    same("they are escaped on the way out", env.config(), '{\n  "target": "tx",\n  "selected": 1,\n  "phrases": [\n    "a\\"b\\\\c"\n  ]\n}\n')

    local again = radio.load({ files = { [CONFIG] = env.config() } })
    again.open()
    again.clearPushes()
    again.send()
    same("and read back as what they were", again.lastPush().payload, phraseFrame(0xEE, 'a"b\\c'))
end

print("")
print(passed .. " passed, " .. failed .. " failed")
os.exit(failed == 0 and 0 or 1)
