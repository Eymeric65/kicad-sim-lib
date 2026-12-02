# Point the symbols (and the examples' placed parts) at this repo's models, with pin maps that
# follow each symbol's real pinout. Run from the repo root: python3 scripts/set-sim-fields.py
import re, glob

G = "1=a 2=b 3=gnd 4=y 5=vcc"
MAP = {
    "Comparator":        ("comparators.lib", "LM393LV",      "1=inp 2=gnd 3=inm 4=out 5=vcc", None),
    "Comparator_Dual":   ("comparators.lib", "LM393LV_DUAL", "1=out1 2=inm1 3=inp1 4=gnd 5=inp2 6=inm2 7=out2 8=vcc", None),
    "Comparator_Quad":   ("comparators.lib", "LM339LV_QUAD", "1=out2 2=out1 3=vcc 4=inm1 5=inp1 6=inm2 7=inp2 8=inm3 9=inp3 10=inm4 11=inp4 12=gnd 13=out4 14=out3", None),
    "Opamp":             ("opamps.lib", "TLV9061", "1=inp 2=vee 3=inm 4=out 5=vcc", None),
    "Opamp_Dual":        ("opamps.lib", "TLV9062", "1=out1 2=inm1 3=inp1 4=vee 5=inp2 6=inm2 7=out2 8=vcc", None),
    "Opamp_Quad":        ("opamps.lib", "TLV9064", "1=out1 2=inm1 3=inp1 4=vcc 5=inp2 6=inm2 7=out2 8=out3 9=inm3 10=inp3 11=vee 12=inp4 13=inm4 14=out4", None),
    "Gate AND SN74AHCT1G08DBVR":  ("logic.lib", "SN74AHCT1G08", G, None),
    "Gate NAND SN74AHCT1G00DBVR": ("logic.lib", "SN74AHCT1G00", G, None),
    "Gate NOR SN74AHCT1G02DBVR":  ("logic.lib", "SN74AHCT1G02", G, None),
    "Gate OR SN74AHCT1G32DBVR":   ("logic.lib", "SN74AHCT1G32", G, None),
    "Gate XOR SN74AHCT1G86DBVR":  ("logic.lib", "SN74AHCT1G86", G, None),
    "D-Latch SN74HCS72QDRQ1": ("logic.lib", "SN74HCS72", "1=clr1 2=d1 3=clk1 4=pre1 5=q1 6=qn1 7=gnd 8=qn2 9=q2 10=pre2 11=clk2 12=d2 13=clr2 14=vcc", None),
    "Timer 555 LM555CMX_NOPB": ("timers.lib", "LM555", "1=gnd 2=trig 3=out 4=reset 5=ctrl 6=thres 7=disch 8=vcc", None),
    "NMOS SQ2348ES-T1_GE3":  ("mosfets.lib", "SQ2348ES", "1=g 2=s 3=d", None),
    "PMOS SI2343CDS-T1-GE3": ("mosfets.lib", "Si2343CDS", "1=g 2=s 3=d", None),
    "Trimmer Resistor 3296Y-1-223LF": ("passives.lib", "TRIMMER", "1=CCW 2=Wiper 3=CW", "Rtot=22k Part=0.5"),
}

def set_prop(block, key, value):
    pat = re.compile(r'(\(property "%s" ")([^"]*)(")' % re.escape(key))
    if pat.search(block):
        return pat.sub(lambda m: m.group(1) + value + m.group(3), block, count=1)
    return block

def apply(block, name, libdir):
    if name not in MAP:
        return block
    lib, model, pins, params = MAP[name]
    for k, v in (("Sim.Device", "SUBCKT"), ("Sim.Library", f"{libdir}/{lib}"), ("Sim.Name", model), ("Sim.Pins", pins)):
        block = set_prop(block, k, v)
    if params and not libdir.startswith(".."):  # an example keeps its own values
        block = set_prop(block, "Sim.Params", params)
    return block

# 1. the symbol library: one block per top-level symbol
p = "symbols/Basic_SPICE.kicad_sym"
s = open(p, encoding="utf-8", newline="").read()
parts = re.split(r'(?=\n  \(symbol ")', s)
out = [parts[0]] + [apply(b, re.match(r'\n  \(symbol "([^"]+)"', b).group(1), "${KICAD_SIM_LIB}/models") for b in parts[1:]]
open(p, "w", encoding="utf-8", newline="").write("".join(out))

# 2. the examples (KiCad 8 files, tab-indented): the placed parts, not the cached lib_symbols
for p in glob.glob("examples/*.kicad_sch"):
    s = open(p, encoding="utf-8", newline="").read()
    chunks = re.split(r'(?=\n\t\(symbol\r?\n\t\t\(lib_id ")', s)
    res = []
    for c in chunks:
        m = re.match(r'\n\t\(symbol\r?\n\t\t\(lib_id "Basic_SPICE:([^"]+)"\)', c)
        res.append(apply(c, m.group(1), "../models") if m else c)
    s = "".join(res)
    # and KiCad's cached copy of each symbol, in lib_symbols
    chunks = re.split(r'(?=\n\t\t\(symbol "Basic_SPICE:)', s)
    res = []
    for c in chunks:
        m = re.match(r'\n\t\t\(symbol "Basic_SPICE:([^"]+)"', c)
        res.append(apply(c, m.group(1), "../models") if m else c)
    open(p, "w", encoding="utf-8", newline="").write("".join(res))
print("done")
