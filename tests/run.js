#!/usr/bin/env node
// Runs the real rpcd backend under dash with a fake sms_tool that replays AT
// responses. The replies follow the field order and scaling documented by Quectel,
// using made-up values.
//
// Usage: node tests/run.js

'use strict';

const { spawnSync } = require('child_process');
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', 'luci-app-modem-dashboard', 'root');
const PLUGIN = path.join(ROOT, 'usr/libexec/rpcd/luci.modem_dashboard');
const PARSER = path.join(ROOT, 'usr/libexec/modem-dashboard/parse.awk').replace(/\\/g, '/');

const FAKE_SMS_TOOL = `#!/bin/sh
printf '%s %s\\n' "$2" "$4" >> "$MOCK_DIR/calls"
case "$4" in
ATI) f=ati ;;
AT+CGSN) f=cgsn ;;
'AT+CMGF?') f=cmgf ;;
'AT+CMGF=0'|'AT+CMGF=1') printf 'OK\\r\\n'; exit 0 ;;
'AT+CPMS?') f=cpms ;;
'AT+CMGL=4') f=cmgl ;;
'AT+CPIN?') f=cpin ;;
'AT+QENG="servingcell"') f=qeng ;;
AT+QNWINFO) f=qnwinfo ;;
AT+QCAINFO) f=qcainfo ;;
AT+QSPN) f=qspn ;;
'AT+COPS?') f=cops ;;
AT+CSQ) f=csq ;;
AT+QTEMP) f=qtemp ;;
'AT+QNWCFG="nr5g_cell_id"') f=qnwcfg ;;
'AT+QCFG="usbnet",'*)
	if [ -f "$MOCK_DIR/reject.usbnet" ]; then printf 'ERROR\\r\\n'; exit 1; fi
	printf '+QCFG: "usbnet",%s\\r\\n\\r\\nOK\\r\\n' "\${4##*,}" > "$MOCK_DIR/qcfg.usbnet"
	printf 'OK\\r\\n'
	exit 0
	;;
'AT+QCFG="usbnet"') f=qcfg.usbnet ;;
'AT+QCFG="data_interface"') f=qcfg.data_interface ;;
'AT+CFUN=1,1') printf 'OK\\r\\n'; exit 0 ;;
'AT+QNWPREFCFG="'*'",'*)
	key=\${4#*\\"}
	key=\${key%%\\"*}
	if [ -f "$MOCK_DIR/reject.$key" ]; then printf 'ERROR\\r\\n'; exit 1; fi
	if [ -f "$MOCK_DIR/ignore.$key" ]; then printf 'OK\\r\\n'; exit 0; fi
	if [ "$key" = mode_pref ]; then f=modepref; else f=pref.$key; fi
	printf '+QNWPREFCFG: "%s",%s\\r\\n\\r\\nOK\\r\\n' "$key" "\${4##*,}" > "$MOCK_DIR/$f"
	printf 'OK\\r\\n'
	exit 0
	;;
'AT+QNWPREFCFG="mode_pref"') f=modepref ;;
'AT+QNWPREFCFG="'*)
	key=\${4#*\\"}
	key=\${key%%\\"*}
	f=pref.$key
	;;
*) exit 9 ;;
esac
if [ -f "$MOCK_DIR/$2.$f" ]; then cat "$MOCK_DIR/$2.$f"; exit 0; fi
if [ -f "$MOCK_DIR/$f" ]; then cat "$MOCK_DIR/$f"; else printf 'ERROR\\r\\n'; fi
`;

const FAKE_UCI = `#!/bin/sh
[ -n "$MOCK_UCI_DEVICE" ] && echo "$MOCK_UCI_DEVICE"
exit 0
`;

const FAKE_JSONFILTER = `#!/bin/sh
key=\${4#@.}
printf '%s' "$2" | sed -n "s/.*\\"$key\\":\\"\\([^\\"]*\\)\\".*/\\1/p"
`;

const POSIX_AWK = `#!/bin/sh
exec gawk --posix "$@"
`;

const crlf = (s) => s.split('\n').join('\r\n') + '\r\n';
const ok = (s) => crlf(`${s}\n\nOK`);

const COMMON = {
	ati: ok('Quectel\nRM520N-GL\nRevision: RM520NGLAAR01A07M4G'),
	cgsn: ok('123456789012345'),
	cpin: ok('+CPIN: READY'),
	qcainfo: 'ERROR\r\n',
	qspn: ok('+QSPN: "Example Net","Example","",0,"00101"'),
	cops: ok('+COPS: 0,0,"Example Net",13'),
	csq: ok('+CSQ: 28,99'),
};

function sandbox() {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'modem-dashboard-'));
	fs.mkdirSync(path.join(dir, 'dev'));
	fs.mkdirSync(path.join(dir, 'mock'));
	fs.mkdirSync(path.join(dir, 'mock', 'dev'));
	fs.mkdirSync(path.join(dir, 'bin'));
	fs.writeFileSync(path.join(dir, 'bin', 'sms_tool'), FAKE_SMS_TOOL);
	fs.writeFileSync(path.join(dir, 'bin', 'uci'), FAKE_UCI);
	fs.writeFileSync(path.join(dir, 'bin', 'jsonfilter'), FAKE_JSONFILTER);
	if (process.env.TEST_AWK === 'posix')
		fs.writeFileSync(path.join(dir, 'bin', 'awk'), POSIX_AWK);
	return dir;
}

function call(dir, method, extraEnv, args) {
	const result = spawnSync('dash', [PLUGIN, 'call', method], {
		cwd: dir,
		input: JSON.stringify(args || {}),
		encoding: 'utf8',
		env: {
			...process.env,
			PATH: path.join(dir, 'bin') + path.delimiter + process.env.PATH,
			MOCK_DIR: 'mock',
			MODEM_DASHBOARD_DEV_ROOT: 'dev',
			MODEM_DASHBOARD_STATE_DIR: 'state',
			MODEM_DASHBOARD_PARSER: PARSER,
			...extraEnv,
		},
	});
	assert.strictEqual(result.stderr, '', `stderr: ${result.stderr}`);
	return JSON.parse(result.stdout);
}

function modem(responses, ports) {
	const dir = sandbox();
	for (const p of ports || ['ttyUSB2'])
		fs.writeFileSync(path.join(dir, 'dev', p), '');
	for (const [name, body] of Object.entries({ ...COMMON, ...responses }))
		fs.writeFileSync(path.join(dir, 'mock', name), body);
	return dir;
}

const status = (responses) => call(modem(responses), 'status');

const PREFS = {
	modepref: ok('+QNWPREFCFG: "mode_pref",AUTO'),
	'pref.lte_band': ok('+QNWPREFCFG: "lte_band",2:4:12:66:71'),
	'pref.nsa_nr5g_band': ok('+QNWPREFCFG: "nsa_nr5g_band",41:71'),
	'pref.nr5g_band': ok('+QNWPREFCFG: "nr5g_band",25:41:71'),
	'pref.nr5g_disable_mode': ok('+QNWPREFCFG: "nr5g_disable_mode",0'),
	'qcfg.usbnet': ok('+QCFG: "usbnet",0'),
	'qcfg.data_interface': ok('+QCFG: "data_interface",0,0'),
	'pref.policy_band': ok([
		'+QNWPREFCFG: "gw_band",2:4:5',
		'+QNWPREFCFG: "lte_band",2:4:5:12:66:71',
		'+QNWPREFCFG: "nsa_nr5g_band",25:41:71:77',
		'+QNWPREFCFG: "nr5g_band",25:41:71:77',
	].join('\n')),
	'pref.ue_capability_band': ok([
		'+QNWPREFCFG: "lte_band",1:2:4',
		'+QNWPREFCFG: "nsa_nr5g_band",41',
		'+QNWPREFCFG: "nr5g_band",41',
	].join('\n')),
};

function commands(dir) {
	const log = path.join(dir, 'mock', 'calls');
	if (!fs.existsSync(log))
		return [];
	return fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => line.split(' ').slice(1).join(' '));
}

// The page's SMS decoder, loaded the way LuCI would but with a stub base class.
const PDU = new Function('baseclass', fs.readFileSync(
	path.join(__dirname, '..', 'luci-app-modem-dashboard/htdocs/luci-static/resources/modem_dashboard/pdu.js'), 'utf8'))({ extend: (o) => o });

// The widely published example SMS-DELIVER: from 27838890001, text "hellohello".
const REFERENCE_PDU = '07917283010010F5040BC87238880900F10000993092516195800AE8329BFD4697D9EC37';

const hex2 = (n) => n.toString(16).padStart(2, '0').toUpperCase();
const swapDigits = (n) => { const s = String(n).padStart(2, '0'); return s[1] + s[0]; };

// Packs header octets, fill bits up to a septet boundary, then 7-bit values,
// least significant bit first, as 3GPP TS 23.040 describes.
function packSeptets(header, values) {
	const bits = [];
	for (const b of header)
		for (let i = 0; i < 8; i++) bits.push((b >> i) & 1);
	while (bits.length % 7) bits.push(0);
	for (const v of values)
		for (let i = 0; i < 7; i++) bits.push((v >> i) & 1);
	while (bits.length % 8) bits.push(0);
	let hex = '';
	for (let i = 0; i < bits.length; i += 8) {
		let b = 0;
		for (let j = 0; j < 8; j++) b |= bits[i + j] << j;
		hex += hex2(b);
	}
	return hex;
}

const ascii = (s) => [...s].map((c) => c.charCodeAt(0));

// Builds an SMS-DELIVER PDU with no SMSC. Pass septets for 7-bit text, or data
// as hex for UCS2 and binary. udh excludes its own length octet.
function deliver({ sender = '15551234567', name = null, dcs = 0, when = [26, 11, 9, 14, 53, 0], tz = '00', udh = null, septets = null, data = '' }) {
	let oa;
	if (name) {
		oa = hex2(Math.ceil(name.length * 7 / 4)) + 'D0' + packSeptets([], name);
	} else {
		const digits = sender + (sender.length % 2 ? 'F' : '');
		let bcd = '';
		for (let i = 0; i < digits.length; i += 2) bcd += digits[i + 1] + digits[i];
		oa = hex2(sender.length) + '91' + bcd;
	}
	const header = udh ? [udh.length, ...udh] : [];
	const ud = septets ? packSeptets(header, septets) : header.map(hex2).join('') + data;
	const udl = septets ? Math.ceil(header.length * 8 / 7) + septets.length : header.length + data.length / 2;
	return '00' + hex2(0x04 | (udh ? 0x40 : 0)) + oa + '00' + hex2(dcs) + when.map(swapDigits).join('') + tz + hex2(udl) + ud;
}

// The commands that would change the modem, in the order they were sent.
function writes(dir) {
	const log = path.join(dir, 'mock', 'calls');
	if (!fs.existsSync(log))
		return [];
	return fs.readFileSync(log, 'utf8').trim().split('\n')
		.map((line) => line.split(' ').slice(1).join(' '))
		.filter((command) => /^AT\+QNWPREFCFG="[^"]+",/.test(command));
}

const tests = {
	'5G SA: field order, including a stray space after "TDD",'() {
		const s = status({
			qeng: ok('+QENG: "servingcell","NOCONN","NR5G-SA","TDD", 001,01,1A2B3C400,412,12AB34,640000,78,12,-100,-12,5,1,-'),
			qnwinfo: ok('+QNWINFO: "TDD NR5G",00101,"NR5G BAND 78",640000'),
			qnwcfg: ok('+QNWCFG: "nr5g_cell_id",00F110ABC123000,ABC123000,ABC123'),
			modepref: ok('+QNWPREFCFG: "mode_pref",AUTO'),
		});
		assert.strictEqual(s.ok, true);
		assert.strictEqual(s.mode, '5G SA');
		assert.strictEqual(s.mode_pref, 'AUTO');
		assert.strictEqual(s.cells[0].gnb_id, 'ABC123');
		assert.strictEqual(s.cells[0].ncgi, '00F110ABC123000');
		assert.strictEqual(s.state, 'NOCONN');
		assert.deepStrictEqual(s.bands, ['n78']);
		assert.strictEqual(s.cells.length, 1);
		const c = s.cells[0];
		assert.strictEqual(c.rat, 'NR');
		assert.strictEqual(c.band, 'n78');
		assert.strictEqual(c.duplex, 'TDD');
		assert.strictEqual(c.rsrp, -100);
		assert.strictEqual(c.rsrq, -12);
		assert.strictEqual(c.sinr, 5, 'NR SINR is already in dB');
		assert.strictEqual(c.pci, 412);
		assert.strictEqual(c.arfcn, 640000);
		assert.strictEqual(c.tac, '12AB34');
		assert.strictEqual(c.cell_id, '1A2B3C400');
		assert.strictEqual(c.bandwidth_mhz, 100);
		assert.strictEqual(c.scs_khz, 30);
		assert.strictEqual(c.rssi, undefined, 'the modem reports no RSSI on NR');
	},

	'5G NSA: SINR before RSRQ and no space after +QENG:'() {
		const s = status({
			qeng: ok([
				'+QENG: "servingcell","NOCONN"',
				'+QENG: "LTE","FDD",001,01,1A2B3C4,33,1300,3,5,5,7F20,-95,-11,-65,12,8,200,-',
				'+QENG:"NR5G-NSA",001,01,640,-75,15,-10,650000,78,12,1',
			].join('\n')),
			qnwinfo: ok('+QNWINFO: "FDD LTE",00101,"LTE BAND 3",1300\n+QNWINFO: "TDD NR5G",00101,"NR5G BAND 78",650000'),
		});
		assert.strictEqual(s.mode, '5G NSA');
		assert.deepStrictEqual(s.bands, ['n78', 'B3']);
		assert.strictEqual(s.cells.length, 2);
		const [nr, lte] = s.cells;
		assert.strictEqual(nr.rat, 'NR');
		assert.strictEqual(nr.rsrp, -75);
		assert.strictEqual(nr.sinr, 15);
		assert.strictEqual(nr.rsrq, -10);
		assert.strictEqual(nr.pci, 640);
		assert.strictEqual(nr.arfcn, 650000);
		assert.strictEqual(nr.bandwidth_mhz, 100);
		assert.strictEqual(lte.rat, 'LTE');
		assert.strictEqual(lte.band, 'B3');
		assert.strictEqual(lte.rsrp, -95);
		assert.strictEqual(lte.rsrq, -11);
		assert.strictEqual(lte.rssi, -65);
		assert.strictEqual(lte.sinr, 4, 'LTE SINR is (1/5)*X*10-20');
		assert.strictEqual(lte.cqi, 8);
		assert.strictEqual(lte.tx_power_dbm, 20);
		assert.strictEqual(lte.bandwidth_mhz, 20);
	},

	'4G LTE: -32768 and CQI 0 become null'() {
		const s = status({
			qeng: ok('+QENG: "servingcell","NOCONN","LTE","FDD",001,01,1A2B3C4,33,1300,3,5,5,7F20,-102,-14,-70,13,0,-32768,20'),
			qnwinfo: ok('+QNWINFO: "FDD LTE",00101,"LTE BAND 3",1300'),
			cops: ok('+COPS: 0,0,"Example Net",7'),
		});
		assert.strictEqual(s.mode, 'LTE');
		assert.deepStrictEqual(s.bands, ['B3']);
		const c = s.cells[0];
		assert.strictEqual(c.rsrp, -102);
		assert.strictEqual(c.rssi, -70);
		assert.strictEqual(c.sinr, 6);
		assert.strictEqual(c.tx_power_dbm, null);
		assert.strictEqual(c.cqi, null);
		assert.strictEqual(s.operator.name, 'Example Net');
		assert.strictEqual(s.operator.plmn, '00101');
		assert.strictEqual(s.modem.model, 'RM520N-GL');
		assert.strictEqual(s.modem.firmware, 'RM520NGLAAR01A07M4G');
		assert.strictEqual(s.modem.port, 'dev/ttyUSB2');
		assert.strictEqual(s.sim, 'READY');
	},

	'LTE SINR at both ends of the range, and out of range rejected'() {
		const line = (x) => ok(`+QENG: "servingcell","CONNECT","LTE","TDD",310,260,ABC,1,2,41,5,5,7F20,-90,-10,-60,${x},9,100,-`);
		assert.strictEqual(status({ qeng: line(0) }).cells[0].sinr, -20);
		assert.strictEqual(status({ qeng: line(25) }).cells[0].sinr, 30);
		assert.strictEqual(status({ qeng: line(195) }).cells[0].sinr, null);
	},

	'LTE RSSI falls back to AT+CSQ when QENG has none'() {
		const s = status({
			qeng: ok('+QENG: "servingcell","CONNECT","LTE","FDD",310,260,ABC,1,2,3,5,5,7F20,-90,-10,-,11,9,100,-'),
		});
		assert.strictEqual(s.cells[0].rssi, -57);
	},

	'NR never takes its RSSI from AT+CSQ'() {
		const s = status({
			qeng: ok('+QENG: "servingcell","NOCONN","NR5G-SA","TDD",001,01,1A2B3C400,412,12AB34,640000,78,-,-100,-12,5,-,-'),
		});
		assert.strictEqual(s.cells[0].rssi, undefined);
		assert.strictEqual(s.cells[0].bandwidth_mhz, null);
	},

	'3G is only labelled, with no band or signal details'() {
		const s = status({
			qeng: ok('+QENG: "servingcell","NOCONN","WCDMA",001,01,A1B2,C3D4,10713,123,1,-85,-7,0,-,-,-,0'),
			qnwinfo: ok('+QNWINFO: "WCDMA",00101,"WCDMA_I_2100",10713'),
		});
		assert.strictEqual(s.mode, '3G');
		assert.deepStrictEqual(s.bands, []);
		assert.deepStrictEqual(s.cells, []);
	},

	'searching: no cell and no service'() {
		const s = status({
			qeng: ok('+QENG: "servingcell","SEARCH"'),
			qnwinfo: ok('+QNWINFO: No Service'),
			qspn: ok(''),
			cops: ok('+COPS: 0'),
			csq: ok('+CSQ: 99,99'),
		});
		assert.strictEqual(s.ok, true);
		assert.strictEqual(s.mode, 'none');
		assert.strictEqual(s.state, 'SEARCH');
		assert.deepStrictEqual(s.bands, []);
		assert.deepStrictEqual(s.cells, []);
	},

	'missing SIM is reported'() {
		const s = status({ qeng: ok('+QENG: "servingcell","SEARCH"'), cpin: '+CME ERROR: 10\r\n' });
		assert.strictEqual(s.sim, 'NOT INSERTED');
	},

	'carrier aggregation bands are added after the serving bands'() {
		const s = status({
			qeng: ok('+QENG: "servingcell","CONNECT","NR5G-SA","TDD",310,260,ABC,500,ABCD,520110,41,12,-95,-11,24,1,-'),
			qcainfo: ok([
				'+QCAINFO: "PCC",520110,12,"NR5G BAND 41",500',
				'+QCAINFO: "SCC",125400,6,"NR5G BAND 25",1,200,-100,-12',
				'+QCAINFO: "SCC",431550,3,"NR5G BAND 66",1,201,-101,-13',
			].join('\n')),
		});
		assert.deepStrictEqual(s.bands, ['n41', 'n25', 'n66']);
	},

	'operator names are safely JSON-escaped'() {
		const s = status({
			qeng: ok('+QENG: "servingcell","SEARCH"'),
			qspn: ok('+QSPN: "A, B\\C","x","",0,"00101"'),
		});
		assert.strictEqual(s.operator.name, 'A, B\\C');
	},

	'UCS2 operator names fall back to AT+COPS?'() {
		const s = status({
			qeng: ok('+QENG: "servingcell","SEARCH"'),
			qspn: ok('+QSPN: "004F0070","","",1,"00101"'),
		});
		assert.strictEqual(s.operator.name, 'Example Net');
	},

	'numeric AT+COPS? format gives a PLMN, not a name'() {
		const s = status({
			qeng: ok('+QENG: "servingcell","SEARCH"'),
			qspn: ok(''),
			cops: ok('+COPS: 0,2,"310260",7'),
		});
		assert.strictEqual(s.operator.name, null);
		assert.strictEqual(s.operator.plmn, '310260');
	},

	'mode falls back to AT+COPS? when AT+QENG reports no cell'() {
		const s = status({
			qeng: 'ERROR\r\n',
			cops: ok('+COPS: 0,0,"X",11'),
			qspn: ok(''),
		});
		assert.strictEqual(s.mode, '5G SA');
	},

	'temperature: named sensors, absent hardware ignored'() {
		const dir = modem({
			qtemp: ok([
				'+QTEMP:"modem-lte-sub6-pa1","41"',
				'+QTEMP:"modem-mmw0","-273"',
				'+QTEMP:"modem-ambient","0"',
				'+QTEMP:"cpuss-0-usr","52"',
			].join('\n')),
		});
		const t = call(dir, 'temperature');
		assert.strictEqual(t.ok, true);
		assert.strictEqual(t.max, 52);
		assert.strictEqual(t.max_name, 'cpuss-0-usr');
		assert.deepStrictEqual(t.sensors.map((x) => x.name), ['modem-lte-sub6-pa1', 'cpuss-0-usr']);
	},

	'temperature: bare number format'() {
		const t = call(modem({ qtemp: ok('+QTEMP: 38,35,41') }), 'temperature');
		assert.strictEqual(t.max, 41);
		assert.deepStrictEqual(t.sensors.map((x) => x.name), ['Sensor 1', 'Sensor 2', 'Sensor 3']);
	},

	'temperature: modem without AT+QTEMP'() {
		const t = call(modem({ qtemp: 'ERROR\r\n' }), 'temperature');
		assert.deepStrictEqual(t, { ok: false, error: 'unsupported' });
	},

	'no modem present'() {
		assert.deepStrictEqual(call(modem({}, []), 'status'), { ok: false, error: 'no_port' });
	},

	'sms_tool missing'() {
		const dir = modem({});
		fs.unlinkSync(path.join(dir, 'bin', 'sms_tool'));
		assert.deepStrictEqual(call(dir, 'status'), { ok: false, error: 'no_tool' });
	},

	'port detection skips non-Quectel ports and caches the result'() {
		const dir = modem({}, ['ttyUSB0', 'ttyUSB1', 'ttyUSB2']);
		fs.writeFileSync(path.join(dir, 'mock', 'qeng'), ok('+QENG: "servingcell","SEARCH"'));
		fs.writeFileSync(path.join(dir, 'mock', 'dev', 'ttyUSB0.ati'), '');
		fs.writeFileSync(path.join(dir, 'mock', 'dev', 'ttyUSB1.ati'), '');
		call(dir, 'status');
		const calls = fs.readFileSync(path.join(dir, 'mock', 'calls'), 'utf8').trim().split('\n');
		assert.strictEqual(calls[0], 'dev/ttyUSB2 ATI', 'ttyUSB2 is probed first');
		assert.strictEqual(calls.filter((c) => c.endsWith(' ATI')).length, 1, 'ATI is not re-sent');
		assert.ok(fs.readFileSync(path.join(dir, 'state', 'port'), 'utf8').includes('ttyUSB2'));
	},

	'a configured port is used without probing'() {
		const dir = modem({ qeng: ok('+QENG: "servingcell","SEARCH"') }, ['ttyUSB2', 'ttyUSB3']);
		const s = call(dir, 'status', { MOCK_UCI_DEVICE: 'dev/ttyUSB3' });
		assert.strictEqual(s.modem.port, 'dev/ttyUSB3');
		const calls = fs.readFileSync(path.join(dir, 'mock', 'calls'), 'utf8');
		assert.ok(!calls.includes('ttyUSB2'));
	},

	'a configured port outside /dev or with odd characters is refused'() {
		const dir = modem({ qeng: ok('+QENG: "servingcell","SEARCH"') });
		for (const bad of ['/etc/passwd', 'dev/../secret', 'dev/tty;reboot']) {
			assert.deepStrictEqual(call(dir, 'status', { MOCK_UCI_DEVICE: bad }), { ok: false, error: 'no_port' });
		}
		assert.ok(!fs.existsSync(path.join(dir, 'mock', 'calls')), 'nothing was sent');
	},

	'an unresponsive modem forgets its port so the next call re-detects'() {
		const dir = modem({ qeng: ok('+QENG: "servingcell","SEARCH"') });
		call(dir, 'status');
		fs.rmSync(path.join(dir, 'state', 'status.ts'));
		fs.writeFileSync(path.join(dir, 'mock', 'qeng'), '');
		assert.deepStrictEqual(call(dir, 'status'), { ok: false, error: 'no_response' });
		assert.ok(!fs.existsSync(path.join(dir, 'state', 'port')));
	},

	'repeat calls within the cache window do not touch the modem'() {
		const dir = modem({ qeng: ok('+QENG: "servingcell","SEARCH"') });
		const first = call(dir, 'status');
		const before = fs.readFileSync(path.join(dir, 'mock', 'calls'), 'utf8');
		const second = call(dir, 'status');
		assert.deepStrictEqual(second, first);
		assert.strictEqual(fs.readFileSync(path.join(dir, 'mock', 'calls'), 'utf8'), before);
	},

	'a lock left by a dead process is reclaimed'() {
		const dir = modem({ qeng: ok('+QENG: "servingcell","SEARCH"') });
		fs.mkdirSync(path.join(dir, 'state', 'lock'), { recursive: true });
		fs.writeFileSync(path.join(dir, 'state', 'lock', 'pid'), '999999\n');
		assert.strictEqual(call(dir, 'status').ok, true);
		assert.ok(!fs.existsSync(path.join(dir, 'state', 'lock')), 'lock released on exit');
	},

	'network mode setting: colon-separated value, and absent on error'() {
		const qeng = ok('+QENG: "servingcell","SEARCH"');
		assert.strictEqual(status({ qeng, modepref: ok('+QNWPREFCFG: "mode_pref",LTE:NR5G') }).mode_pref, 'LTE:NR5G');
		assert.strictEqual(status({ qeng }).mode_pref, null);
	},

	'the gNodeB query is only sent on 5G SA'() {
		const dir = modem({
			qeng: ok('+QENG: "servingcell","NOCONN"\n+QENG: "LTE","FDD",001,01,1A2B3C4,33,1300,3,5,5,7F20,-95,-11,-65,12,8,200,-\n+QENG:"NR5G-NSA",001,01,640,-75,15,-10,650000,78,12,1'),
		});
		call(dir, 'status');
		assert.ok(!fs.readFileSync(path.join(dir, 'mock', 'calls'), 'utf8').includes('nr5g_cell_id'));
	},

	'only read-only AT commands are ever sent'() {
		const dir = modem({
			qeng: ok('+QENG: "servingcell","NOCONN","NR5G-SA","TDD",001,01,1A2B3C400,412,12AB34,640000,78,12,-100,-12,5,1,-'),
			qtemp: ok('+QTEMP: 38'),
		});
		call(dir, 'status');
		call(dir, 'temperature');
		const sent = new Set(fs.readFileSync(path.join(dir, 'mock', 'calls'), 'utf8').trim().split('\n').map((l) => l.split(' ').slice(1).join(' ')));
		assert.deepStrictEqual([...sent].sort(), [
			'AT+CGSN', 'AT+COPS?', 'AT+CPIN?', 'AT+CSQ', 'AT+QCAINFO',
			'AT+QENG="servingcell"', 'AT+QNWCFG="nr5g_cell_id"', 'AT+QNWINFO',
			'AT+QNWPREFCFG="mode_pref"', 'AT+QSPN', 'AT+QTEMP', 'ATI',
		]);
	},

	'IMEI is reported, and read only once per port'() {
		const dir = modem({ qeng: ok('+QENG: "servingcell","SEARCH"') });
		assert.strictEqual(call(dir, 'status').modem.imei, '123456789012345');
		fs.rmSync(path.join(dir, 'state', 'status.ts'));
		call(dir, 'status');
		assert.strictEqual(commands(dir).filter((c) => c === 'AT+CGSN').length, 1);
	},

	'a modem that will not report its IMEI gives null'() {
		for (const reply of ['ERROR\r\n', ok('+CME ERROR: 4'), ok('not-a-number')]) {
			const s = status({ qeng: ok('+QENG: "servingcell","SEARCH"'), cgsn: reply });
			assert.strictEqual(s.modem.imei, null, reply);
		}
	},

	'band settings: current values and the full supported list'() {
		assert.deepStrictEqual(call(modem(PREFS), 'get_config'), {
			ok: true,
			mode_pref: 'AUTO',
			nr5g_disable_mode: 0,
			usbnet: 0,
			data_interface: 0,
			current: { lte_band: [2, 4, 12, 66, 71], nsa_nr5g_band: [41, 71], nr5g_band: [25, 41, 71] },
			supported: { lte_band: [2, 4, 5, 12, 66, 71], nsa_nr5g_band: [25, 41, 71, 77], nr5g_band: [25, 41, 71, 77] },
		});
	},

	'band settings: real modem output, with NSA off and no OK line from sms_tool'() {
		const reply = (lines) => `\r\n${lines.join('\r\n')}\r\n\r\n`;
		const NR = '1:2:3:5:7:8:12:13:14:18:20:25:26:28:29:30:38:40:41:48:66:70:71:75:76:77:78:79';
		const LTE = '1:2:3:4:5:8:12:13:14:17:18:19:20:25:26:28:29:30:32:34:39:40:41:42:43:46:48:66:71';
		const toList = (s) => s.split(':').map(Number);
		const c = call(modem({
			modepref: reply(['+QNWPREFCFG: "mode_pref",NR5G']),
			'pref.nsa_nr5g_band': reply(['+QNWPREFCFG: "nsa_nr5g_band",0']),
			'pref.nr5g_band': reply(['+QNWPREFCFG: "nr5g_band",41:71']),
			'pref.lte_band': reply(['+QNWPREFCFG: "lte_band",2:4:66']),
			'pref.nr5g_disable_mode': reply(['+QNWPREFCFG: "nr5g_disable_mode",2']),
			'pref.policy_band': reply([
				'+QNWPREFCFG: "gw_band",1:2:4:5:6:8:19',
				`+QNWPREFCFG: "lte_band",${LTE}`,
				`+QNWPREFCFG: "nsa_nr5g_band",${NR}`,
				`+QNWPREFCFG: "nr5g_band",${NR}`,
				'+QNWPREFCFG: "nrdc_nr5g_band",0',
			]),
			'pref.ue_capability_band': reply([
				'+QNWPREFCFG: "gw_band",1:2:4:5:8:19',
				'+QNWPREFCFG: "lte_band",2:4:66',
				'+QNWPREFCFG: "nsa_nr5g_band",0',
				'+QNWPREFCFG: "nr5g_band",41:71',
				'+QNWPREFCFG: "nrdc_nr5g_band",0',
			]),
		}), 'get_config');
		assert.deepStrictEqual(c, {
			ok: true,
			mode_pref: 'NR5G',
			nr5g_disable_mode: 2,
			usbnet: null,
			data_interface: null,
			current: { lte_band: [2, 4, 66], nsa_nr5g_band: [], nr5g_band: [41, 71] },
			supported: { lte_band: toList(LTE), nsa_nr5g_band: toList(NR), nr5g_band: toList(NR) },
		});
	},

	'band settings: an enabled band stays listed even if the policy list omits it'() {
		const c = call(modem({ ...PREFS, 'pref.nr5g_band': ok('+QNWPREFCFG: "nr5g_band",79') }), 'get_config');
		assert.deepStrictEqual(c.supported.nr5g_band, [25, 41, 71, 77, 79]);
	},

	'band settings: capability list is used when there is no policy list'() {
		const dir = modem({ ...PREFS, 'pref.policy_band': 'ERROR\r\n' });
		assert.deepStrictEqual(call(dir, 'get_config').supported.lte_band, [1, 2, 4, 12, 66, 71]);
	},

	'band settings: a modem that reports none is called unsupported'() {
		assert.deepStrictEqual(call(modem({}), 'get_config'), { ok: false, error: 'unsupported' });
	},

	'set_config sends only what differs, with bands before the mode'() {
		const dir = modem(PREFS);
		const r = call(dir, 'set_config', null, { mode_pref: 'NR5G', nr5g_band: '41:71', lte_band: '2:4:12:66:71' });
		assert.deepStrictEqual(r, { ok: true, changed: ['nr5g_band', 'mode_pref'] });
		assert.deepStrictEqual(writes(dir), ['AT+QNWPREFCFG="nr5g_band",41:71', 'AT+QNWPREFCFG="mode_pref",NR5G']);
		const c = call(dir, 'get_config');
		assert.strictEqual(c.mode_pref, 'NR5G');
		assert.deepStrictEqual(c.current.nr5g_band, [41, 71]);
	},

	'set_config writes nothing when the modem already matches, in any order'() {
		const dir = modem(PREFS);
		const r = call(dir, 'set_config', null, { mode_pref: 'AUTO', nr5g_band: '71:25:41' });
		assert.deepStrictEqual(r, { ok: true, changed: [] });
		assert.deepStrictEqual(writes(dir), []);
	},

	'set_config refuses bad values before anything reaches the modem'() {
		const bad = [
			{},
			{ mode_pref: 'X' },
			{ mode_pref: 'LTE:NR5G' },
			{ mode_pref: 'AUTO;AT+CFUN=0' },
			{ lte_band: '1:2;AT+CFUN=0' },
			{ lte_band: '1::2' },
			{ lte_band: ':1' },
			{ lte_band: '1:' },
			{ lte_band: '1000' },
			{ lte_band: '0' },
			{ lte_band: '1,2' },
			{ nr5g_band: 'n41' },
			{ mode_pref: 'LTE', nsa_nr5g_band: '41 71' },
		];
		for (const args of bad) {
			const dir = modem(PREFS);
			assert.deepStrictEqual(call(dir, 'set_config', null, args), { ok: false, error: 'invalid' }, JSON.stringify(args));
			assert.ok(!fs.existsSync(path.join(dir, 'mock', 'calls')), `sent commands for ${JSON.stringify(args)}`);
		}
	},

	'set_config stops at the first setting the modem rejects'() {
		const dir = modem({ ...PREFS, 'reject.nsa_nr5g_band': '' });
		const r = call(dir, 'set_config', null, { lte_band: '2:4', nsa_nr5g_band: '41', nr5g_band: '41', mode_pref: 'LTE' });
		assert.deepStrictEqual(r, { ok: false, error: 'rejected', failed: 'nsa_nr5g_band', changed: ['lte_band'] });
		assert.deepStrictEqual(writes(dir), ['AT+QNWPREFCFG="lte_band",2:4', 'AT+QNWPREFCFG="nsa_nr5g_band",41']);
	},

	'set_config does not trust a change it cannot read back'() {
		const dir = modem({ ...PREFS, 'ignore.mode_pref': '' });
		assert.deepStrictEqual(call(dir, 'set_config', null, { mode_pref: 'LTE' }), { ok: false, error: 'rejected', failed: 'mode_pref', changed: [] });
	},

	'set_config never writes blindly to a modem that does not report its setting'() {
		const dir = modem({ ...PREFS, 'pref.lte_band': '' });
		assert.deepStrictEqual(call(dir, 'set_config', null, { lte_band: '2' }), { ok: false, error: 'no_response', changed: [] });
		assert.deepStrictEqual(writes(dir), []);
	},

	'set_config clears the cached status so the page shows the change'() {
		const dir = modem({ ...PREFS, qeng: ok('+QENG: "servingcell","SEARCH"') });
		call(dir, 'status');
		assert.ok(fs.existsSync(path.join(dir, 'state', 'status.json')));
		call(dir, 'set_config', null, { mode_pref: 'LTE' });
		assert.ok(!fs.existsSync(path.join(dir, 'state', 'status.json')));
	},

	'set_usbnet switches mode, then restarts the modem and forgets its port'() {
		const dir = modem(PREFS);
		call(dir, 'get_config');
		assert.deepStrictEqual(call(dir, 'set_usbnet', null, { mode: '1' }), { ok: true, restarted: true });
		const sent = commands(dir);
		const write = sent.indexOf('AT+QCFG="usbnet",1');
		assert.ok(write >= 0, 'the mode was written');
		assert.strictEqual(sent[sent.length - 1], 'AT+CFUN=1,1', 'the restart comes last');
		assert.strictEqual(sent.filter((c) => c === 'AT+CFUN=1,1').length, 1);
		assert.ok(!fs.existsSync(path.join(dir, 'state', 'port')));
		assert.strictEqual(call(dir, 'get_config').usbnet, 1);
	},

	'set_usbnet does not restart a modem already in that mode'() {
		const dir = modem(PREFS);
		assert.deepStrictEqual(call(dir, 'set_usbnet', null, { mode: '0' }), { ok: true, restarted: false });
		assert.ok(!commands(dir).some((c) => c.includes('CFUN') || c.includes('"usbnet",')));
	},

	'set_usbnet accepts MBIM and RNDIS the same way'() {
		for (const mode of ['2', '3']) {
			const dir = modem(PREFS);
			assert.deepStrictEqual(call(dir, 'set_usbnet', null, { mode }), { ok: true, restarted: true });
			assert.ok(commands(dir).includes(`AT+QCFG="usbnet",${mode}`));
			assert.strictEqual(commands(dir).pop(), 'AT+CFUN=1,1');
		}
	},

	'set_usbnet refuses unknown modes before touching the modem'() {
		for (const args of [{}, { mode: '4' }, { mode: '12' }, { mode: '1;AT+CFUN=0' }, { mode: 'ECM' }, { mode: '-1' }]) {
			const dir = modem(PREFS);
			assert.deepStrictEqual(call(dir, 'set_usbnet', null, args), { ok: false, error: 'invalid' }, JSON.stringify(args));
			assert.deepStrictEqual(commands(dir), []);
		}
	},

	'set_usbnet never restarts a modem whose network port is on PCIe'() {
		const dir = modem({ ...PREFS, 'qcfg.data_interface': ok('+QCFG: "data_interface",1,0') });
		assert.deepStrictEqual(call(dir, 'set_usbnet', null, { mode: '1' }), { ok: false, error: 'pcie' });
		assert.ok(!commands(dir).some((c) => c.includes('CFUN') || c.includes('"usbnet",')));
	},

	'set_usbnet changes nothing if it cannot confirm the interface'() {
		const dir = modem({ ...PREFS, 'qcfg.data_interface': 'ERROR\r\n' });
		assert.deepStrictEqual(call(dir, 'set_usbnet', null, { mode: '1' }), { ok: false, error: 'no_response' });
		assert.ok(!commands(dir).some((c) => c.includes('CFUN') || c.includes('"usbnet",')));
	},

	'set_usbnet does not restart if the modem rejects the mode'() {
		const dir = modem({ ...PREFS, 'reject.usbnet': '' });
		assert.deepStrictEqual(call(dir, 'set_usbnet', null, { mode: '1' }), { ok: false, error: 'rejected' });
		assert.ok(!commands(dir).includes('AT+CFUN=1,1'));
	},

	'sms: lists stored messages in PDU mode, then restores text mode'() {
		const dir = modem({
			cmgf: ok('+CMGF: 1'),
			cpms: ok('+CPMS: "SM",2,50,"SM",2,50,"SM",2,50'),
			cmgl: ok(`+CMGL: 0,1,,36\n${REFERENCE_PDU}\n+CMGL: 3,0,,24\n${REFERENCE_PDU.toLowerCase()}`),
		});
		assert.deepStrictEqual(call(dir, 'sms'), {
			ok: true, storage: 'SM', used: 2, total: 50,
			messages: [{ index: 0, stat: 1, pdu: REFERENCE_PDU }, { index: 3, stat: 0, pdu: REFERENCE_PDU }],
		});
		assert.deepStrictEqual(commands(dir).filter((c) => c !== 'ATI'),
			['AT+CMGF?', 'AT+CMGF=0', 'AT+CPMS?', 'AT+CMGL=4', 'AT+CMGF=1']);
	},

	'sms: leaves the message format alone when it is already PDU'() {
		const dir = modem({ cmgf: ok('+CMGF: 0'), cpms: ok('+CPMS: "ME",0,23,"ME",0,23,"ME",0,23'), cmgl: ok('') });
		assert.deepStrictEqual(call(dir, 'sms'), { ok: true, storage: 'ME', used: 0, total: 23, messages: [] });
		assert.ok(!commands(dir).some((c) => /^AT\+CMGF=/.test(c)));
	},

	'sms: ignores lines that are not valid PDUs'() {
		const dir = modem({ cmgf: ok('+CMGF: 0'), cpms: ok('+CPMS: "SM",3,50'),
			cmgl: ok('+CMGL: 1,1,,5\nnot-hex\n+CMGL: 2,1,,5\nABC\nDEADBEEF') });
		assert.deepStrictEqual(call(dir, 'sms').messages, []);
	},

	'sms: a PDU wrapped over several output lines is put back together'() {
		const dir = modem({ cmgf: ok('+CMGF: 0'), cpms: ok('+CPMS: "ME",1,255'),
			cmgl: ok(`+CMGL: 7,1,,36\n${REFERENCE_PDU.slice(0, 40)}\n${REFERENCE_PDU.slice(40, 60)}\n${REFERENCE_PDU.slice(60)}`) });
		assert.deepStrictEqual(call(dir, 'sms').messages, [{ index: 7, stat: 1, pdu: REFERENCE_PDU }]);
	},

	'sms: a listing error is reported, and the format is still put back'() {
		const dir = modem({ cmgf: ok('+CMGF: 1'), cpms: ok('+CPMS: "SM",0,50'), cmgl: '+CMS ERROR: 310\r\n' });
		assert.deepStrictEqual(call(dir, 'sms'), { ok: false, error: 'sms_error' });
		assert.strictEqual(commands(dir).pop(), 'AT+CMGF=1');
	},

	'sms: a silent modem is reported rather than shown as an empty inbox'() {
		const dir = modem({ cmgf: '', cpms: '', cmgl: '' });
		assert.deepStrictEqual(call(dir, 'sms'), { ok: false, error: 'no_response' });
	},

	'sms: never deletes, sends, writes or changes message storage'() {
		const dir = modem({ cmgf: ok('+CMGF: 1'), cpms: ok('+CPMS: "SM",1,50'), cmgl: ok(`+CMGL: 0,0,,36\n${REFERENCE_PDU}`) });
		call(dir, 'sms');
		const allowed = new Set(['ATI', 'AT+CMGF?', 'AT+CMGF=0', 'AT+CMGF=1', 'AT+CPMS?', 'AT+CMGL=4']);
		assert.deepStrictEqual(commands(dir).filter((c) => !allowed.has(c)), []);
	},

	'pdu: decodes the published reference message'() {
		const m = PDU.decode(REFERENCE_PDU);
		assert.strictEqual(m.sender, '27838890001');
		assert.strictEqual(m.text, 'hellohello');
		assert.strictEqual(m.time, '1999-03-29 15:16');
		assert.strictEqual(m.zone, '+02:00');
		assert.strictEqual(m.binary, false);
		assert.strictEqual(m.concat, null);
	},

	'pdu: UCS2 text with an accent and an emoji, from an international number'() {
		const m = PDU.decode(deliver({ dcs: 0x08, data: '004800E90020D83DDE00' }));
		assert.strictEqual(m.sender, '+15551234567');
		assert.strictEqual(m.text, 'Hé 😀');
		assert.strictEqual(m.time, '2026-11-09 14:53');
	},

	'pdu: GSM 7-bit special and extension characters'() {
		const values = [0x00, 0x02, 0x11, 0x24, 0x40, 0x5F, 0x60, 0x7F, 0x1B, 0x65, 0x1B, 0x3C, 0x1B, 0x3E, 0x0A];
		assert.strictEqual(PDU.decode(deliver({ septets: values })).text, '@$_¤¡§¿à€[]\n');
	},

	'pdu: alphanumeric sender name and a negative time zone'() {
		const m = PDU.decode(deliver({ name: ascii('T-Mobile'), septets: ascii('Hi'), tz: '0A' }));
		assert.strictEqual(m.sender, 'T-Mobile');
		assert.strictEqual(m.text, 'Hi');
		assert.strictEqual(m.zone, '-05:00');
	},

	'pdu: long messages are joined in order, and missing parts are counted'() {
		const part = (n, text) => deliver({ udh: [0x00, 0x03, 0x2A, 0x02, n], septets: ascii(text) });
		const both = PDU.group([{ index: 4, stat: 1, pdu: part(2, 'world') }, { index: 3, stat: 0, pdu: part(1, 'Hello ') }]);
		assert.strictEqual(both.messages.length, 1);
		assert.strictEqual(both.messages[0].text, 'Hello world');
		assert.strictEqual(both.messages[0].unread, true);
		assert.deepStrictEqual([both.messages[0].received, both.messages[0].total], [2, 2]);

		const one = PDU.group([{ index: 3, stat: 1, pdu: part(1, 'Hello ') }]);
		assert.deepStrictEqual([one.messages[0].text, one.messages[0].received, one.messages[0].total], ['Hello ', 1, 2]);
	},

	'pdu: 16-bit concatenation references in UCS2'() {
		const m = PDU.decode(deliver({ dcs: 0x08, udh: [0x08, 0x04, 0x12, 0x34, 0x03, 0x02], data: '004F004B' }));
		assert.deepStrictEqual(m.concat, { ref: 0x1234, total: 3, part: 2 });
		assert.strictEqual(m.text, 'OK');
	},

	'pdu: binary messages are flagged rather than decoded'() {
		const m = PDU.decode(deliver({ dcs: 0x04, data: 'DEADBEEF' }));
		assert.strictEqual(m.binary, true);
		assert.strictEqual(m.text, '');
	},

	'pdu: rejects anything that is not a well-formed received message'() {
		for (const bad of ['', 'zz', '0', '0004', REFERENCE_PDU.slice(0, -10), null])
			assert.strictEqual(PDU.decode(bad), null, String(bad));
		assert.strictEqual(PDU.group([{ index: 0, stat: 1, pdu: 'zz' }]).unreadable, 1);
	},

	'pdu: sent messages and delivery reports are counted, not shown or called unreadable'() {
		const submit = '0001' + REFERENCE_PDU.slice(20);
		const report = '0006' + REFERENCE_PDU.slice(20);
		assert.deepStrictEqual(PDU.decode(submit), { ignored: true });
		const g = PDU.group([{ index: 0, stat: 3, pdu: submit }, { index: 1, stat: 1, pdu: report }, { index: 2, stat: 1, pdu: REFERENCE_PDU }]);
		assert.deepStrictEqual([g.entries, g.ignored, g.unreadable, g.messages.length], [3, 2, 0, 1]);
	},

	'pdu: extra copies of long-message parts are shown once, not as cut-off messages'() {
		// Mirrors a real modem: part 3 delivered three times, and a two-part message
		// whose part 1 arrived three times and part 2 five times.
		const a = (n, text) => deliver({ sender: '456', udh: [0x00, 0x03, 0x11, 0x03, n], septets: ascii(text), when: [25, 9, 6, 10, 49, n] });
		const b = (n, text) => deliver({ sender: '456', udh: [0x00, 0x03, 0x22, 0x02, n], septets: ascii(text), when: [25, 8, 30, 6, 1, n] });
		const items = [a(1, 'AutoPay was set up, '), a(2, 'click AutoP'), a(3, 'aySettings to view.'), a(3, 'aySettings to view.'), a(3, 'aySettings to view.')]
			.concat([b(1, 'Your DIGITS lines '), b(2, 'are suspended.'), b(1, 'Your DIGITS lines '), b(2, 'are suspended.'),
				b(1, 'Your DIGITS lines '), b(2, 'are suspended.'), b(2, 'are suspended.'), b(2, 'are suspended.')])
			.map((pdu, index) => ({ index, stat: 1, pdu }));
		const g = PDU.group(items);
		assert.deepStrictEqual(g.messages.map((m) => [m.text, m.received, m.total]),
			[['AutoPay was set up, click AutoPaySettings to view.', 3, 3], ['Your DIGITS lines are suspended.', 2, 2]]);
		assert.deepStrictEqual([g.entries, g.joined, g.copies], [13, 5, 8]);
		assert.deepStrictEqual(g.messages.map((m) => m.copies), [2, 6]);

		// The stored view lists every entry, in storage order, with seconds.
		assert.strictEqual(g.stored.length, 13);
		assert.deepStrictEqual(g.stored.map((r) => r.kind),
			['part', 'part', 'part', 'copy', 'copy', 'part', 'part', 'copy', 'copy', 'copy', 'copy', 'copy', 'copy']);
		assert.deepStrictEqual([g.stored[3].index, g.stored[3].part, g.stored[3].total, g.stored[3].stamp], [3, 3, 3, '2025-09-06 10:49:03']);
	},

	'pdu: a repeated single message is shown once, but the same text days apart is kept'() {
		const msg = (when) => deliver({ sender: '456', septets: ascii('Data used: 80%'), when });
		const g = PDU.group([
			{ stat: 1, pdu: msg([26, 11, 1, 9, 0, 0]) },
			{ stat: 0, pdu: msg([26, 11, 1, 9, 0, 0]) },
			{ stat: 1, pdu: msg([26, 11, 4, 9, 0, 0]) },
		]);
		assert.strictEqual(g.messages.length, 2);
		assert.strictEqual(g.copies, 1);
		assert.strictEqual(g.messages[1].unread, true, 'a copy that was unread keeps the New badge');
		assert.deepStrictEqual(g.messages.map((m) => m.copies), [0, 1]);
		assert.deepStrictEqual(g.stored.map((r) => [r.kind, r.part, r.total]), [['message', 1, 1], ['copy', 1, 1], ['message', 1, 1]]);
	},

	'pdu: a sender that reuses one reference still gets separate messages'() {
		const part = (ref, n, text, when) => deliver({ udh: [0x00, 0x03, ref, 0x02, n], septets: ascii(text), when });
		const g = PDU.group([
			{ index: 0, stat: 1, pdu: part(0, 1, 'first message, ', [26, 11, 1, 10, 0, 0]) },
			{ index: 1, stat: 1, pdu: part(0, 1, 'second message, ', [26, 11, 3, 10, 0, 0]) },
			{ index: 2, stat: 1, pdu: part(0, 2, 'part two', [26, 11, 1, 10, 0, 5]) },
			{ index: 3, stat: 1, pdu: part(0, 2, 'also part two', [26, 11, 3, 10, 0, 5]) },
		]);
		assert.deepStrictEqual(g.messages.map((m) => m.text), ['second message, also part two', 'first message, part two']);
		assert.deepStrictEqual([g.entries, g.joined], [4, 4]);
	},

	'pdu: newest message first'() {
		const older = deliver({ when: [26, 1, 1, 9, 0, 0], septets: ascii('old') });
		const newer = deliver({ when: [26, 6, 1, 9, 0, 0], septets: ascii('new') });
		assert.deepStrictEqual(PDU.group([{ stat: 1, pdu: older }, { stat: 1, pdu: newer }]).messages.map((m) => m.text), ['new', 'old']);
	},

	'ports lists serial devices and the list method names all methods'() {
		const dir = modem({}, ['ttyUSB3', 'ttyUSB2', 'ttyACM0']);
		assert.deepStrictEqual(call(dir, 'ports'), { ports: ['dev/ttyUSB2', 'dev/ttyUSB3', 'dev/ttyACM0'] });
		const r = spawnSync('dash', [PLUGIN, 'list'], { encoding: 'utf8' });
		const methods = Object.keys(JSON.parse(r.stdout));
		for (const m of ['status', 'temperature', 'ports', 'get_config', 'set_config', 'set_usbnet', 'sms'])
			assert.ok(methods.includes(m), `${m} is listed`);
	},
};

let failed = 0;
for (const [name, fn] of Object.entries(tests)) {
	try {
		fn();
		console.log(`ok    ${name}`);
	} catch (e) {
		failed++;
		console.log(`FAIL  ${name}\n      ${e.message.split('\n').join('\n      ')}`);
	}
}
console.log(`\n${Object.keys(tests).length - failed}/${Object.keys(tests).length} passed` +
	(process.env.TEST_AWK === 'posix' ? ' (gawk --posix)' : ''));
process.exit(failed ? 1 : 0);
