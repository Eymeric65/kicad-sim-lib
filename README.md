# kicad-sim-lib: basic parts you can actually simulate in KiCad

When I was designing the TSAL of my Formula Student team (EPSA, Centrale Lyon), I wanted to simulate every block before ordering anything. So I made my own small KiCad library where every symbol is wired to a SPICE model. At the time, the only models I could find were the vendor ones (TI, Vishay, Infineon…): big, hard to read, often in PSpice syntax, and "All rights reserved", so I could never share them.

This repo is that library, cleaned up and made shareable. The plan is to replace every vendor model by a short model written from the datasheet, that you can read in two minutes and that runs in plain ngspice (KiCad's simulator, and also ngspice compiled for the browser).

**Status:** this first commit is the library as I left it in 2024. The symbols still point to vendor models (`${SP_BASIC}\…`) that are **not** in this repo, so most examples won't simulate yet. They come back one by one, rewritten.

## Content

| Folder | Content |
|---|---|
| `Basic_SPICE/` | Symbols with SPICE fields: comparators, op-amps (single, dual, quad), logic gates, D-latch, 555, MOSFETs, trimmer, SSR… |
| `Basic_SPICE/Lib/` | The models I wrote myself (for now: the trimmer resistor) |
| `Basic_UTIL/` | Connectors, DC/DC converters, LED |
| `Basic.pretty/` | Two footprints (Bourns 3296Y trimmer, PMDE diode) |
| `Simulation_Exemple/` | The simulations I used for the TSAL: comparator, SCS window comparator, op-amp buffer, trimmer, initial conditions, the TSAL D-latch init |

## What is not here

- Vendor SPICE models and 3D models. You can still download them from the manufacturer if you need the exact ones.

## Related

- [Eymeric65/tsal](https://github.com/Eymeric65/tsal): the board these simulations were made for.
- [Eymeric65/keyboard-kicad-lib](https://github.com/Eymeric65/keyboard-kicad-lib): my other KiCad library, for keyboards.
