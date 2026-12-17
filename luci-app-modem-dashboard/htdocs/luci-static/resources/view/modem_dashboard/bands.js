'use strict';
'require view';
'require rpc';
'require ui';
'require dom';

var callGetConfig = rpc.declare({ object: 'luci.modem_dashboard', method: 'get_config' });
var callStatus = rpc.declare({ object: 'luci.modem_dashboard', method: 'status' });
var callSetConfig = rpc.declare({
	object: 'luci.modem_dashboard',
	method: 'set_config',
	params: [ 'mode_pref', 'lte_band', 'nsa_nr5g_band', 'nr5g_band' ]
});

var callSetUsbnet = rpc.declare({
	object: 'luci.modem_dashboard',
	method: 'set_usbnet',
	params: [ 'mode' ]
});

var USB_MODES = [
	{
		value: 0,
		label: _('RMNET (QMI, raw IP)'),
		hint: _('The modem appears as a wwan device. The router\'s modem interface must use the QMI protocol.')
	},
	{
		value: 1,
		label: _('ECM (CDC Ethernet)'),
		hint: _('The modem appears as an Ethernet adapter. The router\'s modem interface must use DHCP client.')
	},
	{
		value: 2,
		label: _('MBIM'),
		hint: _('The modem appears as a wwan device. The router\'s modem interface must use the MBIM protocol.'),
		warning: _('MBIM can be less reliable than the other modes on some routers. Use RMNET or ECM unless you know you need it.')
	},
	{
		value: 3,
		label: _('RNDIS'),
		hint: _('The modem appears as an Ethernet adapter. The router\'s modem interface must use DHCP client.')
	}
];

var USB_MODE_NAMES = { 0: 'RMNET', 1: 'ECM', 2: 'MBIM', 3: 'RNDIS' };

var MODES = [
	{
		value: 'AUTO',
		label: _('Automatic'),
		hint: _('Uses 5G SA, 5G NSA or 4G LTE, whichever is available. 5G NSA needs this setting because it also uses LTE.')
	},
	{
		value: 'NR5G',
		label: _('5G SA only'),
		hint: _('Never falls back to 4G. Without a 5G SA signal the modem has no service.')
	},
	{
		value: 'LTE',
		label: _('4G LTE only'),
		hint: _('Stays on 4G and does not use 5G.')
	}
];

var GROUPS = [
	{ key: 'nr5g_band', title: _('5G SA bands'), prefix: 'n', offWhen: 1, offText: _('5G SA is turned off on this modem, so these bands cannot be changed.') },
	{ key: 'nsa_nr5g_band', title: _('5G NSA bands'), prefix: 'n', offWhen: 2, offText: _('5G NSA is turned off on this modem, so these bands cannot be changed.') },
	{ key: 'lte_band', title: _('4G LTE bands'), prefix: 'B' }
];

var CSS = [
	'.ms-intro{margin-bottom:1rem;opacity:.8}',
	'.ms-card{padding:1rem 1.25rem;margin-bottom:1rem;border:1px solid rgba(128,128,128,.3);border-radius:10px}',
	'.ms-card h3{margin:0 0 .75rem}',
	'.ms-mode{display:flex;gap:.6rem;align-items:flex-start;padding:.4rem 0;cursor:pointer}',
	'.ms-mode input{margin-top:.25rem;flex:none}',
	'.ms-hint{font-size:.85rem;opacity:.75}',
	'.ms-caution{font-size:.85rem;margin-top:.25rem;padding-left:.5rem;border-left:3px solid #d97706}',
	'.ms-group-head{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:.5rem;margin-bottom:.6rem}',
	'.ms-group-head h3{margin:0}',
	'.ms-count{font-weight:400;font-size:.85rem;opacity:.7;margin-left:.5rem}',
	'.ms-bands{display:grid;grid-template-columns:repeat(auto-fill,minmax(72px,1fr));gap:.4rem}',
	'.ms-band{display:flex;align-items:center;gap:.4rem;padding:.3rem .5rem;border:1px solid rgba(128,128,128,.35);border-radius:6px;cursor:pointer;font-weight:600}',
	'.ms-actions{display:flex;flex-wrap:wrap;gap:.6rem;margin:1rem 0}',
	'.ms-problem{padding:.75rem 1rem;margin-bottom:1rem;border:1px solid #dc2626;border-radius:8px}',
	'.ms-warn{padding:.75rem 1rem;margin:.75rem 0;border:1px solid #d97706;border-radius:8px}',
	'.ms-warn p{margin:.2rem 0}',
	'.ms-modal-actions{display:flex;justify-content:flex-end;gap:.6rem;margin-top:1rem}'
].join('');

var ERROR_TEXT = {
	invalid: _('The settings were not valid, so nothing was sent to the modem.'),
	busy: _('Another request is using the modem. Try again in a moment.'),
	no_response: _('The modem did not respond. This page now shows the settings it last reported.'),
	no_port: _('No Quectel modem was found. Check the AT port on the Settings tab.'),
	no_tool: _('sms-tool is not installed.'),
	pcie: _('The modem\'s network connection is on PCIe, so this USB setting does not apply and the modem was not restarted.'),
	unsupported: _('This modem did not report its band settings.'),
	rpc: _('The plugin backend is not responding. If you have just installed this version, log out and back in.')
};

// E() assigns a bare string through innerHTML, while strings inside an array
// become text nodes, so text always goes in as an array.
function el(tag, cls, content) {
	var children = Array.isArray(content) ? content : [ content == null ? '' : '' + content ];
	return E(tag, cls ? { 'class': cls } : {}, children);
}

function groupByKey(key) {
	return GROUPS.filter(function(group) { return group.key === key; })[0];
}

function isOff(group, config) {
	return group.offWhen !== undefined && config.nr5g_disable_mode === group.offWhen;
}

function bandNames(group, bands) {
	return bands.map(function(band) { return group.prefix + band; }).join(', ');
}

function modeLabel(value) {
	var mode = MODES.filter(function(m) { return m.value === value; })[0];
	return mode ? mode.label : value;
}

function boxesFor(root, key) {
	return Array.prototype.slice.call(root.querySelectorAll('input[data-group="' + key + '"]'));
}

function selectedBands(root, key) {
	return boxesFor(root, key)
		.filter(function(box) { return box.checked; })
		.map(function(box) { return +box.value; });
}

function selectedMode(root) {
	var checked = root.querySelector('input[name="ms-mode"]:checked');
	return checked ? checked.value : null;
}

function modeCard(current) {
	var rows = MODES.map(function(mode) {
		var input = E('input', { 'type': 'radio', 'name': 'ms-mode', 'value': mode.value });
		input.checked = (mode.value === current);

		return E('label', { 'class': 'ms-mode' }, [
			input,
			E('span', {}, [ el('strong', null, mode.label), el('div', 'ms-hint', mode.hint) ])
		]);
	});

	var known = MODES.some(function(mode) { return mode.value === current; });

	return E('div', { 'class': 'ms-card' }, [
		el('h3', null, _('Network mode')),
		known ? '' : el('p', 'ms-hint', _('Currently set to: %s').format(current || _('unknown'))),
		E('div', {}, rows)
	]);
}

function updateCount(root, group, counter) {
	var boxes = boxesFor(root, group.key);
	var selected = boxes.filter(function(box) { return box.checked; }).length;
	counter.textContent = _('%d of %d selected').format(selected, boxes.length);
}

function bandCard(root, group, supported, current, off) {
	var counter = el('span', 'ms-count', '');

	var boxes = supported.map(function(band) {
		var input = E('input', { 'type': 'checkbox', 'data-group': group.key, 'value': '' + band });
		input.checked = current.indexOf(band) >= 0;
		input.disabled = off;
		input.addEventListener('change', function() { updateCount(root, group, counter); });

		return E('label', { 'class': 'ms-band' }, [ input, group.prefix + band ]);
	});

	var setAll = function(checked) {
		boxesFor(root, group.key).forEach(function(box) { box.checked = checked; });
		updateCount(root, group, counter);
	};

	var card = E('div', { 'class': 'ms-card' }, [
		E('div', { 'class': 'ms-group-head' }, [
			E('h3', {}, [ group.title, counter ]),
			off ? '' : E('div', {}, [
				E('button', { 'class': 'cbi-button', 'type': 'button', 'data-all': group.key, 'click': function() { setAll(true); } }, [ _('Select all') ]),
				' ',
				E('button', { 'class': 'cbi-button', 'type': 'button', 'click': function() { setAll(false); } }, [ _('Clear') ])
			])
		]),
		off ? el('p', 'ms-hint', group.offText) : '',
		E('div', { 'class': 'ms-bands' }, boxes)
	]);

	counter.textContent = _('%d of %d selected').format(boxes.filter(function(label) { return label.querySelector('input').checked; }).length, boxes.length);
	return card;
}

// Lists the bands the modem is on now that the new selection would turn off.
function droppedServingBands(status, selection) {
	var dropped = [];

	(status && status.cells || []).forEach(function(cell) {
		if (!cell.band)
			return;

		var key = (cell.rat === 'LTE') ? 'lte_band' : ((status.mode === '5G SA') ? 'nr5g_band' : 'nsa_nr5g_band');
		var band = parseInt(cell.band.replace(/[^0-9]/g, ''), 10);

		if (selection[key] && selection[key].indexOf(band) < 0)
			dropped.push(cell.band);
	});

	return dropped;
}

return view.extend({
	load: function() {
		return L.resolveDefault(callGetConfig(), { ok: false, error: 'rpc' });
	},

	showForm: function(config) {
		var root = this.root;
		this.config = config;

		if (!config || !config.ok) {
			dom.content(root, el('div', 'ms-problem', ERROR_TEXT[config ? config.error : 'rpc'] || ERROR_TEXT.rpc));
			return;
		}

		var cards = [ modeCard(config.mode_pref) ];

		this.problem = E('div', {});

		GROUPS.forEach(function(group) {
			if (config.supported[group.key].length)
				cards.push(bandCard(root, group, config.supported[group.key], config.current[group.key], isOff(group, config)));
		});

		dom.content(root, cards.concat([
			this.problem,
			E('div', { 'class': 'ms-actions' }, [
				E('button', {
					'class': 'cbi-button cbi-button-positive',
					'type': 'button',
					'id': 'ms-apply',
					'click': ui.createHandlerFn(this, 'handleApply')
				}, [ _('Apply changes') ]),
				E('button', {
					'class': 'cbi-button',
					'type': 'button',
					'id': 'ms-restore',
					'click': ui.createHandlerFn(this, 'handleRestore')
				}, [ _('Restore all bands and Automatic') ])
			]),
			this.usbCard(config)
		]));
	},

	usbCard: function(config) {
		if (config.usbnet == null)
			return '';

		var current = el('p', 'ms-hint', _('Currently set to: %s').format(USB_MODE_NAMES[config.usbnet]));

		if (config.data_interface !== 0)
			return E('div', { 'class': 'ms-card' }, [
				el('h3', null, _('USB network mode')),
				current,
				el('p', 'ms-hint', _('This can only be changed when the modem\'s network connection is on USB.'))
			]);

	var rows = USB_MODES.map(function(mode) {
			var input = E('input', { 'type': 'radio', 'name': 'ms-usb', 'value': '' + mode.value });
			input.checked = (mode.value === config.usbnet);

			return E('label', { 'class': 'ms-mode' }, [
				input,
				E('span', {}, [
					el('strong', null, mode.label),
					el('div', 'ms-hint', mode.hint),
					mode.warning ? el('div', 'ms-caution', mode.warning) : ''
				])
			]);
		});

		var recommendation = el('div', 'ms-caution', [
			el('strong', null, '💡 Recommendation: '),
			el('span', null, 'Use ')
		]);
		recommendation.appendChild(el('strong', null, 'ECM (CDC Ethernet)'));
		recommendation.appendChild(document.createTextNode(
			' for most users. It\'s more stable and drops out less than RMNET/QMI. However, ECM gives the modem a private IP on the router\'s subnet (double NAT), which can cause issues with static IP setups, port forwarding, peer-to-peer gaming, or standard VPNs. If you need a true public IP, consider FRP forwarding to a VPS or VPN + packet forwarding, though this may add latency.'
		));

		return E('div', { 'class': 'ms-card' }, [
			el('h3', null, _('USB network mode')),
			current,
			E('div', {}, rows),
			recommendation,
			E('div', { 'class': 'ms-actions' }, [
				E('button', {
					'class': 'cbi-button cbi-button-negative',
					'type': 'button',
					'id': 'ms-usb-apply',
					'click': ui.createHandlerFn(this, 'handleUsbMode')
				}, [ _('Switch mode and restart modem') ])
			])
		]);
	},

	handleUsbMode: function() {
		var checked = this.root.querySelector('input[name="ms-usb"]:checked');
		var mode = checked ? +checked.value : null;

		if (mode === null || mode === this.config.usbnet) {
			ui.addNotification(null, el('p', null, _('The modem is already in that mode, so there is nothing to change.')), 'info');
			return Promise.resolve();
		}

		var selected = USB_MODES.filter(function(m) { return m.value === mode; })[0];
		var acknowledge = E('input', { 'type': 'checkbox', 'id': 'ms-usb-ack' });
		var confirm = E('button', {
			'class': 'cbi-button cbi-button-negative',
			'id': 'ms-usb-confirm',
			'click': ui.createHandlerFn(this, 'submitUsbMode', mode)
		}, [ _('Switch and restart') ]);

		confirm.disabled = true;
		acknowledge.addEventListener('change', function() { confirm.disabled = !acknowledge.checked; });

		ui.showModal(_('Switch USB network mode?'), [
			E('ul', {}, [ E('li', {}, [ el('strong', null, _('New mode: ')), selected.label ]) ]),
			E('div', { 'class': 'ms-warn' }, [
				selected.warning ? el('p', null, selected.warning) : '',
				el('p', null, _('The modem restarts now, and your internet connection drops for about a minute.')),
				el('p', null, _('You will have no internet afterwards until the router\'s modem interface matches the new mode, including its protocol and device name.')),
				el('p', null, _('The modem\'s serial ports are re-created too. If the router cannot see them after the restart, this page cannot switch the mode back.'))
			]),
			E('label', { 'class': 'ms-mode' }, [ acknowledge, el('span', null, _('I understand that I may lose internet until I reconfigure the router.')) ]),
			E('div', { 'class': 'ms-modal-actions' }, [
				E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, [ _('Cancel') ]),
				confirm
			])
		]);

		return Promise.resolve();
	},

	submitUsbMode: function(mode) {
		ui.showModal(_('Switching...'), [ el('p', 'spinning', _('Sending the new mode to the modem.')) ]);

		return L.resolveDefault(callSetUsbnet('' + mode), { ok: false, error: 'rpc' }).then(L.bind(function(result) {
			ui.hideModal();

			if (result && result.ok) {
				if (result.restarted) {
					// The modem is restarting, so it can't be asked for its settings yet.
					this.config.usbnet = mode;
					this.showForm(this.config);
					ui.addNotification(null, el('p', null, _('The modem is restarting in the new mode. This usually takes about a minute.')), 'info');
				}
				return;
			}

			var message = (result && result.error === 'rejected')
				? _('The modem did not accept the new USB network mode, so it was not restarted.')
				: (ERROR_TEXT[result ? result.error : 'rpc'] || ERROR_TEXT.rpc);

			ui.addNotification(null, el('p', null, message), 'danger');
		}, this));
	},

	handleRestore: function() {
		var root = this.root;

		GROUPS.forEach(function(group) {
			boxesFor(root, group.key).forEach(function(box) {
				if (!box.disabled)
					box.checked = true;
			});
		});

		var auto = root.querySelector('input[name="ms-mode"][value="AUTO"]');
		if (auto)
			auto.checked = true;

		return this.handleApply();
	},

	handleApply: function() {
		var root = this.root;
		var config = this.config;
		var args = { mode_pref: '', lte_band: '', nsa_nr5g_band: '', nr5g_band: '' };
		var selection = {};
		var changes = [];
		var empty = [];

		var mode = selectedMode(root);
		if (mode && mode !== config.mode_pref) {
			args.mode_pref = mode;
			changes.push([ _('Network mode'), modeLabel(mode) ]);
		}

		GROUPS.forEach(function(group) {
			if (!config.supported[group.key].length || isOff(group, config))
				return;

			var bands = selectedBands(root, group.key);
			var current = config.current[group.key];

			selection[group.key] = bands;

			// A group the modem already reports as empty is left alone.
			if (!bands.length && current.length)
				empty.push(group.title);
			else if (bands.length && bands.join(':') !== current.join(':')) {
				args[group.key] = bands.join(':');
				changes.push([ group.title, bandNames(group, bands) ]);
			}
		});

		if (empty.length) {
			dom.content(this.problem, el('div', 'ms-problem', _('Select at least one band in: %s').format(empty.join(', '))));
			return Promise.resolve();
		}

		dom.content(this.problem, '');

		if (!changes.length) {
			ui.addNotification(null, el('p', null, _('Those are already the modem\'s settings, so there is nothing to change.')), 'info');
			return Promise.resolve();
		}

		return L.resolveDefault(callStatus(), {}).then(L.bind(function(status) {
			var warnings = [ _('The modem may disconnect from the network while it applies this, usually for up to a minute. You can still reach this page over your LAN to change it back.') ];
			var dropped = droppedServingBands(status, selection);

			if (dropped.length)
				warnings.unshift(_('You are connected on %s, which this turns off. The modem will have to find another band.').format(dropped.join(', ')));

			ui.showModal(_('Apply these changes?'), [
				E('ul', {}, changes.map(function(change) {
					return E('li', {}, [ el('strong', null, change[0] + ': '), change[1] ]);
				})),
				E('div', { 'class': 'ms-warn' }, warnings.map(function(text) { return el('p', null, text); })),
				el('p', 'ms-hint', _('The modem saves these settings permanently, so they stay in place after a restart.')),
				E('div', { 'class': 'ms-modal-actions' }, [
					E('button', { 'class': 'cbi-button', 'click': ui.hideModal }, [ _('Cancel') ]),
					E('button', {
						'class': 'cbi-button cbi-button-positive',
						'id': 'ms-confirm',
						'click': ui.createHandlerFn(this, 'submit', args)
					}, [ _('Apply') ])
				])
			]);
		}, this));
	},

	submit: function(args) {
		ui.showModal(_('Applying...'), [ el('p', 'spinning', _('Sending the new settings to the modem.')) ]);

		return L.resolveDefault(callSetConfig(args.mode_pref, args.lte_band, args.nsa_nr5g_band, args.nr5g_band), { ok: false, error: 'rpc' })
			.then(L.bind(function(result) {
				ui.hideModal();
				this.report(result);

				return L.resolveDefault(callGetConfig(), { ok: false, error: 'rpc' });
			}, this))
			.then(L.bind(this.showForm, this));
	},

	report: function(result) {
		if (result && result.ok) {
			ui.addNotification(null, el('p', null, _('Saved. Check the Overview tab to see the modem reconnect.')), 'info');
			return;
		}

		var message;

		if (result && result.error === 'rejected') {
			var group = groupByKey(result.failed);
			var name = group ? group.title : _('Network mode');

			message = _('The modem did not apply the new %s. This page now shows its current setting.').format(name);

			if (result.changed && result.changed.length)
				message += ' ' + _('Settings applied before that one were kept.');
		}
		else {
			message = ERROR_TEXT[result ? result.error : 'rpc'] || ERROR_TEXT.rpc;
		}

		ui.addNotification(null, el('p', null, message), 'danger');
	},

	render: function(config) {
		this.root = E('div', {});
		this.showForm(config);

		return E('div', {}, [
			E('style', {}, [ CSS ]),
			el('h2', null, _('Network Mode and Bands')),
			el('p', 'ms-intro', _('Choose which networks and bands the modem may use. Nothing changes until you click Apply changes and confirm.')),
			this.root
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
