-- An aircraft on a profile gets its parts.
--
-- 0007 gave `pilot_aircraft` four columns: a name, what it is, a video system
-- and one line of notes. That was deliberate and it says so, on the grounds
-- that the hangar holds a member's real configurations and a profile is the
-- short version other people read. The shallow list is what let a profile be
-- something somebody fills in on their phone in a parking lot.
--
-- It also meant the question everybody actually asks at a field, "what's in
-- it", had nowhere to go. A member could type "Lazarus, 5 inch freestyle,
-- HDZero" and then had 140 characters of notes to fit a frame, four motors,
-- an ESC and a flight controller into. What happened instead is what always
-- happens when a field is too small: the parts went in the bio, where the
-- page cannot lay them out, nothing can be searched, and two aircraft share
-- one paragraph.
--
--
-- WHY THIS IS NOT THE HANGAR, AND WHY IT IS STILL NOT JOINED TO IT
--
-- `craft` and `craft_configs` (0006) hold a member's `dump all` output, which
-- is private to them, 37 KB a revision, and full of things that must never be
-- rendered on a page anybody else can open. A dump also does not know what
-- frame it is bolted to: Betaflight knows motor outputs and gyro orientation,
-- not that the arms are 6mm or that it is a Source One. So the parts here
-- cannot be derived from the hangar even in principle, and the rule from 0006
-- stands: nothing joins these tables. A member types this list because it is
-- the list they want read, and it stays true when they rip the stack out and
-- put it in another frame without flashing anything.
--
--
-- WHY TEN COLUMNS AND NOT A PARTS TABLE
--
-- A `pilot_aircraft_parts (aircraft_id, slot, value)` table would be the
-- normalised shape, and it would be wrong here for the same reason the
-- aircraft list itself is rows and not JSON, read in the other direction. The
-- slots are fixed: every quad has a frame, motors, something running them and
-- something sending the picture home. They are not a set that grows per
-- aircraft, so a parts table buys flexibility nobody asked for and costs a
-- join plus a pivot on every profile read, which is a page that already reads
-- three tables in one batch.
--
-- Ten columns on the row means the whole fleet still arrives in one SELECT in
-- the existing batch, the page lays the parts out in a fixed order it can
-- rely on, and a field left blank is an empty string rather than a missing
-- row that has to be told apart from a missing aircraft.
--
--
-- WHY `esc` AND `stack` ARE BOTH HERE
--
-- They are not duplicates, they are the two ways a quad is actually built. A
-- whoop or a micro carries an AIO, one board with the flight controller and
-- the four ESCs on it, and the honest answer to "what ESC" is the name of
-- that board. A 5 inch usually carries a stack, an FC and a separate 4 in 1,
-- which are two different parts bought separately and replaced separately.
--
-- So `stack` holds the flight controller or the AIO, `esc` holds the ESC when
-- it is its own part, and a build fills in whichever of the two it has.
-- Collapsing them into one field would force an AIO build to leave the ESC
-- blank (making the list look incomplete when it is not) or force a stack
-- build to cram two part numbers into one line.
--
--
-- WHY WEIGHT IS TEXT
--
-- Because "248 g AUW with a 1300" is the real answer and an INTEGER column
-- cannot hold it. Weight on a quad is a number plus the conditions it was
-- measured under, and the conditions are the half that matters: the 250 gram
-- line is about the aircraft as flown, battery included. An integer would
-- invite the page to compare two numbers that were measured differently and
-- draw a conclusion about registration from it, which is exactly the mistake
-- `/new-to-fpv` is careful not to make.
--
--
-- EVERY COLUMN IS OPTIONAL AND DEFAULTS EMPTY
--
-- The same promise 0007 and 0008 make. Every profile written before this
-- migration keeps working untouched, and partial is the normal state: a
-- member who knows their frame and motors and cannot remember which receiver
-- is in there fills in two fields and saves. The caps are in
-- `src/lib/pilots/config.ts` with every other limit, not as CHECK
-- constraints, because a value that is too long is a sentence the member is
-- owed and not a 500.

ALTER TABLE pilot_aircraft ADD COLUMN frame TEXT NOT NULL DEFAULT '';
ALTER TABLE pilot_aircraft ADD COLUMN motors TEXT NOT NULL DEFAULT '';
-- The flight controller, or the AIO board that is also the ESCs.
ALTER TABLE pilot_aircraft ADD COLUMN stack TEXT NOT NULL DEFAULT '';
-- The ESC when it is a part of its own, which on a stack build it is.
ALTER TABLE pilot_aircraft ADD COLUMN esc TEXT NOT NULL DEFAULT '';
ALTER TABLE pilot_aircraft ADD COLUMN props TEXT NOT NULL DEFAULT '';
-- The video transmitter, which is a different question from `video_system`:
-- the system is "HDZero" and the VTX is the unit bolted to this airframe.
ALTER TABLE pilot_aircraft ADD COLUMN vtx TEXT NOT NULL DEFAULT '';
ALTER TABLE pilot_aircraft ADD COLUMN camera TEXT NOT NULL DEFAULT '';
-- The receiver, and with it the control link, since naming the receiver is
-- how a pilot says whether they are on ELRS, Crossfire or Ghost.
ALTER TABLE pilot_aircraft ADD COLUMN receiver TEXT NOT NULL DEFAULT '';
ALTER TABLE pilot_aircraft ADD COLUMN battery TEXT NOT NULL DEFAULT '';
-- As flown, in the member's own words. See above.
ALTER TABLE pilot_aircraft ADD COLUMN weight TEXT NOT NULL DEFAULT '';
