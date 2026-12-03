# Run a netlist in KiCad's own ngspice (the shared library inside the org.kicad.KiCad Flatpak,
# with XSPICE and PSpice compatibility, like KiCad's simulator) and write the vectors as JSON.
#
#   python3 ngspice.py in.cir out.json scale v(a) v(b) ...
#
# scale is the x vector: time, frequency, or the swept source (v-sweep, i-sweep).
# A complex vector (AC) is written as {"re": [...], "im": [...]}.
import ctypes, json, sys, os

cir, out, vecs = sys.argv[1], sys.argv[2], sys.argv[3:]
lib = ctypes.CDLL(os.environ.get("NGSPICE_LIB", "/app/lib/libngspice.so"))
log = []
PRINT = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_void_p)
STAT = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_void_p)
EXIT = ctypes.CFUNCTYPE(ctypes.c_int, ctypes.c_int, ctypes.c_bool, ctypes.c_bool, ctypes.c_int, ctypes.c_void_p)
pr = PRINT(lambda s, i, u: log.append(s.decode(errors="replace")) or 0)
st = STAT(lambda s, i, u: 0)
ex = EXIT(lambda *a: 0)
lib.ngSpice_Init(pr, st, ex, None, None, None, None)
cmd = lambda c: lib.ngSpice_Command(c.encode())
# what KiCad does: PSpice and LTspice syntax accepted, XSPICE code models loaded by spinit
cmd("set ngbehavior=psa")
cmd(f"source {cir}")
cmd("run")

class VI(ctypes.Structure):
    _fields_ = [("name", ctypes.c_char_p), ("type", ctypes.c_int), ("flags", ctypes.c_short),
                ("real", ctypes.POINTER(ctypes.c_double)), ("comp", ctypes.c_void_p), ("length", ctypes.c_int)]
lib.ngGet_Vec_Info.restype = ctypes.POINTER(VI)
res = {"errors": [l for l in log if "rror" in l][:10]}
for v in vecs:
    p = lib.ngGet_Vec_Info(v.encode())
    if not p:
        res[v] = None
        continue
    n = p.contents.length
    if p.contents.real:
        res[v] = [p.contents.real[i] for i in range(n)]
    else:  # complex: pairs of doubles
        c = ctypes.cast(p.contents.comp, ctypes.POINTER(ctypes.c_double))
        res[v] = {"re": [c[2*i] for i in range(n)], "im": [c[2*i+1] for i in range(n)]}
json.dump(res, open(out, "w"))
