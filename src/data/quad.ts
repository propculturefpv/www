/**
 * The parts of a quad, for the clickable quad at the top of /learn.
 *
 * Each part is something you can point at on a 5 inch freestyle build, and
 * each component is something inside it worth one plain sentence. `lessons`
 * are slugs from `src/data/learn.ts`, and the explorer throws at build time if
 * one doesn't exist, so a part can only link to an article that is published.
 * A part with nothing written about it yet still opens and explains itself,
 * it just has no links: that is the "no coming soon" rule from learn.ts, kept
 * here too.
 *
 * Voice is the same as the articles: plain sentences, what the thing does,
 * no spec-sheet lines. The numbers are typical of a 5 inch on 6S and say so
 * where they could be read as universal.
 */
export interface QuadComponent {
    name: string;
    what: string;
}

export interface QuadPart {
    id: string;
    name: string;
    /** One or two sentences: what this part is for. */
    summary: string;
    components: QuadComponent[];
    /** Slugs in src/data/learn.ts. */
    lessons: string[];
}

export const quadParts: QuadPart[] = [
    {
        id: "battery",
        name: "Battery",
        summary:
            "The source of all the energy on the quad: a LiPo pack strapped on top, supplying a steady voltage that pushes in one direction.",
        components: [
            {
                name: "Cells",
                what: "Each one sits around 3.7 volts and reaches 4.2 when full. Four in series is a 4S pack, six is 6S.",
            },
            {
                name: "Main lead",
                what: "The thick pair that carries everything the motors draw, which on a 5 inch punch-out can be well over a hundred amps for a moment.",
            },
            {
                name: "Balance lead",
                what: "A thin wire to every cell, so the charger can fill them evenly and you can check that none has drifted low.",
            },
        ],
        lessons: ["esc"],
    },
    {
        id: "frame",
        name: "Frame",
        summary:
            "The carbon structure everything mounts to. It absorbs crashes, and its stiffness matters: anything that flexes adds vibration that the gyro has to see through.",
        components: [
            {
                name: "Arms",
                what: "Carry the motors out to the corners. On most freestyle frames each arm can be replaced on its own, since arms are what usually break in a crash.",
            },
            {
                name: "Plates and standoffs",
                what: "Top and bottom plates held apart by posts, making the box the stack, the camera and the video gear live in.",
            },
        ],
        lessons: [],
    },
    {
        id: "motor",
        name: "Motors",
        summary:
            "Four brushless motors, one on each arm. Nothing inside touches except the bearings: the spinning part is pulled round by a magnetic field the ESC keeps moving.",
        components: [
            {
                name: "Stator",
                what: "The part that doesn't spin: a ring of iron teeth, usually twelve, wound with copper into three groups. A size like 2207 means 22 millimetres across and 7 tall.",
            },
            {
                name: "Bell and magnets",
                what: "The part that does spin, lined with permanent magnets, usually fourteen. They chase the field the stator makes.",
            },
            {
                name: "Bearings and shaft",
                what: "The only parts that wear in normal flying. A worn bearing can usually be heard well before it affects how the quad flies.",
            },
        ],
        lessons: ["esc"],
    },
    {
        id: "prop",
        name: "Props",
        summary:
            "Two spin one way and two the other, so their twist cancels and the quad doesn't spin on the spot. Speeding up one pair over the other is how it turns.",
        components: [
            {
                name: "Diameter",
                what: "The size of the circle the blades sweep, in inches. It sets the frame size: a 5 inch prop on a 5 inch quad.",
            },
            {
                name: "Pitch",
                what: "How far each turn would move the prop forward through something solid. More pitch bites harder and draws more current.",
            },
            {
                name: "Blades",
                what: "Usually three on a freestyle quad. More blades grip the air more smoothly at the cost of a little efficiency.",
            },
        ],
        lessons: [],
    },
    {
        id: "esc",
        name: "ESC",
        summary:
            "Usually four ESCs on one board, under the flight controller. Each one turns the battery's flat voltage into the three phases that spin a motor.",
        components: [
            {
                name: "MOSFETs",
                what: "Six switches per motor, twenty-four on a four-in-one board, each going fully on or off in a fraction of a microsecond.",
            },
            {
                name: "ESC processor",
                what: "Its own small chip per motor, running firmware like BLHeli_S, Bluejay or AM32, deciding when to switch.",
            },
            {
                name: "Current sensor",
                what: "Measures what the whole quad is drawing, so the OSD can tell you how much of the pack you've used.",
            },
            {
                name: "Capacitor",
                what: "The big can on the battery lead. It soaks up the voltage spikes all that switching kicks back into the wiring.",
            },
        ],
        lessons: ["esc", "dshot"],
    },
    {
        id: "fc",
        name: "Flight controller",
        summary:
            "The only thing on the quad deciding what the motors do. Thousands of times a second it reads the gyro, compares it with what your sticks asked for, and sends four numbers to the ESCs.",
        components: [
            {
                name: "Processor",
                what: "Usually an STM32, running Betaflight in a loop that can run eight thousand times a second.",
            },
            {
                name: "Gyro",
                what: "A chip a few millimetres across that measures how fast the board is rotating, on all three axes, thousands of times a second.",
            },
            {
                name: "Serial ports",
                what: "The UARTs the receiver, the video transmitter and a GPS plug into, each carrying its own conversation with the processor.",
            },
            {
                name: "Voltage regulators",
                what: "Turn the pack's voltage into the steady 5 and 10 volts the camera, receiver and video transmitter run on.",
            },
            {
                name: "Blackbox flash",
                what: "Memory that can record the gyro, your sticks and the motor outputs during a flight, so you can see afterwards what happened.",
            },
        ],
        lessons: ["gyro", "dshot"],
    },
    {
        id: "receiver",
        name: "Receiver",
        summary:
            "Picks your stick positions out of the air and hands them to the flight controller. ExpressLRS is what we fly.",
        components: [
            {
                name: "Radio",
                what: "Listens on 2.4 GHz or 900 MHz, catching a fresh set of stick positions hundreds of times a second.",
            },
            {
                name: "Antenna",
                what: "Mounted clear of the frame, because carbon fibre blocks radio signals.",
            },
            {
                name: "Link to the FC",
                what: "A single serial connection carries your sticks in and telemetry like battery voltage back out to your radio.",
            },
        ],
        lessons: ["gyro"],
    },
    {
        id: "camera",
        name: "Camera",
        summary:
            "Mounted at the front and tilted up, because a quad flies tipped forward. Without that tilt, the camera would point at the ground for most of the flight.",
        components: [
            {
                name: "Sensor and lens",
                what: "A small sensor with a wide lens, built for low delay rather than image quality. Higher quality footage usually comes from a separate action camera mounted on top.",
            },
        ],
        lessons: [],
    },
    {
        id: "vtx",
        name: "Video transmitter",
        summary: "Sends the camera's picture to your goggles, usually around 5.8 GHz, with as little delay as it can manage.",
        components: [
            {
                name: "Transmitter",
                what: "Analog or digital. Analog fades into snow as the signal weakens; digital stays sharp and then freezes.",
            },
            {
                name: "Antenna",
                what: "Usually circularly polarised, which handles signals reflecting off buildings better, provided the goggles use the same polarisation.",
            },
        ],
        lessons: [],
    },
];
