'use strict';
'require view';
'require rpc';
'require ui';
'require dom';

var callAtCommand = rpc.declare({
	object: 'luci.modem_dashboard',
	method: 'at_command',
	params: [ 'command' ]
});

var CSS = [
	'.ms-at-intro{margin-bottom:1rem;opacity:.8}',
	'.ms-at-actions{display:flex;flex-wrap:wrap;gap:.6rem;margin:0 0 1rem}',
	'.ms-at-hint{font-size:.85rem;opacity:.75}',
	'.ms-at-problem{padding:.75rem 1rem;margin-bottom:1rem;border:1px solid #dc2626;border-radius:8px}',
	'.ms-at-warn{padding:.75rem 1rem;margin:.5rem 0 1rem;border:1px solid #d97706;border-radius:8px}',
	'.ms-at-input-area{margin-bottom:1.25rem}',
	'.ms-at-textarea{width:100%;min-height:80px;font-family:monospace;font-size:.95rem;padding:.6rem .8rem;border:1px solid rgba(128,128,128,.3);border-radius:6px;resize:vertical}',
	'.ms-at-textarea:focus{outline:none;border-color:#2563eb;box-shadow:0 0 0 2px rgba(37,99,235,.2)}',
	'.ms-at-label{font-weight:600;margin-bottom:.4rem;display:block}',
	'.ms-at-result{padding:.8rem 1rem;border:1px solid rgba(128,128,128,.3);border-radius:8px;background:#f9fafb;min-height:60px}',
	'.ms-at-result pre{margin:0;white-space:pre-wrap;word-break:break-all;font-family:monospace;font-size:.9rem;line-height:1.5}',
	'.ms-at-result.ms-empty{opacity:.7;font-style:italic}',
	'.ms-at-sent{font-size:.8rem;opacity:.6;margin-top:.3rem}'
].join('');

var ERROR_TEXT = {
	rpc: _('RPC call failed. Check that rpcd is running.'),
	no_tool: _('sms-tool is not installed.'),
	no_port: _('No Quectel modem was found. Check the AT port on the Settings tab.'),
	no_response: _('The modem did not respond. Try again in a moment.'),
	busy: _('Another request is using the modem. Try again in a moment.'),
	empty: _('Please enter an AT command.'),
	invalid: _('Invalid characters in command. Use only alphanumeric, spaces, and common punctuation.')
};

function el(tag, cls, content) {
	var children = Array.isArray(content) ? content : [ content == null ? '' : '' + content ];
	return E(tag, cls ? { 'class': cls } : {}, children);
}

return view.extend({
	load: function() {
		return Promise.resolve();
	},

	renderResult: function(box, result) {
		if (!result || !result.ok) {
			var errMsg = ERROR_TEXT[result ? result.error : 'rpc'] || ERROR_TEXT.rpc;
			dom.content(box, el('div', 'ms-at-problem', errMsg));
			return;
		}

		var cmdDisplay = result.command ? '> ' + result.command : '';
		var responseText = result.response || '(empty response)';

		dom.content(box, [
			E('div', { 'class': 'ms-at-result' }, [
				el('pre', null, cmdDisplay),
				el('pre', null, responseText)
			]),
			el('div', 'ms-at-sent', _('Sent at %s').format(new Date().toLocaleTimeString()))
		]);
	},

	handleSend: function(resultBox) {
		var ta = document.querySelector('.ms-at-textarea');
		if (!ta) {
			dom.content(resultBox, el('div', 'ms-at-problem', _('Textarea not found.')));
			return;
		}
		var rawValue = ta.value;
		var cmd = (rawValue || '').trim();
		if (!cmd) {
			dom.content(resultBox, el('div', 'ms-at-problem', ERROR_TEXT.empty));
			return;
		}

		// Disable the button and show loading state
		ta.disabled = true;
		var actionsDiv = ta.nextElementSibling;
		if (actionsDiv && actionsDiv.classList.contains('ms-at-actions')) {
			var btns = actionsDiv.querySelectorAll('button');
			for (var i = 0; i < btns.length; i++)
				btns[i].disabled = true;
			if (btns[0])
				btns[0].textContent = _('Sending...');
		}

		L.resolveDefault(callAtCommand(cmd), { ok: false, error: 'rpc' }).then(function(result) {
			this.renderResult(resultBox, result);
			ta.disabled = false;
			if (actionsDiv && actionsDiv.classList.contains('ms-at-actions')) {
				var btns = actionsDiv.querySelectorAll('button');
				for (var i = 0; i < btns.length; i++)
					btns[i].disabled = false;
				if (btns[0])
					btns[0].textContent = _('Send');
			}
		}.bind(this));
	},

	render: function() {
		var textarea = E('textarea', {
			'class': 'ms-at-textarea cbi-inputTextarea',
			'placeholder': 'AT+CSQ\nAT+CGSN\nATI',
			'rows': 4
		});

		var sendBtn = E('button', {
			'class': 'cbi-button cbi-button-action',
			'type': 'button',
			'click': ui.createHandlerFn(this, function() { this.handleSend(resultBox); }.bind(this))
		}, [ _('Send') ]);

		var clearBtn = E('button', {
			'class': 'cbi-button cbi-button-negative',
			'type': 'button',
			'click': ui.createHandlerFn(this, function() { 
				var ta = document.querySelector('.ms-at-textarea');
				if (ta) ta.value = ''; 
			})
		}, [ _('Clear') ]);

		var resultBox = E('div', {});

		var page = E('div', {}, [
			E('style', {}, [ CSS ]),
			el('h2', null, _('AT Commands')),
			el('p', 'ms-at-intro', _('Send arbitrary AT commands directly to the modem. Use this for diagnostics or commands not covered by other tabs.')),
			E('div', { 'class': 'ms-at-input-area' }, [
				el('label', 'ms-at-label', _('Command')),
				textarea,
				E('div', { 'class': 'ms-at-actions' }, [
					sendBtn,
					clearBtn
				])
			]),
			E('div', {}, [
				el('h3', null, _('Response'))
			]),
			resultBox
		]);

		return page;
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
