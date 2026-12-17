'use strict';
'require baseclass';

// Decodes received SMS from PDU mode (3GPP TS 23.040). Only SMS-DELIVER, the
// type used for received messages, is decoded. Nothing here talks to the modem.

// GSM 7-bit default alphabet, indexed by septet value. 0x1B is the escape to the
// extension table, so it has no character of its own.
var GSM7 = [].concat(
	'@£$¥èéùìòÇ'.split(''), [ '\n' ], 'Øø'.split(''), [ '\r' ], 'Åå'.split(''),
	'Δ_ΦΓΛΩΠΨΣΘΞ'.split(''), [ '' ], 'ÆæßÉ'.split(''),
	' !"#¤%&\'()*+,-./0123456789:;<=>?'.split(''),
	'¡ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§'.split(''),
	'¿abcdefghijklmnopqrstuvwxyzäöñüà'.split('')
);

var EXTENSION = {
	0x0A: '\f', 0x14: '^', 0x28: '{', 0x29: '}', 0x2F: '\\',
	0x3C: '[', 0x3D: '~', 0x3E: ']', 0x40: '|', 0x65: '€'
};

function octets(hex) {
	var out = [];
	for (var i = 0; i + 1 < hex.length; i += 2)
		out.push(parseInt(hex.substr(i, 2), 16));
	return out;
}

// Septets are packed least significant bit first across octet boundaries.
function unpackSeptets(data, count) {
	var out = [];
	for (var i = 0; i < count; i++) {
		var bit = i * 7;
		var at = bit >> 3;
		var shift = bit & 7;
		out.push(((data[at] >> shift) | ((data[at + 1] || 0) << (8 - shift))) & 0x7F);
	}
	return out;
}

function gsm7Text(values) {
	var text = '';
	for (var i = 0; i < values.length; i++) {
		if (values[i] === 0x1B) {
			i++;
			if (i < values.length)
				text += (EXTENSION[values[i]] !== undefined) ? EXTENSION[values[i]] : GSM7[values[i]];
		}
		else {
			text += GSM7[values[i]];
		}
	}
	return text;
}

function ucs2Text(data) {
	var text = '';
	for (var i = 0; i + 1 < data.length; i += 2)
		text += String.fromCharCode((data[i] << 8) | data[i + 1]);
	return text;
}

// Semi-octets are stored with the digits of each octet swapped.
function swapped(octet) {
	return (octet & 0x0F) * 10 + (octet >> 4);
}

function pad(n) {
	return (n < 10 ? '0' : '') + n;
}

function timestamp(t) {
	var year = swapped(t[0]);
	year += (year < 70) ? 2000 : 1900;

	// Offset from UTC in quarter hours; bit 3 of the raw octet is the sign.
	var quarters = (t[6] & 0x07) * 10 + (t[6] >> 4);
	var minutes = ((t[6] & 0x08) ? -1 : 1) * quarters * 15;
	var abs = Math.abs(minutes);

	return {
		time: year + '-' + pad(swapped(t[1])) + '-' + pad(swapped(t[2])) + ' ' + pad(swapped(t[3])) + ':' + pad(swapped(t[4])),
		seconds: pad(swapped(t[5])),
		zone: (minutes < 0 ? '-' : '+') + pad(Math.floor(abs / 60)) + ':' + pad(abs % 60),
		epoch: Date.UTC(year, swapped(t[1]) - 1, swapped(t[2]), swapped(t[3]), swapped(t[4]), swapped(t[5])) - minutes * 60000
	};
}

function address(data, pos) {
	var digits = data[pos];
	var type = data[pos + 1];
	var raw = data.slice(pos + 2, pos + 2 + ((digits + 1) >> 1));
	var numbering = (type >> 4) & 0x07;
	var value = '';

	if (numbering === 5) {
		// Alphanumeric sender name, packed like message text.
		value = gsm7Text(unpackSeptets(raw, Math.floor(digits * 4 / 7)));
	}
	else {
		for (var i = 0; i < raw.length; i++)
			value += (raw[i] & 0x0F).toString(16) + (raw[i] >> 4).toString(16);
		value = value.slice(0, digits).replace(/a/g, '*').replace(/b/g, '#').replace(/[c-f]/g, '');
		if (numbering === 1)
			value = '+' + value;
	}

	return { value: value, next: pos + 2 + raw.length };
}

function alphabet(dcs) {
	var group = dcs >> 4;

	if (group < 8) {
		var bits = (dcs >> 2) & 0x03;
		return (bits === 2) ? 'ucs2' : (bits === 1) ? 'binary' : 'gsm7';
	}
	if (group === 0x0E)
		return 'ucs2';
	if (group === 0x0F)
		return (dcs & 0x04) ? 'binary' : 'gsm7';
	return 'gsm7';
}

function concatenation(header) {
	for (var i = 0; i + 1 < header.length; i += 2 + header[i + 1]) {
		var len = header[i + 1];
		var d = header.slice(i + 2, i + 2 + len);

		if (header[i] === 0x00 && len === 3)
			return { ref: d[0], total: d[1], part: d[2] };
		if (header[i] === 0x08 && len === 4)
			return { ref: (d[0] << 8) | d[1], total: d[2], part: d[3] };
	}
	return null;
}

// Returns null for anything that is not a well-formed SMS-DELIVER.
function decode(hex) {
	if (typeof hex !== 'string' || !/^(?:[0-9A-Fa-f]{2})+$/.test(hex))
		return null;

	var data = octets(hex);
	var pos = data[0] + 1;

	if (pos >= data.length)
		return null;

	// Sent messages (SMS-SUBMIT) and delivery reports share the store but are
	// not received messages, so they are reported separately rather than shown.
	if ((data[pos] & 0x03) !== 0)
		return { ignored: true };

	var udhi = (data[pos] & 0x40) !== 0;
	pos++;

	if (pos + 2 > data.length)
		return null;

	var sender = address(data, pos);
	pos = sender.next;

	if (pos + 10 > data.length)
		return null;

	var dcs = data[pos + 1];
	var time = timestamp(data.slice(pos + 2, pos + 9));
	var udl = data[pos + 9];
	var ud = data.slice(pos + 10);
	var kind = alphabet(dcs);
	var headerLength = 0;
	var concat = null;

	if (udhi) {
		if (!ud.length || ud[0] + 1 > ud.length)
			return null;
		headerLength = ud[0] + 1;
		concat = concatenation(ud.slice(1, headerLength));
	}

	var text = '';

	if (kind === 'gsm7') {
		if (Math.ceil(udl * 7 / 8) > ud.length)
			return null;
		// Text starts on the first septet boundary after the header.
		text = gsm7Text(unpackSeptets(ud, udl).slice(Math.ceil(headerLength * 8 / 7)));
	}
	else if (kind === 'ucs2') {
		if (udl > ud.length)
			return null;
		text = ucs2Text(ud.slice(headerLength, udl));
	}

	return {
		sender: sender.value,
		time: time.time,
		stamp: time.time + ':' + time.seconds,
		zone: time.zone,
		epoch: time.epoch,
		text: text,
		binary: kind === 'binary',
		concat: (concat && concat.total > 1) ? concat : null
	};
}

var ONE_DAY = 24 * 60 * 60 * 1000;

// Networks sometimes deliver the same message, or the same part of a long
// message, more than once. Identical text from the same sender this close
// together is treated as one extra copy rather than a new message.
var COPY_WINDOW = 10 * 60 * 1000;

function isCopy(a, b) {
	return a.sender === b.sender && a.text === b.text && Math.abs(a.epoch - b.epoch) <= COPY_WINDOW;
}

function findCopyOfPart(open, m) {
	return open.filter(function(g) {
		var p = g.pieces[m.concat.part];
		return p && g.ref === m.concat.ref && g.total === m.concat.total && isCopy(p, m);
	})[0] || null;
}

// Parts belong together when they share sender, reference and part count, the
// part number is still free, and they arrived within a day of each other. Some
// senders reuse one reference for every message, so the reference alone would
// merge separate messages into one.
function findGroup(open, m) {
	var best = null;

	open.forEach(function(g) {
		if (g.sender !== m.sender || g.ref !== m.concat.ref || g.total !== m.concat.total || g.pieces[m.concat.part])
			return;
		var gap = Math.abs(g.epoch - m.epoch);
		if (gap <= ONE_DAY && (!best || gap < best.gap))
			best = { group: g, gap: gap };
	});

	return best ? best.group : null;
}

function assemble(g) {
	var entry = { sender: g.sender, total: g.total, received: 0, text: '', unread: false, binary: false, copies: g.copies };
	var first = null;

	for (var n = 1; n <= g.total; n++) {
		var piece = g.pieces[n];
		if (!piece)
			continue;
		entry.received++;
		entry.text += piece.text;
		entry.unread = entry.unread || piece.unread;
		entry.binary = entry.binary || piece.binary;
		if (!first || piece.epoch < first.epoch)
			first = piece;
	}

	entry.time = first.time;
	entry.zone = first.zone;
	entry.epoch = first.epoch;
	return entry;
}

// Decodes the backend's [{ index, stat, pdu }] list, joins the parts of long
// messages, and sorts newest first. stat 0 means the message was unread before
// this listing. The counts let the page explain why fewer messages are shown
// than the modem has stored entries, and stored lists every entry as the modem
// holds it: kind is message, part, copy, other (sent or a delivery report) or
// unreadable.
function group(items) {
	var messages = [];
	var singles = [];
	var open = [];
	var stored = [];
	var counts = { entries: 0, joined: 0, copies: 0, ignored: 0, unreadable: 0 };

	(items || []).forEach(function(item) {
		var m = decode(item.pdu);
		var row = { index: item.index, unread: item.stat === 0 };

		stored.push(row);
		counts.entries++;

		if (!m) {
			row.kind = 'unreadable';
			counts.unreadable++;
			return;
		}
		if (m.ignored) {
			row.kind = 'other';
			counts.ignored++;
			return;
		}

		row.sender = m.sender;
		row.stamp = m.stamp;
		row.zone = m.zone;
		row.text = m.text;
		row.binary = m.binary;
		row.part = m.concat ? m.concat.part : 1;
		row.total = m.concat ? m.concat.total : 1;
		m.unread = row.unread;

		if (!m.concat) {
			var copy = singles.filter(function(s) { return isCopy(s, m); })[0];
			if (copy) {
				copy.unread = copy.unread || m.unread;
				copy.copies++;
				counts.copies++;
				row.kind = 'copy';
				return;
			}
			var single = { sender: m.sender, time: m.time, zone: m.zone, epoch: m.epoch, text: m.text,
				binary: m.binary, unread: m.unread, total: 1, received: 1, copies: 0 };
			singles.push(single);
			messages.push(single);
			row.kind = 'message';
			return;
		}

		var original = findCopyOfPart(open, m);
		if (original) {
			original.copies++;
			counts.copies++;
			row.kind = 'copy';
			return;
		}

		counts.joined++;
		row.kind = 'part';
		var g = findGroup(open, m);
		if (!g) {
			g = { sender: m.sender, ref: m.concat.ref, total: m.concat.total, pieces: {}, epoch: m.epoch, copies: 0 };
			open.push(g);
		}
		g.pieces[m.concat.part] = m;
		if (m.epoch < g.epoch)
			g.epoch = m.epoch;
	});

	open.forEach(function(g) { messages.push(assemble(g)); });
	messages.sort(function(a, b) { return b.epoch - a.epoch; });

	return { messages: messages, stored: stored, entries: counts.entries, joined: counts.joined,
		copies: counts.copies, ignored: counts.ignored, unreadable: counts.unreadable };
}

return baseclass.extend({
	decode: decode,
	group: group
});
