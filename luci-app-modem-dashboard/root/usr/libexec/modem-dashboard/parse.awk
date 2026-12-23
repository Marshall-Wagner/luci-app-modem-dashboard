# Turns the AT transcript collected by luci.modem_dashboard into JSON.
#
# Field positions and scaling follow the Quectel RG520N/RG525F/RG5x0F/RM5x0N
# AT Commands Manual: AT+QENG (5.20), AT+QNWINFO (5.18), AT+QSPN (5.19) and
# AT+CSQ (5.9). AT+QCAINFO and AT+QTEMP are not in that manual, so their parsers
# assume as little as possible about the response layout.
#
# Each response in the transcript follows a "@@NAME" marker line.
# Run with -v mode=temperature to report +QTEMP sensors, -v mode=bands to
# report the band and network mode settings, or -v mode=sms to list stored
# messages, instead of status.
#
# Written for BusyBox awk: POSIX features only, and fields go through the global
# F[] array rather than untyped local arrays.

BEGIN {
	split("1.4 3 5 10 15 20", LTE_BW, " ")
	split("5 10 15 20 25 30 40 50 60 70 80 90 100 200 400 35 45", NR_BW, " ")
	split("15 30 60 120 240", NR_SCS, " ")
	band_count = 0
	sensor_count = 0
}

function trim(s) {
	sub(/^[ \t]+/, "", s)
	sub(/[ \t]+$/, "", s)
	return s
}

# Splits a response into F[1..n], honouring quotes so that an operator name
# containing a comma stays in one field.
function csv(s,    n, i, c, quoted, cur) {
	split("", F)
	n = 0
	quoted = 0
	cur = ""
	for (i = 1; i <= length(s); i++) {
		c = substr(s, i, 1)
		if (c == "\"")
			quoted = !quoted
		else if (c == "," && !quoted) {
			F[++n] = trim(cur)
			cur = ""
		}
		else
			cur = cur c
	}
	F[++n] = trim(cur)
	return n
}

# Integer within [lo, hi], else "". Quectel marks invalid values with "-" or
# -32768, and every range used here excludes -32768.
function num(s, lo, hi,    v) {
	if (s !~ /^-?[0-9]+$/)
		return ""
	v = s + 0
	if (v < lo || v > hi)
		return ""
	return v ""
}

function text(s) {
	return (s == "-") ? "" : s
}

function lookup_lte_bw(i) {
	return (i ~ /^[0-9]+$/ && (i + 1) in LTE_BW) ? LTE_BW[i + 1] : ""
}

function lookup_nr_bw(i) {
	return (i ~ /^[0-9]+$/ && (i + 1) in NR_BW) ? NR_BW[i + 1] : ""
}

function lookup_nr_scs(i) {
	return (i ~ /^[0-9]+$/ && (i + 1) in NR_SCS) ? NR_SCS[i + 1] : ""
}

function rsrp(s) { return num(s, -160, -30) }
function rsrq(s) { return num(s, -50, 20) }
function rssi(s) { return num(s, -130, 0) }

# Reported in 1/10 dBm. Only meaningful while the modem is transmitting.
function tx_power(s,    v) {
	v = num(s, -500, 500)
	return (v == "") ? "" : sprintf("%.1f", v / 10)
}

function plmn_from_cell(mcc, mnc) {
	if (cell_plmn == "" && mcc ~ /^[0-9]+$/ && mnc ~ /^[0-9]+$/)
		cell_plmn = mcc mnc
}

# Normalises "LTE BAND 3" and "NR5G BAND 78".
function band_name(s,    u) {
	u = toupper(s)
	if (u ~ /^LTE[ _]*BAND[ _]*[0-9]+$/) {
		gsub(/[^0-9]/, "", u)
		return "B" u
	}
	if (u ~ /^NR5G[ _]*BAND[ _]*[0-9]+$/) {
		sub(/^NR5G/, "", u)
		gsub(/[^0-9]/, "", u)
		return "n" u
	}
	return ""
}

function add_band(b) {
	if (b != "" && !(b in BAND_SEEN)) {
		BAND_SEEN[b] = 1
		BANDS[++band_count] = b
	}
}

function parse_lte(i,    x) {
	LTE["on"] = 1
	LTE["duplex"] = text(F[i + 1])
	plmn_from_cell(F[i + 2], F[i + 3])
	LTE["cell_id"] = text(F[i + 4])
	LTE["pci"] = num(F[i + 5], 0, 1007)
	LTE["arfcn"] = num(F[i + 6], 0, 999999)
	x = num(F[i + 7], 1, 999)
	LTE["band"] = (x == "") ? "" : "B" x
	LTE["bandwidth"] = lookup_lte_bw(F[i + 9])
	LTE["tac"] = text(F[i + 10])
	LTE["rsrp"] = rsrp(F[i + 11])
	LTE["rsrq"] = rsrq(F[i + 12])
	LTE["rssi"] = rssi(F[i + 13])
	# Manual: actual SINR = (1/5) * X * 10 - 20, range -20 to 30 dB.
	x = num(F[i + 14], 0, 25)
	LTE["sinr"] = (x == "") ? "" : (2 * x - 20) ""
	LTE["cqi"] = num(F[i + 15], 1, 30)
	LTE["tx_power"] = tx_power(F[i + 16])
}

function set_nr(pci, arfcn, band, bw, rsrp_v, rsrq_v, sinr_v, scs,    x) {
	NR5G["on"] = 1
	NR5G["pci"] = num(pci, 0, 1007)
	NR5G["arfcn"] = num(arfcn, 0, 3279165)
	x = num(band, 1, 999)
	NR5G["band"] = (x == "") ? "" : "n" x
	NR5G["bandwidth"] = lookup_nr_bw(bw)
	NR5G["scs"] = lookup_nr_scs(scs)
	NR5G["rsrp"] = rsrp(rsrp_v)
	NR5G["rsrq"] = rsrq(rsrq_v)
	# Manual: NR SINR is already in dB, range -23 to 40.
	NR5G["sinr"] = num(sinr_v, -23, 40)
}

# "servingcell",<state>,"NR5G-SA",<duplex>,<MCC>,<MNC>,<cellID>,<PCID>,<TAC>,
# <ARFCN>,<band>,<NR_DL_bandwidth>,<RSRP>,<RSRQ>,<SINR>,<scs>,<srxlev>
function parse_nr_sa(i) {
	NR5G["sa"] = 1
	NR5G["duplex"] = text(F[i + 1])
	plmn_from_cell(F[i + 2], F[i + 3])
	NR5G["cell_id"] = text(F[i + 4])
	NR5G["tac"] = text(F[i + 6])
	set_nr(F[i + 5], F[i + 7], F[i + 8], F[i + 9], F[i + 10], F[i + 11], F[i + 12], F[i + 13])
}

# "NR5G-NSA",<MCC>,<MNC>,<PCID>,<RSRP>,<SINR>,<RSRQ>,<ARFCN>,<band>,
# <NR_DL_bandwidth>,<scs>  -- note SINR comes before RSRQ here, unlike SA.
function parse_nr_nsa(i) {
	plmn_from_cell(F[i + 1], F[i + 2])
	set_nr(F[i + 3], F[i + 7], F[i + 8], F[i + 9], F[i + 4], F[i + 6], F[i + 5], F[i + 10])
}

function parse_qeng(s,    n, i, rat) {
	sub(/^\+QENG:[ ]*/, "", s)
	n = csv(s)
	i = 1
	if (F[1] == "servingcell") {
		state = F[2]
		i = 3
	}
	if (i > n)
		return
	rat = F[i]
	if (rat == "LTE")
		parse_lte(i)
	else if (rat == "NR5G-SA")
		parse_nr_sa(i)
	else if (rat == "NR5G-NSA")
		parse_nr_nsa(i)
}

function parse_qnwinfo(s,    n, b) {
	sub(/^\+QNWINFO:[ ]*/, "", s)
	n = csv(s)
	if (n < 3)
		return
	if (F[2] ~ /^[0-9]+$/ && qnw_plmn == "")
		qnw_plmn = F[2]
	b = band_name(F[3])
	if (F[1] ~ /NR5G/) {
		qnw_nr = b
		qnw_has_nr = 1
	}
	else if (F[1] ~ /LTE/) {
		qnw_lte = b
		qnw_has_lte = 1
	}
	else if (F[1] ~ /WCDMA/)
		qnw_has_wcdma = 1
}

# Only the band label is taken, because the other columns differ between LTE and
# NR carriers and between firmware generations.
function parse_qcainfo(s,    n, i, b) {
	sub(/^\+QCAINFO:[ ]*/, "", s)
	n = csv(s)
	for (i = 2; i <= n; i++) {
		b = band_name(F[i])
		if (b != "") {
			CA[++ca_count] = b
			return
		}
	}
}

function parse_qspn(s,    n) {
	sub(/^\+QSPN:[ ]*/, "", s)
	n = csv(s)
	if (n < 5)
		return
	# Alphabet 1 means the name is a UCS2 hex string, so AT+COPS? is used instead.
	if (F[4] == "0" && F[1] != "")
		qspn_name = F[1]
	if (F[5] ~ /^[0-9]+$/)
		qspn_plmn = F[5]
}

function parse_cops(s,    n) {
	sub(/^\+COPS:[ ]*/, "", s)
	n = csv(s)
	if (F[2] == "2" && F[3] ~ /^[0-9]+$/)
		cops_plmn = F[3]
	else if (F[2] == "0" || F[2] == "1")
		cops_name = F[3]
	if (F[4] ~ /^[0-9]+$/)
		cops_act = F[4]
}

function parse_csq(s,    n, v) {
	sub(/^\+CSQ:[ ]*/, "", s)
	n = csv(s)
	v = num(F[1], 0, 31)
	if (v != "")
		csq_rssi = (-113 + 2 * v) ""
}

function parse_cpin(s) {
	if (s ~ /^\+CPIN:/) {
		sub(/^\+CPIN:[ ]*/, "", s)
		sim = s
	}
	else if (s ~ /^\+CME ERROR: *10$/)
		sim = "NOT INSERTED"
	else if (s ~ /^\+CME ERROR/)
		sim = "ERROR"
}

# +CPMS: <mem1>,<used1>,<total1>,... The first storage is the one listed.
function parse_cpms(s,    n) {
	sub(/^\+CPMS:[ ]*/, "", s)
	n = csv(s)
	if (n < 3)
		return
	sms_storage = text(F[1])
	sms_used = num(F[2], 0, 100000)
	sms_total = num(F[3], 0, 100000)
}

# PDU mode: +CMGL: <index>,<stat>,[<alpha>],<length>, then the PDU as hex on the
# following line. A long PDU can arrive wrapped over several lines, so hex lines
# are collected until the next header. The PDU is passed through for the page to
# decode.
function flush_cmgl() {
	if (cmgl_index != "" && cmgl_pdu ~ /^[0-9A-Fa-f]+$/ && length(cmgl_pdu) % 2 == 0 && length(cmgl_pdu) <= 512)
		SMS[++sms_count] = "{\"index\":" cmgl_index ",\"stat\":" jn(cmgl_stat) ",\"pdu\":\"" toupper(cmgl_pdu) "\"}"
	cmgl_index = ""
	cmgl_pdu = ""
}

function parse_cmgl(s,    n) {
	if (s ~ /^\+CMGL:/) {
		flush_cmgl()
		sub(/^\+CMGL:[ ]*/, "", s)
		n = csv(s)
		cmgl_index = num(F[1], 0, 100000)
		cmgl_stat = num(F[2], 0, 3)
		return
	}
	if (s ~ /ERROR/) {
		flush_cmgl()
		sms_error = 1
		return
	}
	if (cmgl_index != "" && s ~ /^[0-9A-Fa-f]+$/)
		cmgl_pdu = cmgl_pdu s
	else
		flush_cmgl()
}

# AT+CGSN may return a bare IMEI line or one with +CGSN: prefix depending on
# the modem and sms_tool version. Some tools also emit leading blank lines or
# carriage returns. Extract digits only, allowing 14-17 chars (IMEI=15,
# IMEISV=16, some vendors pad to 14 or 17).
function parse_cgsn(s,    v) {
	# Strip ALL whitespace and carriage returns first
	gsub(/[\r\n\t ]/, "", s)
	# Also handle explicit +CGSN: prefix if present (safety net)
	sub(/^[+]?[ ]*CGSN:[ ]*/, "", s)
	# Remove any remaining non-digit characters
	gsub(/[^0-9]/, "", s)
	if (length(s) >= 14 && length(s) <= 17 && s ~ /^[0-9]+$/)
		imei = s
}

# AT+CIMI returns the IMSI as a bare digit string, with or without a +CIMI:
# prefix. Standard IMSI is 15 digits; accept 14-19 to match parse_cgsn's
# tolerance for vendor padding.
function parse_cimi(s) {
	gsub(/[\r\n\t ]/, "", s)
	sub(/^\+?CIMI:[ ]*/, "", s)
	gsub(/[^0-9]/, "", s)
	if (length(s) >= 14 && length(s) <= 19 && s ~ /^[0-9]+$/)
		imsi = s
}

# AT+QCCID returns +QCCID: <hex>, the ICCID of the inserted SIM. Some modems
# answer with a bare hex string instead, so strip any prefix and keep only
# hex digits (ICCID is 19-20 chars).
function parse_qccid(s) {
	sub(/^\+?QCCID:[ ]*/, "", s)
	gsub(/[^0-9A-Fa-f]/, "", s)
	if (length(s) >= 18 && length(s) <= 22)
		iccid = toupper(s)
}

function parse_ati(s) {
	if (s ~ /^AT/ || s ~ /ERROR/)
		return
	if (s ~ /^Revision:/) {
		sub(/^Revision:[ ]*/, "", s)
		firmware = s
	}
	else if (vendor == "")
		vendor = s
	else if (model == "")
		model = s
}

# +QNWCFG: "nr5g_cell_id",<NCGI>,<NCI>,<gNodeB_ID>
function parse_qnwcfg(s,    n) {
	sub(/^\+QNWCFG:[ ]*/, "", s)
	n = csv(s)
	if (F[1] != "nr5g_cell_id" || n < 4)
		return
	NR5G["ncgi"] = text(F[2])
	NR5G["gnb_id"] = text(F[4])
}

# +QNWPREFCFG: "<key>",<value>. The policy and capability queries each return
# one line per network type.
function parse_qnwprefcfg(s,    n) {
	sub(/^\+QNWPREFCFG:[ ]*/, "", s)
	n = csv(s)
	if (n < 2)
		return
	if (section == "POLICY")
		POLICY[F[1]] = F[2]
	else if (section == "CAPABILITY")
		CAPABILITY[F[1]] = F[2]
	else if (F[1] == "mode_pref")
		mode_pref = F[2]
	else
		CURRENT[F[1]] = F[2]
}

# +QCFG: "usbnet",<net> and +QCFG: "data_interface",<network>,<diag>
function parse_qcfg(s,    n) {
	sub(/^\+QCFG:[ ]*/, "", s)
	n = csv(s)
	if (n >= 2)
		QCFG[F[1]] = F[2]
}

function add_sensor(name, value,    v) {
	v = num(value, -40, 125)
	if (v == "")
		return
	sensor_count++
	SENSOR_NAME[sensor_count] = name
	SENSOR_VALUE[sensor_count] = v
}

# Handles both +QTEMP:"name","35" lines and a single line of bare numbers.
function parse_qtemp(s,    n, i) {
	sub(/^\+QTEMP:[ ]*/, "", s)
	n = csv(s)
	if (n == 2 && F[1] !~ /^-?[0-9]+$/) {
		add_sensor(F[1], F[2])
		return
	}
	for (i = 1; i <= n; i++)
		add_sensor("Sensor " i, F[i])
}

function json_quote(s,    out, i, c) {
	out = ""
	for (i = 1; i <= length(s); i++) {
		c = substr(s, i, 1)
		if (c == "\\")
			out = out "\\\\"
		else if (c == "\"")
			out = out "\\\""
		else if (c !~ /[[:cntrl:]]/)
			out = out c
	}
	return "\"" out "\""
}

function js(s) { return (s == "") ? "null" : json_quote(s) }
function jn(v) { return (v == "") ? "null" : v }

function lte_json() {
	return "{\"rat\":\"LTE\",\"band\":" js(LTE["band"]) \
		",\"duplex\":" js(LTE["duplex"]) \
		",\"rssi\":" jn(LTE["rssi"]) \
		",\"sinr\":" jn(LTE["sinr"]) \
		",\"rsrp\":" jn(LTE["rsrp"]) \
		",\"rsrq\":" jn(LTE["rsrq"]) \
		",\"pci\":" jn(LTE["pci"]) \
		",\"arfcn\":" jn(LTE["arfcn"]) \
		",\"bandwidth_mhz\":" jn(LTE["bandwidth"]) \
		",\"cell_id\":" js(LTE["cell_id"]) \
		",\"tac\":" js(LTE["tac"]) \
		",\"cqi\":" jn(LTE["cqi"]) \
		",\"tx_power_dbm\":" jn(LTE["tx_power"]) "}"
}

function nr_json() {
	return "{\"rat\":\"NR\",\"band\":" js(NR5G["band"]) \
		",\"duplex\":" js(NR5G["duplex"]) \
		",\"sinr\":" jn(NR5G["sinr"]) \
		",\"rsrp\":" jn(NR5G["rsrp"]) \
		",\"rsrq\":" jn(NR5G["rsrq"]) \
		",\"pci\":" jn(NR5G["pci"]) \
		",\"arfcn\":" jn(NR5G["arfcn"]) \
		",\"bandwidth_mhz\":" jn(NR5G["bandwidth"]) \
		",\"scs_khz\":" jn(NR5G["scs"]) \
		",\"cell_id\":" js(NR5G["cell_id"]) \
		",\"ncgi\":" js(NR5G["ncgi"]) \
		",\"gnb_id\":" js(NR5G["gnb_id"]) \
		",\"tac\":" js(NR5G["tac"]) "}"
}

function decide_mode() {
	if ("on" in NR5G)
		return ("sa" in NR5G) ? "5G SA" : "5G NSA"
	if ("on" in LTE)
		return "LTE"
	# AT+QENG gave no 4G or 5G cell, so fall back to what the other commands report.
	if (qnw_has_nr)
		return qnw_has_lte ? "5G NSA" : "5G SA"
	if (qnw_has_lte)
		return "LTE"
	if (qnw_has_wcdma)
		return "3G"
	if (cops_act == "11" || cops_act == "12")
		return "5G SA"
	if (cops_act == "13")
		return "5G NSA"
	if (cops_act == "7" || cops_act == "10")
		return "LTE"
	if (cops_act == "2" || cops_act == "4" || cops_act == "5" || cops_act == "6")
		return "3G"
	return "none"
}

function emit_status(    cells, bands, i, op_name, plmn) {
	if (("on" in NR5G) && NR5G["band"] == "")
		NR5G["band"] = qnw_nr
	if (("on" in LTE) && LTE["band"] == "")
		LTE["band"] = qnw_lte

	# AT+CSQ does not apply to NR5G, so it only ever fills in an LTE value.
	if (("on" in LTE) && LTE["rssi"] == "")
		LTE["rssi"] = csq_rssi

	cells = ""
	if ("on" in NR5G) {
		cells = nr_json()
		add_band(NR5G["band"])
	}
	if ("on" in LTE) {
		cells = cells (cells == "" ? "" : ",") lte_json()
		add_band(LTE["band"])
	}
	for (i = 1; i <= ca_count; i++)
		add_band(CA[i])
	if (band_count == 0) {
		add_band(qnw_nr)
		add_band(qnw_lte)
	}

	bands = ""
	for (i = 1; i <= band_count; i++)
		bands = bands (i > 1 ? "," : "") json_quote(BANDS[i])

	op_name = (qspn_name != "") ? qspn_name : cops_name
	plmn = (qspn_plmn != "") ? qspn_plmn : ((qnw_plmn != "") ? qnw_plmn : ((cops_plmn != "") ? cops_plmn : cell_plmn))

	printf "{\"ok\":true,\"mode\":%s,\"mode_pref\":%s,\"state\":%s,\"sim\":%s", json_quote(decide_mode()), js(mode_pref), js(state), js(sim)
	printf ",\"operator\":{\"name\":%s,\"plmn\":%s}", js(op_name), js(plmn)
	printf ",\"modem\":{\"vendor\":%s,\"model\":%s,\"firmware\":%s,\"imei\":%s,\"imsi\":%s,\"iccid\":%s,\"port\":%s}", js(vendor), js(model), js(firmware), js(imei), js(imsi), js(iccid), js(port)
	printf ",\"bands\":[%s],\"cells\":[%s]}\n", bands, cells
}

function emit_temperature(    i, nonzero, out, hottest, hottest_name, count) {
	nonzero = 0
	for (i = 1; i <= sensor_count; i++)
		if (SENSOR_VALUE[i] + 0 != 0)
			nonzero = 1

	# Sensors for absent hardware read 0, so ignore them when others have values.
	out = ""
	count = 0
	hottest = ""
	for (i = 1; i <= sensor_count; i++) {
		if (nonzero && SENSOR_VALUE[i] + 0 == 0)
			continue
		out = out (count > 0 ? "," : "") "{\"name\":" json_quote(SENSOR_NAME[i]) ",\"celsius\":" SENSOR_VALUE[i] "}"
		count++
		if (hottest == "" || SENSOR_VALUE[i] + 0 > hottest + 0) {
			hottest = SENSOR_VALUE[i]
			hottest_name = SENSOR_NAME[i]
		}
	}

	if (count == 0) {
		print "{\"ok\":false,\"error\":\"unsupported\"}"
		return
	}
	printf "{\"ok\":true,\"max\":%s,\"max_name\":%s,\"sensors\":[%s]}\n", hottest, json_quote(hottest_name), out
}

# Merges two colon-separated band lists into a sorted JSON array.
function band_array(first, second,    n, i, out) {
	split("", SEEN)
	n = split(first, PARTS, ":")
	for (i = 1; i <= n; i++)
		if (PARTS[i] ~ /^[0-9]+$/)
			SEEN[PARTS[i] + 0] = 1
	n = split(second, PARTS, ":")
	for (i = 1; i <= n; i++)
		if (PARTS[i] ~ /^[0-9]+$/)
			SEEN[PARTS[i] + 0] = 1
	out = ""
	for (i = 1; i <= 999; i++)
		if (i in SEEN)
			out = out (out == "" ? "" : ",") i
	return "[" out "]"
}

# The carrier policy list is preferred because it should not shrink when bands
# are locked. Currently enabled bands are always included, so a band that is
# switched on can always be switched off again.
function supported_bands(key,    base) {
	base = POLICY[key]
	if (base == "")
		base = CAPABILITY[key]
	return band_array(base, CURRENT[key])
}

function emit_sms(    i, out) {
	flush_cmgl()
	if (sms_error && sms_count == 0) {
		print "{\"ok\":false,\"error\":\"sms_error\"}"
		return
	}
	out = ""
	for (i = 1; i <= sms_count; i++)
		out = out (i > 1 ? "," : "") SMS[i]
	printf "{\"ok\":true,\"storage\":%s,\"used\":%s,\"total\":%s,\"messages\":[%s]}\n", \
		js(sms_storage), jn(sms_used), jn(sms_total), out
}

function emit_bands() {
	if (mode_pref == "" && CURRENT["nr5g_band"] == "" && CURRENT["nsa_nr5g_band"] == "" && CURRENT["lte_band"] == "") {
		print "{\"ok\":false,\"error\":\"unsupported\"}"
		return
	}
	# Manual: 0 neither is disabled, 1 SA is disabled, 2 NSA is disabled.
	printf "{\"ok\":true,\"mode_pref\":%s,\"nr5g_disable_mode\":%s", js(mode_pref), jn(num(CURRENT["nr5g_disable_mode"], 0, 2))
	# Manual: usbnet 0 RMNET, 1 ECM, 2 MBIM, 3 RNDIS; data_interface 0 USB, 1 PCIe.
	printf ",\"usbnet\":%s,\"data_interface\":%s", jn(num(QCFG["usbnet"], 0, 3)), jn(num(QCFG["data_interface"], 0, 1))
	printf ",\"current\":{\"lte_band\":%s,\"nsa_nr5g_band\":%s,\"nr5g_band\":%s}", \
		band_array(CURRENT["lte_band"], ""), band_array(CURRENT["nsa_nr5g_band"], ""), band_array(CURRENT["nr5g_band"], "")
	printf ",\"supported\":{\"lte_band\":%s,\"nsa_nr5g_band\":%s,\"nr5g_band\":%s}}\n", \
		supported_bands("lte_band"), supported_bands("nsa_nr5g_band"), supported_bands("nr5g_band")
}

{
	gsub(/\r/, "")
	line = trim($0)
	if (line == "" || line == "OK")
		next
	if (substr(line, 1, 2) == "@@") {
		section = substr(line, 3)
		next
	}
	if (section == "ATI")
		parse_ati(line)
	else if (section == "CPIN")
		parse_cpin(line)
	else if (section == "CGSN")
		parse_cgsn(line)
	else if (section == "CIMI")
		parse_cimi(line)
	else if (section == "QCCID")
		parse_qccid(line)
	else if (section == "CPMS")
		parse_cpms(line)
	else if (section == "CMGL")
		parse_cmgl(line)
	else if (line ~ /^\+QENG:/)
		parse_qeng(line)
	else if (line ~ /^\+QNWINFO:/)
		parse_qnwinfo(line)
	else if (line ~ /^\+QCAINFO:/)
		parse_qcainfo(line)
	else if (line ~ /^\+QSPN:/)
		parse_qspn(line)
	else if (line ~ /^\+COPS:/)
		parse_cops(line)
	else if (line ~ /^\+CSQ:/)
		parse_csq(line)
	else if (line ~ /^\+QNWCFG:/)
		parse_qnwcfg(line)
	else if (line ~ /^\+QNWPREFCFG:/)
		parse_qnwprefcfg(line)
	else if (line ~ /^\+QCFG:/)
		parse_qcfg(line)
	else if (line ~ /^\+QTEMP:/)
		parse_qtemp(line)
}

END {
	if (mode == "temperature")
		emit_temperature()
	else if (mode == "bands")
		emit_bands()
	else if (mode == "sms")
		emit_sms()
	else
		emit_status()
}
