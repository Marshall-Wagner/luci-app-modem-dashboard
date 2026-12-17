'use strict';
'require view';
'require form';
'require rpc';

var callPorts = rpc.declare({ object: 'luci.modem_dashboard', method: 'ports' });

return view.extend({
	load: function() {
		return L.resolveDefault(callPorts(), { ports: [] });
	},

	render: function(data) {
		var map = new form.Map('modem_dashboard', _('Modem Dashboard Settings'));
		var section = map.section(form.NamedSection, 'main', 'modem_dashboard');
		var option;

		option = section.option(form.Value, 'device', _('AT port'),
			_('The serial port used to query the modem. Automatic detection looks for the port that answers as a Quectel modem.'));
		option.value('auto', _('Detect automatically'));
		(data.ports || []).forEach(function(port) { option.value(port); });
		option.default = 'auto';
		option.rmempty = false;
		option.validate = function(sectionId, value) {
			if (value === 'auto' || (/^\/dev\/[A-Za-z0-9_.\/-]+$/.test(value) && value.indexOf('..') < 0))
				return true;
			return _('Enter "auto" or a device path such as /dev/ttyUSB2');
		};

		option = section.option(form.Value, 'interval', _('Refresh interval'),
			_('Seconds between signal updates on the Overview page.'));
		option.datatype = 'range(2,60)';
		option.default = '5';
		option.rmempty = false;

		return map.render();
	}
});
