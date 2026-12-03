// Side by side: our models against the vendor models they replace.
//
//   npm run compare                                 our models: KiCad's ngspice vs the browser one
//   npm run compare -- /path/to/vendor/models       and the vendor models too
//   npm run compare -- /path/to/vendor/models 555   only the cases whose id contains 555
//
// Vendor models can't be shared, so they are not in this repo: point this script at your own
// copy (the files of the 2024 library, or the ones downloaded from TI and Vishay). Each case is
// one test circuit, run three times:
//   - vendor model, in KiCad's ngspice (XSPICE, PSpice compatibility: what the simulator does)
//   - our model, in KiCad's ngspice
//   - our model, in the browser ngspice (eecircuit-engine)
// and drawn on the same plot, with a few numbers measured on each. The report is
// compare/out/index.html (not committed: it carries vendor results).
//
// KiCad's ngspice is the libngspice inside the org.kicad.KiCad Flatpak, driven by
// compare/ngspice.py. With a system ngspice library instead, set NGSPICE_LIB=/usr/lib64/libngspice.so.
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname, resolve } from 'node:path';
import { Simulation } from 'eecircuit-engine';

const ROOT = join(dirname(new URL(import.meta.url).pathname), '..');
const VENDOR = process.argv[2] && resolve(process.argv[2]);
if (VENDOR && !existsSync(VENDOR)) {
	console.error(`no folder ${VENDOR}\nusage: npm run compare [-- /path/to/vendor/models [case]]`);
	process.exit(2);
}
const OUT = join(ROOT, 'compare/out');
mkdirSync(OUT, { recursive: true });

// --- the three simulators ----------------------------------------------------------------------
function kicadNgspice(net, vecs, tag) {
	const cir = join(OUT, `${tag}.cir`), json = join(OUT, `${tag}.json`);
	writeFileSync(cir, net);
	const py = join(ROOT, 'compare/ngspice.py');
	const args = [py, cir, json, ...vecs];
	if (process.env.NGSPICE_LIB) execFileSync('python3', args, { stdio: 'pipe' });
	else execFileSync('flatpak', ['run', '--command=python3', `--filesystem=${ROOT}`, ...(VENDOR ? [`--filesystem=${VENDOR}`] : []), 'org.kicad.KiCad', ...args], { stdio: 'pipe' });
	const r = JSON.parse(readFileSync(json, 'utf8'));
	if (r.errors.length) console.warn(`  ${tag}: ${r.errors.join(' | ')}`);
	return r;
}
const sim = new Simulation();
await sim.start();
async function browserNgspice(net, vecs) {
	sim.setNetList(net);
	const r = await sim.runSim();
	const by = Object.fromEntries(r.data.map((d) => [d.name.toLowerCase(), d.values]));
	const out = {};
	vecs.forEach((v, i) => {
		const y = i === 0 ? r.data[0].values : by[v.toLowerCase()];
		if (!y) return (out[v] = null);
		out[v] = typeof y[0] === 'object' ? { re: y.map((c) => c.real), im: y.map((c) => c.img) } : y;
	});
	return out;
}
const ours = (f) => `.include ${join(ROOT, 'models', f)}`;
const inlineOurs = (net) => net.replace(/^\.include (\S+\/models\/\S+)$/gm, (_, f) => readFileSync(f, 'utf8'));
const vendor = (f) => `.include "${join(VENDOR, f)}"`;

// --- measurements ------------------------------------------------------------------------------
const cross = (x, y, level, x0 = -Infinity, dir = 0) => {
	for (let i = 1; i < y.length; i++) {
		if (x[i] < x0) continue;
		const up = y[i - 1] < level && y[i] >= level, down = y[i - 1] > level && y[i] <= level;
		if ((dir >= 0 && up) || (dir <= 0 && down)) return x[i - 1] + ((level - y[i - 1]) / (y[i] - y[i - 1])) * (x[i] - x[i - 1]);
	}
	return NaN;
};
/** Linear interpolation of y at x0. */
const interp = (x, y, x0) => {
	let i = x.findIndex((v) => v >= x0);
	if (i <= 0) return y[i < 0 ? y.length - 1 : 0];
	return y[i - 1] + ((x0 - x[i - 1]) / (x[i] - x[i - 1] || 1)) * (y[i] - y[i - 1]);
};
/** Every time y crosses level, either way. */
const edges = (x, y, level) => {
	const out = [];
	for (let i = 1; i < y.length; i++) if ((y[i - 1] - level) * (y[i] - level) < 0) out.push(x[i - 1] + ((level - y[i - 1]) / (y[i] - y[i - 1])) * (x[i] - x[i - 1]));
	return out;
};
const at = (x, y, x0) => {
	const i = x.findIndex((v) => v >= x0 - 1e-12);
	return y[i < 0 ? y.length - 1 : i];
};
// min and max without spreading (a fine transient has more points than the call stack allows)
const mn = (a) => a.reduce((m, v) => (v < m ? v : m), Infinity), mx = (a) => a.reduce((m, v) => (v > m ? v : m), -Infinity);
const db = (c) => c.re.map((r, i) => 20 * Math.log10(Math.hypot(r, c.im[i])));

// --- the cases ---------------------------------------------------------------------------------
// net(model) gets 'ours' or 'vendor' and returns the netlist. plots: [{y: vector, label}], with
// the x vector first in vecs. measure(r) returns [[label, value, unit]].
const CASES = [
	{
		id: 'comparator-delay', title: 'LM393LV: propagation delay, 10 mV overdrive', xunit: 'us', xscale: 1e6,
		vecs: ['time', 'v(out)', 'v(inp)'],
		net: (m) => `* comparator delay
${m === 'vendor' ? vendor('Comp_lm393lv.lib') : ours('comparators.lib')}
VCC vcc 0 5
VM inm 0 2.5
VP inp 0 PWL(0 2.49 4u 2.49 4.001u 2.51 10u 2.51 10.001u 2.49 16u 2.49)
${m === 'vendor' ? 'X1 inp inm vcc 0 out LM393LV' : 'X1 inp inm out vcc 0 LM393LV'}
RP vcc out 2.5k
CL out 0 15p
.tran 5n 16u
.end`,
		plots: [{ y: 'v(out)', label: 'out (V)' }],
		measure: (r) => [
			['tpd low to high', (cross(r.time, r['v(out)'], 2.5, 4e-6, 1) - 4e-6) * 1e9, 'ns'],
			['tpd high to low', (cross(r.time, r['v(out)'], 2.5, 10e-6, -1) - 10e-6) * 1e9, 'ns'],
			['VOL (2 mA pull-up)', at(r.time, r['v(out)'], 15e-6) * 1e3, 'mV'],
		],
	},
	{
		id: 'comparator-sink', title: 'LM393LV: output current vs output voltage (output on)', xunit: 'V', xscale: 1,
		vecs: ['v-sweep', 'i(vo)'],
		net: (m) => `* comparator output stage
${m === 'vendor' ? vendor('Comp_lm393lv.lib') : ours('comparators.lib')}
VCC vcc 0 5
VM inm 0 3
VP inp 0 2
${m === 'vendor' ? 'X1 inp inm vcc 0 out LM393LV' : 'X1 inp inm out vcc 0 LM393LV'}
VO o 0 0
RS o out 1m
.dc VO 0 5 0.02
.end`,
		plots: [{ y: 'i(vo)', label: 'sink current (A)', f: (v) => -v }],
		measure: (r) => [
			['current at 0.15 V', -at(r['v-sweep'], r['i(vo)'], 0.15) * 1e3, 'mA'],
			['current at 5 V (short)', -at(r['v-sweep'], r['i(vo)'], 5) * 1e3, 'mA'],
		],
	},
	{
		id: 'comparator-supply', title: 'LM393LV: output while the supply ramps up (10k pull-up to the supply)', xunit: 'ms', xscale: 1e3,
		vecs: ['time', 'v(out)', 'v(vcc)'],
		net: (m) => `* power-up
${m === 'vendor' ? vendor('Comp_lm393lv.lib') : ours('comparators.lib')}
VCC vcc 0 PWL(0 0 1m 5)
EM inm 0 vcc 0 0.6
EP inp 0 vcc 0 0.4
${m === 'vendor' ? 'X1 inp inm vcc 0 out LM393LV' : 'X1 inp inm out vcc 0 LM393LV'}
RP vcc out 10k
.tran 1u 1m
.end`,
		plots: [{ y: 'v(out)', label: 'out (V)' }, { y: 'v(vcc)', label: 'supply (V)', ref: true }],
		measure: (r) => [['supply where the output pulls low', at(r.time, r['v(vcc)'], cross(r.time, r['v(vcc)'].map((s, i) => s - r['v(out)'][i]), 0.5, 0, 1)), 'V']],
	},
	{
		id: 'opamp-step', title: 'TLV9062: follower, 1 V to 4 V step, 10k load', xunit: 'us', xscale: 1e6,
		vecs: ['time', 'v(out)'],
		net: (m) => `* follower step
${m === 'vendor' ? vendor('OpAmp_tlv9062.lib') : ours('opamps.lib')}
VCC vcc 0 5
VIN in 0 PWL(0 1 1u 1 1.001u 4 3u 4 3.001u 1 5u 1)
${m === 'vendor' ? 'X1 in out vcc 0 out TLV9062' : 'X1 in out out vcc 0 TLV9061'}
RL out 0 10k
.tran 2n 5u
.end`,
		plots: [{ y: 'v(out)', label: 'out (V)' }],
		measure: (r) => {
			const t10 = cross(r.time, r['v(out)'], 1.3, 1e-6, 1), t90 = cross(r.time, r['v(out)'], 3.7, 1e-6, 1);
			return [
				['slew rate (rising)', 2.4 / (t90 - t10) / 1e6, 'V/us'],
				['overshoot', (mx(r['v(out)']) - 4) * 1e3, 'mV'],
			];
		},
	},
	{
		id: 'opamp-small-step', title: 'TLV9062: follower, 100 mV step, 10k load, 10 pF and 100 pF (datasheet figure 6-23: about 8 % and 32 % overshoot)', xunit: 'us', xscale: 1e6,
		vecs: ['time', 'v(o1)', 'v(o2)'],
		net: (m) => `* small-signal step, +-2.75 V like the datasheet
${m === 'vendor' ? vendor('OpAmp_tlv9062.lib') : ours('opamps.lib')}
VP vcc 0 2.75
VN vee 0 -2.75
VIN in 0 PWL(0 -50m 1u -50m 1.001u 50m 3u 50m)
${m === 'vendor' ? 'X1 in o1 vcc vee o1 TLV9062\nX2 in o2 vcc vee o2 TLV9062' : 'X1 in o1 o1 vcc vee TLV9061\nX2 in o2 o2 vcc vee TLV9061'}
RL1 o1 0 10k
CL1 o1 0 10p
RL2 o2 0 10k
CL2 o2 0 100p
.tran 1n 3u
.end`,
		plots: [{ y: 'v(o1)', label: 'out, 10 pF (V)' }, { y: 'v(o2)', label: 'out, 100 pF (V)' }],
		measure: (r) => [
			['overshoot, 10 pF', ((mx(r['v(o1)']) - 0.05) / 0.1) * 100, '%'],
			['overshoot, 100 pF', ((mx(r['v(o2)']) - 0.05) / 0.1) * 100, '%'],
		],
	},
	{
		id: 'opamp-ac', title: 'TLV9062: open-loop gain', xunit: 'Hz', xscale: 1, xlog: true,
		vecs: ['frequency', 'v(out)'],
		net: (m) => `* open loop gain, DC loop closed through a huge RC
${m === 'vendor' ? vendor('OpAmp_tlv9062.lib') : ours('opamps.lib')}
VCC vcc 0 5
VB b 0 2.5 AC 1
${m === 'vendor' ? 'X1 b fb vcc 0 out TLV9062' : 'X1 b fb out vcc 0 TLV9061'}
RF out fb 1G
CF fb 0 1
RL out 0 10k
.ac dec 20 10 100meg
.end`,
		plots: [{ y: 'v(out)', label: 'gain (dB)', f: 'db' }],
		measure: (r) => {
			const g = db(r['v(out)']);
			return [
				['gain at 100 Hz', at(r.frequency, g, 100), 'dB'],
				['unity-gain frequency', cross(r.frequency, g, 0, 0, -1) / 1e6, 'MHz'],
			];
		},
	},
	{
		id: 'opamp-swing', title: 'TLV9062: output voltage vs load current (output driven high)', xunit: 'mA', xscale: 1e3,
		vecs: ['i-sweep', 'v(out)'],
		net: (m) => `* output drive
${m === 'vendor' ? vendor('OpAmp_tlv9062.lib') : ours('opamps.lib')}
VCC vcc 0 5
VP p 0 4
VM m 0 1
${m === 'vendor' ? 'X1 p m vcc 0 out TLV9062' : 'X1 p m out vcc 0 TLV9061'}
RL out 0 100k
IL out 0 0
.dc IL 0 60m 0.5m
.end`,
		plots: [{ y: 'v(out)', label: 'out (V)' }],
		measure: (r) => [
			['out at 1 mA', at(r['i-sweep'], r['v(out)'], 1e-3), 'V'],
			['out at 20 mA', at(r['i-sweep'], r['v(out)'], 20e-3), 'V'],
		],
	},
	...[
		['SN74AHCT1G00', 'NAND_SN74AHCT1G00.lib', 'SN74AHCT1G00', 5],
		['SN74AHCT1G02', 'NOR_SN74AHCT1G02.lib', 'SN74AHCT1G02', 0],
		['SN74AHCT1G32', 'OR_SN74AHCT1G32.lib', 'SN74AHCT1G32', 0],
		['SN74AHCT1G86', 'XOR_SN74AHCT1G86.lib', 'SN74AHCT1G86', 5],
		['SN74AHCT1G08', 'AND_SN74AHC1G08.lib', 'SN74AHC1G08', 5],
	].map(([part, file, vname, b]) => ({
		id: `gate-${part}`, title: `${part}: A sweeps 0 to 5 V and back with B at ${b} V, then B toggles (15 pF)${vname !== part ? ` (vendor file is the ${vname}, not AHCT)` : ''}`, xunit: 'us', xscale: 1e6,
		vecs: ['time', 'v(y)', 'v(a)', 'v(b)'],
		net: (m) => `* gate
${m === 'vendor' ? vendor(file) : ours('logic.lib')}
VCC vcc 0 5
VA a 0 PWL(0 0 2u 5 4u 0 4.5u 0 4.501u ${b})
VB b 0 PWL(0 ${b} 5u ${b} 5.001u ${5 - b} 5.5u ${5 - b} 5.501u ${b} 6u ${b})
${m === 'vendor' ? `X1 y a b vcc 0 ${vname}` : `X1 a b 0 y vcc ${part}`}
CL y 0 15p
.tran 1n 6u 0 0.05n
.end`,
		plots: [{ y: 'v(y)', label: 'Y (V)' }, { y: 'v(a)', label: 'A (V)', ref: true }],
		measure: (r) => [
			['A threshold, rising (A where Y switches)', at(r.time, r['v(a)'], cross(r.time, r['v(y)'], 2.5, 1.6e-6)), 'V'],
			['A threshold, falling', at(r.time, r['v(a)'], cross(r.time, r['v(y)'], 2.5, 2.1e-6)), 'V'],
			['tpd, B toggles at 5 us', (cross(r.time, r['v(y)'], 2.5, 5e-6) - 5e-6) * 1e9, 'ns'],
		],
	})),
	{
		id: 'dff', title: 'SN74HCS72: PRE, CLR, then falling clock edges with D = 0, 1, 0 (50 pF)', xunit: 'us', xscale: 1e6,
		vecs: ['time', 'v(q)', 'v(qn)', 'v(clk)', 'v(d)'],
		net: (m) => `* flip-flop
${m === 'vendor' ? vendor('BD_SN74HCS72.lib') : ours('logic.lib')}
VCC vcc 0 5
VPRE pre 0 PWL(0 0 2u 0 2.001u 5 4u 5 4.001u 0 5u 0 5.001u 5)
VCLR clr 0 PWL(0 5 2u 5 2.001u 0 5u 0 5.001u 5)
VCLK clk 0 PWL(0 5 6u 5 6.001u 0 7u 0 7.001u 5 8u 5 8.001u 0 9u 0 9.001u 5 10u 5 10.001u 0 11u 0)
VD d 0 PWL(0 5 5.5u 5 5.501u 0 6.5u 0 6.501u 5 9.5u 5 9.501u 0 11u 0)
${m === 'vendor' ? 'X1 d clk clr pre q qn vcc 0 SN74HCS72' : 'X1 clr d clk pre q qn 0 qn2 q2 vcc vcc vcc vcc vcc SN74HCS72'}
CL1 q 0 50p
CL2 qn 0 50p
.tran 1n 11u 0 0.05n
.end`,
		plots: [{ y: 'v(q)', label: 'Q (V)' }, { y: 'v(qn)', label: '/Q (V)' }, { y: 'v(clk)', label: 'CLK (V)', ref: true }],
		measure: (r) => [
			['Q /Q with PRE low', `${+(at(r.time, r['v(q)'], 1.5e-6) > 2.5)}${+(at(r.time, r['v(qn)'], 1.5e-6) > 2.5)}`, ''],
			['Q /Q with CLR low', `${+(at(r.time, r['v(q)'], 3.5e-6) > 2.5)}${+(at(r.time, r['v(qn)'], 3.5e-6) > 2.5)}`, ''],
			['Q /Q with both low', `${+(at(r.time, r['v(q)'], 4.5e-6) > 2.5)}${+(at(r.time, r['v(qn)'], 4.5e-6) > 2.5)}`, ''],
			['Q after the edges at 6, 8, 10 us', [6.5, 8.5, 10.5].map((t) => +(at(r.time, r['v(q)'], t * 1e-6) > 2.5)).join(''), ''],
			['tpd CLK to Q', (cross(r.time, r['v(q)'], 2.5, 7.9e-6, 1) - cross(r.time, r['v(clk)'], 2.5, 7.9e-6, -1)) * 1e9, 'ns'],
		],
	},
	{
		id: '555', title: 'TLC555: astable, RA = RB = 10k, C = 10 nF', xunit: 'ms', xscale: 1e3,
		vecs: ['time', 'v(out)', 'v(tr)'],
		net: (m) => `* astable
${m === 'vendor' ? vendor('555_TLC555.LIB') : ours('timers.lib')}
VCC vcc 0 5
${m === 'vendor' ? 'X1 tr ctrl tr vcc out dis vcc 0 TLC555' : 'X1 0 tr out vcc ctrl tr dis vcc TLC555'}
RA vcc dis 10k
RB dis tr 10k
C1 tr 0 10n
CC ctrl 0 10n
RL out 0 10k
.tran 200n 5m
.end`,
		plots: [{ y: 'v(out)', label: 'out (V)' }, { y: 'v(tr)', label: 'capacitor (V)' }],
		measure: (r) => {
			const t1 = cross(r.time, r['v(out)'], 2.5, 3e-3, 1), t2 = cross(r.time, r['v(out)'], 2.5, t1 + 1e-6, -1), t3 = cross(r.time, r['v(out)'], 2.5, t2 + 1e-6, 1);
			return [
				['frequency', 1 / (t3 - t1) / 1e3, 'kHz'],
				['duty cycle', ((t2 - t1) / (t3 - t1)) * 100, '%'],
				['capacitor low / high', `${mn(r['v(tr)'].slice(-2000)).toFixed(2)} / ${mx(r['v(tr)'].slice(-2000)).toFixed(2)}`, 'V'],
			];
		},
	},
	...[
		['SQ2348ES', 'NMOS_SQ2348ES_PS Rev A.LIB', 1],
		['Si2343CDS', 'PMOS_si2343cds_ps Rev B.lib', -1],
	].flatMap(([part, file, s]) => [
		{
			id: `mos-${part}-transfer`, title: `${part}: drain current vs gate voltage, |VDS| = 5 V`, xunit: 'V', xscale: s,
			vecs: ['v-sweep', 'i(vd)'],
			net: (m) => `* transfer
${m === 'vendor' ? vendor(file) : ours('mosfets.lib')}
VG g 0 0
VD d 0 ${5 * s}
${m === 'vendor' ? `X1 d g 0 ${part}` : `X1 g 0 d ${part}`}
.dc VG 0 ${4 * s} ${0.02 * s}
.end`,
			plots: [{ y: 'i(vd)', label: '|ID| (A)', f: (v) => Math.abs(v) }],
			measure: (r) => [
				['|VGS| at 250 uA', cross(r['v-sweep'].map(Math.abs), r['i(vd)'].map(Math.abs), 250e-6, 0, 1), 'V'],
				['|ID| at |VGS| = 3 V', Math.abs(at(r['v-sweep'].map(Math.abs), r['i(vd)'], 3)), 'A'],
			],
		},
		{
			id: `mos-${part}-output`, title: `${part}: drain current vs drain voltage, |VGS| = 2.5, 4.5 and 10 V (shows RDS(on))`, xunit: 'V', xscale: s,
			vecs: ['v-sweep', 'i(vd1)', 'i(vd2)', 'i(vd3)'],
			net: (m) => `* output
${m === 'vendor' ? vendor(file) : ours('mosfets.lib')}
VG1 g1 0 ${2.5 * s}
VG2 g2 0 ${4.5 * s}
VG3 g3 0 ${10 * s}
VD d 0 0
VD1 d d1 0
VD2 d d2 0
VD3 d d3 0
${[1, 2, 3].map((k) => (m === 'vendor' ? `X${k} d${k} g${k} 0 ${part}` : `X${k} g${k} 0 d${k} ${part}`)).join('\n')}
.dc VD 0 ${1 * s} ${0.01 * s}
.end`,
			plots: [1, 2, 3].map((k) => ({ y: `i(vd${k})`, label: `|ID| (A) at ${[2.5, 4.5, 10][k - 1]} V`, f: (v) => Math.abs(v) })),
			measure: (r) => [2, 3].map((k) => [`RDS(on) at |VGS| = ${[2.5, 4.5, 10][k - 1]} V, 0.1 V`, (0.1 / Math.abs(at(r['v-sweep'].map(Math.abs), r[`i(vd${k})`], 0.1))) * 1e3, 'mohm']),
		},
	]),
];

// --- the examples, 2024 against now -----------------------------------------------------------
// With vendor models: each example as it was in the first commit (old schematic, old symbols,
// vendor models) against the example now. The old schematic comes from git (main's first commit),
// its ${SP_BASIC}\x.lib paths are pointed at the vendor folder, and kicad-cli exports it.
const FIRST = execFileSync('git', ['rev-list', '--max-parents=0', 'HEAD'], { cwd: ROOT }).toString().trim().split('\n')[0];
const OLD = 'Simulation_Exemple/SPICE_simulation';
function kicadCli(args, cwd) {
	for (const [cmd, a] of [['kicad-cli', args], ['flatpak', ['run', '--command=kicad-cli', `--filesystem=${ROOT}`, ...(VENDOR ? [`--filesystem=${VENDOR}`] : []), 'org.kicad.KiCad', ...args]]]) {
		try {
			return execFileSync(cmd, a, { cwd, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
		} catch (e) {
			if (e.code !== 'ENOENT') throw new Error(`${cmd}: ${e.stderr ?? e.message}`);
		}
	}
	throw new Error('kicad-cli not found');
}
function analysis(text) {
	if (text.trimStart().startsWith('{')) return JSON.parse(text).tabs?.[0]?.commands?.[0] ?? '';
	return text.split(/\r?\n/)[3]?.split('{return}')[0] ?? '';
}
function oldExample(name) {
	const dir = join(OUT, 'old');
	mkdirSync(dir, { recursive: true });
	const sch = execFileSync('git', ['show', `${FIRST}:${OLD}/${name}.kicad_sch`], { cwd: ROOT }).toString()
		.replace(/\$\{SP_BASIC\}\\\\/g, `${VENDOR}/`);
	writeFileSync(join(dir, `${name}.kicad_sch`), sch);
	const cir = join(dir, `${name}.cir`);
	kicadCli(['sch', 'export', 'netlist', '--format', 'spice', '-o', cir, join(dir, `${name}.kicad_sch`)], dir);
	const wbk = execFileSync('git', ['show', `${FIRST}:${OLD}/${name}.wbk`], { cwd: ROOT }).toString();
	const net = readFileSync(cir, 'utf8').replace(/^\.end\s*$/m, `${analysis(wbk)}\n.end`);
	writeFileSync(cir, net);
	return net;
}
if (VENDOR) {
	for (const name of ['Comparator', 'SCS_Dual_comparator', 'Buffer_OPamp', 'Trimmer_resistor', 'Initial_condition', 'D-Latch_TSAL']) {
		const now = readFileSync(join(ROOT, 'examples/netlists', `${name}.cir`), 'utf8');
		// every net of the schematic: /label, or Net-(...) when it has no label
		const nodes = [...new Set(now.split('\n').filter((l) => /^[A-Z]/i.test(l) && !l.startsWith('.')).flatMap((l) => l.split(/\s+/).slice(1).filter((t) => /^(\/|Net-)/.test(t))))].sort();
		CASES.push({
			id: `example-${name}`, title: `Example ${name}: the 2024 version (vendor models) against now`, xunit: 's', xscale: 1,
			vecs: ['time', ...nodes.map((n) => `v(${n})`)],
			net: (m) => (m === 'vendor' ? oldExample(name) : now.replace(/^\.include (models\/\S+)$/gm, `.include ${ROOT}/$1`)),
			plots: nodes.map((n) => ({ y: `v(${n})`, label: `${n} (V)` })),
			measure: (r) => nodes.map((n) => [`${n} at the end`, r[`v(${n})`].at(-1), 'V']),
			// how far 2024 and now are apart, over the whole run. For a net that switches (swings
			// more than 2 V), the gap in volts means nothing: compare when its edges happen instead.
			gap: (runs) => nodes.map((n) => {
				const a = runs.vendor, b = runs.ours;
				if (a?.error || b?.error || !a[`v(${n})`] || !b[`v(${n})`]) return [n, '—', '—'];
				const ya = a[`v(${n})`], yb = b[`v(${n})`];
				const swing = mx(ya) - mn(ya);
				if (swing > 2) {
					const mid = mn(ya) + swing / 2;
					const ea = edges(a.time, ya, mid), eb = edges(b.time, yb, mid);
					if (ea.length !== eb.length) return [n, `${ea.length} edges in 2024, ${eb.length} now`, ''];
					const shifts = ea.map((t, i) => Math.abs(t - eb[i]));
					return [n, `${ea.length} edges, same order`, `edges at most ${fmt(mx([0, ...shifts]) * 1e3)} ms apart`];
				}
				let worst = 0, when = 0;
				for (let i = 0; i < a.time.length; i++) {
					const d = Math.abs(ya[i] - interp(b.time, yb, a.time[i]));
					if (d > worst) (worst = d), (when = a.time[i]);
				}
				return [n, `largest gap ${fmt(worst)} V`, `at ${fmt(when)} s`];
			}),
		});
	}
}

// --- run ---------------------------------------------------------------------------------------
const only = process.argv[3];
const results = [];
let mismatches = 0;
for (const c of CASES) {
	if (only && !c.id.includes(only)) continue;
	console.log(c.id);
	const runs = {};
	if (VENDOR) {
		try {
			c.vendorNet = c.net('vendor');
			runs.vendor = kicadNgspice(c.vendorNet, c.vecs, `${c.id}-vendor`);
		} catch (e) {
			runs.vendor = { error: String(e.stderr ?? e.message).slice(0, 300) };
		}
	}
	try {
		runs.ours = kicadNgspice(c.net('ours'), c.vecs, `${c.id}-ours`);
	} catch (e) {
		runs.ours = { error: String(e.stderr ?? e.message).slice(0, 300) };
	}
	try {
		runs.browser = await browserNgspice(inlineOurs(c.net('ours')), c.vecs);
	} catch (e) {
		runs.browser = { error: String(e.message).slice(0, 300) };
	}
	// the AC scale comes back complex: keep the real part
	for (const r of Object.values(runs)) if (r[c.vecs[0]]?.re) r[c.vecs[0]] = r[c.vecs[0]].re;
	const meas = {};
	for (const [k, r] of Object.entries(runs)) {
		const ok = !r.error && c.vecs.every((v) => r[v]);
		if (!ok && !r.error) r.error = `missing vectors: ${c.vecs.filter((v) => !r[v]).join(', ')}`;
		try {
			meas[k] = ok ? c.measure(r) : null;
		} catch (e) {
			meas[k] = null;
		}
	}
	// our model must give the same numbers in both simulators: KiCad runs it in one, the lab in
	// the other. A gap here is a bug in the model (like a parameter name ngspice reserves in
	// PSpice mode), not a modelling choice.
	// (3 %, and 1 mV for a voltage: a node that has discharged to a few mV doesn't count)
	const gaps = (meas.ours ?? []).filter(([, v, unit], i) => {
		const w = meas.browser?.[i]?.[1];
		if (typeof v === 'number' && Number.isNaN(v) && Number.isNaN(w)) return false;
		return typeof v === 'number' ? !(Math.abs(v - w) <= 0.03 * Math.max(Math.abs(v), Math.abs(w)) + (unit === 'V' ? 1e-3 : 1e-9)) : String(v) !== String(w);
	}).map(([label]) => label);
	if (!meas.ours || !meas.browser) gaps.push('a simulation failed');
	if (gaps.length) {
		mismatches++;
		console.log(`  ✗ KiCad and browser differ: ${gaps.join(', ')}`);
	}
	results.push({ c, runs, meas, gaps });
}

// --- report ------------------------------------------------------------------------------------
const COLORS = { vendor: '#d1495b', ours: '#2e86ab', browser: '#f4a259' };
const NAMES = { vendor: 'vendor model, KiCad ngspice', ours: 'our model, KiCad ngspice', browser: 'our model, browser ngspice' };
const fmt = (v) => (typeof v === 'number' ? (Number.isFinite(v) ? +v.toPrecision(3) : '—') : v ?? '—');

function plot(c, p, runs) {
	const W = 640, H = 220, L = 56, B = 28, T = 10, R = 10;
	const series = Object.entries(runs).filter(([, r]) => !r.error).map(([k, r]) => {
		let y = r[p.y];
		y = p.f === 'db' ? db(y) : p.f ? y.map(p.f) : y;
		const x = r[c.vecs[0]].map((v) => v * c.xscale);
		return { k, x, y };
	});
	if (!series.length) return '';
	const xs = series.flatMap((s) => s.x), ys = series.flatMap((s) => s.y).filter(Number.isFinite);
	const lx = (v) => (c.xlog ? Math.log10(v) : v);
	const x0 = mn(xs.map(lx)), x1 = mx(xs.map(lx));
	let y0 = mn(ys), y1 = mx(ys);
	if (y1 - y0 < 1e-12) (y0 -= 1), (y1 += 1);
	const X = (v) => L + ((lx(v) - x0) / (x1 - x0 || 1)) * (W - L - R), Y = (v) => H - B - ((v - y0) / (y1 - y0)) * (H - B - T);
	const path = (s) => {
		const step = Math.max(1, Math.floor(s.x.length / 1500));
		let d = '';
		for (let i = 0; i < s.x.length; i += step) if (Number.isFinite(s.y[i])) d += `${d ? 'L' : 'M'}${X(s.x[i]).toFixed(1)},${Y(s.y[i]).toFixed(1)}`;
		return d;
	};
	const dash = { vendor: '', ours: '6 3', browser: '2 3' };
	const ticks = [0, 0.25, 0.5, 0.75, 1];
	return `<figure><figcaption>${p.label}${p.ref ? ' (stimulus)' : ''}, against ${c.vecs[0] === 'time' ? 'time' : c.vecs[0] === 'frequency' ? 'frequency' : 'the swept source'} (${c.xunit})</figcaption><svg viewBox="0 0 ${W} ${H}" width="${W}">
<rect x="${L}" y="${T}" width="${W - L - R}" height="${H - B - T}" fill="none" stroke="#ccc"/>
${ticks.map((t) => { const v = y0 + t * (y1 - y0); return `<text x="${L - 4}" y="${Y(v) + 4}" text-anchor="end">${fmt(v)}</text><line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="#eee"/>`; }).join('')}
${ticks.map((t) => { const v = c.xlog ? 10 ** (x0 + t * (x1 - x0)) : x0 + t * (x1 - x0); return `<text x="${X(v)}" y="${H - 8}" text-anchor="middle">${fmt(v)}</text>`; }).join('')}
${series.map((s) => `<path d="${path(s)}" fill="none" stroke="${COLORS[s.k]}" stroke-width="${s.k === 'vendor' ? 2.5 : 1.5}" stroke-dasharray="${dash[s.k]}"/>`).join('\n')}
</svg></figure>`;
}

const html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>kicad-sim-lib: our models vs vendor models</title>
<style>body{font:14px/1.45 system-ui,sans-serif;max-width:1100px;margin:2em auto;padding:0 1em;color:#222}
h2{margin-top:2.2em;border-top:1px solid #ddd;padding-top:1em}svg{font:11px system-ui;max-width:100%;height:auto}
figure{margin:.5em 0}figcaption{font-weight:600;font-size:12px}table{border-collapse:collapse;margin:.6em 0}
td,th{border:1px solid #ddd;padding:3px 8px;text-align:right}td:first-child,th:first-child{text-align:left}
.key span{display:inline-block;margin-right:1.4em}.err{color:#b00;font-family:monospace;font-size:12px;white-space:pre-wrap}
details pre{background:#f6f6f6;padding:.6em;font-size:12px;overflow:auto}</style></head><body>
<h1>Our models vs the vendor models</h1>
<p>Generated by <code>npm run compare</code> on ${new Date().toISOString().slice(0, 16).replace('T', ' ')}, ${VENDOR ? `vendor models from <code>${VENDOR}</code>` : 'without vendor models'}.
Same test circuit, ${VENDOR ? 'three runs. Where the solid red line is hidden under the blue dashes, the behaviour is the same' : 'two runs: they must be on top of each other'}.
${mismatches ? `<p class="err">${mismatches} case(s) where our model differs between KiCad's ngspice and the browser one.</p>` : "<p>Our models give the same numbers in KiCad's ngspice and in the browser one.</p>"}</p>
<p class="key">${Object.keys(COLORS).map((k) => `<span><svg width="30" height="8"><line x1="0" x2="30" y1="4" y2="4" stroke="${COLORS[k]}" stroke-width="2.5" stroke-dasharray="${{ vendor: '', ours: '6 3', browser: '2 3' }[k]}"/></svg> ${NAMES[k]}</span>`).join('')}</p>
<p>Contents: ${results.map(({ c }) => `<a href="#${c.id}">${c.id}</a>`).join(' · ')}</p>
${results.map(({ c, runs, meas, gaps }) => `<h2 id="${c.id}">${c.title}</h2>
${gaps.length ? `<p class="err">KiCad and browser differ: ${gaps.join(', ')}</p>` : ''}
${Object.entries(runs).filter(([, r]) => r.error).map(([k, r]) => `<p class="err">${NAMES[k]}: ${r.error}</p>`).join('')}
<table><tr><th></th>${Object.keys(runs).map((k) => `<th style="color:${COLORS[k]}">${NAMES[k]}</th>`).join('')}</tr>
${(meas.ours ?? meas.vendor ?? meas.browser ?? []).map(([label, , unit], i) => `<tr><td>${label}${unit ? ` (${unit})` : ''}</td>${Object.keys(runs).map((k) => `<td>${fmt(meas[k]?.[i]?.[1])}</td>`).join('')}</tr>`).join('')}
</table>
${c.gap ? `<table><tr><th>net</th><th>2024 vs now</th><th></th></tr>${c.gap(runs).map(([n, d, t]) => `<tr><td>${n}</td><td>${fmt(d)}</td><td>${fmt(t)}</td></tr>`).join('')}</table>` : ''}
${c.plots.map((p) => plot(c, p, runs)).join('')}
<details><summary>netlists</summary>${c.vendorNet ? `<pre>${c.vendorNet.replace(/</g, '&lt;')}</pre>` : ''}<pre>${c.net('ours').replace(/</g, '&lt;')}</pre></details>`).join('\n')}
</body></html>`;
writeFileSync(join(OUT, 'index.html'), html);
for (const f of results.flatMap(({ c }) => ['vendor', 'ours'].flatMap((k) => [`${c.id}-${k}.cir`, `${c.id}-${k}.json`]))) rmSync(join(OUT, f), { force: true });
console.log(`\n${join(OUT, 'index.html')}`);
console.log(mismatches ? `${mismatches} case(s) differ between KiCad's ngspice and the browser one` : "our models: KiCad's ngspice and the browser one agree");
process.exit(mismatches ? 1 : 0);
