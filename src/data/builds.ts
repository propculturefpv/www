/**
 * Recommended builds and the parts that go into them.
 *
 * Retailer links carry the club's referral where the retailer supports it.
 * GetFPV puts the referral in a query parameter, so product links can be
 * decorated one by one; weBLEEDfpv uses a landing page that sets a cookie, so
 * its product links stay plain and the entry point is surfaced separately.
 */

export type RetailerId = "getfpv" | "webleed" | "hobbyking" | "flywoo" | "direct";

export interface Retailer {
  name: string;
  /** Entry point that credits the referral. */
  href: string;
  /** Query fragment appended to product links, when the retailer supports it. */
  affiliateParam?: string;
  /** Discount code, if the retailer takes one at checkout. */
  code?: string;
  note?: string;
}

export const retailers: Record<RetailerId, Retailer> = {
  getfpv: {
    name: "GetFPV",
    href: "https://www.getfpv.com?afid=7rmZ5kb1TsaunDzd",
    affiliateParam: "afid=7rmZ5kb1TsaunDzd",
  },
  webleed: {
    name: "weBLEEDfpv",
    href: "https://webleedfpv.com/secretfader",
    note: "Open the referral link once, then shop as normal in the same browser.",
  },
  hobbyking: {
    name: "HobbyKing",
    href: "https://hobbyking.com",
    code: "NIYOHK",
    note: "5% off storewide.",
  },
  flywoo: {
    name: "Flywoo",
    href: "https://flywoo.net/products/16068134721657965200874030?source_type=sales_plugin_af&slt=sales_plugin_af&referral_code=GWV0I0P71OD1",
  },
  direct: {
    name: "Direct",
    href: "",
  },
};

/** Works at most retailers that accept a channel-support code at checkout. */
export const supportCode = "faderfpv";

export interface Part {
  /** What the part does in the build, not its brand name. */
  role: string;
  name: string;
  qty?: string;
  price?: string;
  weight?: string;
  href?: string;
  retailer?: RetailerId;
  /** Shown under the part name. Keep it to the thing a builder would get wrong. */
  note?: string;
  /** Same-size substitutes, for when the first pick is out of stock. */
  alt?: { name: string; href: string; retailer?: RetailerId }[];
  /** Overrides the "Also fits" lead-in when alt is a source, not a substitute. */
  altLabel?: string;
}

export interface Build {
  slug: string;
  name: string;
  tagline: string;
  /** Short label for the card, e.g. "First real quad". */
  audience: string;
  video: "Digital" | "Analog";
  intro: string[];
  specs: { label: string; value: string }[];
  parts: Part[];
  weights: { label: string; value: string }[];
  weightNote?: string;
  notes: string[];
  total: string;
}

const affiliateHref = (part: {
  href?: string;
  retailer?: RetailerId;
}): string | undefined => {
  if (!part.href) return undefined;
  const param = part.retailer ? retailers[part.retailer].affiliateParam : undefined;
  if (!param) return part.href;
  return `${part.href}${part.href.includes("?") ? "&" : "?"}${param}`;
};

export const partHref = affiliateHref;

export const builds: Build[] = [
  {
    slug: "sub250-25-hd",
    name: "Sub-250 2.5-inch HD Freestyle",
    tagline: "A first real quad that stays under the registration line.",
    audience: "First real quad",
    video: "Digital",
    intro: [
      "Freestyle capable, HD video, and under 250 grams, so no registration and no Remote ID. Every gram is a decision, which is why the weights sit in the parts list rather than under it.",
    ],
    specs: [
      { label: "Class", value: "2.5 inch, 4S" },
      { label: "Video", value: "DJI O4 Air Unit Pro" },
      { label: "Link", value: "ELRS 2.4GHz, onboard" },
      { label: "Dry weight", value: "~157g" },
    ],
    parts: [
      {
        role: "Frame",
        name: "Quadmula Djinn F25 SP",
        price: "$50 to $68",
        weight: "57.2g",
        href: "https://quadmula.com/products/djinn-f25-sp",
        retailer: "direct",
        note: "Built for the O4 Pro, with a camera mount that adjusts 0 to 35 degrees. $50 direct from Quadmula, $68 once distributors carry it. Weight includes the camera plate and stack hardware.",
      },
      {
        role: "FC, ESC and receiver",
        name: "HDZero Gamma AIO, G473 FC + 45A AM32 ESC + ELRS",
        price: "$89.99",
        weight: "8.4g",
        href: "https://www.getfpv.com/hdzero-gamma-aio-g473-fc-45a-am32-esc-elrs-rx.html",
        retailer: "getfpv",
        note: "Dedicated VTX plug and a protected 8V/3A BEC, so the O4 Pro needs no external regulation. XT30 pigtail and cap included, about 5g.",
      },
      {
        role: "Video",
        name: "DJI O4 Air Unit Pro",
        price: "$229 to $263",
        weight: "36.2g",
        href: "https://www.getfpv.com/dji-o4-air-unit-pro.html",
        retailer: "getfpv",
        note: "32g unit, 4.2g antennas, both in the box with the cables. $229 from DJI, more at most retailers.",
      },
      {
        role: "Motors",
        name: "RCinPower GTS V3 1404 Plus 4680KV",
        qty: "x4",
        price: "$15.99 each",
        weight: "~37g",
        note: "9.2g each, 1.5mm shaft, 9x9 mount, screws included. Sold singly, so order four. Nobody we link stocks them, so buy them wherever you already shop or take an alternative below.",
        alt: [
          {
            name: "GEPRC SpeedX2 1404 4600KV",
            href: "https://www.getfpv.com/geprc-speedx2-1404-motor-3000kv-4600kv.html",
            retailer: "getfpv",
          },
          {
            name: "T-Motor F1404 4600KV",
            href: "https://www.getfpv.com/t-motor-f1404-3800kv-4600kv-motor.html",
            retailer: "getfpv",
          },
        ],
      },
      {
        role: "Props",
        name: "HQ T2.5X3.5X3 or Gemfan 63mm",
        qty: "4 to 5 sets",
        price: "~$15",
        weight: "6.5g installed",
        href: "https://www.getfpv.com/catalogsearch/result/?q=T2.5X3.5X3",
        retailer: "getfpv",
      },
      {
        role: "Batteries",
        name: "4S 550 to 650mAh, GNB / Tattu R-Line / CNHL",
        qty: "3 to 4 packs",
        price: "$14.49 to $20 each",
        weight: "66 to 76g each",
        href: "https://www.getfpv.com/tattu-r-line-version-1-0-550mah-4s-95c-lipo-battery-xt30.html",
        retailer: "getfpv",
        note: "550 keeps the most margin under 250g. The 650 buys flight time and spends about 10 of those grams.",
      },
      {
        role: "Straps",
        name: "Micro battery strap, 12 to 14cm, plus grip pad",
        qty: "x2",
        price: "~$5",
        weight: "~4g",
        href: "https://www.getfpv.com/catalogsearch/result/?q=micro%20battery%20strap",
        retailer: "getfpv",
      },
      {
        role: "Antenna",
        name: "ELRS 2.4GHz dipole",
        price: "~$5",
        weight: "~1g",
        href: "https://www.getfpv.com/catalogsearch/result/?q=ELRS%202.4GHz%20dipole%20antenna",
        retailer: "getfpv",
        note: "The Gamma's stock antenna is a 40mm stub. Spend the five dollars, route it clear of the O4 antennas, and secure it properly.",
      },
      {
        role: "TPU",
        name: "Official Quadmula STLs, self printed",
        price: "Filament",
        weight: "~5g",
        href: "https://www.printables.com/search/models?q=Quadmula%20Djinn%20F25",
        retailer: "direct",
      },
      {
        role: "Consumables",
        name: "Heatshrink, zip ties, 24AWG and 28AWG wire",
        price: "On hand",
        weight: "~2 to 4g",
        note: "24AWG for the 8V/3A the O4 Pro pulls, 28AWG for signal. Heavy gauge belongs on the battery lead and nowhere else.",
      },
    ],
    weights: [
      { label: "Dry, no battery", value: "~157g" },
      { label: "AUW with 4S 550", value: "~223g" },
      { label: "AUW with 4S 650", value: "~233g" },
    ],
    weightNote:
      "17 to 27 grams of margin. Enough for mud and TPU experiments, not for an action camera. The O4 Pro is the action camera.",
    notes: [
      "Do not double buy. The Gamma brings the pigtail, cap, grommets and an antenna, the O4 Pro brings its antennas and cables, the motors bring screws.",
      "Gamma on the 25.5x25.5 pattern, O4 Pro on the 20x20. The Gamma board is 33mm square, so check clearance before you solder.",
      "ELRS 2.4GHz only. On a DJI FPV Remote you run SBUS through the O4 Pro instead and lose radio telemetry.",
      "No blackbox on the Gamma, so tune it before handover.",
      "A separate stack stays legal at 17 to 22g against the Gamma's 8.4g, and spends the whole cushion. On a 2.5 inch a dead board means resoldering everything anyway.",
    ],
    total: "Roughly $500 to $570 with three packs, before shipping and tax. Prices as of August 2026.",
  },
  {
    slug: "65mm-analog-whoop",
    name: "65mm Analog Whoop",
    tagline: "Fly it indoors, in a gym, in a bando, into a wall.",
    audience: "Learning to fly",
    video: "Analog",
    intro: [
      "The cheapest way to get real stick time, and the only quad you can fly indoors all winter. Analog because a whoop's job is to be crashed, and a $16 camera is a better thing to break than an air unit.",
    ],
    specs: [
      { label: "Class", value: "65mm, 1S" },
      { label: "Video", value: "Analog, 400mW onboard" },
      { label: "Link", value: "ELRS 2.4GHz, onboard" },
      { label: "Dry weight", value: "~16g" },
    ],
    parts: [
      {
        role: "Frame",
        name: "BETAFPV Air65 II",
        price: "$5.99",
        weight: "2.65g",
        href: "https://webleedfpv.com/products/air65-ii-brushless-whoop-frame",
        retailer: "webleed",
        note: "25.5x25.5 FC pattern, 3-M1.4 motor mounts. Four arm braces instead of six, so it flexes less than the original Air65.",
      },
      {
        role: "Motors",
        name: "weBLEEDfpv 0702 28,500KV, Gore Edition V2",
        qty: "x4",
        price: "$42.99",
        weight: "~1.6g each",
        href: "https://webleedfpv.com/products/webleedfpv-0702-special-edition-brushless-motors-v2",
        retailer: "webleed",
        note: "1.0mm shaft, knurled so the bell cannot slip and desync mid-punch. The 26,500KV Bleeders Edition on the same page is the calmer wind.",
        alt: [
          {
            name: "BETAFPV Freestyle 0702 25,000KV",
            href: "https://www.getfpv.com/betafpv-freestyle-0702-motor-25000kv-4-pcs.html",
            retailer: "getfpv",
          },
        ],
      },
      {
        role: "FC, ESC, VTX and receiver",
        name: "BETAFPV Matrix 1S 5-in-1, G4 FC + 12A ESC + 400mW VTX + ELRS + OSD",
        price: "$54.99",
        weight: "3.76g",
        href: "https://www.getfpv.com/betafpv-matrix-5-in-1-aio-g4-fc-1s-esc-400mw-vtx-elrs-rx-osd.html",
        retailer: "getfpv",
        note: "STM32G473, BT2.0. Take the 12A over the older 5A boards: 1S whoops brown out on spikes, not on average draw.",
      },
      {
        role: "Props",
        name: "HQ Ultralight 31mm tri-blade, 1mm shaft",
        qty: "2 to 3 sets",
        price: "$3.69",
        weight: "~1g a set",
        href: "https://webleedfpv.com/collections/props/products/hq-ultralight-whoop-prop-31mmx31-2x1-1x3-2cw-2ccw-pc-1mm-shaft",
        retailer: "webleed",
        note: "High pitch outdoors, low pitch indoors. 1mm shaft, the 1.5mm version will not fit.",
      },
      {
        role: "Camera",
        name: "BLEEDeye Premium FPV Camera v2",
        price: "$15.99",
        weight: "1.2g",
        href: "https://webleedfpv.com/products/bleedeye-premium-fpv-camera",
        retailer: "webleed",
        note: "600TVL, 115 degrees, good in low light, which is most of indoors.",
      },
      {
        role: "Canopy",
        name: "Tressym Joker racing canopy, self printed",
        price: "Filament",
        weight: "0.76g",
        href: "https://www.printables.com/model/1425736-tressym-joker-racing-canopy-for-tinywhoops",
        retailer: "direct",
        note: "TPU95A, no supports. A BleedEye and pinch-cam remix exists if you want the exact fit for this camera.",
      },
      {
        role: "Batteries",
        name: "1S 550mAh LiHV, BT2.0",
        qty: "4 to 8 packs",
        price: "$15.99 to $23.99 per 4-pack",
        weight: "~13g each",
        href: "https://www.getfpv.com/betafpv-550mah-1s-lipo-hv-battery-4pcs-bt2-0.html",
        retailer: "getfpv",
        note: "BT2.0, not PH2.0. The connector is why 1S whoops fly the way they do now.",
      },
    ],
    weights: [
      { label: "Dry, no battery", value: "~16g" },
      { label: "AUW with 1S 550", value: "~29g" },
    ],
    weightNote:
      "Manufacturer figures, with motors and props estimated. Add about a gram for wire, glue and solder.",
    notes: [
      "Bind and set failsafe before the first flight. Indoors, a runaway whoop finds a person or a pet.",
      "The VTX is on the 5-in-1, so pick a channel clear of whoever else is flying. The frequency tool has the overlap worked out.",
      "Both builds are ELRS 2.4GHz, so one radio covers them, one bind phrase per model.",
    ],
    total: "Roughly $145 to $155 with a four-pack of batteries, before shipping and tax. Prices as of August 2026.",
  },
  {
    slug: "sirena-f35-35",
    name: "Quadmula SirenA F35 3.5-inch",
    tagline: "Heavy, and fun to chunk around.",
    audience: "Bandos and hard hits",
    video: "Digital",
    intro: [
      "Not a light build and not trying to be. 4mm arms, 2006 motors on 6S, an O4 Pro out front and GPS on the back, for a pilot who bounces off things and keeps flying.",
    ],
    specs: [
      { label: "Class", value: "3.5 inch, 6S" },
      { label: "Video", value: "DJI O4 Air Unit Pro" },
      { label: "Link", value: "ELRS 2.4GHz, onboard" },
      { label: "Frame weight", value: "74g" },
    ],
    parts: [
      {
        role: "Frame",
        name: "Quadmula SirenA F35",
        price: "$75",
        weight: "74g",
        href: "https://quadmula.com/products/sirena-f35",
        retailer: "direct",
        note: "4mm arms, M3 throughout, squashed X, up to 3.6 inch props. Listed at $102, currently $75 direct.",
      },
      {
        role: "ESC",
        name: "Hummingbird 200 RaceSpec 80A, AM32, 20x20",
        price: "$59.99",
        href: "https://webleedfpv.com/products/hummingbird-200-esc-racespec-80a-3-6s-am32-20x20-designed-for-extreme-racers",
        retailer: "webleed",
        note: "80A per channel, 100A burst, 3 to 6S. The 200 is the model name, not the current rating.",
      },
      {
        role: "Flight controller",
        name: "Hummingbird 200 RaceSpec FC, AT32F435 20x20 with ELRS",
        price: "$49",
        weight: "4.72g",
        href: "https://webleedfpv.com/products/hummingbird-200-racespec-flight-controller-at32f435-20x20-fc-with-built-in-elrs-2-4ghz-for-fpv-racing",
        retailer: "webleed",
        note: "288MHz AT32F435, ICM-42688 gyro, dual ceramic patch antennas, 10V and 5V BECs, direct VTX plug. Goes out of stock on its own, so the stack below is the fallback.",
        alt: [
          {
            name: "Same FC and ESC as a stack",
            href: "https://www.getfpv.com/newbeedrone-hummingbird-200-racespec-stack-f4-elrs-fc-80a-am32-esc-20x20.html",
            retailer: "getfpv",
          },
        ],
      },
      {
        role: "Motors",
        name: "DeepSpace Aether 2006 2550KV",
        qty: "x4",
        price: "$18.90 each",
        weight: "23g each",
        href: "https://newbeedrone.com/products/deepspace-aether-2006-2550kv-brushless-motor-6s-for-fpv-3-5inch-5inch",
        retailer: "direct",
        note: "1.5mm shaft, bell machined from one piece. Sold singly, so order four. 2550KV on 6S is where the chunking comes from.",
      },
      {
        role: "Video",
        name: "DJI O4 Air Unit Pro",
        price: "$229 to $263",
        weight: "36.2g",
        href: "https://www.getfpv.com/dji-o4-air-unit-pro.html",
        retailer: "getfpv",
        note: "$229 from DJI, more at most retailers.",
      },
      {
        role: "GPS",
        name: "Foxeer M10Q-120 with 5883 compass",
        price: "$22.99",
        weight: "2.7g",
        href: "https://www.getfpv.com/foxeer-m10q-120-gps-w-5883-compass.html",
        retailer: "getfpv",
        note: "17 x 12.5mm. Cold lock in 15 to 25 seconds instead of a minute, and the compass gives you heading-hold rescue.",
      },
      {
        role: "Motor wire",
        name: "WhiteNoiseFPV Race Wire Mini",
        qty: "Set of 6",
        price: "$15.99",
        href: "https://www.getfpv.com/whitenoisefpv-race-wire-mini-pcb-motor-wire.html",
        retailer: "getfpv",
        note: "PCB motor wire under the prop tips. A bent prop deflects off it, and motor swaps stop meaning opening the quad. WhiteNoiseFPV sells the same set of 6 direct for less, if you are not already filling a GetFPV cart.",
        altLabel: "Also at",
        alt: [
          {
            name: "WhiteNoiseFPV, $5.95",
            href: "https://whitenoisefpv.com/products/race-wire",
          },
        ],
      },
      {
        role: "Props",
        name: "Gemfan Hurricane 3520-3",
        qty: "Set of 4",
        price: "$3.99",
        weight: "1.7g each, 3.0g with adapter",
        href: "https://www.getfpv.com/gemfan-hurricane-3520-durable-3-blade-propeller-set-of-4.html",
        retailer: "getfpv",
        note: "5mm hub with the M5 adapter for the 1.5mm shafts.",
      },
      {
        role: "Batteries",
        name: "6S 850 to 1050mAh, XT30",
        qty: "3 to 4 packs",
        price: "~$31 each",
        href: "https://www.getfpv.com/tattu-r-line-version-5-0-850mah-6s-22-2v-150c-lipo-battery-xt30.html",
        retailer: "getfpv",
        note: "850 for a light pack, 1050 when you want the flight to last. The motors are wound for 6S either way.",
      },
    ],
    weights: [],
    notes: [
      "Mount the Race Wire and route the O4 cable before anything else goes in. A 20x20 stack leaves room in a 3.5 inch frame, and this is the one build where you can use it.",
      "Set up GPS rescue and test it somewhere open before you need it.",
      "Nothing on this build is trying to save weight, so solder it properly and use the grommets.",
    ],
    total: "About $530 to $565 before packs, or around $630 with three. Prices as of August 2026.",
  },
];
