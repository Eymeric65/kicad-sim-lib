# kicad-sim-lib: basic parts you can actually simulate in KiCad

When I was designing the TSAL of my Formula Student team (EPSA, Centrale Lyon), I wanted to simulate every block before ordering anything. So I made my own small KiCad library where every symbol is wired to a SPICE model. At the time, the only models I could find were the vendor ones (TI, Vishay, Infineon…): big, hard to read, often in PSpice syntax, and "All rights reserved", so I could never share them.

This repo is that library, made shareable. Every vendor model is replaced by a short model written from the datasheet: you can read it in two minutes, change a parameter, and it runs in plain ngspice (KiCad's simulator, and also ngspice compiled for the browser).

## Install

1. Clone the repo somewhere.
2. In KiCad, *Preferences → Configure Paths*, add `KICAD_SIM_LIB` pointing to the clone.
3. Add `symbols/Basic_SPICE.kicad_sym` and `symbols/Basic_UTIL.kicad_sym` to your symbol libraries, and `footprints/Basic.pretty` to your footprint libraries.

Place a part, open the simulator, it works. The examples in `examples/` use relative paths (`../models/…`), so they open and simulate without step 2.

## Content

| Folder | Content |
|---|---|
| `symbols/` | `Basic_SPICE`: symbols with SPICE fields (comparators, op-amps, logic gates, D flip-flop, 555, MOSFETs, trimmer…). `Basic_UTIL`: connectors, DC/DC converters, LED |
| `models/` | The models, one file per family. Each file starts with what it models, what it ignores, and the datasheet values it was fitted on |
| `footprints/` | Bourns 3296Y trimmer, PMDE diode |
| `examples/` | The simulations I used for the TSAL: comparator, SCS window comparator, op-amp buffer, trimmer, initial conditions, the TSAL D-latch init. `examples/netlists/` holds what KiCad exports from them |
| `tests/` | Every model checked against its datasheet. The result is in [`tests/REPORT.md`](tests/REPORT.md) |

## The models

| File | Generic model | Parts |
|---|---|---|
| `comparators.lib` | `COMP_OD`: open-drain comparator, delay, current limit, minimum supply | LM393LV (single, dual), LM339LV (quad) |
| `opamps.lib` | `OPAMP_RRIO`: rail-to-rail op-amp, gain, GBW, slew rate, swing, current limit | TLV9061, TLV9062, TLV9064 |
| `logic.lib` | gates with TTL-level inputs, Schmitt inputs, a falling-edge D flip-flop with preset and clear | SN74AHCT1G08 / 00 / 32 / 02 / 86, SN74HCS72 |
| `timers.lib` | `TIMER555`: comparators, latch, discharge, reset | LM555, TLC555 |
| `mosfets.lib` | level 1 MOSFET with capacitances and body diode | SQ2348ES (N), Si2343CDS (P) |
| `passives.lib` | `TRIMMER` (`Rtot`, `Part` from 0 to 1) | any trimmer |

They are behavioural models: they do what the datasheet says on the first page (thresholds, delays, output drive), not what the silicon does in every corner. No temperature, no noise, no delay that changes with the overdrive. For a school project, a hobby board or understanding a circuit, that's what you want. For a product, check with the vendor model at the end.

All the logic is made with B-sources and RC delays, no XSPICE digital models. It's a bit slower, but it runs in every ngspice, the browser one included (it has no XSPICE).

## Tests

```sh
npm install
npm test            # all the models and the examples, writes tests/REPORT.md
npm test -- 555     # only one test
npm run examples    # re-export examples/netlists/ from the schematics (needs kicad-cli)
```

The tests run the models in [eecircuit-engine](https://github.com/eelab-dev/EEcircuit-engine), ngspice compiled to WebAssembly. So no ngspice to install, and if it works there it works in a browser.

## What changed from the 2024 version

- The vendor models are gone, the symbols point to `${KICAD_SIM_LIB}/models/…`.
- Some pin maps were wrong in my old symbols (the dual and quad op-amps, the 555), and the gates used an AHC model for AHCT parts. Fixed: each symbol now maps its real pinout.
- `VARYSTOR` is now `TRIMMER` (the old name still works).
- Still with a vendor model, not in the repo: the RFN1VWM2S diode, the BSS169 depletion MOSFET and the CPC1394 SSR. They come next.

## Related

- [Eymeric65/tsal](https://github.com/Eymeric65/tsal): the board these simulations were made for.
- [Eymeric65/keyboard-kicad-lib](https://github.com/Eymeric65/keyboard-kicad-lib): my other KiCad library, for keyboards.
