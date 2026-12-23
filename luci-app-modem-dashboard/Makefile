include $(TOPDIR)/rules.mk

PKG_NAME:=luci-app-modem-dashboard
PKG_VERSION:=1.7.0
PKG_RELEASE:=3

# po2lmo, which compiles the translations, comes from luci-base's host build.
PKG_BUILD_DEPENDS:=luci-base/host

include $(INCLUDE_DIR)/package.mk

LUCI_I18N_DIR:=/usr/lib/lua/luci/i18n

# Looked up when the recipe runs, after luci-base/host has installed it.
PO2LMO=$(firstword $(wildcard $(STAGING_DIR_HOSTPKG)/bin/po2lmo $(STAGING_DIR_HOST)/bin/po2lmo) po2lmo)

define Package/luci-app-modem-dashboard
  SECTION:=luci
  CATEGORY:=LuCI
  SUBMENU:=3. Applications
  TITLE:=Dashboard for Quectel 5G modems
  DEPENDS:=+luci-base +rpcd +sms-tool
  PKGARCH:=all
endef

define Package/luci-app-modem-dashboard/description
  LuCI dashboard for Quectel 5G modems showing the connection type
  (5G SA, 5G NSA, 4G LTE), serving bands, signal quality and modem
  temperature, with controls for bands and network mode, a read-only
  viewer for stored text messages, and an interactive AT command console.
endef

define Package/luci-app-modem-dashboard/conffiles
/etc/config/modem_dashboard
endef

define Build/Compile
endef

define Package/luci-app-modem-dashboard/install
	$(INSTALL_DIR) $(1)/etc/config
	$(INSTALL_CONF) ./root/etc/config/modem_dashboard $(1)/etc/config/modem_dashboard
	$(INSTALL_DIR) $(1)/usr/libexec/rpcd
	$(INSTALL_BIN) ./root/usr/libexec/rpcd/luci.modem_dashboard $(1)/usr/libexec/rpcd/luci.modem_dashboard
	$(INSTALL_DIR) $(1)/usr/libexec/modem-dashboard
	$(INSTALL_DATA) ./root/usr/libexec/modem-dashboard/parse.awk $(1)/usr/libexec/modem-dashboard/parse.awk
	$(INSTALL_DIR) $(1)/usr/share/luci/menu.d
	$(INSTALL_DATA) ./root/usr/share/luci/menu.d/luci-app-modem-dashboard.json $(1)/usr/share/luci/menu.d/luci-app-modem-dashboard.json
	$(INSTALL_DIR) $(1)/usr/share/rpcd/acl.d
	$(INSTALL_DATA) ./root/usr/share/rpcd/acl.d/luci-app-modem-dashboard.json $(1)/usr/share/rpcd/acl.d/luci-app-modem-dashboard.json
	$(INSTALL_DIR) $(1)/www/luci-static/resources/view/modem_dashboard
	$(INSTALL_DATA) ./htdocs/luci-static/resources/view/modem_dashboard/status.js $(1)/www/luci-static/resources/view/modem_dashboard/status.js
	$(INSTALL_DATA) ./htdocs/luci-static/resources/view/modem_dashboard/settings.js $(1)/www/luci-static/resources/view/modem_dashboard/settings.js
	$(INSTALL_DATA) ./htdocs/luci-static/resources/view/modem_dashboard/bands.js $(1)/www/luci-static/resources/view/modem_dashboard/bands.js
	$(INSTALL_DATA) ./htdocs/luci-static/resources/view/modem_dashboard/sms.js $(1)/www/luci-static/resources/view/modem_dashboard/sms.js
	$(INSTALL_DATA) ./htdocs/luci-static/resources/view/modem_dashboard/at_commands.js $(1)/www/luci-static/resources/view/modem_dashboard/at_commands.js
	$(INSTALL_DIR) $(1)/www/luci-static/resources/modem_dashboard
	$(INSTALL_DATA) ./htdocs/luci-static/resources/modem_dashboard/pdu.js $(1)/www/luci-static/resources/modem_dashboard/pdu.js
endef

define Package/luci-app-modem-dashboard/postinst
#!/bin/sh
[ -n "$${IPKG_INSTROOT}" ] || {
	rm -f /tmp/luci-indexcache*
	rm -rf /tmp/luci-modulecache/
	killall -HUP rpcd 2>/dev/null
}
exit 0
endef

# One package per language, named and installed the way LuCI's own translations
# are. $(1) is the package and .lmo language code, $(2) the directory in po/, and
# $(3) the language's English name.
define Translation
  define Package/luci-i18n-modem-dashboard-$(1)
    SECTION:=luci
    CATEGORY:=LuCI
    SUBMENU:=3. Applications
    TITLE:=$(3) translation for luci-app-modem-dashboard
    DEPENDS:=luci-app-modem-dashboard
    PKGARCH:=all
  endef

  define Package/luci-i18n-modem-dashboard-$(1)/install
	$$(INSTALL_DIR) $$(1)$(LUCI_I18N_DIR)
	$$(PO2LMO) ./po/$(2)/modem-dashboard.po $$(1)$(LUCI_I18N_DIR)/modem-dashboard.$(1).lmo
  endef
endef

$(eval $(call Translation,de,de,German))
$(eval $(call Translation,es,es,Spanish))
$(eval $(call Translation,zh-cn,zh_Hans,Chinese Simplified))

$(eval $(call BuildPackage,luci-app-modem-dashboard))
$(eval $(call BuildPackage,luci-i18n-modem-dashboard-de))
$(eval $(call BuildPackage,luci-i18n-modem-dashboard-es))
$(eval $(call BuildPackage,luci-i18n-modem-dashboard-zh-cn))
