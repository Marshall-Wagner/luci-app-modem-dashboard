'use strict';
'require view';
'require rpc';
'require poll';
'require uci';
'require ui';
'require dom';

var callStatus = rpc.declare({ object: 'luci.modem_dashboard', method: 'status' });
var callTemperature = rpc.declare({ object: 'luci.modem_dashboard', method: 'temperature' });

var DEFAULT_INTERVAL = 5;
var MIN_INTERVAL = 2;

// Lower bounds for Excellent, Good and Fair. Anything below is Poor.
var THRESHOLDS = {
	rsrp: [ -80, -90, -100 ],
	rsrq: [ -10, -15, -20 ],
	sinr: [ 20, 13, 0 ],
	rssi: [ -65, -75, -85 ]
};

var LEVEL_LABELS = {
	4: _('Excellent'),
	3: _('Good'),
	2: _('Fair'),
	1: _('Poor')
};

var STATE_LABELS = {
	CONNECT: _('Connected'),
	NOCONN: _('Registered, idle'),
	LIMSRV: _('Limited service'),
	SEARCH: _('Searching for a network')
};

var SIM_LABELS = {
	'READY': _('Ready'),
	'NOT INSERTED': _('Not inserted'),
	'SIM PIN': _('PIN required'),
	'SIM PUK': _('PUK required'),
	'ERROR': _('Error')
};

var CSS = [
	'.ms-hero{display:flex;flex-wrap:wrap;gap:1.25rem 2.5rem;align-items:center;justify-content:space-between;padding:1.25rem;margin-bottom:1rem;border:1px solid rgba(128,128,128,.3);border-radius:10px}',
	'.ms-hero>div{min-width:0}',
	'.ms-badge{display:inline-block;padding:.3rem .8rem;border-radius:6px;color:#fff;font-size:1.6rem;font-weight:700;line-height:1.2;letter-spacing:.01em}',
	'.ms-badge-g5{background:#0f766e}.ms-badge-lte{background:#2563eb}.ms-badge-g3{background:#6b7280}.ms-badge-none{background:#b91c1c}',
	'.ms-sub{margin-top:.45rem;opacity:.75}',
	'.ms-operator{margin-top:.6rem;font-size:1.1rem;font-weight:600}',
	'.ms-label{font-size:.8rem;opacity:.7;margin-bottom:.35rem}',
	'.ms-chips{display:flex;flex-wrap:wrap;gap:.4rem}',
	'.ms-chip{padding:.2rem .65rem;border:1px solid rgba(128,128,128,.45);border-radius:6px;font-size:1.05rem;font-weight:600}',
	'.ms-signal{--ms-c:rgba(128,128,128,.5);display:flex;flex-direction:column;align-items:center;gap:.4rem}',
	'.ms-bars{display:flex;align-items:flex-end;gap:5px;height:48px}',
	'.ms-bar{display:block;width:12px;border-radius:2px;background:rgba(128,128,128,.28)}',
	'.ms-bar.on{background:var(--ms-c)}',
	'.ms-signal-label{font-weight:600}',
	'.ms-l4{--ms-c:#16a34a}.ms-l3{--ms-c:#65a30d}.ms-l2{--ms-c:#d97706}.ms-l1{--ms-c:#dc2626}',
	'.ms-cell{margin-bottom:1rem}',
	'.ms-cell-title{font-weight:600;margin-bottom:.5rem}',
	'.ms-tiles{display:grid;grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:.6rem}',
	'.ms-tile{padding:.75rem .85rem;border:1px solid rgba(128,128,128,.3);border-radius:8px}',
	'.ms-tile-label{font-size:.85rem;opacity:.75}',
	'.ms-tile-value{margin:.15rem 0;font-size:1.55rem;font-weight:700;line-height:1.25;white-space:nowrap}',
	'.ms-unit{margin-left:.25rem;font-size:.85rem;font-weight:400;opacity:.7}',
	'.ms-rate{display:flex;align-items:center;gap:.35rem;font-size:.85rem;min-height:1.2em}',
	'.ms-note{font-size:.85rem;opacity:.7;min-height:1.2em}',
	'.ms-dot{width:.6rem;height:.6rem;border-radius:50%;background:var(--ms-c);flex:none}',
	'.ms-imei{display:flex;align-items:center;gap:.5rem;flex-wrap:wrap}',
	'.ms-imei button{padding:.1rem .55rem;font-size:.8rem}',
	'.ms-tables{display:grid;grid-template-columns:repeat(auto-fit,minmax(280px,1fr));gap:1rem}',
	'.ms-scroll{overflow-x:auto}',
	'.ms-tables table{margin:0}',
	'.ms-error{padding:1rem 1.25rem;margin-bottom:1rem;border:1px solid #dc2626;border-radius:8px}',
	'.ms-error-title{font-weight:700;margin-bottom:.3rem}',
	'.ms-updated{font-size:.85rem;opacity:.65;margin:.25rem 0 1rem}',
	'.ms-temp-head{display:flex;flex-wrap:wrap;align-items:center;gap:1rem}',
	'.ms-temp-result{margin-top:.9rem}',
	'.ms-temp-value{font-size:1.55rem;font-weight:700}',
	'.ms-temp-list{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:.15rem 1.5rem;margin-top:.6rem}',
	'.ms-temp-row{display:flex;justify-content:space-between;gap:1rem}',
	'.ms-temp-row span:first-child{overflow-wrap:anywhere;opacity:.8}',
	'.ms-temp-result summary{cursor:pointer;margin-top:.5rem}'
].join('');

// E() assigns a bare string through innerHTML, while strings inside an array
// become text nodes. Operator names come from the network, so text always goes
// in as an array.
function el(tag, cls, content) {
	var children = Array.isArray(content) ? content : [ content == null ? '' : '' + content ];
	return E(tag, cls ? { 'class': cls } : {}, children);
}

function rate(metric, value) {
	if (value == null)
		return 0;

	var limits = THRESHOLDS[metric];
	for (var i = 0; i < limits.length; i++)
		if (value >= limits[i])
			return 4 - i;

	return 1;
}

function headlineCell(status) {
	var cells = status.cells || [];

	for (var i = 0; i < cells.length; i++)
		if (cells[i].rsrp != null)
			return cells[i];

	return null;
}

// RSRP says how strong the signal is and SINR how clean it is, so the weaker of
// the two sets the rating.
function overallLevel(cell) {
	if (!cell)
		return 0;

	var strength = rate('rsrp', cell.rsrp);
	var clarity = rate('sinr', cell.sinr);

	return (strength && clarity) ? Math.min(strength, clarity) : (strength || clarity);
}

function modeInfo(mode) {
	switch (mode) {
	case '5G SA':
		return { label: _('5G SA'), hint: _('Standalone 5G'), cls: 'g5' };
	case '5G NSA':
		return { label: _('5G NSA'), hint: _('5G with an LTE anchor'), cls: 'g5' };
	case 'LTE':
		return { label: _('4G LTE'), hint: null, cls: 'lte' };
	case '3G':
		return { label: _('3G'), hint: null, cls: 'g3' };
	default:
		return { label: _('No service'), hint: null, cls: 'none' };
	}
}

function signalBars(level) {
	var bars = [];

	for (var i = 1; i <= 4; i++)
		bars.push(E('span', {
			'class': 'ms-bar' + (i <= level ? ' on' : ''),
			'style': 'height:' + (i * 25) + '%'
		}));

	return E('div', { 'class': 'ms-signal ms-l' + level }, [
		E('div', { 'class': 'ms-bars', 'aria-hidden': 'true' }, bars),
		el('div', 'ms-signal-label', level ? LEVEL_LABELS[level] : _('No signal'))
	]);
}

function heroSection(status) {
	var mode = modeInfo(status.mode);
	var bands = status.bands || [];
	var operator = status.operator || {};
	var simProblem = status.sim && status.sim !== 'READY';
	var stateText = simProblem ? _('SIM: %s').format(SIM_LABELS[status.sim] || status.sim) : (STATE_LABELS[status.state] || status.state);
	var subtitle = [ mode.hint, stateText ].filter(function(s) { return s; }).join(' · ');

	return E('div', { 'class': 'ms-hero' }, [
		E('div', {}, [
			el('span', 'ms-badge ms-badge-' + mode.cls, mode.label),
			el('div', 'ms-sub', subtitle),
			el('div', 'ms-operator', operator.name || operator.plmn || _('Unknown operator'))
		]),
		E('div', {}, [
			el('div', 'ms-label', bands.length > 1 ? _('Bands') : _('Serving band')),
			bands.length
				? E('div', { 'class': 'ms-chips' }, bands.map(function(band) { return el('span', 'ms-chip', band); }))
				: el('div', 'ms-sub', _('Not available'))
		]),
		signalBars(overallLevel(headlineCell(status)))
	]);
}

function tile(label, value, unit, metric) {
	var level = rate(metric, value);
	var footer;

	if (level)
		footer = E('div', { 'class': 'ms-rate ms-l' + level }, [ E('span', { 'class': 'ms-dot' }), LEVEL_LABELS[level] ]);
	else
		footer = el('div', 'ms-note', '');

	return E('div', { 'class': 'ms-tile' }, [
		el('div', 'ms-tile-label', label),
		E('div', { 'class': 'ms-tile-value' }, [
			value == null ? '-' : '' + value,
			value == null ? '' : el('span', 'ms-unit', unit)
		]),
		footer
	]);
}

function cellTitle(status, cell) {
	var name;

	if (cell.rat === 'NR')
		name = _('5G NR');
	else
		name = (status.mode === '5G NSA') ? _('LTE anchor') : _('LTE');

	return cell.band ? name + ' · ' + cell.band : name;
}

function cellSection(status, cell) {
	var sinr = tile(_('SINR'), cell.sinr, _('dB'), 'sinr');
	var rsrp = tile(_('RSRP'), cell.rsrp, _('dBm'), 'rsrp');
	var rsrq = tile(_('RSRQ'), cell.rsrq, _('dB'), 'rsrq');

	// Quectel modems report RSSI only for LTE, so RSRQ takes the first spot on 5G.
	var tiles = (cell.rat === 'LTE')
		? [ tile(_('RSSI'), cell.rssi, _('dBm'), 'rssi'), sinr, rsrp, rsrq ]
		: [ rsrq, sinr, rsrp ];

	return E('div', { 'class': 'ms-cell' }, [
		el('div', 'ms-cell-title', cellTitle(status, cell)),
		E('div', { 'class': 'ms-tiles' }, tiles)
	]);
}

function tableRow(cells, isHeader) {
	return E('tr', { 'class': isHeader ? 'tr table-titles' : 'tr' }, cells.map(function(cell) {
		return el(isHeader ? 'th' : 'td', isHeader ? 'th left' : 'td left', cell == null ? '-' : cell);
	}));
}

function table(rows, titles) {
	var body = titles ? [ tableRow(titles, true) ] : [];

	return E('div', { 'class': 'ms-scroll' }, [
		E('table', { 'class': 'table' }, body.concat(rows.map(function(row) { return tableRow(row, false); })))
	]);
}

function gnodebText(cell) {
	if (!cell.gnb_id)
		return null;

	var decimal = parseInt(cell.gnb_id, 16);
	return isNaN(decimal) ? cell.gnb_id : decimal + ' (0x' + cell.gnb_id + ')';
}

function cellDetailsTable(status) {
	var cells = status.cells || [];
	var fields = [
		[ _('Band'), function(c) { return c.band; } ],
		[ _('Duplex'), function(c) { return c.duplex; } ],
		[ _('Bandwidth'), function(c) { return c.bandwidth_mhz != null ? c.bandwidth_mhz + ' ' + _('MHz') : null; } ],
		[ _('Channel (ARFCN)'), function(c) { return c.arfcn; } ],
		[ _('Physical cell ID'), function(c) { return c.pci; } ],
		[ _('Cell ID'), function(c) { return c.cell_id; } ],
		[ _('gNodeB ID'), gnodebText ],
		[ _('Cell global ID (NCGI)'), function(c) { return c.ncgi; } ],
		[ _('Tracking area'), function(c) { return c.tac; } ],
		[ _('CQI'), function(c) { return c.cqi; } ],
		[ _('TX power'), function(c) { return c.tx_power_dbm != null ? c.tx_power_dbm + ' ' + _('dBm') : null; } ]
	];

	var rows = fields.map(function(field) {
		return [ field[0] ].concat(cells.map(field[1]));
	}).filter(function(row) {
		return row.slice(1).some(function(value) { return value != null; });
	});

	if (!rows.length)
		return null;

	var titles = [ _('Cell') ].concat(cells.map(function(cell) {
		return (cell.rat === 'NR') ? _('5G NR') : _('LTE');
	}));

	return table(rows, titles);
}

// Kept outside the view so a reveal survives the 5-second refresh. It is not
// stored anywhere, so identifiers are masked again whenever the page reloads.
var revealed = {};

// Read-only. The plugin cannot change these identifiers, and masking them by
// default keeps them out of screenshots. Used for IMEI, IMSI and ICCID.
function identifierCell(value) {
	if (!value)
		return null;

	var masked = value.replace(/.(?=.{4})/g, '•');
	var span = E('span', {});
	var button = E('button', { 'class': 'cbi-button', 'type': 'button' });

	function paint() {
		span.textContent = revealed[value] ? value : masked;
		button.textContent = revealed[value] ? _('Hide') : _('Show');
	}

	button.addEventListener('click', function() {
		revealed[value] = !revealed[value];
		paint();
	});

	paint();

	return [ E('span', { 'class': 'ms-imei' }, [ span, button ]) ];
}

function networkModeText(pref) {
	if (!pref)
		return null;

	switch (pref) {
	case 'AUTO':
		return _('Automatic');
	case 'NR5G':
		return _('5G only (SA, as NSA also needs LTE)');
	case 'LTE':
		return _('4G LTE only');
	default:
		return pref.replace(/NR5G/g, '5G').replace(/LTE/g, '4G LTE').replace(/:/g, ' + ');
	}
}

function modemTable(status) {
	var modem = status.modem || {};
	var operator = status.operator || {};

	return table([
		[ _('Model'), [ modem.vendor, modem.model ].filter(function(s) { return s; }).join(' ') || null ],
		[ _('Firmware'), modem.firmware ],
		[ _('IMEI'), identifierCell(modem.imei) ],
		[ _('IMSI'), identifierCell(modem.imsi) ],
		[ _('ICCID'), identifierCell(modem.iccid) ],
		[ _('AT port'), modem.port ],
		[ _('SIM'), SIM_LABELS[status.sim] || status.sim ],
		[ _('Network mode setting'), networkModeText(status.mode_pref) ],
		[ _('Network code (PLMN)'), operator.plmn ]
	], [ _('Modem'), '' ]);
}

function errorBox(error) {
	var messages = {
		no_tool: [
			_('sms-tool is not installed'),
			_('This plugin talks to the modem through sms-tool. Install it from System > Software, or run "opkg install sms-tool" over SSH ("apk add sms-tool" on newer releases).')
		],
		no_port: [
			_('No Quectel modem found'),
			_('No serial port answered as a Quectel modem. Check that the modem is connected and its USB or PCIe serial driver is loaded, or choose the AT port in the Settings tab.')
		],
		no_response: [
			_('The modem stopped responding'),
			_('The AT port did not answer. The modem may be restarting. This page keeps trying.')
		],
		busy: [
			_('The modem is busy'),
			_('Another request is using the AT port. This page keeps trying.')
		],
		unsupported: [
			_('Temperature not available'),
			_('The modem gave no usable reply to AT+QTEMP.')
		]
	};

	var message = messages[error] || [
		_('The plugin backend is not responding'),
		_('If you have just installed this plugin, run "/etc/init.d/rpcd restart" on the router and reload this page.')
	];

	return E('div', { 'class': 'ms-error' }, [
		el('div', 'ms-error-title', message[0]),
		el('div', null, message[1])
	]);
}

function statusNodes(status) {
	var cells = status.cells || [];
	var details = cellDetailsTable(status);

	return [
		heroSection(status),
		E('div', {}, cells.map(function(cell) { return cellSection(status, cell); })),
		el('p', 'ms-updated', _('Updated %s').format(new Date().toLocaleTimeString())),
		E('div', { 'class': 'ms-tables' }, [ modemTable(status), details ].filter(function(node) { return node; }))
	];
}

function temperatureLevel(celsius) {
	if (celsius >= 75)
		return 1;
	return (celsius >= 65) ? 2 : 4;
}

function temperatureLabel(celsius) {
	if (celsius >= 75)
		return _('Hot');
	return (celsius >= 65) ? _('Warm') : _('Normal');
}

function temperatureNodes(result) {
	if (!result || !result.ok)
		return errorBox(result ? result.error : 'rpc');

	var sensors = result.sensors.slice().sort(function(a, b) { return b.celsius - a.celsius; });

	return E('div', {}, [
		el('div', 'ms-label', _('Hottest sensor (%s), checked at %s').format(result.max_name, new Date().toLocaleTimeString())),
		E('div', { 'class': 'ms-temp-head' }, [
			E('span', { 'class': 'ms-temp-value' }, [ result.max + ' °C' ]),
			E('span', { 'class': 'ms-rate ms-l' + temperatureLevel(result.max) }, [
				E('span', { 'class': 'ms-dot' }),
				temperatureLabel(result.max)
			])
		]),
		E('details', {}, [
			el('summary', null, _('All sensors (%d)').format(sensors.length)),
			E('div', { 'class': 'ms-temp-list' }, sensors.map(function(sensor) {
				return E('div', { 'class': 'ms-temp-row' }, [
					el('span', null, sensor.name),
					el('span', null, sensor.celsius + ' °C')
				]);
			}))
		])
	]);
}

return view.extend({
	load: function() {
		return Promise.all([
			L.resolveDefault(callStatus(), { ok: false, error: 'rpc' }),
			L.resolveDefault(uci.load('modem_dashboard'), null)
		]);
	},

	applyStatus: function(root, status) {
		if (status && status.ok) {
			this.hasData = true;
			dom.content(root, statusNodes(status));
		}
		else if (!(this.hasData && status && status.error === 'busy')) {
			dom.content(root, errorBox(status ? status.error : 'rpc'));
		}
	},

	handleTemperature: function(box) {
		return L.resolveDefault(callTemperature(), { ok: false, error: 'rpc' }).then(function(result) {
			dom.content(box, temperatureNodes(result));
		});
	},

	render: function(data) {
		var root = E('div', {});
		var temperatureBox = E('div', { 'class': 'ms-temp-result' });
		var interval = parseInt(uci.get('modem_dashboard', 'main', 'interval'), 10) || DEFAULT_INTERVAL;

		this.applyStatus(root, data[0]);

		poll.add(L.bind(function() {
			return L.resolveDefault(callStatus(), { ok: false, error: 'rpc' }).then(L.bind(this.applyStatus, this, root));
		}, this), Math.max(interval, MIN_INTERVAL));

		return E('div', {}, [
			E('style', {}, [ CSS ]),
			el('h2', null, _('Modem Dashboard')),
			root,
			E('div', { 'class': 'cbi-section' }, [
				el('h3', null, _('Modem temperature')),
				E('button', {
					'class': 'cbi-button cbi-button-action',
					'click': ui.createHandlerFn(this, 'handleTemperature', temperatureBox)
				}, [ _('Check temperature') ]),
				temperatureBox
			])
		]);
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
