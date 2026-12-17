'use strict';
'require view';
'require rpc';
'require ui';
'require dom';
'require modem_dashboard.pdu as pdu';

var callSms = rpc.declare({ object: 'luci.modem_dashboard', method: 'sms' });

var STORAGE_NAMES = {
	SM: _('SIM card'),
	ME: _('modem memory'),
	MT: _('modem memory')
};

var ERROR_TEXT = {
	no_tool: _('sms-tool is not installed.'),
	no_port: _('No Quectel modem was found. Check the AT port on the Settings tab.'),
	no_response: _('The modem did not respond. Try again in a moment.'),
	busy: _('Another request is using the modem. Try again in a moment.'),
	sms_error: _('The modem could not list messages. Check that a SIM card is inserted.'),
	rpc: _('The plugin backend is not responding. If you have just installed this version, log out and back in.')
};

var CSS = [
	'.ms-intro{margin-bottom:1rem;opacity:.8}',
	'.ms-actions{display:flex;flex-wrap:wrap;gap:.6rem;margin:0 0 1rem}',
	'.ms-hint{font-size:.85rem;opacity:.75}',
	'.ms-problem{padding:.75rem 1rem;margin-bottom:1rem;border:1px solid #dc2626;border-radius:8px}',
	'.ms-warn{padding:.75rem 1rem;margin:.5rem 0 1rem;border:1px solid #d97706;border-radius:8px}',
	'.ms-msg{padding:.8rem 1rem;margin-bottom:.6rem;border:1px solid rgba(128,128,128,.3);border-radius:8px}',
	'.ms-msg-head{display:flex;flex-wrap:wrap;align-items:center;gap:.5rem;margin-bottom:.35rem}',
	'.ms-msg-time{margin-left:auto;font-size:.85rem;opacity:.7}',
	'.ms-msg-text{white-space:pre-wrap;overflow-wrap:anywhere}',
	'.ms-msg-text.ms-hidden{font-style:italic;opacity:.6}',
	'.ms-new{padding:.05rem .45rem;border-radius:4px;background:#2563eb;color:#fff;font-size:.75rem;font-weight:600}',
	'.ms-copy{padding:.05rem .45rem;border-radius:4px;border:1px solid #d97706;font-size:.75rem;font-weight:600}',
	'.ms-empty{opacity:.7}'
].join('');

// Kept outside the view so a reveal survives Refresh. It is not stored, so the
// messages are hidden again whenever the page is reloaded.
var revealed = false;
var showStored = false;

// E() assigns a bare string through innerHTML, while strings inside an array
// become text nodes. Message text and senders come from the network, so text
// always goes in as an array.
function el(tag, cls, content) {
	var children = Array.isArray(content) ? content : [ content == null ? '' : '' + content ];
	return E(tag, cls ? { 'class': cls } : {}, children);
}

// Phone numbers keep their last four digits; sender names like a carrier's are
// not personal, so they are left alone.
function maskSender(sender) {
	return /^\+?[0-9]{6,}$/.test(sender) ? sender.replace(/[0-9](?=[0-9]{4})/g, '•') : sender;
}

function messageCard(m) {
	var text;

	if (m.binary)
		text = el('div', 'ms-msg-text ms-hint', _('Binary message, not shown'));
	else if (revealed)
		text = el('div', 'ms-msg-text', m.text);
	else
		text = el('div', 'ms-msg-text ms-hidden', _('Hidden'));

	return E('div', { 'class': 'ms-msg' }, [
		E('div', { 'class': 'ms-msg-head' }, [
			el('strong', null, revealed ? m.sender : maskSender(m.sender)),
			m.unread ? el('span', 'ms-new', _('New')) : '',
			el('span', 'ms-msg-time', m.time ? m.time + ' UTC' + m.zone : '')
		]),
		text,
		(m.received < m.total) ? el('div', 'ms-hint', _('%d of %d parts received').format(m.received, m.total)) : '',
		m.copies ? el('div', 'ms-hint', _('Extra copies stored: %d').format(m.copies)) : ''
	]);
}

// One entry as the modem stores it, with its storage slot and time to the second.
function storedCard(row) {
	var label;
	var body = '';

	if (row.kind === 'unreadable')
		label = _('Could not be read');
	else if (row.kind === 'other')
		label = _('Sent message or delivery report');
	else
		label = (row.total > 1) ? _('Part %d of %d').format(row.part, row.total) : _('Single message');

	if (row.kind !== 'unreadable' && row.kind !== 'other') {
		if (row.binary)
			body = el('div', 'ms-msg-text ms-hint', _('Binary message, not shown'));
		else if (revealed)
			body = el('div', 'ms-msg-text', row.text);
		else
			body = el('div', 'ms-msg-text ms-hidden', _('Hidden'));
	}

	return E('div', { 'class': 'ms-msg' }, [
		E('div', { 'class': 'ms-msg-head' }, [
			el('strong', null, '#' + row.index),
			row.sender ? el('span', null, revealed ? row.sender : maskSender(row.sender)) : '',
			el('span', 'ms-hint', label),
			(row.kind === 'copy') ? el('span', 'ms-copy', _('Extra copy')) : '',
			row.unread ? el('span', 'ms-new', _('New')) : '',
			el('span', 'ms-msg-time', row.stamp ? row.stamp + ' UTC' + row.zone : '')
		]),
		body
	]);
}

return view.extend({
	load: function() {
		return L.resolveDefault(callSms(), { ok: false, error: 'rpc' });
	},

	showList: function(result) {
		this.result = result;
		this.toggle.textContent = revealed ? _('Hide messages') : _('Show messages');
		this.storedToggle.textContent = showStored ? _('Show joined messages') : _('Show stored entries');

		if (!result || !result.ok) {
			dom.content(this.list, el('div', 'ms-problem', ERROR_TEXT[result ? result.error : 'rpc'] || ERROR_TEXT.rpc));
			return;
		}

		var parsed = pdu.group(result.messages);
		var nodes = [];

		if (result.used != null && result.total != null) {
			nodes.push(el('p', 'ms-hint', _('Storage (%s): %d of %d entries used').format(
				STORAGE_NAMES[result.storage] || result.storage || _('unknown'), result.used, result.total)));

			if (result.total > 0 && result.used >= result.total)
				nodes.push(el('div', 'ms-warn', _('Message storage is full, so new messages cannot arrive until some are deleted. This page cannot delete messages.')));

			if (parsed.entries < result.used)
				nodes.push(el('p', 'ms-hint', _('The modem listed only %d of the %d stored entries.').format(parsed.entries, result.used)));
		}

		// Each part of a long message is its own entry on the modem, so the
		// number shown is usually smaller than the number stored.
		if (parsed.entries !== parsed.messages.length) {
			var notes = [ _('Showing %d messages from %d stored entries.').format(parsed.messages.length, parsed.entries) ];
			if (parsed.joined)
				notes.push(_('%d entries are parts of long messages and are shown joined.').format(parsed.joined));
			if (parsed.copies)
				notes.push(_('%d are extra copies of messages the network delivered more than once, shown only once.').format(parsed.copies));
			if (parsed.ignored)
				notes.push(_('%d are sent messages or delivery reports, which are not shown.').format(parsed.ignored));
			if (parsed.unreadable)
				notes.push(_('%d could not be read.').format(parsed.unreadable));
			nodes.push(el('p', 'ms-hint', notes.join(' ')));
		}

		if (showStored && parsed.stored.length) {
			nodes.push(el('p', 'ms-hint', _('Every entry stored on the modem, in storage order. Each part of a long message, and each extra copy the network delivered, is a separate entry.')));
			nodes = nodes.concat(parsed.stored.map(storedCard));
		}
		else if (!showStored && parsed.messages.length)
			nodes = nodes.concat(parsed.messages.map(messageCard));
		else
			nodes.push(el('p', 'ms-empty', _('No messages')));

		dom.content(this.list, nodes);
	},

	handleRefresh: function() {
		return L.resolveDefault(callSms(), { ok: false, error: 'rpc' }).then(L.bind(this.showList, this));
	},

	handleToggle: function() {
		revealed = !revealed;
		this.showList(this.result);
	},

	handleStoredToggle: function() {
		showStored = !showStored;
		this.showList(this.result);
	},

	render: function(result) {
		this.list = E('div', {});
		this.toggle = E('button', {
			'class': 'cbi-button',
			'type': 'button',
			'click': ui.createHandlerFn(this, 'handleToggle')
		}, [ _('Show messages') ]);
		this.storedToggle = E('button', {
			'class': 'cbi-button',
			'type': 'button',
			'click': ui.createHandlerFn(this, 'handleStoredToggle')
		}, [ _('Show stored entries') ]);

		var page = E('div', {}, [
			E('style', {}, [ CSS ]),
			el('h2', null, _('Messages')),
			el('p', 'ms-intro', _('Text messages stored on the modem and SIM card, newest first. Message text is hidden until you show it. Loading this page marks new messages as read on the modem.')),
			E('div', { 'class': 'ms-actions' }, [
				E('button', {
					'class': 'cbi-button cbi-button-action',
					'type': 'button',
					'click': ui.createHandlerFn(this, 'handleRefresh')
				}, [ _('Refresh') ]),
				this.toggle,
				this.storedToggle
			]),
			this.list
		]);

		this.showList(result);
		return page;
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
