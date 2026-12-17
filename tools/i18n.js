#!/usr/bin/env node
// Keeps the translations in step with the text in the LuCI pages.
//
//   node tools/i18n.js
//
// Regenerates po/templates/modem-dashboard.pot from the pages, menu and ACL, then
// checks every language in po/. It fails if a translation keeps text the pages
// no longer use, or changes the %s / %d placeholders, because LuCI fills those
// in order.

'use strict';

const fs = require('fs');
const path = require('path');

const PKG = path.join(__dirname, '..', 'luci-app-modem-dashboard');
const PO_DIR = path.join(PKG, 'po');
const TEMPLATE = path.join(PO_DIR, 'templates', 'modem-dashboard.pot');

function walk(dir) {
	return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const full = path.join(dir, entry.name);
		return entry.isDirectory() ? walk(full) : [full];
	}).sort();
}

function unescapeJs(s) {
	return s.replace(/\\(.)/g, (_, c) => ({ n: '\n', t: '\t' }[c] || c));
}

// Returns [{ msgid, refs: [file] }] in order of first appearance.
function extract() {
	const found = new Map();
	const add = (msgid, file) => {
		const ref = path.relative(path.join(__dirname, '..'), file).replace(/\\/g, '/');
		if (!found.has(msgid))
			found.set(msgid, new Set());
		found.get(msgid).add(ref);
	};

	for (const file of walk(path.join(PKG, 'htdocs')).filter((f) => f.endsWith('.js'))) {
		const source = fs.readFileSync(file, 'utf8');
		const pattern = /\b_\(\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")\s*\)/g;
		for (const match of source.matchAll(pattern))
			add(unescapeJs(match[1] !== undefined ? match[1] : match[2]), file);
	}

	const menu = path.join(PKG, 'root/usr/share/luci/menu.d/luci-app-modem-dashboard.json');
	for (const item of Object.values(JSON.parse(fs.readFileSync(menu, 'utf8'))))
		if (item.title)
			add(item.title, menu);

	const acl = path.join(PKG, 'root/usr/share/rpcd/acl.d/luci-app-modem-dashboard.json');
	for (const group of Object.values(JSON.parse(fs.readFileSync(acl, 'utf8'))))
		if (group.description)
			add(group.description, acl);

	return [...found].map(([msgid, refs]) => ({ msgid, refs: [...refs] }));
}

function quote(s) {
	return '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n').replace(/\t/g, '\\t') + '"';
}

// PO string escapes (\" \\ \n \t) are a subset of JSON's.
function unquote(s) {
	return JSON.parse(s);
}

// Minimal PO reader: msgid/msgstr pairs with continuation lines.
function readPo(file) {
	const entries = [];
	let current = null;
	let field = null;

	for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
		const line = raw.trim();
		if (line.startsWith('msgid ')) {
			current = { msgid: unquote(line.slice(6)), msgstr: '' };
			entries.push(current);
			field = 'msgid';
		}
		else if (line.startsWith('msgstr ')) {
			current.msgstr = unquote(line.slice(7));
			field = 'msgstr';
		}
		else if (line.startsWith('"') && current) {
			current[field] += unquote(line);
		}
	}

	return entries.filter((e) => e.msgid !== '');
}

function poText(entries, header) {
	const out = ['msgid ""', 'msgstr ""'].concat(header.map((h) => quote(h + '\n')), '');
	for (const e of entries) {
		for (const ref of e.refs || [])
			out.push('#: ' + ref);
		out.push('msgid ' + quote(e.msgid), 'msgstr ' + quote(e.msgstr || ''), '');
	}
	return out.join('\n');
}

function placeholders(s) {
	return (s.match(/%[sdfx%]/g) || []).join(' ');
}

function main() {
	const template = extract();
	fs.mkdirSync(path.dirname(TEMPLATE), { recursive: true });
	fs.writeFileSync(TEMPLATE, poText(template, ['Content-Type: text/plain; charset=UTF-8']));
	console.log(`${path.relative(process.cwd(), TEMPLATE)}: ${template.length} strings`);

	const known = new Map(template.map((e) => [e.msgid, e]));
	let problems = 0;

	for (const lang of fs.readdirSync(PO_DIR).filter((d) => d !== 'templates').sort()) {
		const file = path.join(PO_DIR, lang, 'modem-dashboard.po');
		if (!fs.existsSync(file))
			continue;

		const entries = readPo(file);
		const seen = new Set();
		let translated = 0;

		for (const e of entries) {
			if (seen.has(e.msgid)) {
				console.log(`  ${lang}: duplicate: ${e.msgid}`);
				problems++;
			}
			seen.add(e.msgid);

			if (!known.has(e.msgid)) {
				console.log(`  ${lang}: no longer used: ${e.msgid}`);
				problems++;
			}
			if (e.msgstr) {
				translated++;
				if (placeholders(e.msgid) !== placeholders(e.msgstr)) {
					console.log(`  ${lang}: placeholders differ: ${e.msgid}  =>  ${e.msgstr}`);
					problems++;
				}
			}
		}

		const missing = template.filter((e) => !seen.has(e.msgid)).length;
		console.log(`${lang}: ${translated} translated, ${missing} missing from the file`);
	}

	if (problems) {
		console.log(`\n${problems} problem(s) found`);
		process.exit(1);
	}
}

module.exports = { extract, readPo, poText, placeholders };

if (require.main === module)
	main();
