-- TNS|Bind Phrase|TNE
---------------------------------------------------------------------------
-- ELRS Bind Phrase: change a bind phrase from the radio.
--
-- One file. Drop it in /SCRIPTS/TOOLS/ on the radio's SD card and it shows
-- up in the Tools menu. Sets the phrase on the transmitter module, on the
-- receiver, or on both, with nothing flashed and nothing plugged in.
--
-- Needs ExpressLRS 4.1 or newer at the far end. That is the firmware which
-- answers MSP_ELRS_RXTX_CONFIG (function 0x2D), and 4.x is ESP only, so
-- every device that can run it can also hash a phrase. Older firmware never
-- answers at all, so this tool gives up after six seconds and says so
-- rather than sitting on "updating" for ever.
--
-- The phrase travels as plain text and the device hashes it itself, exactly
-- as the configurator does: the first six bytes of the md5 of
-- -DMY_BINDING_PHRASE="<phrase>". So a phrase typed here and the same
-- phrase typed into the configurator give the same UID. It is case
-- sensitive and a space counts as a character, which is why the field is
-- drawn inside brackets: a phrase with a trailing space looks identical to
-- one without and binds to something else entirely.
--
-- Type four to six numbers separated by commas and it is sent as a raw UID
-- instead, left padded with zeroes to six bytes. Same rule the configurator
-- applies to its --phrase argument.
--
-- Writing a phrase reboots the device about 200 ms later, which is the far
-- end of the link on an RX. Set the receiver first and the transmitter
-- second: the RX has to hear the write over the link it is about to leave.
-- "Both" does that in the right order on its own.
--
-- Up to eight phrases live in /SCRIPTS/TOOLS/elrsbind.json, next to this
-- file, along with which one is in use and which target was picked. Fill it
-- in on a computer or let the tool write it:
--
--     {
--       "target": "tx",
--       "selected": 2,
--       "phrases": [
--         "an unnamed phrase",
--         { "name": "kiln", "phrase": "and this is slot 2" }
--       ]
--     }
--
-- An entry is either a bare phrase or an object with a name beside it, so a
-- file written before names existed still reads. A name is up to 16
-- characters, is there to be recognised at a glance, and never goes on the
-- wire: the device only ever sees the phrase. A name with no phrase yet is
-- kept, so a slot can be named on a computer and filled in on the radio.
--
-- The order is stable, so slot 2 is still slot 2 next time: a phrase that
-- gets used is not promoted to the front. "selected" is what makes the
-- radio come up on the phrase it went off on. The file is written when a
-- phrase is sent and when the tool is closed, keys it does not know are
-- dropped when it writes, and a file it cannot parse leaves the defaults
-- standing rather than stopping the tool from opening.
--
-- (c) 2026 Fictive Flame. Free to use and to share, with no warranty.
---------------------------------------------------------------------------

-- CRSF addresses and frame types
local ADDR_HANDSET = 0xEA
local ADDR_RX = 0xEC
local ADDR_TX = 0xEE
local FRAME_MSP_REQ = 0x7A
local FRAME_MSP_RESP = 0x7B
local FRAME_MSP_WRITE = 0x7C

-- MSP function and its subcommands (ExpressLRS msptypes.h)
local MSP_RXTX_CONFIG = 0x2D
local SUB_UID = 0x00
local SUB_PHRASE = 0x01

-- MSP over CRSF status byte: MSP v1 (0x20) plus start of frame (0x10),
-- sequence 0. Bit 7 is the error flag on a response.
local MSP_V1_START = 0x30
local MSP_STARTFLAG = 0x10
local MSP_VERSION_MASK = 0x60
local MSP_VERSION_V1 = 0x20
local MSP_ERRORFLAG = 0x80

-- A write has to fit one un-chunked CRSF frame: 2 address bytes, 3 MSP
-- header bytes and the subcommand come off the top first.
local PHRASE_MAX = 52

-- A name is there to be recognised at a glance on a 128 pixel screen, so it
-- is short. It never goes on the wire: the device only ever sees the phrase.
local NAME_MAX = 16

-- getTime() counts 10 ms ticks
local READ_RETRY = 50 -- half a second between read attempts
local READ_TRIES = 12 -- six seconds, which outlasts a module reboot
local SETTLE = 120 -- after a write, while the device reboots

-- Settings live beside the script as JSON, so they can be filled in on a
-- computer as easily as on the radio. The script reads it on the way in and
-- writes it back, which is what makes the radio come up on the phrase it was
-- last set to. Keys it does not know are dropped when it writes, so this is
-- not a place to keep notes.
local CONFIG_PATH = "/SCRIPTS/TOOLS/elrsbind.json"
local CONFIG_MAX = 1024 -- read ceiling, which caps a corrupt file too
local SLOT_MAX = 8

-- Every character a phrase may hold here. Upper case is included because
-- the hash is case sensitive, and the comma because that is how a raw UID
-- is typed. Space is last of the punctuation so a nudge past "z" does not
-- land on one by accident.
local CHARS = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ-_.,:! "

local T_TX, T_RX, T_BOTH = 1, 2, 3
local TARGET_NAMES = { "Transmitter", "Receiver", "Both" }
local ACTION_NAMES = { "Set transmitter", "Set receiver", "Set both" }

-- Rows, in the order they are drawn. The slot row sits under the phrase
-- because it chooses which phrase the field is showing, and it is always
-- there: with nothing saved yet it reads "new".
local ROW_TARGET, ROW_NAME, ROW_PHRASE, ROW_SLOT, ROW_SEND = 1, 2, 3, 4, 5
local LAST_ROW = ROW_SEND

-- Which of the two text fields the editor is pointed at
local FIELD_NAME, FIELD_PHRASE = 1, 2

local state = {
    target = T_TX,
    phrase = "",
    row = ROW_PHRASE, -- the field people came here to change
    editing = nil, -- FIELD_NAME or FIELD_PHRASE while typing
    picking = false, -- walking the slot list
    cursor = 1,
    status = "Reading UID",
    uid = nil,
    uidFrom = nil,
    tries = 0,
    bothStep = nil, -- T_RX while "Both" is partway through
    -- Saved phrases in the order the file lists them. The order is stable on
    -- purpose: slot 2 has to still be slot 2 next time the radio comes on,
    -- so a phrase that gets used is not promoted to the front.
    phrases = {},
    -- Names run alongside rather than inside, because a radio has no table
    -- library to nest one slot's two strings in.
    names = {},
    name = "", -- the selected slot's name, as shown in the field
    selected = 1, -- #phrases + 1 is the empty slot at the end
    pending = nil,
    pendingAt = 0,
}

local isColour = (lcd.RGB ~= nil)

---------------------------------------------------------------------------
-- Small helpers. No table library on black and white radios, so every
-- shift and join below is a loop on purpose.
---------------------------------------------------------------------------

local function later(ticks, fn)
    state.pendingAt = getTime() + ticks
    state.pending = fn
end

local function cancelPending()
    state.pending = nil
end

local function poll()
    if state.pending and getTime() >= state.pendingAt then
        local fn = state.pending
        state.pending = nil
        fn()
    end
end

local function targetAddress(target)
    if target == T_RX then
        return ADDR_RX
    end
    return ADDR_TX
end

--- True when the receiver is answering, which it only does over a live
--- link. Reading or writing an RX that is not powered up would otherwise
--- look like firmware that is too old.
local function linkUp()
    local field = getFieldInfo and getFieldInfo("RQly")
    if field == nil then
        return false
    end
    return (getValue(field.id) or 0) > 0
end

local function targetReachable()
    if state.target == T_BOTH then
        return true
    end
    return state.target == T_TX or linkUp()
end

---------------------------------------------------------------------------
-- The wire
---------------------------------------------------------------------------

--- dest, src, status, length, function, then the arguments. The length
--- counts the subcommand, which is why it is #args and not #args - 1.
local function pushMsp(frameType, dest, args)
    local payload = { dest, ADDR_HANDSET, MSP_V1_START, #args, MSP_RXTX_CONFIG }
    for i = 1, #args do
        payload[5 + i] = args[i]
    end
    return crossfireTelemetryPush(frameType, payload)
end

local requestUid -- referenced by the retry it schedules

requestUid = function()
    if not targetReachable() then
        state.status = "Receiver is not connected"
        return
    end
    if state.tries >= READ_TRIES then
        state.status = "No answer. Needs ELRS 4.1+"
        return
    end
    state.tries = state.tries + 1
    state.status = "Reading UID"
    local dest = targetAddress(state.bothStep or state.target)
    pushMsp(FRAME_MSP_REQ, dest, { SUB_UID })
    later(READ_RETRY, requestUid)
end

local function startRead()
    state.tries = 0
    requestUid()
end

--- Four to six decimal bytes separated by commas, left padded to six.
--- Returns nil for anything else, which is then treated as a phrase.
--- Written with plain string.find and no patterns, because black and white
--- radios do not carry the pattern matcher.
local function parseUid(text)
    local bytes = {}
    local pos = 1
    local len = #text
    if len == 0 then
        return nil
    end
    while pos <= len + 1 do
        local comma = string.find(text, ",", pos, true)
        local part
        if comma then
            part = string.sub(text, pos, comma - 1)
            pos = comma + 1
        else
            part = string.sub(text, pos)
            pos = len + 2
        end
        -- a decimal byte, surrounding spaces allowed
        local from, to = 1, #part
        while from <= to and string.byte(part, from) == 32 do
            from = from + 1
        end
        while to >= from and string.byte(part, to) == 32 do
            to = to - 1
        end
        if from > to or to - from > 2 then
            return nil
        end
        local n = 0
        for i = from, to do
            local b = string.byte(part, i)
            if b < 48 or b > 57 then
                return nil
            end
            n = n * 10 + (b - 48)
        end
        if n > 255 then
            return nil
        end
        bytes[#bytes + 1] = n
    end
    local count = #bytes
    if count < 4 or count > 6 then
        return nil
    end
    local uid = { 0, 0, 0, 0, 0, 0 }
    for i = 1, count do
        uid[6 - count + i] = bytes[i]
    end
    return uid
end

local function sendTo(target)
    local dest = targetAddress(target)
    local uid = parseUid(state.phrase)
    if uid then
        pushMsp(FRAME_MSP_WRITE, dest, { SUB_UID, uid[1], uid[2], uid[3], uid[4], uid[5], uid[6] })
        return
    end
    local args = { SUB_PHRASE }
    for i = 1, #state.phrase do
        args[i + 1] = string.byte(state.phrase, i)
    end
    pushMsp(FRAME_MSP_WRITE, dest, args)
end

---------------------------------------------------------------------------
-- Settings, as JSON on the card
--
-- Hand rolled, because there is no json library on a radio and no pattern
-- matcher on a black and white one. It reads only what it needs (target,
-- selected, phrases) and skips anything else without complaining, so a file
-- somebody has added a key to still loads. Any failure leaves the defaults
-- standing rather than raising: a tool that will not open because its
-- settings file has a typo in it is worse than one that forgets a phrase.
---------------------------------------------------------------------------

local TARGET_KEYS = { "tx", "rx", "both" }

local QUOTE, BACKSLASH, COLON, COMMA = 34, 92, 58, 44
local BRACE_OPEN, BRACE_CLOSE, BRACKET_OPEN, BRACKET_CLOSE = 123, 125, 91, 93

local function isSpace(b)
    return b == 32 or b == 9 or b == 10 or b == 13
end

local function skipSpace(text, i)
    while i <= #text and isSpace(string.byte(text, i)) do
        i = i + 1
    end
    return i
end

--- Reads a JSON string at i. Returns the value and the index after it, or
--- nil when i is not a string or the quote never closes.
local function readString(text, i)
    if string.byte(text, i) ~= QUOTE then
        return nil, i
    end
    i = i + 1
    local out = ""
    while i <= #text do
        local b = string.byte(text, i)
        if b == BACKSLASH then
            local nextByte = string.byte(text, i + 1)
            if nextByte == nil then
                return nil, i
            end
            if nextByte == 110 then
                out = out .. "\n"
            elseif nextByte == 116 then
                out = out .. "\t"
            else
                -- covers \" and \\ and anything else worth keeping as itself
                out = out .. string.char(nextByte)
            end
            i = i + 2
        elseif b == QUOTE then
            return out, i + 1
        else
            out = out .. string.char(b)
            i = i + 1
        end
    end
    return nil, i
end

--- Steps over one value of any kind, so an unknown key cannot derail the
--- walk. Braces inside a string do not count, which is the whole reason this
--- is not a brace counter on its own.
local function skipValue(text, i)
    i = skipSpace(text, i)
    local b = string.byte(text, i)
    if b == nil then
        return nil
    end
    if b == QUOTE then
        local _, after = readString(text, i)
        return after
    end
    if b == BRACE_OPEN or b == BRACKET_OPEN then
        local depth = 0
        while i <= #text do
            local c = string.byte(text, i)
            if c == QUOTE then
                local _, after = readString(text, i)
                if after == nil then
                    return nil
                end
                i = after
            else
                if c == BRACE_OPEN or c == BRACKET_OPEN then
                    depth = depth + 1
                elseif c == BRACE_CLOSE or c == BRACKET_CLOSE then
                    depth = depth - 1
                    if depth == 0 then
                        return i + 1
                    end
                end
                i = i + 1
            end
        end
        return nil
    end
    -- a number, true, false or null: run to whatever ends it
    while i <= #text do
        local c = string.byte(text, i)
        if c == COMMA or c == BRACE_CLOSE or c == BRACKET_CLOSE or isSpace(c) then
            break
        end
        i = i + 1
    end
    return i
end

--- Text from the file is not text somebody typed here: it can be longer
--- than a frame holds and can carry bytes the editor cannot show. So it is
--- cut to the cap and anything unprintable is dropped.
local function cleanText(text, cap)
    local out = ""
    for i = 1, #text do
        local b = string.byte(text, i)
        if b >= 32 and b < 127 and #out < cap then
            out = out .. string.char(b)
        end
    end
    return out
end

local function addSlot(phrase, name)
    if #state.phrases >= SLOT_MAX then
        return
    end
    -- A name on its own is kept, so a slot named on a computer survives
    -- until somebody types its phrase in. It is simply not sendable yet.
    if phrase == "" and name == "" then
        return
    end
    state.phrases[#state.phrases + 1] = phrase
    state.names[#state.phrases] = name
end

--- One entry of the phrases array as an object: { "name": .., "phrase": .. }
--- Unknown keys inside it are stepped over like anywhere else.
local function readSlotObject(text, i)
    i = i + 1 -- past the brace
    local name, phrase = "", ""
    while i ~= nil and i <= #text do
        i = skipSpace(text, i)
        local b = string.byte(text, i)
        if b == nil then
            return nil
        end
        if b == BRACE_CLOSE then
            i = i + 1
            break
        end
        if b == COMMA then
            i = i + 1
        else
            local key, after = readString(text, i)
            if key == nil then
                return nil
            end
            i = skipSpace(text, after)
            if string.byte(text, i) ~= COLON then
                return nil
            end
            i = skipSpace(text, i + 1)
            local value, next = readString(text, i)
            if value == nil then
                i = skipValue(text, i)
            else
                if key == "name" then
                    name = cleanText(value, NAME_MAX)
                elseif key == "phrase" then
                    phrase = cleanText(value, PHRASE_MAX)
                end
                i = next
            end
        end
    end
    addSlot(phrase, name)
    return i
end

--- The phrases array. An entry is either a bare phrase or an object with a
--- name beside it, so a file written before names existed still reads.
local function readPhrases(text, i)
    i = skipSpace(text, i)
    if string.byte(text, i) ~= BRACKET_OPEN then
        return skipValue(text, i)
    end
    i = i + 1
    while i <= #text do
        i = skipSpace(text, i)
        local b = string.byte(text, i)
        if b == nil then
            return nil
        end
        if b == BRACKET_CLOSE then
            return i + 1
        end
        if b == COMMA then
            i = i + 1
        elseif b == BRACE_OPEN then
            i = readSlotObject(text, i)
            if i == nil then
                return nil
            end
        else
            local value, after = readString(text, i)
            if value == nil then
                -- not a string: step over it rather than giving up on the file
                after = skipValue(text, i)
                if after == nil then
                    return nil
                end
            else
                addSlot(cleanText(value, PHRASE_MAX), "")
            end
            i = after
        end
    end
    return nil
end

local function readNumber(text, i)
    local n = 0
    local digits = 0
    while i <= #text do
        local b = string.byte(text, i)
        if b < 48 or b > 57 then
            break
        end
        n = n * 10 + (b - 48)
        digits = digits + 1
        i = i + 1
    end
    if digits == 0 then
        return nil, i
    end
    return n, i
end

local function applyTarget(name)
    for i = 1, #TARGET_KEYS do
        if TARGET_KEYS[i] == name then
            state.target = i
            return
        end
    end
end

local function loadConfig()
    local f = io.open(CONFIG_PATH, "r")
    if not f then
        return
    end
    local data = io.read(f, CONFIG_MAX)
    io.close(f)
    if data == nil or #data == 0 then
        return
    end
    local i = skipSpace(data, 1)
    if string.byte(data, i) ~= BRACE_OPEN then
        return
    end
    i = i + 1
    local wanted = nil
    while i ~= nil and i <= #data do
        i = skipSpace(data, i)
        local b = string.byte(data, i)
        if b == nil or b == BRACE_CLOSE then
            break
        end
        if b == COMMA then
            i = i + 1
        else
            local key, after = readString(data, i)
            if key == nil then
                break
            end
            i = skipSpace(data, after)
            if string.byte(data, i) ~= COLON then
                break
            end
            i = skipSpace(data, i + 1)
            if key == "target" then
                local value, next = readString(data, i)
                if value then
                    applyTarget(value)
                    i = next
                else
                    i = skipValue(data, i)
                end
            elseif key == "selected" then
                local value, next = readNumber(data, i)
                if value then
                    wanted = value
                    i = next
                else
                    i = skipValue(data, i)
                end
            elseif key == "phrases" then
                i = readPhrases(data, i)
            else
                i = skipValue(data, i)
            end
        end
    end
    -- Clamped after the phrases are in, since a file may list them in any
    -- order, and a hand edited index can point past the end.
    if wanted ~= nil then
        if wanted < 1 then
            wanted = 1
        end
        local limit = #state.phrases + 1
        if limit > SLOT_MAX then
            limit = SLOT_MAX
        end
        if wanted > limit then
            wanted = limit
        end
        state.selected = wanted
    end
end

local function escapeJson(text)
    local out = ""
    for i = 1, #text do
        local b = string.byte(text, i)
        if b == QUOTE then
            out = out .. '\\"'
        elseif b == BACKSLASH then
            out = out .. "\\\\"
        elseif b < 32 then
            out = out .. " "
        else
            out = out .. string.char(b)
        end
    end
    return out
end

local function saveConfig()
    local f = io.open(CONFIG_PATH, "w")
    if not f then
        return
    end
    local out = "{\n"
    out = out .. '  "target": "' .. TARGET_KEYS[state.target] .. '",\n'
    out = out .. '  "selected": ' .. state.selected .. ",\n"
    out = out .. '  "phrases": ['
    for i = 1, #state.phrases do
        if i > 1 then
            out = out .. ","
        end
        -- An unnamed slot stays a bare string, so a file nobody has named
        -- anything in looks exactly as it did before names existed.
        local name = state.names[i] or ""
        if name == "" then
            out = out .. '\n    "' .. escapeJson(state.phrases[i]) .. '"'
        else
            out = out
                .. '\n    { "name": "'
                .. escapeJson(name)
                .. '", "phrase": "'
                .. escapeJson(state.phrases[i])
                .. '" }'
        end
    end
    if #state.phrases > 0 then
        out = out .. "\n  "
    end
    out = out .. "]\n}\n"
    io.write(f, out)
    io.close(f)
end

--- Points the field at a slot. The field is a view of the slot rather than a
--- scratch pad, so moving the selection shows that slot's phrase.
--- How many slots can be selected: the saved ones plus the empty one at
--- the end, which is how a new phrase gets added.
local function slotCount()
    local limit = #state.phrases + 1
    if limit > SLOT_MAX then
        limit = SLOT_MAX
    end
    return limit
end

local function selectSlot(index)
    state.selected = index
    state.phrase = state.phrases[index] or ""
    state.name = state.names[index] or ""
    state.cursor = #state.phrase + 1
end

--- Writes what is in the field back into the slot it came from, which is
--- what an edit means here. An edit in the empty slot at the end appends.
local function storeEdit()
    if state.phrase == "" and state.name == "" then
        return
    end
    if state.selected <= #state.phrases then
        state.phrases[state.selected] = state.phrase
        state.names[state.selected] = state.name
        return
    end
    if #state.phrases >= SLOT_MAX then
        state.status = "No room: " .. SLOT_MAX .. " phrases is the limit"
        state.selected = #state.phrases
        return
    end
    state.phrases[#state.phrases + 1] = state.phrase
    state.names[#state.phrases] = state.name
    state.selected = #state.phrases
end

---------------------------------------------------------------------------
-- Sending
---------------------------------------------------------------------------

local sendStep -- "Both" schedules itself

sendStep = function()
    if state.phrase == "" then
        return
    end
    local target = state.target
    if target == T_BOTH then
        -- The receiver first. A write reboots it onto the new phrase and
        -- takes it off the link, so it has to be told while the link it is
        -- still on is the old one.
        if state.bothStep == nil then
            state.bothStep = T_RX
            state.status = "Setting receiver"
            sendTo(T_RX)
            later(SETTLE, sendStep)
            return
        end
        state.bothStep = nil
        state.status = "Setting transmitter"
        sendTo(T_TX)
        storeEdit()
        saveConfig()
        state.bothStep = T_TX -- read the module back, not the absent RX
        later(SETTLE, startRead)
        return
    end
    state.bothStep = nil
    state.status = (target == T_TX) and "Setting transmitter" or "Setting receiver"
    sendTo(target)
    storeEdit()
    saveConfig()
    later(SETTLE, startRead)
end

local function send()
    if state.phrase == "" then
        state.status = "Type a phrase first"
        return
    end
    if not targetReachable() then
        state.status = "Receiver is not connected"
        return
    end
    cancelPending()
    state.uid = nil
    sendStep()
end

---------------------------------------------------------------------------
-- Receiving
---------------------------------------------------------------------------

--- A complete single frame MSP v1 response to this handset, carrying a UID.
local function readUidFrame(data)
    if data[1] ~= ADDR_HANDSET then
        return nil
    end
    local status, size = data[3], data[4]
    if status == nil or size == nil then
        return nil
    end
    if not bit32.btest(status, MSP_STARTFLAG) then
        return nil
    end
    if bit32.band(status, MSP_VERSION_MASK) ~= MSP_VERSION_V1 then
        return nil
    end
    if bit32.btest(status, MSP_ERRORFLAG) then
        return nil
    end
    if data[5] ~= MSP_RXTX_CONFIG or data[5 + size] == nil then
        return nil
    end
    if data[6] ~= SUB_UID or size < 7 then
        return nil
    end
    local uid = {}
    for i = 1, 6 do
        uid[i] = data[6 + i]
    end
    return data[2], uid
end

local function onFrame(command, data)
    if command ~= FRAME_MSP_RESP then
        return
    end
    local from, uid = readUidFrame(data)
    if from == nil then
        return
    end
    cancelPending()
    state.uid = uid
    state.uidFrom = from
    state.tries = 0
    state.status = nil
end

---------------------------------------------------------------------------
-- Drawing
---------------------------------------------------------------------------

local ui
if isColour then
    ui = { x = 10, top = 42, rowH = 26, charW = 11, small = SMLSIZE, hint = SMLSIZE, labelW = 92 }
else
    ui = { x = 1, top = 11, rowH = 9, charW = 6, small = SMLSIZE, hint = SMLSIZE, labelW = 40 }
end

local function clear()
    if isColour then
        lcd.clear(lcd.RGB(255, 255, 255))
    else
        lcd.clear()
    end
end

local INK = isColour and lcd.RGB(0, 0, 0) or 0
local PAPER = isColour and lcd.RGB(255, 255, 255) or 0

local function text(x, y, s, flags)
    flags = flags or 0
    if isColour then
        flags = flags + INK
    end
    lcd.drawText(x, y, s, flags)
end

--- Inverted text: a filled box with the paper colour written over it. Used
--- for the character under the cursor, where INVERS alone is not enough on
--- a colour radio that has been told what colour to draw in.
local function textInverted(x, y, s)
    lcd.drawFilledRectangle(x - 1, y - 1, #s * ui.charW + 2, ui.rowH - 1)
    if isColour then
        lcd.drawText(x, y, s, PAPER)
    else
        lcd.drawText(x, y, s, INVERS)
    end
end

local function rowY(row)
    return ui.top + (row - 1) * ui.rowH
end

local function selectBox(row, x, w)
    lcd.drawRectangle(x - 2, rowY(row) - 2, w + 4, ui.rowH)
end

local function uidLine()
    local u = state.uid
    if u == nil then
        return ""
    end
    local where = (state.uidFrom == ADDR_RX) and "RX" or "TX"
    return where
        .. ": "
        .. u[1]
        .. ", "
        .. u[2]
        .. ", "
        .. u[3]
        .. ", "
        .. u[4]
        .. ", "
        .. u[5]
        .. ", "
        .. u[6]
end

--- A text field, windowed so the cursor is always on screen, with the
--- brackets drawn hard against the text so a space at either end shows.
local function drawField(row, value, field, selected)
    local y = rowY(row)
    local room = math.floor((LCD_W - ui.x - ui.labelW - 3 * ui.charW) / ui.charW)
    if room < 6 then
        room = 6
    end
    local editing = (state.editing == field)
    local from = 1
    if editing and state.cursor > room then
        from = state.cursor - room + 1
    end
    local shown = string.sub(value, from, from + room - 1)
    local x = ui.x + ui.labelW
    text(x, y, "[")
    local bodyX = x + ui.charW
    text(bodyX, y, shown)
    local endX = bodyX + #shown * ui.charW
    if editing and state.cursor > #value then
        -- the empty position one past the end, where the next character lands
        textInverted(endX, y, " ")
        endX = endX + ui.charW
    end
    text(endX, y, "]")
    if editing then
        local at = state.cursor - from
        if at >= 0 and state.cursor <= #value then
            textInverted(bodyX + at * ui.charW, y, string.sub(value, state.cursor, state.cursor))
        end
    elseif selected then
        selectBox(row, x, (#shown + 2) * ui.charW)
    end
end

local function draw()
    clear()
    text(ui.x, 0, "ELRS Bind Phrase", isColour and 0 or SMLSIZE)
    if not isColour then
        lcd.drawLine(0, 9, LCD_W, 9, SOLID, FORCE)
    end

    text(ui.x, rowY(ROW_TARGET), "Target")
    local targetX = ui.x + ui.labelW
    local targetName = TARGET_NAMES[state.target]
    text(targetX, rowY(ROW_TARGET), targetName)
    if state.row == ROW_TARGET then
        selectBox(ROW_TARGET, targetX, #targetName * ui.charW)
    end

    text(ui.x, rowY(ROW_NAME), "Name")
    drawField(ROW_NAME, state.name, FIELD_NAME, state.row == ROW_NAME)

    text(ui.x, rowY(ROW_PHRASE), "Phrase")
    drawField(ROW_PHRASE, state.phrase, FIELD_PHRASE, state.row == ROW_PHRASE)

    local action = ACTION_NAMES[state.target]
    text(targetX, rowY(ROW_SEND), action)
    if state.row == ROW_SEND then
        selectBox(ROW_SEND, targetX, #action * ui.charW)
    end

    -- Just the position. The phrase itself is on the row above, which is
    -- the same phrase: the field is a view of the selected slot.
    local slotText
    if state.selected > #state.phrases then
        slotText = "new"
    else
        slotText = state.selected .. " of " .. #state.phrases
    end
    text(ui.x, rowY(ROW_SLOT), "Slot")
    if state.picking then
        textInverted(targetX, rowY(ROW_SLOT), slotText)
    else
        text(targetX, rowY(ROW_SLOT), slotText)
        if state.row == ROW_SLOT then
            selectBox(ROW_SLOT, targetX, #slotText * ui.charW)
        end
    end

    local bottom = LCD_H - (isColour and 24 or 8)
    if state.editing then
        text(ui.x, bottom, "Scroll char, ENTER next, LONG done", ui.hint)
    elseif state.picking then
        text(ui.x, bottom, "Scroll slots, ENTER done", ui.hint)
    elseif state.status then
        text(ui.x, bottom, state.status, ui.small)
    else
        text(ui.x, bottom, uidLine(), ui.small)
    end
end

---------------------------------------------------------------------------
-- Keys. Scrolling is EVT_VIRTUAL_NEXT and EVT_VIRTUAL_PREV on every radio,
-- in a list and inside a value alike, so those two plus ENTER and EXIT are
-- the whole vocabulary.
---------------------------------------------------------------------------

local function charIndex(c)
    local at = string.find(CHARS, c, 1, true)
    return at or 1
end

--- The field the editor is pointed at, and its cap.
local function editValue()
    if state.editing == FIELD_NAME then
        return state.name, NAME_MAX
    end
    return state.phrase, PHRASE_MAX
end

local function setEditValue(value)
    if state.editing == FIELD_NAME then
        state.name = value
    else
        state.phrase = value
    end
end

local function setChar(delta)
    local value, cap = editValue()
    if state.cursor > cap then
        return
    end
    local len = #CHARS
    local current = state.cursor <= #value and string.sub(value, state.cursor, state.cursor) or nil
    local index
    if current == nil then
        -- a fresh character starts at "a" going down and at the end of the
        -- set going up, so one nudge either way gives something printable
        index = (delta > 0) and 1 or len
    else
        index = charIndex(current) + delta
        if index < 1 then
            index = len
        elseif index > len then
            index = 1
        end
    end
    local c = string.sub(CHARS, index, index)
    setEditValue(string.sub(value, 1, state.cursor - 1) .. c .. string.sub(value, state.cursor + 1))
end

local function lastRow()
    return LAST_ROW
end

local function moveRow(delta)
    local row = state.row + delta
    if row < ROW_TARGET then
        row = lastRow()
    elseif row > lastRow() then
        row = ROW_TARGET
    end
    state.row = row
end

--- Leaving the field is what commits an edit, so the slot holds it whether
--- or not the phrase is sent afterwards. The file is written on a send and
--- on the way out, not on every keypress.
local function endEdit()
    state.editing = nil
    storeEdit()
end

local function handleEditing(event)
    local value, cap = editValue()
    if event == EVT_VIRTUAL_NEXT then
        setChar(1)
    elseif event == EVT_VIRTUAL_PREV then
        setChar(-1)
    elseif event == EVT_VIRTUAL_ENTER then
        if state.cursor > #value then
            -- nothing typed in this position, so ENTER on it means done
            endEdit()
            return
        end
        if #value >= cap then
            endEdit()
            return
        end
        state.cursor = state.cursor + 1
    elseif EVT_VIRTUAL_ENTER_LONG and event == EVT_VIRTUAL_ENTER_LONG then
        killEvents(event)
        endEdit()
    elseif event == EVT_VIRTUAL_EXIT then
        -- backspace, and leaving the field once there is nothing to delete
        if state.cursor > #value and #value > 0 then
            state.cursor = #value
        end
        if #value == 0 then
            endEdit()
            return
        end
        setEditValue(string.sub(value, 1, state.cursor - 1) .. string.sub(value, state.cursor + 1))
        value = editValue()
        if state.cursor > #value then
            state.cursor = #value
        end
        if state.cursor < 1 then
            state.cursor = 1
        end
    end
end

--- Walking the slot list, which is its own mode for the same reason
--- editing is: on every other row a scroll moves to the next row, so a
--- scroll that changed the slot instead would mean getting from the phrase
--- to the "Set" row took one press per saved phrase.
local function stepSlot(delta)
    local pick = state.selected + delta
    if pick < 1 or pick > slotCount() then
        return
    end
    selectSlot(pick)
end

local function handlePicking(event)
    if event == EVT_VIRTUAL_NEXT then
        stepSlot(1)
    elseif event == EVT_VIRTUAL_PREV then
        stepSlot(-1)
    elseif event == EVT_VIRTUAL_ENTER or event == EVT_VIRTUAL_EXIT then
        state.picking = false
    end
end

--- Returns true to leave the tool.
local function handleEvent(event)
    if state.editing then
        handleEditing(event)
        return false
    end
    if state.picking then
        handlePicking(event)
        return false
    end

    if event == EVT_VIRTUAL_EXIT then
        -- The one place the target alone gets written, since changing it is
        -- not something you "send"
        saveConfig()
        return true
    elseif event == EVT_VIRTUAL_NEXT then
        moveRow(1)
    elseif event == EVT_VIRTUAL_PREV then
        moveRow(-1)
    elseif event == EVT_VIRTUAL_ENTER then
        if state.row == ROW_TARGET then
            state.target = state.target + 1
            if state.target > T_BOTH then
                state.target = T_TX
            end
            state.bothStep = nil
            state.uid = nil
            cancelPending()
            startRead()
        elseif state.row == ROW_NAME then
            state.editing = FIELD_NAME
            state.cursor = #state.name + 1
            if state.cursor > NAME_MAX then
                state.cursor = NAME_MAX
            end
        elseif state.row == ROW_PHRASE then
            state.editing = FIELD_PHRASE
            state.cursor = #state.phrase + 1
            if state.cursor > PHRASE_MAX then
                state.cursor = PHRASE_MAX
            end
        elseif state.row == ROW_SEND then
            send()
        elseif state.row == ROW_SLOT then
            if slotCount() < 2 then
                state.status = "No phrases saved yet"
            else
                -- Reloading the slot is also the way out of an edit you did
                -- not mean to make
                selectSlot(state.selected)
                state.picking = true
            end
        end
    end
    return false
end

---------------------------------------------------------------------------
-- Tool entry points
---------------------------------------------------------------------------

local function init()
    loadConfig()
    -- Points the fields at whatever slot the file said was in use, which is
    -- what makes the radio come up on the phrase it went off on.
    selectSlot(state.selected)
    -- With a list to choose from, picking one is where the work starts. With
    -- one phrase or none, typing it is.
    if #state.phrases >= 2 then
        state.row = ROW_SLOT
    end
    -- One run() has to happen before a push is answered, so the first read
    -- is scheduled rather than sent here.
    later(1, startRead)
end

local function run(event)
    if event == nil then
        return 2 -- opened as something other than a tool
    end

    local command, data = crossfireTelemetryPop()
    while command do
        onFrame(command, data)
        command, data = crossfireTelemetryPop()
    end
    poll()

    if event ~= 0 then
        if handleEvent(event) then
            return 2
        end
    end

    draw()
    return 0
end

return { init = init, run = run }
