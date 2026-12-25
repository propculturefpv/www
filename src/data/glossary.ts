export interface GlossaryTerm {
  term: string;
  category: GlossaryCategory;
  definition: string;
  /** Extra strings folded into client-side search (acronyms, alt spellings). */
  aliases?: string[];
}

export type GlossaryCategory =
  | "Culture"
  | "Disciplines"
  | "Build"
  | "Power"
  | "Link"
  | "Flight"
  | "Tuning";

/**
 * The categories are the page's structure, not a label on a row.
 *
 * Alphabetical was the wrong spine for 58 terms. A-Z put Acro Mode next to
 * AIO, which share nothing but a letter, and the letter index it needed was
 * two thirds dead keys. Nobody arrives at a glossary knowing a term starts
 * with L; they arrive knowing they were handed a battery and told a number.
 *
 * So the order below is the quad from the outside in: the words you hear at
 * the field, the kinds of flying, then the airframe, the pack, the two radio
 * links, flying it, and tuning it. Within a category terms stay alphabetical,
 * because that part really is lookup.
 *
 * The blurb leads with why you would read the section, never with what is in
 * it. A section header that says "terms about batteries" above a list of
 * battery terms is doing no work.
 */
export const categories: {
  name: GlossaryCategory;
  blurb: string;
  /**
   * Folded into the search string of every term in the category.
   *
   * This exists because "tune" found nothing in Tuning: the category name is
   * in the search string, and "tune" is not a substring of "tuning". Rather
   * than paste a synonym onto all seven rows, the plural and the word people
   * reach for live on the category once. Same for somebody typing "battery"
   * at Power or "video" at Link.
   */
  aliases?: string[];
}[] = [
  {
    name: "Culture",
    aliases: ["slang", "jargon", "etiquette"],
    blurb:
      "The words that get used on a run without anybody stopping to explain them.",
  },
  {
    name: "Disciplines",
    aliases: ["styles", "kinds of flying", "genres"],
    blurb:
      "Same four motors every time, completely different reasons to put them in the air.",
  },
  {
    name: "Build",
    aliases: ["parts", "hardware", "repair", "soldering", "components"],
    blurb:
      "What a quad is made of, and which part you are actually looking at when something breaks.",
  },
  {
    name: "Power",
    aliases: ["battery", "batteries", "lipo", "charging", "volts"],
    blurb:
      "Voltage, capacity, and the one component on the quad genuinely worth being careful with.",
  },
  {
    name: "Link",
    aliases: ["radio", "rc link", "video", "signal", "antenna", "latency"],
    blurb:
      "There are two radio links, they run on different bands, and the difference matters the first time one of them drops.",
  },
  {
    name: "Flight",
    aliases: ["flying", "modes", "sticks", "switches", "safety"],
    blurb:
      "What the sticks and the switches do, and what the quad does when something goes wrong.",
  },
  {
    name: "Tuning",
    aliases: ["tune", "tunes", "pids", "filters", "firmware"],
    blurb:
      "The firmware side, where a quad stops being a pile of parts and starts flying like yours.",
  },
];

export const glossary: GlossaryTerm[] = [
  /* --- Culture --------------------------------------------------------- */
  {
    term: "Bando",
    category: "Culture",
    aliases: ["abandoned"],
    definition:
      "An abandoned building or lot that turns out to be a great freestyle spot: tight gaps, hard lines, nobody's backyard. Get permission, fly it, and leave it the way you found it, because a spot stays a spot only as long as the people nearby don't mind us in it.",
  },
  {
    term: "FPV",
    category: "Culture",
    aliases: ["first person view", "first-person view"],
    definition:
      "First-Person View. A camera on the aircraft sends live video down to goggles on your face, so you're not watching a quad fly across a field, you're flying it from inside. Everything else on this page exists to make that one trick work.",
  },
  {
    // The club's own practice, so the definition carries the one piece of
    // craft that goes with it. The height band is the whole of it: low or
    // high, never the middle, and it is written as the better shot rather
    // than as a rule, which is the register /how-we-fly holds.
    term: "Guerrilla Whooping",
    category: "Culture",
    aliases: ["guerilla whooping", "street whooping", "urban whooping"],
    definition:
      "Flying a tiny whoop out in public, down a sidewalk or through a parking garage, with no closed course and no permit to go and get, which works because a 24 to 40 gram ducted quad sits under every line the FAA draws. The craft of it is height. Knee level, where the ground is rushing past, is where the speed is, and well over everybody's heads is where the reveal is. The band in between, roughly chest height to a little above a head, gives you neither, and it is the one place where a quad makes people duck and where a mistake meets a face.",
  },
  {
    term: "LOS",
    category: "Culture",
    aliases: ["line of sight", "line-of-sight", "spotter", "visual observer"],
    definition:
      "Line Of Sight, meaning watching the aircraft with your own eyes instead of through the goggles. FAA rules say an FPV pilot needs somebody doing exactly that, which is why there's a second person standing next to you on every run, and why you'll be the one standing there in ten minutes.",
  },

  /* --- Disciplines ----------------------------------------------------- */
  {
    term: "Cinewhoop",
    category: "Disciplines",
    aliases: ["cinematic", "ducted", "cinelifter"],
    definition:
      "A ducted quad built around a real camera: heavier and slower than a whoop, and flown a few feet off somebody's shoulder. Those prop guards are the entire reason you can get that close to people, which is why this is the airframe that turns up on paid shoots.",
  },
  {
    term: "Freestyle",
    category: "Disciplines",
    aliases: ["flow", "tricks"],
    definition:
      "Flying for flow rather than for a lap time: flips, rolls, dives, and lines threaded through whatever happens to be in front of you. It's closer to a dance with the aircraft and the space around it than to a race, and the only scoring is whether the line felt good.",
  },
  {
    term: "Tinywhoop",
    category: "Disciplines",
    aliases: ["whoop", "tiny whoop"],
    definition:
      "A tiny ducted quad, usually 65 to 85 mm motor to motor and 24 to 40 grams ready to fly. The ducts mean the props can't reach anybody, so you can fly one down a hallway or around a crowd, and it's the cheapest honest way to learn to actually fly.",
  },

  /* --- Build ----------------------------------------------------------- */
  {
    term: "AIO",
    category: "Build",
    aliases: ["all in one", "all-in-one"],
    definition:
      "All-In-One: the flight controller and ESC on a single board, often with the receiver and sometimes the video transmitter on there too. It's how a whoop fits into a few grams, and the trade is that one cooked component means a whole new board instead of a five dollar part.",
  },
  {
    term: "BNF",
    category: "Build",
    aliases: ["bind and fly", "bind-n-fly"],
    definition:
      "Bind-N-Fly. It arrives built, with a receiver and a video transmitter already in it, and you bind it to the radio you already own. If you've got a transmitter and goggles, this is usually the cheapest way to add another airframe.",
  },
  {
    term: "Brushless Motor",
    category: "Build",
    aliases: ["motor", "motors", "stator"],
    definition:
      "The motors that turn the props. They don't run on DC: the ESC feeds them three phases in sequence, which is why there are three wires and no brushes to wear out. You pick them by stator size and KV, and they're the part you learn to listen to, because a bearing going rough sounds wrong well before it flies wrong.",
  },
  {
    term: "ESC",
    category: "Build",
    aliases: ["electronic speed controller"],
    definition:
      "Electronic Speed Controller. It takes a throttle number from the flight controller and switches battery voltage across the motor's three phases fast enough to produce it, thousands of times a second. When one starts to fail the quad drops a corner under load, so a handling problem that showed up overnight is an ESC question before it's a tuning question.",
  },
  {
    term: "FC",
    category: "Build",
    aliases: ["flight controller"],
    definition:
      "Flight Controller. One small board carrying the gyro and the processor that runs the firmware, and the only thing on the quad deciding what the motors do. Your sticks never ask it for motor speeds, they ask for a rotation rate, and it reads the gyro and works out the four numbers that get you there.",
  },
  {
    term: "Frame",
    category: "Build",
    aliases: ["chassis", "5 inch", '5"', "arm"],
    definition:
      "The carbon fiber chassis everything else bolts to, sized by the motor to motor diagonal in millimeters, and a 5 inch is the freestyle standard. It's also the part that takes the crash, and a replacement arm runs about ten dollars, which is most of the reason these things are repairable at all.",
  },
  {
    term: "Gyro",
    category: "Build",
    aliases: ["gyroscope", "imu"],
    definition:
      "The sensor measuring how fast the quad is rotating on each axis, and the part the entire tune is built around. The loop reads it thousands of times a second, so vibration that reaches the chip looks exactly like real motion, and the quad ends up chasing noise instead of your sticks.",
  },
  {
    term: "KV",
    category: "Build",
    aliases: ["kv rating", "rpm per volt"],
    definition:
      "A motor's RPM per volt with nothing on the shaft. High KV spins fast on low voltage and suits small props, low KV turns slower with more torque and wants 6S and a bigger prop. The number only means anything next to a prop and a cell count, and the wrong pairing either bogs down or cooks the motors.",
  },
  {
    term: "Motor Direction",
    category: "Build",
    aliases: ["cw", "ccw", "props in", "props out"],
    definition:
      "Adjacent motors turn opposite ways, and that opposition is what cancels the yaw torque so the quad doesn't spin on its own. Which pair goes which way is the props-in versus props-out choice, and it changes how the quad sits in its own prop wash as well as where the debris goes in a crash.",
  },
  {
    term: "PNP",
    category: "Build",
    aliases: ["plug and play", "plug-n-play", "pnf"],
    definition:
      "Plug-N-Play. Built and wired, but with no receiver in it, so you solder in one that matches the radio you fly. It's aimed at people who already have a control link they trust and don't want to pay for a receiver they'd pull straight back out.",
  },
  {
    term: "Props",
    category: "Build",
    aliases: ["propellers", "blades", "pitch"],
    definition:
      "Propellers. They're cheap, consumable, and the first thing to break when you hit something, so a crash that costs two props and nothing else is the good outcome. Pitch and blade count change the feel as much as a tune does, and a chipped blade puts vibration straight into the gyro, which is why you swap them in sets instead of flying the three that still look fine.",
  },
  {
    term: "Quad",
    category: "Build",
    aliases: ["quadcopter", "drone"],
    definition:
      "Quadcopter: four motors, four props, no tail rotor and no swashplate anywhere on it. Thrust differences between those four are the only control it has, which is why the flight controller never stops computing and why the whole thing is a brick the moment that loop stops.",
  },
  {
    term: "RTF",
    category: "Build",
    aliases: ["ready to fly", "ready-to-fly"],
    definition:
      "Ready-To-Fly. The whole kit in one box: quad, radio, battery, charger, often goggles, matched and bound before it ships. What you give up is the choice of radio and goggles, and those are the two things you'd keep across years of quads, so it's worth a thought before the second one.",
  },
  {
    term: "Smoke Stopper",
    category: "Build",
    aliases: ["current limiter"],
    definition:
      "An inline current limiter you put between the battery and a new build the first time you power it up. If there's a solder bridge across the power pads it trips instead of dumping a hundred amps into the short, so you reflow one joint instead of buying a new stack.",
  },
  {
    term: "Stack",
    category: "Build",
    aliases: ["fc esc stack", "fc/esc stack"],
    definition:
      "The flight controller and ESC bolted together as one unit on rubber grommets inside the frame, usually sold as a matched pair. Buying it that way means the mounting holes line up, the connector between the two boards is right, and the ESC can take the cell count the FC is set up for.",
  },

  /* --- Power ----------------------------------------------------------- */
  {
    term: "Cell Count (S)",
    category: "Power",
    aliases: ["4S", "6S", "3S", "series", "voltage"],
    definition:
      "How many LiPo cells are wired in series, written as 4S or 6S. A cell is 3.7 V nominal and 4.2 V full, so a 6S pack leaves the ground at about 25 V where a 4S leaves at about 16.8. Same motor, more voltage, more RPM, which is why 6S took over 5 inch builds.",
  },
  {
    term: "LiPo",
    category: "Power",
    aliases: ["lithium polymer", "battery", "pack", "c rating"],
    definition:
      "Lithium polymer battery, rated by cell count and capacity. It's light and it dumps current harder than anything else its size, and that is also the risk: leave packs at storage voltage rather than full if they're sitting for a week, and a pack that's puffed or been punctured doesn't go back on a charger.",
  },
  {
    term: "Pack",
    category: "Power",
    aliases: ["battery", "lipo"],
    definition:
      "A battery, and also the unit a session gets measured in. Nobody says they flew for eleven minutes, they say they ripped three packs, which tells you most of what you need to know about how long one lasts.",
  },
  {
    term: "mAh",
    category: "Power",
    aliases: ["milliamp hours", "capacity"],
    definition:
      "Milliamp hours, the pack's capacity. A bigger number buys a longer flight and costs you weight, and the weight eats back some of the flight, so every airframe has a size that works rather than a bigger-is-better rule.",
  },
  {
    term: "XT60 / XT30",
    category: "Power",
    aliases: ["connector", "battery connector", "xt60", "xt30"],
    definition:
      "The two common LiPo connectors. XT60 is standard on 5 inch builds and anything else pulling real current, XT30 is smaller and lighter for micros. They don't interchange, and an XT30 asked to carry 5 inch currents becomes the hottest part of the quad.",
  },

  /* --- Link ------------------------------------------------------------ */
  {
    term: "5.8 GHz",
    category: "Link",
    aliases: ["5.8ghz", "analog video", "vtx band", "ham"],
    definition:
      "The band analog FPV video has always lived on. Depending on the band and the power you run, transmitting there can require an amateur radio license, and that's an actual rule rather than a formality.",
  },
  {
    term: "Antenna Polarization",
    category: "Link",
    aliases: ["LHCP", "RHCP", "circular polarized"],
    definition:
      "Circular polarized FPV antennas twist one way or the other, left hand (LHCP) or right hand (RHCP). The transmitting and receiving ends have to match, and mixing them throws away most of your signal for nothing, so it's the first thing to check before you start blaming the VTX.",
  },
  {
    term: "CRSF",
    category: "Link",
    aliases: ["crossfire", "tbs crossfire", "elrs", "expresslrs"],
    definition:
      "The serial protocol ExpressLRS and TBS Crossfire use to talk to the flight controller. It carries your sticks down to the flight controller over a single UART and brings telemetry back the other way, at a fraction of the latency the old one-wire-per-channel wiring had.",
  },
  {
    term: "DVR",
    category: "Link",
    aliases: ["recording", "digital video recorder"],
    definition:
      "A recording of the goggle feed, glitches included. It isn't the pretty footage, it's what you were actually looking at, which makes it the best tool there is for finding a quad in tall grass: watch the last two seconds and note the last thing you saw.",
  },
  {
    term: "ELRS",
    category: "Link",
    aliases: ["expresslrs", "express lrs", "uid", "binding phrase"],
    definition:
      "ExpressLRS, an open source control link with very low latency and more range than the price suggests, and the community default right now. It carries your sticks and not your video; those are two separate radios on two separate bands.",
  },
  {
    term: "Goggles",
    category: "Link",
    aliases: ["headset", "fpv goggles"],
    definition:
      "The headset showing you the feed, and the first place to put real money, because they'll outlast several quads. Analog or digital is the choice that matters, and it decides what video transmitter every quad you own has to carry.",
  },
  {
    term: "HD / Digital FPV",
    category: "Link",
    aliases: ["dji", "walksnail", "hdzero", "digital video", "o3", "o4"],
    definition:
      "Digital video systems like DJI O3 and O4, Walksnail, and HDZero, which have largely replaced analog. The picture is sharp right up until it isn't, and that's the real difference: analog degrades into static you can still fly home through, while digital stays clean and then goes to nothing.",
  },
  {
    term: "OSD",
    category: "Link",
    aliases: ["on screen display", "on-screen display"],
    definition:
      "On-Screen Display: pack voltage, a timer, and link strength drawn over your video so you can read them without looking away from where you're going. Betaflight lays it out on a 53 by 20 character grid, which is why it looks the way it does.",
  },
  {
    term: "RSSI",
    category: "Link",
    aliases: ["received signal strength", "signal strength", "lq"],
    definition:
      "Received Signal Strength Indicator, how strong your control link is right now. It's on the OSD because it's the number that tells you to turn around, and the habit worth building is knowing what yours reads at the far edge of your usual spot, rather than waiting for a warning.",
  },
  {
    term: "Receiver (RX)",
    category: "Link",
    aliases: ["rx"],
    definition:
      "The small radio on the quad listening for your sticks and handing them to the flight controller over CRSF. It's also what notices the link is gone and triggers the failsafe, so it still has a job at the moment it can't hear you.",
  },
  {
    term: "Telemetry",
    category: "Link",
    aliases: ["sensors", "data"],
    definition:
      "Data coming back up the control link from the quad: pack voltage, link quality, GPS if there's a module on board. Your radio will read it out loud while you fly, which is how you hear about a sagging pack instead of finding out about it.",
  },
  {
    term: "Transmitter (TX)",
    category: "Link",
    aliases: ["tx", "radio", "controller"],
    definition:
      "Your handheld radio: the sticks, the switches, and the module running the control link. Like goggles, it outlives the quads, so it's the other place the money goes early.",
  },
  {
    term: "VTX",
    category: "Link",
    aliases: ["video transmitter"],
    definition:
      "Video Transmitter, the radio on the quad sending camera video up to your goggles. Power and band are both regulated, and separately from the rules, a VTX powered up with no antenna on it has nowhere to send that energy and will cook itself in seconds.",
  },

  /* --- Flight ---------------------------------------------------------- */
  {
    term: "Acro Mode",
    category: "Flight",
    aliases: ["rate mode", "rates mode"],
    definition:
      "No self leveling at all. The sticks ask for a rotation rate, and centering them holds whatever attitude you left the quad in, upside down included. It's what freestyle and racing are flown in, and the cheapest place to learn it is a simulator, before you've built the habit of leaning on Angle.",
  },
  {
    term: "Air Mode",
    category: "Flight",
    aliases: ["airmode"],
    definition:
      "Keeps the PID loop running at zero throttle so the quad is still correcting when you chop the sticks. Without it the motors drop to idle and quietly stop fighting the tumble, which is the worst possible moment to lose authority, so every dive and every flip depends on this being on.",
  },
  {
    term: "Angle Mode",
    category: "Flight",
    aliases: ["self level", "self-leveling", "stabilized"],
    definition:
      "Self leveling, with a cap on how far it will tilt. Let the sticks go and it comes back to level, which is what makes a first flight survivable, and the same limit is why it can't do anything a freestyle line asks for.",
  },
  {
    term: "Arm / Disarm",
    category: "Flight",
    aliases: ["arming", "disarming"],
    definition:
      "Arming makes the quad live so the motors can spin, disarming cuts them. Disarm before you pick it up and put it down before you arm it, every time, because a prop can't tell your hand from the grass.",
  },
  {
    term: "Failsafe",
    category: "Flight",
    aliases: ["link loss"],
    definition:
      "What the quad does when the control link drops. The default is to cut the motors right away so it falls where you lost it instead of flying off on its own, and a quad you can go and find in the weeds is a far better outcome than one you can't.",
  },
  {
    term: "GPS Rescue",
    category: "Flight",
    aliases: ["return to home", "rth"],
    definition:
      "A Betaflight failsafe that flies the quad back toward the coordinate it took off from instead of dropping it where the link died. It needs a GPS module and a solid fix before you launch, so it's a thing to set up and test on a good day rather than configure on a bad one.",
  },
  {
    term: "Horizon Mode",
    category: "Flight",
    aliases: ["level"],
    definition:
      "Self leveling like Angle, except pushing a stick to the stop lets the quad roll right over. It sits between Angle and Acro, and what it mostly teaches you is Horizon, which is why plenty of people step straight past it.",
  },
  {
    term: "Mode 2",
    category: "Flight",
    aliases: ["stick mode"],
    definition:
      "The stick layout almost everybody flies: throttle and yaw on the left, pitch and roll on the right. It matters because a simulator, a borrowed radio, and every tutorial you'll watch all assume it.",
  },
  {
    term: "Pitch / Roll / Yaw",
    category: "Flight",
    aliases: ["axes", "rotation"],
    definition:
      "The three axes a quad rotates on. Pitch is the nose going up and down, roll is tilting left and right, yaw is turning flat like a top. In Acro your sticks command a rate on each one instead of a position, which is the entire difference between the flight modes.",
  },
  {
    term: "Throttle",
    category: "Flight",
    aliases: ["collective", "power"],
    definition:
      "How hard all four motors push together, on the vertical axis of the left stick in Mode 2. Unlike a plane's throttle it isn't a speed setting, it's the only thing holding you up, so letting it all the way off is a decision and not a neutral position.",
  },
  {
    term: "Turtle Mode",
    category: "Flight",
    aliases: ["flip over after crash", "flip over"],
    definition:
      "Also called Flip Over After Crash. It spins the motors backwards to flip an upside down quad back onto its props so you can take off again without walking out to it. It works more often than you'd think, and when it doesn't, you were going to take the walk anyway.",
  },

  /* --- Tuning ---------------------------------------------------------- */
  {
    term: "Betaflight",
    category: "Tuning",
    aliases: ["BF", "configurator", "dump all"],
    definition:
      "The open source firmware most freestyle and racing quads run, configured through the Betaflight Configurator over USB. Your rates, modes, OSD layout, and filters all live in there, and so does the evening you'll spend on a new build before it has flown once.",
  },
  {
    term: "Blackbox",
    category: "Tuning",
    aliases: ["log", "logging"],
    definition:
      "Onboard logging of what the gyro saw and what the motors were asked to do, recorded while you fly. It turns tuning from guesswork into reading: a wobble has a frequency, and the log tells you whether it's coming from the frame, the props, or your P gain.",
  },
  {
    term: "DShot",
    category: "Tuning",
    aliases: ["digital esc protocol", "dshot600"],
    definition:
      "The digital protocol between flight controller and ESC. It sends throttle as a number with a checksum rather than as an analog pulse width, so there's no calibration step and electrical noise can't quietly scale your motor outputs the way it could with PWM.",
  },
  {
    term: "PID Tuning",
    category: "Tuning",
    aliases: ["pid", "proportional integral derivative"],
    definition:
      "Setting the Proportional, Integral and Derivative gains so the quad tracks your sticks instead of arguing with them. P is how hard it corrects, I is how stubbornly it holds a heading, D damps the overshoot, and all three interact, which is why changing one and flying beats changing three and wondering.",
  },
  {
    term: "Rates",
    category: "Tuning",
    aliases: ["rate curve", "stick rates"],
    definition:
      "The curve mapping stick travel to rotation rate: how fast the quad spins at full deflection, and how twitchy it feels around center. This is taste rather than correctness, and somebody else's rates feel wrong on your sticks for the same reason their bike seat is at the wrong height.",
  },
  {
    term: "Soft Mounting",
    category: "Tuning",
    aliases: ["soft mount", "vibration isolation", "grommets"],
    definition:
      "Rubber grommets under the flight controller, and sometimes under the motors, there to keep frame vibration out of the gyro. It isn't comfort, it's filtering: vibration reaching the gyro reads as motion, and no amount of PID work rescues a stack bolted hard to a ringing frame.",
  },
  {
    term: "TPA",
    category: "Tuning",
    aliases: ["throttle pid attenuation"],
    definition:
      "Throttle PID Attenuation. It backs the gains off as throttle climbs, because the numbers that feel sharp in a hover are too much at full power and turn up as a fast oscillation on a hard punch out.",
  },
];

/**
 * The term that is not on the page.
 *
 * One of the five Find The Signal beacons, and the only one made of words.
 * The glossary already ends by asking whether you have heard a term that is
 * not here, so the hidden thing is the page answering its own question: type
 * what the crew does on foot when a quad is down and the buzzer is still
 * going, and a definition appears that no category contains and no count
 * includes.
 *
 * It is deliberately NOT a member of `glossary`, and that is structural
 * rather than tidy. Everything downstream of that array is honest arithmetic:
 * the category sections, the "58 terms" readout, the `shown` count under the
 * search box, the JSON-LD `DefinedTermSet` handed to search engines, and the
 * build-time check that throws if a term's category is not in `categories`.
 * A hidden entry smuggled into the list would quietly make every one of those
 * numbers wrong, and would publish the egg in the page's own structured data,
 * which is a funny way to hide something.
 *
 * The definition carries its weight on its own, because somebody will find it
 * by typing "beeper" into a glossary with a genuine question. A lost model
 * beeper really is the cheapest insurance in the hobby, and that is worth
 * saying to whoever turns it up.
 */
export const hiddenTerm = {
  term: "Fox Hunt",
  definition:
    "Walking a downed quad down on foot by the sound of its beeper: take a bearing, get closer, take another. A lost model buzzer costs a few dollars and is the cheapest insurance in the hobby, because the quad nobody can find costs the whole build. Everyone standing around goes, which is how the worst run of the day usually turns into the one people talk about afterwards.",
  /**
   * What reveals it, matched as a prefix of one of these tokens rather than as
   * a substring of a sentence.
   *
   * Substring matching looked simpler and was wrong: the trigger phrase
   * contains "the", so a reader typing "the" into the search box would have
   * been handed a hidden term by accident, which spends the egg on nothing.
   * A prefix of a whole word means "fox", "beep" and "sig" all land, while
   * short connective words land nowhere.
   */
  tokens: [
    "foxhunt",
    "fox",
    "hunt",
    "lost",
    "beeper",
    "buzzer",
    "downed",
    "bearing",
    "signal",
    "walk",
  ],
};
