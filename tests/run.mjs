// Every model against its datasheet, in the ngspice compiled to WebAssembly (eecircuit-engine):
// the same simulator as the browser, and a plain ngspice behaves the same.
//
//   npm test             run everything, write tests/REPORT.md, fail if a check is off
//   npm test -- logic    only the tests whose name contains "logic"
//
// A test is a netlist (".include models/x.lib" is inlined: the WASM ngspice has no file system)
// and checks: a value measured on the result, the datasheet value, and how far it may be.
import { readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { Simulation } from 'eecircuit-engine';

const ROOT = join(dirname(new URL(import.meta.url).pathname), '..');
const inline = (net) => net.replace(/^\.include\s+(\S+)\s*$/gm, (_, f) => readFileSync(join(ROOT, f), 'utf8'));

const sim = new Simulation();
await sim.start();

async function run(net) {
	sim.setNetList(inline(net));
	const r = await sim.runSim();
	const err = sim.getError().filter((e) => e && /error/i.test(e));
	if (err.length) throw new Error(err.join(' | '));
	const v = Object.fromEntries(r.data.map((d) => [d.name.toLowerCase(), d.values]));
	return { ...r, v, x: r.data[0].values };
}

// Helpers on a transient result.
const at = (r, name, t) => {
	const i = r.x.findIndex((x) => x >= t);
	return r.v[name][i < 0 ? r.x.length - 1 : i];
};
/** First time after t0 where name crosses level (rising or falling). */
const cross = (r, name, level, t0 = 0, dir = 0) => {
	const y = r.v[name];
	for (let i = 1; i < y.length; i++) {
		if (r.x[i] < t0) continue;
		const up = y[i - 1] < level && y[i] >= level, down = y[i - 1] > level && y[i] <= level;
		if ((dir >= 0 && up) || (dir <= 0 && down)) return r.x[i - 1] + ((level - y[i - 1]) / (y[i] - y[i - 1])) * (r.x[i] - r.x[i - 1]);
	}
	return NaN;
};
const mag = (c) => Math.hypot(c.real, c.img);

const TESTS = [];
const test = (name, fn) => TESTS.push({ name, fn });

// ------------------------------------------------------------------------------------------------
test('comparator LM393LV', async () => {
	// Datasheet conditions: 5 V, VCM = 2.5 V, 10 mV overdrive, RP = 2.5k, CL = 15 pF.
	const r = await run(`* comparator delay
.include models/comparators.lib
VCC vcc 0 5
VM inm 0 2.5
VP inp 0 PWL(0 2.49 4u 2.49 4.001u 2.51 10u 2.51 10.001u 2.49 16u 2.49)
X1 inp inm out vcc 0 LM393LV
RP vcc out 2.5k
CL out 0 15p
.tran 5n 16u
.end`);
	const tLH = cross(r, 'v(out)', 2.5, 4e-6, 1) - 4e-6;
	const tHL = cross(r, 'v(out)', 2.5, 10e-6, -1) - 10e-6;
	const s = await run(`* comparator output
.include models/comparators.lib
VCC vcc 0 5
VM inm 0 3
VP inp 0 2
X1 inp inm out vcc 0 LM393LV
ISINK out 0 0
VSC sc 0 5
X2 inp inm sc vcc 0 LM393LV
VLOW lowv 0 1.5
X3 inp inm o3 lowv 0 LM393LV
R3 lowv o3 10k
.op
.end`.replace('ISINK out 0 0', 'VS vs 0 5\nRS vs out 1.21k'));
	// RS from 5 V gives about 4 mA into the output at 150 mV: VOL at 4 mA.
	const vol = s.v['v(out)'][0];
	const isink = (5 - vol) / 1210;
	const isc = -s.v['i(vsc)'][0];
	return [
		['propagation delay low to high', tLH * 1e9, 600, 0.15, 'ns'],
		['propagation delay high to low', tHL * 1e9, 600, 0.15, 'ns'],
		[`VOL at ${(isink * 1e3).toFixed(2)} mA`, vol * 1e3, 150, 0.1, 'mV'],
		['short-circuit current (sinking, 5 V)', isc * 1e3, 100, 0.05, 'mA'],
		['output below 1.65 V supply (must stay off)', s.v['v(o3)'][0], 1.5, 0.01, 'V'],
	];
});

// ------------------------------------------------------------------------------------------------
test('op-amp TLV9062', async () => {
	const step = await run(`* follower step
.include models/opamps.lib
VCC vcc 0 5
VIN in 0 PWL(0 1 1u 1 1.001u 4 6u 4)
X1 in out out vcc 0 TLV9061
RL out 0 10k
.tran 2n 6u
.end`);
	const t10 = cross(step, 'v(out)', 1.3, 1e-6, 1), t90 = cross(step, 'v(out)', 3.7, 1e-6, 1);
	const sr = 2.4 / (t90 - t10);
	const ac = await run(`* open loop gain, the DC loop closed through a huge RC
.include models/opamps.lib
VCC vcc 0 5
VB b 0 2.5 AC 1
X1 b fb out vcc 0 TLV9061
RF out fb 1G
CF fb 0 1
.ac dec 50 1 100meg
.end`);
	const f = ac.x.map((c) => (typeof c === 'number' ? c : c.real));
	const g = ac.v['v(out)'].map(mag);
	// gain x frequency at 100 kHz, on the -20 dB/decade slope (the second pole is far above)
	const i100k = f.findIndex((x) => x >= 1e5);
	const gbw = g[i100k] * f[i100k];
	const dc = await run(`* swing, offset and short-circuit
.include models/opamps.lib
VCC vcc 0 5.5
VMID mid 0 2.75
VHI hi 0 5.5
X1 hi mid oh vcc 0 TLV9061
RH oh mid 10k
X2 mid hi ol vcc 0 TLV9061
RLo ol mid 10k
VF f 0 2.5
X3 f o3 o3 vcc 0 TLV9061
X4 hi mid sc vcc 0 TLV9061
VSC sc 0 0
.op
.end`);
	const ss = await run(`* small-signal step and output drive, +-2.75 V like the datasheet figures
.include models/opamps.lib
VP vcc 0 2.75
VN vee 0 -2.75
VIN in 0 PWL(0 -50m 1u -50m 1.001u 50m 3u 50m)
X1 in o1 o1 vcc vee TLV9061
RL1 o1 0 10k
CL1 o1 0 10p
X2 p m o2 vcc vee TLV9061
VPP p 0 1
VMM m 0 0
IL o2 0 20m
.tran 1n 3u
.end`);
	return [
		['small-signal overshoot (100 mV step, 10k, 10 pF, figure 6-23)', ((Math.max(...ss.v['v(o1)']) - 0.05) / 0.1) * 100, 8, 0.3, '%'],
		['drop from the rail at 20 mA (figure 6-10)', (2.75 - ss.v['v(o2)'].at(-1)) * 1e3, 280, 0.2, 'mV'],
		['slew rate (follower, 1 V to 4 V)', sr / 1e6, 6.5, 0.1, 'V/us'],
		['gain-bandwidth (gain x frequency at 100 kHz)', gbw / 1e6, 10, 0.1, 'MHz'],
		['swing from V+ (5.5 V, 10k to mid)', (5.5 - dc.v['v(oh)'][0]) * 1e3, 20, 0.25, 'mV'],
		['swing from V- (5.5 V, 10k to mid)', dc.v['v(ol)'][0] * 1e3, 20, 0.25, 'mV'],
		['offset (follower)', (dc.v['v(o3)'][0] - 2.5) * 1e3, 0.3, 0.05, 'mV'],
		['short-circuit current', Math.abs(dc.v['i(vsc)'][0]) * 1e3, 50, 0.05, 'mA'],
	];
});

// ------------------------------------------------------------------------------------------------
test('logic gates SN74AHCT1G', async () => {
	const gates = { SN74AHCT1G08: [0, 0, 0, 1], SN74AHCT1G00: [1, 1, 1, 0], SN74AHCT1G32: [0, 1, 1, 1], SN74AHCT1G02: [1, 0, 0, 0], SN74AHCT1G86: [0, 1, 1, 0] };
	const rows = [];
	// truth tables: A B = 00, 01, 10, 11 for 1 us each, TTL levels (0.4 V / 2.4 V)
	const pwl = (bits) => 'PWL(' + bits.map((b, i) => `${i}u ${b ? 2.4 : 0.4} ${i + 0.999}u ${b ? 2.4 : 0.4}`).join(' ') + ')';
	const net = Object.keys(gates).map((g, i) => `X${i} a b 0 y${i} vcc ${g}\nCL${i} y${i} 0 15p`).join('\n');
	const r = await run(`* truth tables
.include models/logic.lib
VCC vcc 0 5
VA a 0 ${pwl([0, 0, 1, 1])}
VB b 0 ${pwl([0, 1, 0, 1])}
${net}
.tran 1n 4u
.end`);
	Object.entries(gates).forEach(([g, want], i) => {
		const got = [0, 1, 2, 3].map((k) => (at(r, `v(y${i})`, (k + 0.8) * 1e-6) > 2.5 ? 1 : 0));
		rows.push([`${g} truth table (AB = 00 01 10 11)`, got.join(''), want.join(''), 0, '']);
	});
	// delay: AND, B rises at 3 us with A high (input at 1.4 V -> output at 2.5 V)
	const tA = cross(r, 'v(b)', 1.4, 2.9e-6, 1), tY = cross(r, 'v(y0)', 2.5, 2.9e-6, 1);
	rows.push(['tpd (AND, 15 pF, 5 V)', (tY - tA) * 1e9, 5, 0.2, 'ns']);
	const o = await run(`* output drive
.include models/logic.lib
VCC vcc 0 4.5
VH h 0 4.5
VL l 0 0
X1 h h 0 yh vcc SN74AHCT1G08
IH yh 0 8m
X2 l l 0 yl vcc SN74AHCT1G08
IL 0 yl 8m
.op
.end`);
	rows.push(['VOH at 8 mA (4.5 V)', o.v['v(yh)'][0], 3.94, 0.03, 'V']);
	rows.push(['VOL at 8 mA (4.5 V)', o.v['v(yl)'][0], 0.36, 0.15, 'V']);
	return rows;
});

// ------------------------------------------------------------------------------------------------
test('D flip-flop SN74HCS72', async () => {
	// 0-2 us: PRE low. 2-4: CLR low. 4-5: both low. Then CLK falls at 6, 8, 10 us with D = 0, 1, 0;
	// and CLK rises at 7, 9 with D the other way (must not change Q).
	const r = await run(`* flip-flop
.include models/logic.lib
VCC vcc 0 5
VPRE pre 0 PWL(0 0 2u 0 2.001u 5 4u 5 4.001u 0 5u 0 5.001u 5)
VCLR clr 0 PWL(0 5 2u 5 2.001u 0 5u 0 5.001u 5)
VCLK clk 0 PWL(0 5 6u 5 6.001u 0 7u 0 7.001u 5 8u 5 8.001u 0 9u 0 9.001u 5 10u 5 10.001u 0 11u 0)
VD d 0 PWL(0 5 5.5u 5 5.501u 0 6.5u 0 6.501u 5 7.5u 5 7.501u 5 9.5u 5 9.501u 0 11u 0)
X1 clr d clk pre q qn 0 qn2 q2 vcc vcc vcc vcc vcc SN74HCS72
CL1 q 0 50p
CL2 qn 0 50p
.tran 1n 11u
.end`);
	const lvl = (n, t) => (at(r, n, t) > 2.5 ? 1 : 0);
	const tC = cross(r, 'v(clk)', 2.5, 7.9e-6, -1), tQ = cross(r, 'v(q)', 2.5, 7.9e-6, 1);
	return [
		['PRE low: Q /Q', `${lvl('v(q)', 1.5e-6)}${lvl('v(qn)', 1.5e-6)}`, '10', 0, ''],
		['CLR low: Q /Q', `${lvl('v(q)', 3.5e-6)}${lvl('v(qn)', 3.5e-6)}`, '01', 0, ''],
		['PRE and CLR low: Q /Q', `${lvl('v(q)', 4.5e-6)}${lvl('v(qn)', 4.5e-6)}`, '11', 0, ''],
		['CLK falls with D = 0: Q', lvl('v(q)', 6.5e-6), 0, 0, ''],
		['CLK rises with D = 1: Q keeps 0', lvl('v(q)', 7.8e-6), 0, 0, ''],
		['CLK falls with D = 1: Q', lvl('v(q)', 8.5e-6), 1, 0, ''],
		['CLK high, D falls: Q keeps 1', lvl('v(q)', 9.8e-6), 1, 0, ''],
		['CLK falls with D = 0: Q', lvl('v(q)', 10.5e-6), 0, 0, ''],
		['tpd CLK -> Q (50 pF, 5 V)', (tQ - tC) * 1e9, 8, 0.25, 'ns'],
	];
});

// ------------------------------------------------------------------------------------------------
test('555 TLC555 / LM555', async () => {
	// Astable, RA = RB = 10k, C = 10 nF: f = 1.44 / ((RA + 2 RB) C) = 4.8 kHz, high 2/3 of the period.
	const astable = (part) => `* astable
.include models/timers.lib
VCC vcc 0 5
X1 0 tr out vcc ctrl tr dis vcc ${part}
RA vcc dis 10k
RB dis tr 10k
C1 tr 0 10n
CC ctrl 0 10n
RL out 0 10k
.tran 200n 5m
.end`;
	const rows = [];
	for (const part of ['TLC555', 'LM555']) {
		const r = await run(astable(part));
		// measured after 3 ms: the CONT capacitor needs time to settle (TLC555: 10 nF on a 100k divider)
		const t1 = cross(r, 'v(out)', 2.5, 3e-3, 1), t2 = cross(r, 'v(out)', 2.5, t1 + 1e-6, -1), t3 = cross(r, 'v(out)', 2.5, t2 + 1e-6, 1);
		rows.push([`${part} astable frequency (10k, 10k, 10 nF)`, 1 / (t3 - t1) / 1e3, 4.81, 0.05, 'kHz']);
		rows.push([`${part} duty cycle`, ((t2 - t1) / (t3 - t1)) * 100, 66.7, 0.03, '%']);
	}
	const r = await run(`* reset and output levels
.include models/timers.lib
VCC vcc 0 5
VRST rst 0 PWL(0 5 1m 5 1.001m 0 2m 0)
X1 0 tr out rst ctrl tr dis vcc TLC555
VTR tr 0 0
RD dis vcc 10k
IOH 0 out 0
X2 0 tl ol vcc cl th dl vcc TLC555
VTL tl 0 5
VTH th 0 5
IOL ol 0 0
RD2 dl vcc 10k
.tran 1u 2m
.end`.replace('IOH 0 out 0', 'IOH out 0 1m').replace('IOL ol 0 0', 'IOL 0 ol 8m'));
	rows.push(['VOH at 1 mA (5 V)', at(r, 'v(out)', 0.5e-3), 4.8, 0.01, 'V']);
	rows.push(['RESET low forces OUT low', at(r, 'v(out)', 1.5e-3) < 0.5 ? 1 : 0, 1, 0, '']);
	rows.push(['VOL at 8 mA (5 V)', at(r, 'v(ol)', 0.5e-3), 0.21, 0.05, 'V']);
	return rows;
});

// ------------------------------------------------------------------------------------------------
test('MOSFETs SQ2348ES / Si2343CDS', async () => {
	const r = await run(`* MOSFET DC
.include models/mosfets.lib
* RDS(on): 0.1 A through the channel, then V = R I
VG45 g45 0 4.5
VG10 g10 0 10
X1 g45 0 d1 SQ2348ES
I1 0 d1 0.1
X2 g10 0 d2 SQ2348ES
I2 0 d2 0.1
* VGS(th): gate tied to drain, 250 uA
X3 d3 0 d3 SQ2348ES
I3 0 d3 250u
* saturation current, measured as the voltage across a 1 ohm sense resistor
VS5 s5 0 4
VG5 g5 0 3
X9 g5 0 d5 SQ2348ES
RI5 s5 d5 1m
BI5 i5 0 V = (V(s5) - V(d5))/1m
VS6 s6 0 -3
VG6 g6 0 -3
X10 g6 0 d6 Si2343CDS
RI6 d6 s6 1m
BI6 i6 0 V = (V(d6) - V(s6))/1m
* body diode: 3.5 A from source to drain
X4 0 0 d4 SQ2348ES
I4 d4 0 3.5
* P channel, source at 0, gate and drain negative
VP45 p45 0 -4.5
VP10 p10 0 -10
X5 p45 0 e1 Si2343CDS
I5 e1 0 0.1
X6 p10 0 e2 Si2343CDS
I6 e2 0 0.1
X7 e3 0 e3 Si2343CDS
I7 e3 0 250u
X8 0 0 e4 Si2343CDS
I8 0 e4 3.3
.op
.end`);
	const v = (n) => r.v[`v(${n})`][0];
	return [
		['SQ2348ES RDS(on) at VGS = 4.5 V', (v('d1') / 0.1) * 1e3, 26, 0.05, 'mohm'],
		['SQ2348ES RDS(on) at VGS = 10 V', (v('d2') / 0.1) * 1e3, 20, 0.1, 'mohm'],
		['SQ2348ES VGS(th) at 250 uA', v('d3'), 2.0, 0.05, 'V'],
		['SQ2348ES body diode at 3.5 A', -v('d4'), 0.8, 0.05, 'V'],
		['Si2343CDS RDS(on) at VGS = -4.5 V', (-v('e1') / 0.1) * 1e3, 62, 0.05, 'mohm'],
		['Si2343CDS RDS(on) at VGS = -10 V', (-v('e2') / 0.1) * 1e3, 37, 0.1, 'mohm'],
		['Si2343CDS VGS(th) at -250 uA (datasheet -1.2 to -2.5, middle)', v('e3'), -1.85, 0.05, 'V'],
		['SQ2348ES ID at VGS = 3 V, VDS = 4 V', v('i5') , 2.5, 0.3, 'A'],
		['Si2343CDS ID at VGS = -3 V, VDS = -3 V', v('i6'), 1.8, 0.3, 'A'],
		['Si2343CDS body diode at 3.3 A', v('e4'), 0.8, 0.05, 'V'],
	];
});

// ------------------------------------------------------------------------------------------------
test('trimmer', async () => {
	const r = await run(`* trimmer
.include models/passives.lib
V1 a 0 5
X1 a w 0 TRIMMER Rtot=10k Part=0.3
X2 a w2 0 TRIMMER Rtot=10k Part=1
RL w 0 1G
RL2 w2 0 1G
.op
.end`);
	return [
		['wiper at Part = 0.3 (CCW at 5 V, CW at 0)', r.v['v(w)'][0], 3.5, 0.01, 'V'],
		['wiper at Part = 1 (on CW)', r.v['v(w2)'][0] * 1e3, 0, 0.01, 'mV'],
	];
});

// ------------------------------------------------------------------------------------------------
// The examples, as KiCad exports them (npm run examples): each one must simulate, and a few
// values on the way are checked.
test('examples', async () => {
	const ex = (f) => run(readFileSync(join(ROOT, 'examples/netlists', f), 'utf8'));
	const rows = [];
	const cmp = await ex('Comparator.cir');
	rows.push(['Comparator: out low at in = 1 V', at(cmp, 'v(/out)', 0.2), 0, 0.2, 'V']);
	rows.push(['Comparator: out high at in = 4 V', at(cmp, 'v(/out)', 0.8), 5, 0.02, 'V']);
	const buf = await ex('Buffer_OPamp.cir');
	rows.push(['Buffer_OPamp: out follows in (2.5 V)', at(buf, 'v(/out)', 0.5), 2.5, 0.01, 'V']);
	const scs = await ex('SCS_Dual_comparator.cir');
	rows.push(['SCS window: out low at in = 0.5 V', at(scs, 'v(/out)', 0.1), 0, 0.2, 'V']);
	rows.push(['SCS window: out high at in = 2.5 V', at(scs, 'v(/out)', 0.5), 5, 0.02, 'V']);
	rows.push(['SCS window: out low at in = 4.75 V', at(scs, 'v(/out)', 0.95), 0, 0.2, 'V']);
	const tr = await ex('Trimmer_resistor.cir');
	rows.push(['Trimmer_resistor: wiper at half', at(tr, 'v(/vout)', 1), 2.5, 0.01, 'V']);
	const ic = await ex('Initial_condition.cir');
	rows.push(['Initial_condition: simulates', ic.x.length > 10 ? 'yes' : 'no', 'yes', 0, '']);
	const dl = await ex('D-Latch_TSAL.cir');
	rows.push(['D-Latch_TSAL: simulates', dl.x.length > 10 ? 'yes' : 'no', 'yes', 0, '']);
	return rows;
});

// ------------------------------------------------------------------------------------------------
const only = process.argv[2];
let failed = 0;
const report = ['# Test report', '', 'Generated by `npm test`: each model in the WebAssembly ngspice, against its datasheet.', ''];
for (const { name, fn } of TESTS) {
	if (only && !name.includes(only)) continue;
	report.push(`## ${name}`, '', '| Check | Model | Datasheet | Tolerance | |', '|---|---|---|---|---|');
	let rows;
	try {
		rows = await fn();
	} catch (e) {
		failed++;
		console.log(`✗ ${name}: ${e.message}`);
		report.push(`| simulation failed: ${e.message} | | | | ✗ |`, '');
		continue;
	}
	for (const [what, got, want, tol, unit] of rows) {
		// relative tolerance, or absolute when the datasheet value is 0
		const ok = typeof want === 'number' && typeof got === 'number' && tol > 0
			? Math.abs(got - want) <= (want ? Math.abs(want) * tol : tol)
			: String(got) === String(want);
		if (!ok) failed++;
		const show = (x) => (typeof x === 'number' ? +x.toPrecision(3) : x);
		console.log(`${ok ? '✓' : '✗'} ${name} | ${what}: ${show(got)} ${unit} (datasheet ${show(want)})`);
		report.push(`| ${what} | ${show(got)} ${unit} | ${show(want)} ${unit} | ${tol ? `±${tol * 100}%` : 'exact'} | ${ok ? '✓' : '✗'} |`);
	}
	report.push('');
}
if (!only) writeFileSync(join(ROOT, 'tests/REPORT.md'), report.join('\n'));
console.log(failed ? `\n${failed} check(s) off` : '\nall checks pass');
process.exit(failed ? 1 : 0);
