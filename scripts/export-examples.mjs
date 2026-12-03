// examples/*.kicad_sch -> examples/netlists/*.cir: the SPICE netlist KiCad makes, plus the
// analysis saved with the schematic (its .wbk). npm test simulates them, so the examples are
// checked without KiCad. Needs kicad-cli (in PATH, or the org.kicad.KiCad Flatpak).
//
//   npm run examples
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { join, dirname } from 'node:path';

const ROOT = join(dirname(new URL(import.meta.url).pathname), '..');
const EX = join(ROOT, 'examples');
const OUT = join(EX, 'netlists');
mkdirSync(OUT, { recursive: true });

function kicadCli(args) {
	// Run from examples/, so the relative ../models paths resolve like in KiCad.
	for (const [cmd, a] of [['kicad-cli', args], ['flatpak', ['run', '--command=kicad-cli', `--filesystem=${ROOT}`, 'org.kicad.KiCad', ...args]]]) {
		try {
			return execFileSync(cmd, a, { cwd: EX, stdio: ['ignore', 'pipe', 'pipe'] }).toString();
		} catch (e) {
			if (e.code !== 'ENOENT') throw new Error(`${cmd}: ${e.stderr ?? e.message}`);
		}
	}
	throw new Error('kicad-cli not found');
}

/** The first analysis of a .wbk: the JSON format of KiCad 8, or the older text one. */
function analysis(wbk) {
	if (!existsSync(wbk)) return '';
	const text = readFileSync(wbk, 'utf8');
	if (text.trimStart().startsWith('{')) return JSON.parse(text).tabs?.[0]?.commands?.[0] ?? '';
	return text.split(/\r?\n/)[3]?.split('{return}')[0] ?? '';
}

for (const f of readdirSync(EX).filter((f) => f.endsWith('.kicad_sch'))) {
	const name = f.replace(/\.kicad_sch$/, '');
	const tmp = join(OUT, `${name}.tmp`);
	kicadCli(['sch', 'export', 'netlist', '--format', 'spice', '-o', tmp, join(EX, f)]);
	let net = readFileSync(tmp, 'utf8')
		// absolute include -> repo-relative, so the file is the same on every machine
		.replace(/^\.include "?.*?\/models\/([^"/]+)"?$/gm, '.include models/$1');
	const cmd = analysis(join(EX, `${name}.wbk`));
	net = net.replace(/^\.end\s*$/m, `${cmd}\n.end`);
	writeFileSync(join(OUT, `${name}.cir`), net);
	execFileSync('rm', [tmp]);
	console.log(`${name}: ${cmd}`);
}
