# luci-app-modem-dashboard

A LuCI status page for Quectel 5G modems on X-WRT and OpenWrt. Monitor signal quality, manage bands, read SMS messages, and configure your modem from the browser.

## About This Project

I built this while setting up DIY 5G home internet. I wanted to manage my modem's settings from the browser instead of installing the manufacturer's desktop software, and there weren't many good web UI tools for talking to 5G modems over AT commands.

This plugin gives you a browser-based interface to:
- Change bands (4G LTE / 5G) and switch network modes
- Read cell tower info in real time for troubleshooting coverage
- Manage modem settings like USB network mode, and read SMS messages

No proprietary software required. Works on X-WRT and OpenWrt with LuCI.

Verified working on X-WRT-docker 26.10_b202611201234 (Stonking) and on the December 12, 2026 build, 26.10_b202612121316.

## Screenshots

When the LuCI sidebar navigation is active, find the Modem Dashboard under Status at the top of the menu.

### Overview Tab
Shows connection type (5G SA / NSA / 4G LTE), signal bars, SINR/RSRP/RSRQ metrics, operator info, cell details including gNodeB ID on 5G SA, and modem temperature.

![Overview Tab](redacted-screenshots/overview-redacted.png)

### Network Mode and Bands Tab
Choose network mode (Automatic, 5G SA only, 4G LTE only), toggle individual bands for carrier aggregation, and switch USB network mode (RMNET/QMI, ECM, MBIM, RNDIS).

![Network Mode and Bands](redacted-screenshots/network-mode-and-bands.png)

### Messages Tab
View stored SMS messages with phone numbers masked by default. Long multipart messages are automatically joined. Storage usage indicator shows how full the modem's message store is.

![Messages Tab](redacted-screenshots/messages.png)

### Settings Tab
Configure polling interval (default: 5 seconds), select the AT command port, and manage other plugin settings.

![Settings Tab](redacted-screenshots/settings.png)

### AT Commands

Send and receive AT commands to the modem right from your browser. Handy for debugging, advanced setup, or running commands that don't have a spot in the dashboard yet.

![AT Commands](redacted-screenshots/at-commands.png)

### Modem Temperature

The modem's temperature, checked with AT+QTEMP when you ask for it and shown on the Overview tab.

![Modem Temperature](redacted-screenshots/modem-temperature-crop.png)

## Features

| Feature | Description |
|---------|-------------|
| Connection Type | Detects and displays 5G SA, 5G NSA, or 4G LTE connection |
| Signal Quality | SINR, RSRP, RSRQ (5G) / RSSI (LTE), with signal bars and quality rating |
| Serving Band & CA | Shows the current serving band plus any carrier-aggregation bands |
| Operator Info | Displays operator name and SIM status |
| Cell Details | Includes gNodeB ID on 5G SA, cell ID, tracking area code |
| Modem Temperature | On-demand temperature check via AT+QTEMP |
| Network Mode & Bands | Select Automatic / 5G SA only / 4G LTE only; toggle individual bands |
| USB Network Mode | Switch between RMNET (QMI), ECM, MBIM, and RNDIS modes |
| SMS Messages | Read stored messages with PDU decoding for all character sets |
| Auto Port Detection | Automatically finds the correct AT command port on Quectel modems |
| Real-time Updates | Status page refreshes every 5 seconds (configurable) |
| AT Command Console | Send your own AT commands from the browser; they run on the router itself via rpcd |

## Installation

The packages are .apk files. X-WRT 26.x and OpenWrt 25.12 or newer use the apk package manager. OpenWrt 24.10 and older use opkg, so these packages won't install there. Replace 192.168.1.1 below with your router's LAN address.

### Before you install (DIY 5G hardware)

On X-WRT with a Quectel 5G modem in raw_ip mode, the interface won't come up until [qmi-guard](https://github.com/Marshall-Wagner/qmi-guard) is running, because of a race condition in the qmi_wwan_q driver. If your router has no working internet yet, install its two packages first: the terminal qmi-guard and the LuCI app luci-app-qmi-guard. Use the copy-and-install steps in the qmi-guard section below, then run qmi-guard once over SSH to verify.

> **No internet at first?** If you don't have internet after setting QMI mode or raw_ip mode, make the QMI interface (or configure it for raw_ip), then check the system logs for an error about the driver not creating the required files for the modem in raw_ip mode. To get the initial connection working, install qmi-guard (terminal version) and luci-app-qmi-guard (LuCI version) first. Once internet works, install sms-tool to fix the dependency issue, and the luci-app-modem-dashboard package installs without problems.

Next, refresh your router's package lists so its feed knows about sms-tool: open the Packages section of LuCI and update/refresh the repository there (or run apk update over SSH). Install sms-tool from that list. This dashboard depends on it for SMS reading and AT commands, and apk will refuse to install the dashboard while that dependency is missing. Only then proceed with the dashboard itself below.

### Modem Dashboard

1. Download the luci-app-modem-dashboard apk from the [latest release](https://github.com/Marshall-Wagner/luci-app-modem-dashboard/releases/latest) (or build it yourself from this repository).
2. Copy it to the router. OpenWrt's SSH server has no SFTP support, so scp needs the legacy-mode flag -O:

   ```sh
   scp -O luci-app-modem-dashboard-*.apk root@192.168.1.1:/tmp/
   ```

3. Install it:

   ```sh
   ssh root@192.168.1.1 "apk add --allow-untrusted /tmp/luci-app-modem-dashboard-*.apk"
   ```

4. Log out of LuCI and back in. Modem Dashboard appears under Status.

The dashboard depends on sms-tool (SMS + AT commands), which the step above already installs. If you skipped that and apk reports it missing, install sms-tool first, or copy a matching sms-tool apk to /tmp as well and install both files in one command.

### qmi-guard (required for X-WRT with Quectel modems in raw_ip mode)

On X-WRT, qmi-guard is required if you use a Quectel 5G modem in raw_ip mode. The qmi_wwan_q driver can't work with raw_ip mode on its own due to a race condition, so without qmi-guard running the interface never comes up, even though the modem itself stays detected on the USB bus the whole time. Install its two apks (qmi-guard-*.apk, luci-app-qmi-guard-*.apk) the same way: copy them to /tmp with scp -O, then install with apk add --allow-untrusted. Run qmi-guard once over SSH to verify. Full details, checks, and troubleshooting are in its [README](https://github.com/Marshall-Wagner/qmi-guard).

> Note: installed packages do not survive a firmware reflash, so repeat these steps after flashing.

## Privacy & Security

- IMEI, IMSI, and ICCID are masked by default, shown in full only after you press Show, so they stay out of screenshots. The reveal is per browser session and nothing is stored. The plugin only reads these identifiers and has no way to change them.
- Phone numbers are partially masked until you expand a message, keeping login codes and numbers out of screenshots.
- You can send your own AT commands from the AT Commands tab. Every request is handled by rpcd on your own router, and none of the commands or modem data ever leave the device.

## How It Works

### Reading Information From the Modem for the Overview Tab

Everything on the Overview tab starts as an AT command. Every few seconds (5 by default, adjustable in Settings), the dashboard asks the modem a handful of questions over the serial port and turns the answers into what you see on the page. The big one is AT+QENG="servingcell": it tells the modem "describe the cell tower you're connected to right now," and the reply contains the connection type (5G SA, 5G NSA, or 4G LTE), signal strength numbers like SINR/RSRP/RSRQ that get drawn as the signal bars, operator name, and cell details. The other commands fill in the rest: AT+QSPN and AT+COPS? for who you're on, AT+QNWPREFCFG to show which bands are enabled and which ones can be offered as check boxes, ATI/AT+CPIN?/AT+CGSN/AT+CIMI/AT+QCCID for modem model, firmware, SIM status, IMEI, IMSI, and ICCID. The dashboard reads all of this but never changes anything with these commands. It just reports what the modem tells it, so nothing on the Overview tab can alter your connection.

| Feature | AT Command(s) |
|---------|---------------|
| Connection type, signal quality | AT+QENG="servingcell" |
| Bands | AT+QENG="servingcell", AT+QNWINFO, AT+QCAINFO |
| Operator | AT+QSPN, then AT+COPS? |
| Network mode setting | AT+QNWPREFCFG="mode_pref" |
| Enabled bands | AT+QNWPREFCFG="lte_band", "nsa_nr5g_band", "nr5g_band" |
| Bands offered as checkboxes | AT+QNWPREFCFG="policy_band", then "ue_capability_band" |
| gNodeB ID (5G SA only) | AT+QNWCFG="nr5g_cell_id" |
| Temperature | AT+QTEMP |
| Model, firmware, SIM status | ATI, AT+CPIN? |
| IMEI | AT+CGSN |
| IMSI | AT+CIMI |
| ICCID | AT+QCCID |
| Messages | AT+CMGL=4 in PDU mode, then decoded in your browser; how full the message store is comes from AT+CPMS? |

### Writing to the Modem: Band Selection Check Boxes and USB Network Mode Switching

These commands are what change the 5G SA, 5G NSA, or 4G LTE bands configured for your internet modem. When you click on the check boxes to change the bands in the dashboard, it uses these commands to tell the 5G or 4G LTE modem which bands to search for. Switching USB network mode works the same way: pick a new mode and the dashboard sends the command that makes the modem switch over.

| Feature | AT Command(s) | Notes |
|---------|---------------|-------|
| Network mode & bands | AT+QNWPREFCFG="mode_pref", "lte_band", etc. | Applied right away, and the modem saves them permanently |
| USB network mode | AT+QCFG="usbnet",<mode> | The modem restarts to apply it; you have to reconfigure the router interface afterward |
| Custom AT commands | Any command typed in the AT Commands tab | Runs locally via rpcd on the router; commands are capped at 128 characters |

Note: AT+QTEMP and AT+QCAINFO are not in Quectel's official AT command manual, so the parsers for them are written to be forgiving. If the modem rejects either command, the page just continues without that information.

## Acknowledgments

The AT command console, USB network mode switching, and cellular connection reporting in this dashboard were inspired by GL.iNet's router interface for their 5G modems. This project is an independent implementation for X-WRT and OpenWrt and is not affiliated with or endorsed by GL.iNet.
